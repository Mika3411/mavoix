import React, { useState } from "react";
import { API_BASE } from "../../services/config";
import type { CaregiverAlertTarget } from "../../shared/types";
import { caregiverAccessFields } from "./caregiverCrypto";

type Alert = {id:string;createdAt:string;endedAt?:string|null};
export default function InterventionFinish({target}:{target:CaregiverAlertTarget|null}) {
  const [busy,setBusy]=useState(false);
  const [alerts,setAlerts]=useState<Alert[]|null>(null);
  const [selected,setSelected]=useState("");
  const [message,setMessage]=useState("");
  async function request(action:string,id?:string) {
    const response=await fetch(`${API_BASE}/api/caregiver-alert/${action}`,{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({channel:target?.channel,...caregiverAccessFields(target?.channel||"",target?.accessKey),id}),
      signal:AbortSignal.timeout(20000),
    });
    const data=await response.json();
    if(!response.ok)throw Error(data.error||"Impossible d’enregistrer la fin. Réessaie.");
    return data;
  }
  async function open() {
    setBusy(true);setMessage("");
    try {
      const data=await request("pending");
      if(!Array.isArray(data.alerts))throw Error("Réponse du serveur invalide.");
      setAlerts(data.alerts);setSelected(data.alerts[0]?.id||"");
      if(!data.alerts.length)setMessage("Aucune intervention en attente pour cet auxiliaire.");
    }catch(e){setMessage(e instanceof Error?e.message:"Connexion impossible. Réessaie.");}
    finally{setBusy(false);}
  }
  async function finish() {
    setBusy(true);
    try {
      const data=await request("finish",selected);
      if(!data.alert?.endedAt)throw Error("La fin n’a pas été confirmée. Réessaie.");
      setMessage(`Fin enregistrée à ${new Date(data.alert.endedAt).toLocaleTimeString("fr-FR")}.`);
      setAlerts(null);
    }catch(e){setMessage(e instanceof Error?e.message:"Connexion impossible. Réessaie.");}
    finally{setBusy(false);}
  }
  if(!target)return null;
  const control={padding:"12px 18px",fontSize:"1rem",borderRadius:12,minHeight:48};
  return <section aria-label="Mes interventions" style={{padding:12,marginBottom:12,border:"1px solid #78918c",borderRadius:14}}>
    <button type="button" style={control} disabled={busy} onClick={open}>Fin d’intervention · {target.name||"Auxiliaire"}</button>
    {!!alerts?.length&&<div style={{display:"grid",gap:10,marginTop:10}}>
      <label>Appel à terminer (les 100 derniers sans fin)
        <select style={{...control,width:"100%"}} disabled={busy} value={selected} onChange={e=>setSelected(e.target.value)}>
          {alerts.map(a=><option key={a.id} value={a.id}>{new Date(a.createdAt).toLocaleString("fr-FR")}</option>)}
        </select>
      </label>
      <p>Tu enregistres la fin maintenant. La durée commence à l’heure de cet appel.</p>
      <button type="button" style={control} disabled={busy||!selected} onClick={finish}>Confirmer la fin maintenant</button>
      <button type="button" style={control} disabled={busy} onClick={()=>setAlerts(null)}>Annuler</button>
    </div>}
    <p role="status" aria-live="polite">{busy?"Enregistrement / chargement…":message}</p>
  </section>;
}
