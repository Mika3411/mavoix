import React from "react";
import type { CSSProperties } from "react";
import type { StyleMap } from "../../shared/types";
import {
  ACTIVATION_DELAY_MAX_MS,
  ACTIVATION_DELAY_MIN_MS,
  ACTIVATION_DELAY_STEP_MS,
  clampActivationDelay,
  useActivationSettings,
  type ActivationMode,
} from "./activationMode";

const MODE_OPTIONS: { mode: ActivationMode; label: string; help: string }[] = [
  { mode: "click", label: "🖱️ Clic normal", help: "Un clic ou un appui active le bouton." },
  {
    mode: "dwell",
    label: "👁️ Sans clic",
    help: "Survolez un bouton avec la souris : il s'active tout seul après le temps de survol.",
  },
];

function formatSeconds(delayMs: number) {
  return `${(delayMs / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
}

export default function ActivationSettingsCard({
  styles,
  cardStyle,
}: {
  styles: StyleMap;
  cardStyle: CSSProperties;
}) {
  const [settings, saveSettings] = useActivationSettings();
  const current = MODE_OPTIONS.find((option) => option.mode === settings.mode) || MODE_OPTIONS[0];

  function changeDelay(delayMs: number) {
    saveSettings({ ...settings, delayMs: clampActivationDelay(delayMs) });
  }

  return (
    <div style={cardStyle}>
      <h2 style={styles.sectionTitle}>Activation des boutons</h2>
      <p style={{ ...styles.text, marginTop: 0 }}>
        S'applique à toute l'application, pour tous les profils.
      </p>

      <div
        role="radiogroup"
        aria-label="Mode d'activation des boutons"
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}
      >
        {MODE_OPTIONS.map((option) => (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={settings.mode === option.mode}
            onClick={() => saveSettings({ ...settings, mode: option.mode })}
            style={{
              ...(settings.mode === option.mode ? styles.primaryButton : styles.secondaryButton),
              minHeight: 56,
              borderRadius: 16,
              fontSize: 16,
              whiteSpace: "normal",
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p style={{ ...styles.text, fontSize: 15 }}>{current.help}</p>

      <div style={{ ...styles.formGroup, opacity: settings.mode === "click" ? 0.55 : 1 }}>
        <label htmlFor="activation-delay" style={styles.label}>
          Temps de survol :{" "}
          {formatSeconds(settings.delayMs)}
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "56px minmax(0, 1fr) 56px", gap: 10, alignItems: "center" }}>
          <button
            type="button"
            aria-label="Diminuer le temps"
            style={{ ...styles.secondaryButton, minHeight: 52, fontSize: 24, padding: 0 }}
            disabled={settings.delayMs <= ACTIVATION_DELAY_MIN_MS}
            onClick={() => changeDelay(settings.delayMs - ACTIVATION_DELAY_STEP_MS)}
          >
            −
          </button>
          <input
            id="activation-delay"
            type="range"
            min={ACTIVATION_DELAY_MIN_MS}
            max={ACTIVATION_DELAY_MAX_MS}
            step={ACTIVATION_DELAY_STEP_MS}
            value={settings.delayMs}
            onChange={(event) => changeDelay(Number(event.target.value))}
            style={{ width: "100%" }}
          />
          <button
            type="button"
            aria-label="Augmenter le temps"
            style={{ ...styles.secondaryButton, minHeight: 52, fontSize: 24, padding: 0 }}
            disabled={settings.delayMs >= ACTIVATION_DELAY_MAX_MS}
            onClick={() => changeDelay(settings.delayMs + ACTIVATION_DELAY_STEP_MS)}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
