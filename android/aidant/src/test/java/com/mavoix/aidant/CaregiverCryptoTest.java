package com.mavoix.aidant;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class CaregiverCryptoTest {
  // Same fixed vector as src/features/caregivers/caregiverCrypto.test.ts (Ma Voix),
  // built with plain Node crypto. Ma Voix Pédale and Ma Voix Clavier must read it too.
  private static final String CHANNEL = "vecteurCanal_0001";
  private static final String ACCESS_KEY = "VecteurCleAidant_abcdefghij012345";
  private static final String PROOF = "SGJgbgxDpNnvhuPw2pjhmbDCMGE-akEbA8znZmFO_YA";
  private static final String KEY_HEX =
      "49c74f0a46218b51525c84bc38db93cb7e6929fda9cabb78eaafc056fc94c8c8";
  private static final String TEXT = "J'ai soif, peux-tu venir ? Merci 🙏";
  private static final String SEALED =
      "mvc1:AQABAgMEBQYHCAkKCwwNDg9HS23YkHItMH37qKA5N9uZH9yiYUSFGpilYqirhbryDR1CxH2UnTHMvuu1RoJCdyA7Yec4GXr3aPSA1V7kJLViySnzEdcNojhiaw+FRak2OA==";

  private static String hex(byte[] bytes) {
    StringBuilder out = new StringBuilder();
    for (byte b : bytes) out.append(String.format("%02x", b & 0xff));
    return out.toString();
  }

  @Test
  public void derivesTheServerAccessProof() throws Exception {
    assertEquals(PROOF, CaregiverCrypto.accessProof(CHANNEL, ACCESS_KEY));
  }

  @Test
  public void derivesTheFixedKey() throws Exception {
    assertEquals(KEY_HEX, hex(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY)));
  }

  @Test
  public void opensTheCrossLanguageVector() throws Exception {
    assertEquals(TEXT, CaregiverCrypto.open(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY), SEALED));
  }

  @Test
  public void sealsExactlyLikeTheReference() throws Exception {
    byte[] iv = new byte[16];
    for (int i = 0; i < 16; i += 1) iv[i] = (byte) i;
    assertEquals(SEALED, CaregiverCrypto.seal(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY), TEXT, iv));
  }

  @Test
  public void sealsAndOpensWithARandomIv() throws Exception {
    byte[] key = CaregiverCrypto.deriveKey("canal_aller_retour", "CleAllerRetour_0123456789ab");
    String sealed = CaregiverCrypto.seal(key, "Bonjour, j'arrive.");
    assertTrue(CaregiverCrypto.isSealed(sealed));
    assertFalse(sealed.contains("Bonjour"));
    assertEquals("Bonjour, j'arrive.", CaregiverCrypto.open(key, sealed));
  }

  @Test
  public void refusesAnotherKeyAndTampering() throws Exception {
    assertNull(CaregiverCrypto.open(CaregiverCrypto.deriveKey(CHANNEL, "UneAutreCle_0123456789abcdef"), SEALED));
    assertNull(CaregiverCrypto.open(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY), SEALED.replace("AQAB", "AQAC")));
    assertNull(CaregiverCrypto.open(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY), "mvc1:pas du base64 !"));
  }

  @Test
  public void openForLinkNeverFails() {
    assertEquals("En clair", CaregiverCrypto.openForLink(CHANNEL, ACCESS_KEY, "En clair"));
    assertEquals(TEXT, CaregiverCrypto.openForLink(CHANNEL, ACCESS_KEY, SEALED));
    assertEquals(CaregiverCrypto.UNREADABLE_TEXT, CaregiverCrypto.openForLink(CHANNEL, "", SEALED));
    assertEquals(CaregiverCrypto.UNREADABLE_TEXT, CaregiverCrypto.openForLink(CHANNEL, ACCESS_KEY, "mvc1:AAAA"));
    assertEquals("", CaregiverCrypto.openForLink(CHANNEL, ACCESS_KEY, null));
  }

  @Test
  public void base64RoundTripsEveryLength() {
    for (int length = 0; length < 40; length += 1) {
      byte[] data = new byte[length];
      for (int i = 0; i < length; i += 1) data[i] = (byte) (i * 37 + 11);
      assertEquals(hex(data), hex(CaregiverCrypto.decodeBase64(CaregiverCrypto.encodeBase64(data))));
    }
  }

  @Test
  public void messagesFromTheServerAreDecrypted() throws Exception {
    PatientLinkStore.Link link =
        new PatientLinkStore.Link("id1", "Mika", "https://example.org", CHANNEL, ACCESS_KEY);
    JSONObject object = new JSONObject()
        .put("id", "m1")
        .put("senderRole", "user")
        .put("message", SEALED)
        .put("createdAt", "2026-12-10T10:00:00.000Z");

    assertEquals(TEXT, MessageItem.fromJson(object, link).message);

    object.put("message", "En clair");
    assertEquals("En clair", MessageItem.fromJson(object, link).message);

    object.put("message", SEALED);
    assertEquals(CaregiverCrypto.UNREADABLE_TEXT, MessageItem.fromJson(object, null).message);
  }

  // Step "écrire chiffré".

  @Test
  public void sendsTheProofNeverTheKey() {
    assertEquals("&proof=" + PROOF, CaregiverCrypto.accessProofQuery(CHANNEL, ACCESS_KEY));
    assertEquals("\"accessProof\":\"" + PROOF + "\",",
        CaregiverCrypto.accessProofJsonField(CHANNEL, ACCESS_KEY));
    assertFalse(CaregiverCrypto.accessProofQuery(CHANNEL, ACCESS_KEY).contains(ACCESS_KEY));
  }

  @Test
  public void sendsNothingForAnOldLinkWithoutKey() {
    assertEquals("", CaregiverCrypto.accessProofQuery(CHANNEL, ""));
    assertEquals("", CaregiverCrypto.accessProofJsonField(CHANNEL, null));
  }

  @Test
  public void readsTheServerSwitch() throws Exception {
    assertEquals(Boolean.TRUE, CaregiverCrypto.sealedWritesFrom(new JSONObject("{\"sealedWrites\":true}")));
    assertEquals(Boolean.FALSE, CaregiverCrypto.sealedWritesFrom(new JSONObject("{\"sealedWrites\":false}")));
    assertNull(CaregiverCrypto.sealedWritesFrom(new JSONObject("{\"success\":true}")));
    assertNull(CaregiverCrypto.sealedWritesFrom(null));
  }

  @Test
  public void writesPlainTextUntilTheServerSaysSo() throws Exception {
    assertEquals(TEXT, CaregiverCrypto.sealForLink(false, CHANNEL, ACCESS_KEY, TEXT));

    String sealed = CaregiverCrypto.sealForLink(true, CHANNEL, ACCESS_KEY, TEXT);
    assertTrue(CaregiverCrypto.isSealed(sealed));
    assertEquals(TEXT, CaregiverCrypto.open(CaregiverCrypto.deriveKey(CHANNEL, ACCESS_KEY), sealed));
  }

  @Test
  public void keepsPlainTextWithoutKeySoTheCallStillGoes() {
    assertEquals("J'ai besoin de mon aidant.",
        CaregiverCrypto.sealForLink(true, CHANNEL, "", "J'ai besoin de mon aidant."));
    assertEquals("", CaregiverCrypto.sealForLink(true, CHANNEL, ACCESS_KEY, null));
  }
}
