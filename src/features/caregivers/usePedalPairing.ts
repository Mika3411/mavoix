import { useEffect, useMemo, useState } from 'react';
import { PedalPublisher, type PedalSnapshot } from './pedalPairing';

export type PedalPairingState = {code:string;status:string;busy:boolean;linked:boolean;ready:boolean;createCode:()=>Promise<void>;revoke:()=>Promise<void>};
export function usePedalPairing(snapshot:PedalSnapshot, ready:boolean):PedalPairingState {
  const publisher=useMemo(()=>{try{return new PedalPublisher(snapshot.profileId,localStorage);}catch{return null;}},[snapshot.profileId]);
  const [state,setState]=useState({publisher,code:'',status:'',busy:false,linked:publisher?.linked || false});
  const current=state.publisher===publisher ? state : {publisher,code:'',status:'',busy:false,linked:publisher?.linked || false};
  const serialized=JSON.stringify(snapshot);
  useEffect(()=>{
    if(!ready || !publisher) return;
    let active=true;
    const sync=async()=>{
      if(!publisher.linked) return;
      try { await publisher.sync(JSON.parse(serialized)); if(active) setState(s=>s.publisher===publisher ? {...s,linked:true,status:'Les auxiliaires de ce profil sont synchronisés.'} : s); }
      catch { if(active) setState(s=>({...s,publisher,linked:publisher.linked,status:'Synchronisation en attente. Vérifie Internet ; une nouvelle tentative sera automatique.'})); }
    };
    const delay=window.setTimeout(sync,700), timer=window.setInterval(sync,30000);
    return()=>{active=false;window.clearTimeout(delay);window.clearInterval(timer);};
  },[publisher,serialized,ready]);
  useEffect(()=>{
    if(!current.code) return;
    const timer=window.setTimeout(()=>setState(s=>({...s,code:'',status:'Le code a expiré. Tu peux en créer un nouveau.'})),600000);
    return()=>window.clearTimeout(timer);
  },[current.code]);
  const run=async(revoke:boolean)=>{
    if(!publisher || !ready || current.busy) return;
    setState({publisher,code:'',status:revoke?'Déconnexion…':'Création du code…',busy:true,linked:publisher.linked});
    try {
      const code=revoke ? (await publisher.revoke(),'') : await publisher.createCode(snapshot);
      setState({publisher,code,busy:false,linked:publisher.linked,status:revoke?'Les programmateurs sont déconnectés.':'Saisis ce code dans le programmateur. Il est valable 10 minutes, pour une seule liaison.'});
    } catch(error) {setState({publisher,code:'',busy:false,linked:publisher.linked,status:error instanceof Error?error.message:'Liaison impossible.'});}
  };
  return {...current,ready:ready && publisher!==null,createCode:()=>run(false),revoke:()=>run(true)};
}
