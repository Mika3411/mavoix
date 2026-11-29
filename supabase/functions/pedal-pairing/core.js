const keyOk = n => Number.isInteger(n) && n >= 1 && n <= 24 && n !== 12;
const tokenOk = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const idOk = s => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
const textOk = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
export async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2,'0')).join('');
}
export function randomHex(bytes = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2,'0')).join('');
}
export function validateSnapshot(value) {
  if (!value || !textOk(value.profileId,160) || !textOk(value.profileName,80) || !Array.isArray(value.entries) || value.entries.length > 23 || !Array.isArray(value.reservedKeys) || value.reservedKeys.length > 23 || value.reservedKeys.some(n => !keyOk(n)) || new Set(value.reservedKeys).size !== value.reservedKeys.length) throw Error('invalid_snapshot');
  const ids = new Set(), keys = new Set(), channels = new Set();
  const entries = value.entries.map(e => {
    if (!e || !textOk(e.id,160) || !textOk(e.name,80) || !/^[a-zA-Z0-9_-]{1,160}$/.test(e.channel || '') || !/^[a-zA-Z0-9_-]{22,160}$/.test(e.accessKey || '') || !keyOk(e.functionKey) || !value.reservedKeys.includes(e.functionKey) || ids.has(e.id) || keys.has(e.functionKey) || channels.has(e.channel)) throw Error('invalid_snapshot');
    ids.add(e.id); keys.add(e.functionKey); channels.add(e.channel);
    return {id:e.id,name:e.name.trim(),channel:e.channel,accessKey:e.accessKey,functionKey:e.functionKey,enabled:e.enabled!==false};
  });
  return {profileId:value.profileId,profileName:value.profileName.trim(),entries,reservedKeys:value.reservedKeys};
}
// Only the service can call the database RPC. The client supplies a separate,
// unguessable publishing or reading capability, never a Supabase service key.
export function createHandler(rpc) {
  const headers = {'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
  return async req => {
    const reply = (body,status=200) => new Response(JSON.stringify(body),{status,headers});
    if(req.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if(req.method !== 'POST') return reply({error:'method'},405);
    try {
      const raw = await req.text();
      if(raw.length > 24000) return reply({error:'too_large'},413);
      const input = JSON.parse(raw), action = input.action;
      let body;
      if(['publish','code','revoke'].includes(action)) {
        if(!idOk(input.id) || !tokenOk(input.ownerToken)) return reply({error:'invalid_request'},400);
        body = {id:input.id,ownerHash:await hash(input.ownerToken)};
        if(action === 'publish') {body.snapshot = validateSnapshot(input.snapshot);body.readerToken = randomHex();}
        if(action === 'code') {
          const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
          let code = ''; for(const n of crypto.getRandomValues(new Uint8Array(10))) code+=alphabet[n%32];
          body.codeHash=await hash(code); body.code=code;
        }
      } else if(action === 'claim') {
        const code = String(input.code || '').toUpperCase().replace(/[\s-]/g,'');
        if(!/^[2-9A-HJ-NP-Z]{10}$/.test(code)) return reply({error:'invalid_code'},400);
        body={codeHash:await hash(code)};
      } else if(action === 'read') {
        if(!idOk(input.id) || !tokenOk(input.readerToken)) return reply({error:'invalid_request'},400);
        body={id:input.id,readerToken:input.readerToken};
      } else return reply({error:'invalid_request'},400);
      const client = await hash(req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown');
      const result = await rpc(action,body,client);
      if(result.error) return reply({error:result.error}, result.error === 'rate_limit' ? 429 : result.error === 'invalid_code' ? 404 : 403);
      if(action === 'code') result.code=body.code;
      return reply(result);
    } catch (error) {
      return reply({error:error?.message === 'invalid_snapshot' || error instanceof SyntaxError ? 'invalid_request' : 'unavailable'}, error?.message === 'invalid_snapshot' || error instanceof SyntaxError ? 400 : 503);
    }
  };
}
