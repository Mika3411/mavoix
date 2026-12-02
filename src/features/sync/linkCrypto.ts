// End-to-end encryption shared by every Ma Voix product (app, Ma Voix Clavier,
// Ma Voix Pédale). Kept to primitives that .NET Framework also has:
// PBKDF2-HMAC-SHA256, AES-256-CBC and HMAC-SHA256 (encrypt-then-MAC).
// The C# copy lives in ClavierVisuel/Lien.cs; keep both identical.

export const LINK_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const LINK_KDF_SALT = "MaVoix-lien-v1";
export const LINK_KDF_ITERATIONS = 100000;
const FORMAT_VERSION = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function normalizeLinkCode(value: string) {
  return String(value || "").toUpperCase().replace(/[\s-]/g, "");
}

export function isLinkCode(value: string) {
  return /^[2-9A-HJ-NP-Z]{10}$/.test(normalizeLinkCode(value));
}

export function createLinkCode() {
  return Array.from(randomBytes(10), (n) => LINK_CODE_ALPHABET[n % 32]).join("");
}

export function formatLinkCode(code: string) {
  const clean = normalizeLinkCode(code);
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

/** Derives the public lookup id (sent to the server) and the private wrap key from a code. */
export async function deriveFromCode(code: string) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(normalizeLinkCode(code)), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(LINK_KDF_SALT), iterations: LINK_KDF_ITERATIONS },
      material,
      512
    )
  );
  return { lookup: toHex(bits.slice(0, 32)), wrapKey: bits.slice(32, 64) };
}

async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

async function subKeys(key: Uint8Array) {
  return { enc: await hmac(key, encoder.encode("enc")), mac: await hmac(key, encoder.encode("mac")) };
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Format: base64( version(1) | iv(16) | AES-256-CBC ciphertext | HMAC-SHA256(version|iv|ciphertext) ) */
export async function seal(key: Uint8Array, text: string) {
  const { enc, mac } = await subKeys(key);
  const iv = randomBytes(16);
  const aes = await crypto.subtle.importKey("raw", enc, "AES-CBC", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aes, encoder.encode(text)));
  const body = concat(new Uint8Array([FORMAT_VERSION]), iv, cipher);
  return toBase64(concat(body, await hmac(mac, body)));
}

export async function open(key: Uint8Array, sealed: string) {
  const bytes = fromBase64(sealed);
  if (bytes.length < 1 + 16 + 16 + 32 || bytes[0] !== FORMAT_VERSION) throw Error("format");
  const { enc, mac } = await subKeys(key);
  const body = bytes.slice(0, bytes.length - 32);
  const tag = bytes.slice(bytes.length - 32);
  const expected = await hmac(mac, body);
  let diff = 0;
  for (let i = 0; i < 32; i += 1) diff |= tag[i] ^ expected[i];
  if (diff !== 0) throw Error("integrity");
  const aes = await crypto.subtle.importKey("raw", enc, "AES-CBC", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: body.slice(1, 17) }, aes, body.slice(17));
  return decoder.decode(plain);
}

export async function sha256Hex(text: string) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))));
}
