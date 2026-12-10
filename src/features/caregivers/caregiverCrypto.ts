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
