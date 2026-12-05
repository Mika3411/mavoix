import { useEffect, useState } from "react";

// How buttons are activated across the whole app:
// - "click": normal click or tap.
// - "dwell": "sans clic" — keep the mouse still over a button for the delay.
export type ActivationMode = "click" | "dwell";

export type ActivationSettings = {
  mode: ActivationMode;
  delayMs: number;
};

export const ACTIVATION_DELAY_MIN_MS = 300;
export const ACTIVATION_DELAY_MAX_MS = 5000;
export const ACTIVATION_DELAY_STEP_MS = 100;
export const DEFAULT_ACTIVATION_SETTINGS: ActivationSettings = { mode: "click", delayMs: 1000 };

const STORAGE_KEY = "maVoixActivationSettings";
const CHANGE_EVENT = "mavoix:activation-settings";

const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="button"]',
  'input[type="submit"]',
].join(",");
const TEXT_FIELD_SELECTOR =
  'textarea, select, input:not([type]), input[type="text"], input[type="search"], input[type="tel"], input[type="email"], input[type="number"], input[type="password"], input[type="url"]';

export function clampActivationDelay(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_ACTIVATION_SETTINGS.delayMs;
  const stepped = Math.round(number / ACTIVATION_DELAY_STEP_MS) * ACTIVATION_DELAY_STEP_MS;
  return Math.min(ACTIVATION_DELAY_MAX_MS, Math.max(ACTIVATION_DELAY_MIN_MS, stepped));
}

export function normalizeActivationSettings(value: unknown): ActivationSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<ActivationSettings>;
  const mode: ActivationMode = raw.mode === "dwell" ? "dwell" : "click";
  return { mode, delayMs: clampActivationDelay(raw.delayMs ?? DEFAULT_ACTIVATION_SETTINGS.delayMs) };
}

export function readActivationSettings(): ActivationSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeActivationSettings(JSON.parse(raw)) : DEFAULT_ACTIVATION_SETTINGS;
  } catch {
    return DEFAULT_ACTIVATION_SETTINGS;
  }
}

let currentSettings: ActivationSettings | null = null;

export function saveActivationSettings(next: ActivationSettings) {
  const normalized = normalizeActivationSettings(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage full or blocked: the setting still applies for this session.
  }
  currentSettings = normalized;
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: normalized }));
}

export function getActivationSettings(): ActivationSettings {
  if (!currentSettings) currentSettings = readActivationSettings();
  return currentSettings;
}

export function useActivationSettings(): [ActivationSettings, (next: ActivationSettings) => void] {
  const [settings, setSettings] = useState(getActivationSettings);

  useEffect(() => {
    const update = () => setSettings(getActivationSettings());
    window.addEventListener(CHANGE_EVENT, update);
    return () => window.removeEventListener(CHANGE_EVENT, update);
  }, []);

  return [settings, saveActivationSettings];
}

function isDisabled(element: Element) {
  return (
    element.matches(":disabled") ||
    element.getAttribute("aria-disabled") === "true" ||
    Boolean(element.closest('[data-activation="native"]'))
  );
}

function findDwellTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const element = target.closest(`${INTERACTIVE_SELECTOR},${TEXT_FIELD_SELECTOR}`);
  return element instanceof HTMLElement && !isDisabled(element) ? element : null;
}

function createIndicator() {
  const frame = document.createElement("div");
  frame.setAttribute("aria-hidden", "true");
  frame.dataset.activationIndicator = "true";
  Object.assign(frame.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483647",
    border: "3px solid #38bdf8",
    borderRadius: "14px",
    boxShadow: "0 0 0 3px rgba(56,189,248,0.25)",
    boxSizing: "border-box",
    overflow: "hidden",
    display: "none",
  } as Partial<CSSStyleDeclaration>);
  const bar = document.createElement("div");
  Object.assign(bar.style, {
    position: "absolute",
    left: "0",
    bottom: "0",
    height: "6px",
    width: "0%",
    background: "#38bdf8",
  } as Partial<CSSStyleDeclaration>);
  frame.appendChild(bar);
  document.body.appendChild(frame);
  return { frame, bar };
}

// Installs the global "sans clic" listeners once; returns a cleanup function.
export function installActivationController() {
  const indicator = createIndicator();
  let timer: number | null = null;
  let activeTarget: HTMLElement | null = null;
  // An element just activated must be left before it can fire again.
  let spentTarget: HTMLElement | null = null;

  function showIndicator(target: HTMLElement, delayMs: number) {
    const rect = target.getBoundingClientRect();
    Object.assign(indicator.frame.style, {
      display: "block",
      left: `${rect.left - 3}px`,
      top: `${rect.top - 3}px`,
      width: `${rect.width + 6}px`,
      height: `${rect.height + 6}px`,
    });
    indicator.bar.style.transition = "none";
    indicator.bar.style.width = "0%";
    void indicator.bar.offsetWidth;
    indicator.bar.style.transition = `width ${delayMs}ms linear`;
    indicator.bar.style.width = "100%";
  }

  function cancel() {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    activeTarget = null;
    indicator.frame.style.display = "none";
  }

  function activate(target: HTMLElement) {
    if (!target.isConnected || isDisabled(target)) return;
    if (target.matches(TEXT_FIELD_SELECTOR)) target.focus();
    else target.click();
  }

  function handlePointerMove(event: PointerEvent) {
    const settings = getActivationSettings();
    if (settings.mode !== "dwell" || event.pointerType === "touch") return;

    const target = findDwellTarget(event.target);
    if (target !== spentTarget) spentTarget = null;
    if (target === activeTarget) return;
    cancel();
    if (!target || target === spentTarget) return;

    activeTarget = target;
    showIndicator(target, settings.delayMs);
    timer = window.setTimeout(() => {
      timer = null;
      indicator.frame.style.display = "none";
      activeTarget = null;
      spentTarget = target;
      activate(target);
    }, settings.delayMs);
  }

  function handlePointerDown(event: PointerEvent) {
    if (getActivationSettings().mode !== "dwell") return;
    // A real click already activates: do not fire the dwell a second time.
    cancel();
    spentTarget = findDwellTarget(event.target);
  }

  function handleSettingsChange() {
    cancel();
    spentTarget = null;
  }

  const options = { capture: true } as const;
  document.addEventListener("pointermove", handlePointerMove, options);
  document.addEventListener("pointerdown", handlePointerDown, options);
  window.addEventListener("scroll", cancel, options);
  window.addEventListener("blur", cancel);
  window.addEventListener(CHANGE_EVENT, handleSettingsChange);

  return () => {
    cancel();
    document.removeEventListener("pointermove", handlePointerMove, options);
    document.removeEventListener("pointerdown", handlePointerDown, options);
    window.removeEventListener("scroll", cancel, options);
    window.removeEventListener("blur", cancel);
    window.removeEventListener(CHANGE_EVENT, handleSettingsChange);
    indicator.frame.remove();
  };
}
