import React, { useState } from "react";
import type { StyleMap } from "../../shared/types";
import type { DeviceLinkState } from "./useDeviceLink";

export function DeviceLinkCard({ link, styles }: { link: DeviceLinkState; styles: StyleMap }) {
  const [typed, setTyped] = useState("");
  const [showJoin, setShowJoin] = useState(false);
  return (
    <div style={{ ...styles.infoBox, margin: "0 0 16px", padding: 16 }}>
      <h3 style={{ marginTop: 0 }}>Relier mes appareils</h3>
      <p style={{ marginTop: 0 }}>
        Un seul code pour retrouver ce profil partout : l'autre téléphone ou ordinateur, Ma Voix Clavier (mêmes
        abréviations) et le programmateur de pédales (mêmes auxiliaires). Les données sont chiffrées sur tes
        appareils : le serveur ne peut pas les lire.
      </p>
      {link.linked && (
        <p style={{ fontWeight: 700 }}>Cet appareil est relié au profil « {link.profileName} ».</p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" style={styles.primaryButton} disabled={!link.ready || link.busy} onClick={() => void link.createCode()}>
          Créer un code
        </button>
        <button type="button" style={styles.secondaryButton} disabled={!link.ready || link.busy} onClick={() => setShowJoin((v) => !v)}>
          J'ai un code
        </button>
      </div>
      {link.code && (
        <div style={{ marginTop: 12 }}>
          <label htmlFor="device-link-code">Code à entrer sur l'autre appareil</label>
          <input
            id="device-link-code"
            value={link.code}
            readOnly
            onFocus={(e) => e.target.select()}
            style={{ ...styles.input, display: "block", fontSize: 28, fontWeight: 700, letterSpacing: 3, maxWidth: "100%", marginTop: 8 }}
          />
        </div>
      )}
      {link.notice && <p style={{ fontWeight: 700 }} role="alert">{link.notice}</p>}
      {showJoin && (
        <form
          style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}
          onSubmit={(e) => {
            e.preventDefault();
            void link.join(typed).then((ok) => {
              if (ok) {
                setTyped("");
                setShowJoin(false);
              }
            });
          }}
        >
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <label htmlFor="device-link-join">Code affiché sur l'autre appareil</label>
            <input
              id="device-link-join"
              value={typed}
              onChange={(e) => setTyped(e.target.value.toUpperCase())}
              placeholder="ABCDE-23456"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              style={{ ...styles.input, display: "block", fontSize: 22, letterSpacing: 2, width: "100%", marginTop: 8 }}
            />
          </div>
          <button type="submit" style={styles.primaryButton} disabled={link.busy || typed.replace(/[\s-]/g, "").length < 10}>
            Relier
          </button>
        </form>
      )}
      <p role="status">{link.status}</p>
      {link.linked && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {link.mobileAvailable && (
            <button type="button" style={styles.secondaryButton} disabled={link.busy} onClick={() => void link.linkMobile()}>
              Relier Ma Voix Mobile
            </button>
          )}
          <button type="button" style={styles.secondaryButton} disabled={link.busy} onClick={() => void link.leave()}>
            Délier cet appareil
          </button>
          <button
            type="button"
            style={styles.secondaryButton}
            disabled={link.busy}
            onClick={() => {
              if (window.confirm("Délier tous les appareils et effacer la copie chiffrée du serveur ? Chaque appareil garde ses données.")) {
                void link.forgetEverywhere();
              }
            }}
          >
            Délier tous les appareils
          </button>
        </div>
      )}
    </div>
  );
}
