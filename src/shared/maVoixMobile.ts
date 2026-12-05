// Envoi de SMS et d'appels par le téléphone, via l'appli PC « Ma Voix Mobile » (pont local 127.0.0.1:47917).
// La première fois, Ma Voix Mobile demande « Autoriser Ma Voix ? » ; le jeton reçu est gardé dans ce navigateur.
// Si Ma Voix Mobile n'est pas ouvert sur ce PC, on renvoie false et l'appelant garde l'ancien lien « sms: ».
import { Capacitor } from "@capacitor/core";

const BRIDGE = "http://127.0.0.1:47917";
const TOKEN_KEY = "maVoixMobileJeton";

export type MobileResult = { ok: true } | { ok: false; reason: "absent" | "refuse" | "erreur"; error?: string };

function readToken(): string | null {
  try { return window.localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
function writeToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch { /* stockage indisponible */ }
}

async function bridgeFetch(path: string, init: RequestInit = {}, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const token = readToken();
    const res = await fetch(BRIDGE + path, {
      ...init,
      signal: ctrl.signal,
      // Chrome/Edge : demande d'accès au réseau local pour joindre 127.0.0.1.
      targetAddressSpace: "local",
      headers: { "Content-Type": "application/json", ...(token ? { "X-MaVoix-Jeton": token } : {}), ...(init.headers || {}) },
    } as RequestInit);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Ma Voix Mobile ne sert qu'à Ma Voix sur ordinateur (dans l'app du téléphone, on garde le SMS natif). */
export function canUseMaVoixMobile() {
  return typeof window !== "undefined" && !Capacitor.isNativePlatform();
}

async function authorize(): Promise<boolean> {
  // Laisse le temps de répondre à la question dans Ma Voix Mobile.
  const { status, body } = await bridgeFetch("/autoriser", { method: "POST", body: "{}" }, 120000);
  if (status === 200 && body?.data?.jeton) { writeToken(body.data.jeton); return true; }
  return false;
}

async function callBridge(path: string, payload: object): Promise<MobileResult> {
  if (!canUseMaVoixMobile()) return { ok: false, reason: "absent" };
  try {
    if (!readToken() && !(await authorize())) return { ok: false, reason: "refuse" };
    let r = await bridgeFetch(path, { method: "POST", body: JSON.stringify(payload) }, 20000);
    if (r.status === 401) {
      writeToken(null);
      if (!(await authorize())) return { ok: false, reason: "refuse" };
      r = await bridgeFetch(path, { method: "POST", body: JSON.stringify(payload) }, 20000);
    }
    if (r.status === 200 && r.body?.ok) return { ok: true };
    return { ok: false, reason: "erreur", error: r.body?.error || "Envoi impossible" };
  } catch {
    // Ma Voix Mobile fermé, ou accès au réseau local refusé par le navigateur.
    return { ok: false, reason: "absent" };
  }
}

export function sendSmsWithMaVoixMobile(to: string, body: string) {
  return callBridge("/sms", { to, body });
}

export function callWithMaVoixMobile(number: string) {
  return callBridge("/appel", { number });
}

// ---------- Relier Ma Voix Mobile au profil, sans code à taper ----------
// Ma Voix (ordinateur) déjà relié par « Relier mes appareils » : si Ma Voix Mobile tourne sur ce PC et
// n'est pas relié, Ma Voix crée un code (comme le bouton « Créer un code ») et le lui envoie (POST /lien).
// GET /etat donne maVoix.groupe = SHA-256 de l'identifiant du groupe : on ne crée un code que s'il le faut.

const REFUSED_KEY = "maVoixMobileLienRefuse";

export type MobileLinkStatus =
  | "absent" // Ma Voix Mobile n'est pas ouvert sur ce PC (ou pas de pont)
  | "refuse" // « Autoriser Ma Voix ? » refusé dans Ma Voix Mobile
  | "deja" // déjà relié à ce profil
  | "relie" // vient d'être relié
  | "delie" // la personne a choisi « Délier » dans Ma Voix Mobile : on ne la relie pas toute seule
  | "autre" // relié à un autre profil : on ne change rien tout seul
  | "ancien" // Ma Voix Mobile trop ancien pour dire s'il est relié (avant 0.8.4)
  | "erreur";

export type MobileLinkResult = { status: MobileLinkStatus; profileName?: string; error?: string };

type LinkOptions = {
  /** Identifiant du groupe « Relier mes appareils » de ce navigateur. */
  groupId: string;
  /** Crée un code de liaison (DeviceLink.createCode). */
  createCode: () => Promise<string>;
  /** true pour le bouton : demande l'autorisation même après un refus, relie même si « Délier » ou autre profil. */
  manual?: boolean;
};

function readFlag(key: string) {
  try { return window.localStorage.getItem(key) === "1"; } catch { return false; }
}
function writeFlag(key: string, on: boolean) {
  try {
    if (on) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch { /* stockage indisponible */ }
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Peut-on interroger Ma Voix Mobile sans faire apparaître la question « accès au réseau local » du navigateur ?
 * Oui si Ma Voix Mobile a déjà été utilisé ici (jeton), si l'accès est déjà accordé, ou si le navigateur
 * ne pose pas cette question.
 */
export async function canProbeMaVoixMobileSilently() {
  if (!canUseMaVoixMobile()) return false;
  if (readToken()) return true;
  const permissions = (typeof navigator !== "undefined" && navigator.permissions) || null;
  if (!permissions) return true;
  for (const name of ["local-network-access", "local-network"]) {
    try {
      const state = await permissions.query({ name } as unknown as PermissionDescriptor);
      return state.state === "granted";
    } catch { /* nom inconnu de ce navigateur */ }
  }
  return true;
}

export async function linkMaVoixMobile({ groupId, createCode, manual = false }: LinkOptions): Promise<MobileLinkResult> {
  if (!canUseMaVoixMobile() || !groupId) return { status: "absent" };
  try {
    let etat = await bridgeFetch("/etat", { method: "GET" });
    if (etat.status === 401) {
      writeToken(null);
      if (!manual && readFlag(REFUSED_KEY)) return { status: "refuse" };
      if (!(await authorize())) {
        writeFlag(REFUSED_KEY, true);
        return { status: "refuse" };
      }
      writeFlag(REFUSED_KEY, false);
      etat = await bridgeFetch("/etat", { method: "GET" });
    }
    if (etat.status !== 200 || !etat.body?.ok) return { status: "erreur", error: etat.body?.error || "Ma Voix Mobile ne répond pas" };
    const state = etat.body.data?.maVoix;
    if (!state && !manual) return { status: "ancien" };
    if (state?.relie && state.groupe === (await sha256Hex(groupId))) return { status: "deja" };
    if (!manual && state?.relie) return { status: "autre" };
    if (!manual && state?.delie) return { status: "delie" };

    const code = await createCode();
    const r = await bridgeFetch("/lien", { method: "POST", body: JSON.stringify({ code }) }, 60000);
    if (r.status === 200 && r.body?.ok) return { status: "relie", profileName: r.body.data?.profileName };
    return { status: "erreur", error: r.body?.error || "Liaison impossible" };
  } catch (error) {
    // Ma Voix Mobile fermé, accès au réseau local refusé… ou code impossible à créer.
    if (error instanceof Error && error.name !== "AbortError" && error.name !== "TypeError") return { status: "erreur", error: error.message };
    return { status: "absent" };
  }
}
