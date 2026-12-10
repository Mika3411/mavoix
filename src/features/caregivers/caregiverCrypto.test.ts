import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendCaregiverAccessProof,
  caregiverAccessFields,
  caregiverAccessProof,
  getCaregiverAccessProof,
  getCaregiverSealedWrites,
  rememberCaregiverSealedWrites,
  sealForCaregiver,
  sha256Sync,
  getCaregiverKeys,
  isSealedText,
  openCaregiverMessages,
  openCaregiverText,
  sealCaregiverText,
} from "./caregiverCrypto";

// Fixed vector built with plain Node crypto, independently of this module.
// Ma Voix Aidant (Java), Ma Voix Pédale and Ma Voix Clavier (C#) must decrypt
// it too: keep it identical in their tests.
const VECTOR = {
  channel: "vecteurCanal_0001",
  accessKey: "VecteurCleAidant_abcdefghij012345",
  proof: "SGJgbgxDpNnvhuPw2pjhmbDCMGE-akEbA8znZmFO_YA",
  keyHex: "49c74f0a46218b51525c84bc38db93cb7e6929fda9cabb78eaafc056fc94c8c8",
  text: "J'ai soif, peux-tu venir ? Merci 🙏",
  sealed:
    "mvc1:AQABAgMEBQYHCAkKCwwNDg9HS23YkHItMH37qKA5N9uZH9yiYUSFGpilYqirhbryDR1CxH2UnTHMvuu1RoJCdyA7Yec4GXr3aPSA1V7kJLViySnzEdcNojhiaw+FRak2OA==",
};

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

describe("caregiver end-to-end encryption", () => {
  it("derives the access proof the server computes from a raw key", async () => {
    const proof = await getCaregiverAccessProof(VECTOR.channel, VECTOR.accessKey);
    const serverDigest = createHash("sha256")
      .update(`${VECTOR.channel}.${VECTOR.accessKey}`)
      .digest("base64url");

    expect(proof).toBe(VECTOR.proof);
    expect(proof).toBe(serverDigest);
  });

  it("derives the fixed encryption key", async () => {
    const keys = await getCaregiverKeys(VECTOR.channel, VECTOR.accessKey);
    expect(toHex(keys!.key)).toBe(VECTOR.keyHex);
  });

  it("decrypts the fixed cross-language vector", async () => {
    const keys = await getCaregiverKeys(VECTOR.channel, VECTOR.accessKey);
    expect(await openCaregiverText(keys, VECTOR.sealed)).toBe(VECTOR.text);
  });

  it("seals and opens a message", async () => {
    const keys = await getCaregiverKeys("canal_aller_retour", "CleAllerRetour_0123456789ab");
    const sealed = await sealCaregiverText(keys!, "Bonjour, j'arrive.");

    expect(isSealedText(sealed)).toBe(true);
    expect(sealed).not.toContain("Bonjour");
    expect(await openCaregiverText(keys, sealed)).toBe("Bonjour, j'arrive.");
  });

  it("refuses a message sealed with another link", async () => {
    const other = await getCaregiverKeys(VECTOR.channel, "UneAutreCle_0123456789abcdef");
    expect(await openCaregiverText(other, VECTOR.sealed)).toBeNull();
  });

  it("refuses a tampered message", async () => {
    const keys = await getCaregiverKeys(VECTOR.channel, VECTOR.accessKey);
    const tampered = VECTOR.sealed.replace("AQAB", "AQAC");
    expect(await openCaregiverText(keys, tampered)).toBeNull();
  });

  it("passes plain text through untouched", async () => {
    expect(await openCaregiverText(null, "J'ai besoin de mon aidant.")).toBe(
      "J'ai besoin de mon aidant."
    );
  });

  it("has no proof and no key without a secret key", async () => {
    expect(await getCaregiverAccessProof("canal_sans_cle", "")).toBe("");
    expect(await getCaregiverKeys("canal_sans_cle")).toBeNull();
  });

  it("decrypts incoming messages and marks the unreadable ones", async () => {
    const messages = [
      { id: "1", message: VECTOR.sealed, senderName: VECTOR.sealed },
      { id: "2", message: "En clair", senderName: "Paul" },
      { id: "3", message: "mvc1:AAAA", senderName: "" },
    ];
    const opened = await openCaregiverMessages(VECTOR.channel, VECTOR.accessKey, messages);

    expect(opened[0]).toMatchObject({ id: "1", message: VECTOR.text, senderName: VECTOR.text });
    expect(opened[1]).toEqual(messages[1]);
    expect(opened[2].message).toMatch(/^Message illisible/);
  });

  it("returns the same array when nothing is sealed", async () => {
    const messages = [{ id: "1", message: "En clair", senderName: "Paul" }];
    expect(await openCaregiverMessages("c", "k", messages)).toBe(messages);
  });
});

describe("caregiver writes (step « écrire chiffré »)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
  }

  it("computes SHA-256 like Node for every padding length", () => {
    for (let length = 0; length < 200; length++) {
      const data = new Uint8Array(length).map((_, i) => (i * 31 + length) & 255);
      expect(Buffer.from(sha256Sync(data)).toString("hex")).toBe(
        createHash("sha256").update(data).digest("hex")
      );
    }
  });

  it("sends the proof, never the key", () => {
    expect(caregiverAccessProof(VECTOR.channel, VECTOR.accessKey)).toBe(VECTOR.proof);
    const fields = caregiverAccessFields(VECTOR.channel, VECTOR.accessKey);
    expect(fields).toEqual({ accessProof: VECTOR.proof });
    expect(JSON.stringify(fields)).not.toContain(VECTOR.accessKey);

    const url = new URL("https://exemple.test/api/caregiver-messages/stream");
    appendCaregiverAccessProof(url, VECTOR.channel, VECTOR.accessKey);
    expect(url.searchParams.get("proof")).toBe(VECTOR.proof);
    expect(url.href).not.toContain(VECTOR.accessKey);
  });

  it("sends nothing for an old link without a key", () => {
    expect(caregiverAccessFields(VECTOR.channel, "")).toEqual({});
  });

  it("writes plain text until the server turns encryption on", async () => {
    stubStorage();
    expect(getCaregiverSealedWrites()).toBe(false);
    expect(await sealForCaregiver(VECTOR.channel, VECTOR.accessKey, VECTOR.text)).toBe(VECTOR.text);

    rememberCaregiverSealedWrites({ success: true, sealedWrites: true });
    expect(getCaregiverSealedWrites()).toBe(true);
    const sealed = await sealForCaregiver(VECTOR.channel, VECTOR.accessKey, VECTOR.text);
    expect(isSealedText(sealed)).toBe(true);
    const keys = await getCaregiverKeys(VECTOR.channel, VECTOR.accessKey);
    expect(await openCaregiverText(keys, sealed)).toBe(VECTOR.text);

    rememberCaregiverSealedWrites({ success: true });
    expect(getCaregiverSealedWrites()).toBe(true);
    rememberCaregiverSealedWrites({ sealedWrites: false });
    expect(getCaregiverSealedWrites()).toBe(false);
  });

  it("keeps plain text when the link has no key, so the call still goes", async () => {
    stubStorage();
    rememberCaregiverSealedWrites({ sealedWrites: true });
    expect(await sealForCaregiver(VECTOR.channel, "", "J'ai besoin de mon aidant.")).toBe(
      "J'ai besoin de mon aidant."
    );
  });
});
