import type { CaregiverAlertLink } from '../../shared/types';
import { isPedalFunctionKey } from './caregiverPedalBindings';

export const PEDAL_PAIRING_ENDPOINT = 'https://kahpboskcxwzcrviqwix.supabase.co/functions/v1/pedal-pairing';
export type PedalSnapshot = {
  profileId: string; profileName: string; reservedKeys: number[];
  entries: {id:string;name:string;channel:string;accessKey:string;functionKey:number;enabled:boolean}[];
};
export function pedalSnapshot(profileId:string, name:string, links:CaregiverAlertLink[], reservedKeys:number[]):PedalSnapshot {
  return {profileId,profileName:(name.trim() || 'Mon profil').slice(0,80),reservedKeys,
    entries:links.filter(l => isPedalFunctionKey(l.pedalKey)).map(l => ({id:l.id,name:(l.name || 'Auxiliaire').slice(0,80),channel:l.channel,accessKey:l.accessKey || '',functionKey:l.pedalKey!,enabled:l.enabled}))};
}
function randomHex(bytes:number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b=>b.toString(16).padStart(2,'0')).join('');
}
type Credential = {id:string;ownerToken:string};
export class PedalPublisher {
  private credential:Credential|null = null;
  private queue:Promise<unknown> = Promise.resolve();
  private lastSent = '';
  private storageKey:string;
  constructor(private profileId:string, private storage:Storage, private request:typeof fetch = fetch) {
    this.storageKey='mavoix-pedal-publisher-v1:'+profileId;
    const saved=JSON.parse(storage.getItem(this.storageKey) || 'null');
    if(saved && /^[a-f0-9]{32}$/.test(saved.id) && /^[a-f0-9]{64}$/.test(saved.ownerToken)) this.credential=saved;
  }
  get linked() { return this.credential !== null; }
  private enqueue<T>(work:()=>Promise<T>):Promise<T> {
    const next=this.queue.catch(()=>{}).then(work); this.queue=next; return next;
  }
  private async call(action:string, extra:object={}) {
    const request=this.request;
    const response=await request(PEDAL_PAIRING_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...this.credential,...extra}),signal:AbortSignal.timeout(20000)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok) throw Error(response.status===429 ? 'Trop de tentatives. Réessaie dans dix minutes.' : result.error==='assignment_changed' ? "Une association a changé. Vérifie les auxiliaires de ce profil." : 'Liaison indisponible. Vérifie Internet et réessaie.');
    return result;
  }
  private async send(snapshot:PedalSnapshot) {
    if(snapshot.profileId!==this.profileId) throw Error('Le profil a changé.');
    const json=JSON.stringify(snapshot);
    if(json===this.lastSent) return;
    await this.call('publish',{snapshot}); this.lastSent=json;
  }
  sync(snapshot:PedalSnapshot) {
    return this.enqueue(async()=>{if(this.credential) await this.send(snapshot);});
  }
  createCode(snapshot:PedalSnapshot):Promise<string> {
    return this.enqueue(async()=>{
      if(!this.credential) {
        const credential={id:randomHex(16),ownerToken:randomHex(32)};
        // A durable local owner capability is required before publishing anything.
        this.storage.setItem(this.storageKey,JSON.stringify(credential)); this.credential=credential;
      }
      await this.send(snapshot);
      const result=await this.call('code');
      if(!/^[2-9A-HJ-NP-Z]{10}$/.test(result.code)) throw Error('Code de liaison indisponible.');
      return result.code.slice(0,5)+'-'+result.code.slice(5);
    });
  }
  revoke() {
    return this.enqueue(async()=>{
      if(!this.credential) return;
      await this.call('revoke'); this.storage.removeItem(this.storageKey); this.credential=null; this.lastSent='';
    });
  }
}
