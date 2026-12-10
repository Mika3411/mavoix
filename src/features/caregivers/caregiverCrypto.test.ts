import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  getCaregiverAccessProof,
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
