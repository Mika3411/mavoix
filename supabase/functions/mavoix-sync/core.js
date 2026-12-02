// Ma Voix device linking relay. Everything stored here is encrypted on the
// devices; this function only checks shapes, hashes secrets and forwards.
const hex = (s, n) => typeof s === 'string' && new RegExp(`^[a-f0-9]{${n}}$`).test(s);
const b64 = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9+/_=.-]+$/.test(s);
const itemOk = s => typeof s === 'string' && /^[a-z0-9:_-]{1,64}$/.test(s);
export const MAX_ITEM = 8000000;
export async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2,'0')).join('');
}
export function createHandler(rpc) {
  const headers = {'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
  return async req => {
    const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers});
    if(req.method === 'OPTIONS') return new Response(null, {status:204, headers});
    if(req.method !== 'POST') return reply({error:'method'}, 405);
    try {
      const raw = await req.text();
      if(raw.length > MAX_ITEM + 4000) return reply({error:'too_large'}, 413);
      const input = JSON.parse(raw), action = input.action;
      let body;
      if(action === 'join') {
        if(!hex(input.lookup, 64)) return reply({error:'invalid_code'}, 400);
        body = {lookupHash: await hash(input.lookup)};
      } else if(['open','invite','status','get','put','forget'].includes(action)) {
        if(!hex(input.id, 32) || !hex(input.token, 64)) return reply({error:'invalid_request'}, 400);
        body = {id: input.id, tokenHash: await hash(input.token)};
        if(action === 'invite') {
          if(!hex(input.lookup, 64) || !b64(input.box, 4096)) return reply({error:'invalid_request'}, 400);
          body.lookupHash = await hash(input.lookup); body.box = input.box;
        } else if(action === 'get') {
          if(!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 16 || !input.items.every(itemOk)) return reply({error:'invalid_request'}, 400);
          body.items = [...new Set(input.items)];
        } else if(action === 'put') {
          if(!itemOk(input.item) || !Number.isSafeInteger(input.baseRev) || input.baseRev < 0 || !b64(input.data, MAX_ITEM)) return reply({error:'invalid_request'}, 400);
          body.item = input.item; body.baseRev = input.baseRev; body.data = input.data;
        }
      } else return reply({error:'invalid_request'}, 400);
      const client = await hash(req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown');
      const result = await rpc(action, body, client);
      if(result.error) {
        const status = {rate_limit:429, invalid_code:404, conflict:409, not_linked:410}[result.error] || 403;
        return reply(result.error === 'conflict' ? {error:'conflict', rev:result.rev} : {error:result.error}, status);
      }
      return reply(result);
    } catch (error) {
      const bad = error instanceof SyntaxError;
      return reply({error: bad ? 'invalid_request' : 'unavailable'}, bad ? 400 : 503);
    }
  };
}
