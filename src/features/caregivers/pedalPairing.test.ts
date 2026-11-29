import {describe,it,expect,vi} from 'vitest';
import {PedalPublisher,pedalSnapshot} from './pedalPairing';
import {pedalRoutingSource} from './useCaregiverPedalRouting';
const link={id:'A',name:'Alice',channel:'test-A',accessKey:'a'.repeat(32),pedalKey:2,enabled:true};
function storage() {
  const values=new Map<string,string>();
  return {getItem:(k:string)=>values.get(k)||null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}} as Storage;
}
describe('profile pairing publisher',()=>{
  it('sends exact assignments and disabled identities so they can be reenabled safely',()=>{
    const snapshot=pedalSnapshot('P','Profil',[link,{...link,id:'B',pedalKey:3,channel:'test-B',enabled:false},{...link,id:'C',pedalKey:0}],[1,2,3]);
    expect(snapshot.entries[0]).toEqual({id:'A',name:'Alice',channel:'test-A',accessKey:'a'.repeat(32),functionKey:2,enabled:true});
    expect(snapshot.entries[1].enabled).toBe(false);expect(snapshot.entries).toHaveLength(2);
    expect(snapshot.reservedKeys).toEqual([1,2,3]);
  });
  it('requires explicit pairing then publishes changes in order and revokes access',async()=>{
    const calls:any[]=[];
    const request=vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);calls.push(body);return new Response(JSON.stringify(body.action==='code'?{code:'ABCDE23456'}:{ok:true}));}) as typeof fetch;
    const saved=storage(), publisher=new PedalPublisher('P',saved,request), snap=pedalSnapshot('P','Profil',[link],[2]);
    await publisher.sync(snap);expect(calls).toHaveLength(0);
    expect(await publisher.createCode(snap)).toBe('ABCDE-23456');
    expect(calls.map(c=>c.action)).toEqual(['publish','code']);
    const id=calls[0].id, token=calls[0].ownerToken;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const restored=new PedalPublisher('P',saved,request);expect(restored.linked).toBe(true);
    await restored.sync({...snap,profileName:'Renommé'});
    expect(calls[2].id).toBe(id);expect(calls[2].ownerToken).toBe(token);
    await restored.revoke();await restored.sync(snap);expect(calls[calls.length-1].action).toBe('revoke');
    expect(new PedalPublisher('P',saved,request).linked).toBe(false);
  });
  it('never publishes a different profile or after a storage failure',async()=>{
    const request=vi.fn() as typeof fetch;
    const broken=storage();broken.setItem=()=>{throw Error('disk');};
    await expect(new PedalPublisher('P',broken,request).createCode(pedalSnapshot('P','P',[],[]))).rejects.toThrow('disk');
    await expect(new PedalPublisher('P',storage(),request).createCode(pedalSnapshot('other','P',[],[]))).rejects.toThrow('profil');
    expect(request).not.toHaveBeenCalled();
  });
  it('uses the live linked profile and never the deleted cached recipient',()=>{
    const cached={status:'present',profileId:'P',targets:[link]};
    expect(pedalRoutingSource(cached,[],'P')).toEqual([]);
    expect(pedalRoutingSource(cached,[link],'other')).toEqual([]);
    expect(pedalRoutingSource(cached,[{...link,name:'Renommée'}],'P')[0].name).toBe('Renommée');
  });
});
