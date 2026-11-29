import {describe,it,expect,vi} from 'vitest';
import {createHandler,validateSnapshot,hash} from '../supabase/functions/pedal-pairing/core.js';
const snapshot={profileId:'P',profileName:'Test',entries:[{id:'A',name:'Alice',channel:'test-A',accessKey:'a'.repeat(32),functionKey:1}],reservedKeys:[1]};
const post=data=>new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
describe('pairing API boundary',()=>{
  it('hashes owner secrets before database authentication and strips unrelated fields',async()=>{
    const rpc=vi.fn(async()=>({ok:true}));
    const response=await createHandler(rpc)(post({action:'publish',id:'a'.repeat(32),ownerToken:'b'.repeat(64),snapshot:{...snapshot,medicalData:'never forward'}}));
    expect(response.status).toBe(200); const [,body]=rpc.mock.calls[0];
    expect(body.ownerHash).toBe(await hash('b'.repeat(64)));expect(body.ownerToken).toBeUndefined();
    expect(body.snapshot.medicalData).toBeUndefined();
  });
  it('rejects missing credentials, invalid assignments and duplicate identities',async()=>{
    const rpc=vi.fn();const handler=createHandler(rpc);
    expect((await handler(post({action:'publish'}))).status).toBe(400);
    expect(()=>validateSnapshot({...snapshot,entries:[snapshot.entries[0],snapshot.entries[0]]})).toThrow();
    expect(()=>validateSnapshot({...snapshot,entries:[{...snapshot.entries[0],functionKey:12}]})).toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('normalizes codes, preserves single-use rejection and never caches responses',async()=>{
    const rpc=vi.fn(async()=>({error:'invalid_code'}));const handler=createHandler(rpc);
    const response=await handler(post({action:'claim',code:'abcde-23456'}));
    expect(response.status).toBe(404);expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(rpc.mock.calls[0][1]).toEqual({codeHash:await hash('ABCDE23456')});
    expect((await handler(post({action:'claim',code:'1234'}))).status).toBe(400);
  });
  it('returns generic network errors without exposing database details or credentials',async()=>{
    const response=await createHandler(async()=>{throw Error('secret database details');})(post({action:'read',id:'a'.repeat(32),readerToken:'c'.repeat(64)}));
    expect(response.status).toBe(503);expect(await response.json()).toEqual({error:'unavailable'});
  });
});
