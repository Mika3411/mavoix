// End-to-end encryption between the person and their caregivers
// (docs/plan-partie-b-chiffrement-europe.md).
//
// The caregiver link already holds a secret key shared by Ma Voix, Ma Voix
// Aidant, Ma Voix Pédale and Ma Voix Clavier. From it every device derives:
//  - an access proof, sha256(channel + "." + key) in base64url, sent to the
//    server instead of the key. It is the digest the server already computes
//    from a raw key, so old and new apps meet in the same room;
//  - an encryption key, HMAC-SHA256(key, "MaVoix-aidant-v1|" + channel),
//    which never leaves the device.
// Sealed values are "mvc1:" + linkCrypto.seal(...) (AES-256-CBC + HMAC-SHA256),
// the format .NET Framework (Pédale, Clavier) and Android can also produce.

import { open, seal } from "../sync/linkCrypto";

export const SEALED_PREFIX = "mvc1:";
const KEY_LABEL = "MaVoix-aidant-v1|";
const UNREADABLE_TEXT = "Message illisible : il a peut-être été envoyé avec un autre lien aidant.";

const encoder = new TextEncoder();

export type CaregiverKeys = { proof: string; key: Uint8Array };

function toBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function deriveKeys(channel: string, accessKey: string): Promise<CaregiverKeys> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(`${channel}.${accessKey}`))
  );
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(accessKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const key = new Uint8Array(
    await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(KEY_LABEL + channel))
  );
  return { proof: toBase64Url(digest), key };
}

// Synchronous SHA-256 (FIPS 180-4), so the access proof can be put straight
// into an EventSource address. Checked against WebCrypto in the tests.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Sync(data: Uint8Array) {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const length = data.length;
  const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
  padded.set(data);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, (length << 3) >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i]);
  return out;
}

/**
 * Proof to send instead of the raw key, or "" when the link has no key
 * (old links made of a channel only).
 */
export function caregiverAccessProof(channel: string, accessKey?: string) {
  if (!channel || !accessKey) return "";
  return toBase64Url(sha256Sync(encoder.encode(`${channel}.${accessKey}`)));
}

/** Fields to put in a request body to prove access to a caregiver link. */
export function caregiverAccessFields(channel: string, accessKey?: string) {
  const accessProof = caregiverAccessProof(channel, accessKey);
  return accessProof ? { accessProof } : {};
}

/** Adds the access proof to a stream address. */
export function appendCaregiverAccessProof(url: URL, channel: string, accessKey?: string) {
  const proof = caregiverAccessProof(channel, accessKey);
  if (proof) url.searchParams.set("proof", proof);
}

// Step "écrire chiffré": the apps encrypt what they send only once the server
// says every caregiver app can read it (CAREGIVER_SEALED_WRITES on the server).
const SEALED_WRITES_STORAGE_KEY = "mavoix-caregiver-sealed-writes";

export function getCaregiverSealedWrites() {
  try {
    return window.localStorage.getItem(SEALED_WRITES_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remembers the server's answer, from /api/caregiver-crypto or any reply carrying it. */
export function rememberCaregiverSealedWrites(data: unknown) {
  const value = (data as { sealedWrites?: unknown } | null)?.sealedWrites;
  if (typeof value !== "boolean") return;
  try {
    window.localStorage.setItem(SEALED_WRITES_STORAGE_KEY, value ? "1" : "0");
  } catch {}
}

export async function refreshCaregiverCryptoSettings(apiBase: string) {
  try {
    const response = await fetch(`${apiBase}/api/caregiver-crypto`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) rememberCaregiverSealedWrites(await response.json());
  } catch {}
}

/**
 * Text to send to a caregiver: sealed once the server allows it, plain
 * otherwise. Falls back to plain text rather than losing a call.
 */
export async function sealForCaregiver(channel: string, accessKey: string | undefined, text: string) {
  if (!text || !getCaregiverSealedWrites()) return text;
  try {
    const keys = await getCaregiverKeys(channel, accessKey);
    return keys ? await sealCaregiverText(keys, text) : text;
  } catch {
    return text;
  }
}

const keyCache = new Map<string, Promise<CaregiverKeys>>();

/** Keys for one caregiver link, or null when the link has no secret key. */
export function getCaregiverKeys(channel: string, accessKey?: string) {
  if (!channel || !accessKey) return Promise.resolve(null);
  const cacheKey = `${channel}\n${accessKey}`;
  let keys = keyCache.get(cacheKey);
  if (!keys) {
    keys = deriveKeys(channel, accessKey);
    keys.catch(() => keyCache.delete(cacheKey));
    keyCache.set(cacheKey, keys);
  }
  return keys;
}

/**
 * Proof to send instead of the raw key. Resolves to "" when it cannot be
 * computed, so callers keep the raw key and an alarm is never lost.
 */
export async function getCaregiverAccessProof(channel: string, accessKey?: string) {
  try {
    return (await getCaregiverKeys(channel, accessKey))?.proof || "";
  } catch {
    return "";
  }
}

export function isSealedText(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(SEALED_PREFIX);
}

export async function sealCaregiverText(keys: CaregiverKeys, text: string) {
  return SEALED_PREFIX + (await seal(keys.key, text));
}

/** Plain text is returned as is; a sealed value is decrypted, or null if it cannot be. */
export async function openCaregiverText(keys: CaregiverKeys | null, value: string) {
  if (!isSealedText(value)) return value;
  if (!keys) return null;
  try {
    return await open(keys.key, value.slice(SEALED_PREFIX.length));
  } catch {
    return null;
  }
}

type MessageLike = { message: string; senderName: string };

/** Decrypts the readable fields of incoming messages; never throws. */
export async function openCaregiverMessages<T extends MessageLike>(
  channel: string,
  accessKey: string | undefined,
  messages: T[]
): Promise<T[]> {
  if (!messages.some((item) => isSealedText(item?.message) || isSealedText(item?.senderName))) {
    return messages;
  }
  let keys: CaregiverKeys | null = null;
  try {
    keys = await getCaregiverKeys(channel, accessKey);
  } catch {}

  return Promise.all(
    messages.map(async (item) => {
      if (!item) return item;
      const message = await openCaregiverText(keys, item.message);
      const senderName = await openCaregiverText(keys, item.senderName);
      return {
        ...item,
        message: message ?? UNREADABLE_TEXT,
        senderName: senderName ?? "",
      };
    })
  );
}
