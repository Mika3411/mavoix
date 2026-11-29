import React from 'react';
import type { StyleMap } from '../../shared/types';
import type { PedalPairingState } from './usePedalPairing';

export function PedalPairingCard({pairing,styles}:{pairing:PedalPairingState;styles:StyleMap}) {
  return <div style={{...styles.infoBox,margin:'16px 0',padding:16}}>
    <h3 style={{marginTop:0}}>Mon programmateur de pédales</h3>
    <p>Un seul code permet au programmateur de retrouver les auxiliaires de ce profil et de suivre leurs modifications.</p>
    <button type="button" style={styles.primaryButton} disabled={!pairing.ready || pairing.busy} onClick={()=>void pairing.createCode()}>Lier mon programmateur</button>
    {pairing.code && <div style={{marginTop:12}}><label htmlFor="pedal-pairing-code">Code de liaison</label><input id="pedal-pairing-code" value={pairing.code} readOnly onFocus={e=>e.target.select()} style={{...styles.input,display:'block',fontSize:26,fontWeight:700,letterSpacing:2,maxWidth:'100%',marginTop:8}} /></div>}
    <p role="status">{pairing.status}</p>
    {pairing.linked && <button type="button" style={styles.secondaryButton} disabled={pairing.busy} onClick={()=>void pairing.revoke()}>Déconnecter les programmateurs</button>}
  </div>;
}
