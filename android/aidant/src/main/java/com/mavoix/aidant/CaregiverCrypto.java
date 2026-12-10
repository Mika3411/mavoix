package com.mavoix.aidant;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

import org.json.JSONObject;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * End-to-end encryption between the person and their caregivers.
 * Java copy of src/features/caregivers/caregiverCrypto.ts (Ma Voix) and of the
 * sealing format of src/features/sync/linkCrypto.ts / ClavierVisuel/Lien.cs:
 * keep all of them identical. See docs/plan-partie-b-chiffrement-europe.md.
 *
 * Sealed value: "mvc1:" + base64( version(1) | iv(16) | AES-256-CBC | HMAC-SHA256(version|iv|cipher) ),
 * with enc = HMAC(key, "enc"), mac = HMAC(key, "mac"),
 * key = HMAC-SHA256(accessKey, "MaVoix-aidant-v1|" + channel).
 */
final class CaregiverCrypto {
  static final String SEALED_PREFIX = "mvc1:";
  static final String UNREADABLE_TEXT =
      "Message illisible : il a peut-être été envoyé avec un autre lien aidant.";

  private static final String KEY_LABEL = "MaVoix-aidant-v1|";
  private static final int FORMAT_VERSION = 1;
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final char[] BASE64 =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

  private CaregiverCrypto() {}

  static boolean isSealed(String value) {
    return value != null && value.startsWith(SEALED_PREFIX);
  }

  /** sha256(channel + "." + accessKey) in base64url without padding: what the server expects. */
  static String accessProof(String channel, String accessKey) throws Exception {
    byte[] digest = MessageDigest.getInstance("SHA-256")
        .digest((channel + "." + accessKey).getBytes(StandardCharsets.UTF_8));
    return encodeBase64(digest).replace('+', '-').replace('/', '_').replaceAll("=+$", "");
  }

  static byte[] deriveKey(String channel, String accessKey) throws Exception {
    return hmac(accessKey.getBytes(StandardCharsets.UTF_8),
        (KEY_LABEL + channel).getBytes(StandardCharsets.UTF_8));
  }

  static String seal(byte[] key, String text) throws Exception {
    byte[] iv = new byte[16];
    RANDOM.nextBytes(iv);
    return seal(key, text, iv);
  }

  static String seal(byte[] key, String text, byte[] iv) throws Exception {
    Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
    cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(hmac(key, ascii("enc")), "AES"),
        new IvParameterSpec(iv));
    byte[] encrypted = cipher.doFinal(text.getBytes(StandardCharsets.UTF_8));
    byte[] body = new byte[1 + iv.length + encrypted.length];
    body[0] = (byte) FORMAT_VERSION;
    System.arraycopy(iv, 0, body, 1, iv.length);
    System.arraycopy(encrypted, 0, body, 1 + iv.length, encrypted.length);
    byte[] tag = hmac(hmac(key, ascii("mac")), body);
    byte[] out = Arrays.copyOf(body, body.length + tag.length);
    System.arraycopy(tag, 0, out, body.length, tag.length);
    return SEALED_PREFIX + encodeBase64(out);
  }

  /** Decrypts a sealed value; returns null if it is damaged or sealed with another key. */
  static String open(byte[] key, String sealed) {
    try {
      if (!isSealed(sealed)) return null;
      byte[] bytes = decodeBase64(sealed.substring(SEALED_PREFIX.length()));
      if (bytes == null || bytes.length < 1 + 16 + 16 + 32 || bytes[0] != FORMAT_VERSION) {
        return null;
      }
      byte[] body = Arrays.copyOfRange(bytes, 0, bytes.length - 32);
      byte[] tag = Arrays.copyOfRange(bytes, bytes.length - 32, bytes.length);
      if (!MessageDigest.isEqual(tag, hmac(hmac(key, ascii("mac")), body))) return null;
      Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
      cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(hmac(key, ascii("enc")), "AES"),
          new IvParameterSpec(Arrays.copyOfRange(body, 1, 17)));
      return new String(cipher.doFinal(body, 17, body.length - 17), StandardCharsets.UTF_8);
    } catch (Exception ignored) {
      return null;
    }
  }

  /** The proof for a link, or "" for an old link without a key; never throws. */
  static String accessProofOrEmpty(String channel, String accessKey) {
    if (channel == null || channel.isEmpty() || accessKey == null || accessKey.isEmpty()) return "";
    try {
      return accessProof(channel, accessKey);
    } catch (Exception ignored) {
      return "";
    }
  }

  /** JSON field proving access, with its trailing comma, or "" without a key. */
  static String accessProofJsonField(String channel, String accessKey) {
    String proof = accessProofOrEmpty(channel, accessKey);
    return proof.isEmpty() ? "" : "\"accessProof\":\"" + proof + "\",";
  }

  /** Query parameter proving access, or "" without a key. */
  static String accessProofQuery(String channel, String accessKey) {
    String proof = accessProofOrEmpty(channel, accessKey);
    return proof.isEmpty() ? "" : "&proof=" + proof;
  }

  // Step "écrire chiffré": the app encrypts what it sends only once the server
  // says every caregiver app can read it (CAREGIVER_SEALED_WRITES on the server).
  static final String PREF_SEALED_WRITES = "caregiverSealedWrites";

  /** The server's answer in a reply, or null when the reply does not say. */
  static Boolean sealedWritesFrom(JSONObject response) {
    if (response == null) return null;
    Object value = response.opt("sealedWrites");
    return value instanceof Boolean ? (Boolean) value : null;
  }

  /** Sealed text when allowed, plain text otherwise: a call is never lost. */
  static String sealForLink(boolean sealedWrites, String channel, String accessKey, String text) {
    if (!sealedWrites || text == null || text.isEmpty()
        || channel == null || channel.isEmpty() || accessKey == null || accessKey.isEmpty()) {
      return text == null ? "" : text;
    }
    try {
      return seal(deriveKey(channel, accessKey), text);
    } catch (Exception ignored) {
      return text;
    }
  }

  /**
   * Plain text is returned unchanged. A sealed value is decrypted with the
   * link's key, or replaced by a readable notice: this never throws.
   */
  static String openForLink(String channel, String accessKey, String value) {
    if (!isSealed(value)) return value == null ? "" : value;
    if (channel == null || channel.isEmpty() || accessKey == null || accessKey.isEmpty()) {
      return UNREADABLE_TEXT;
    }
    try {
      String opened = open(deriveKey(channel, accessKey), value);
      return opened == null ? UNREADABLE_TEXT : opened;
    } catch (Exception ignored) {
      return UNREADABLE_TEXT;
    }
  }

  private static byte[] hmac(byte[] key, byte[] data) throws Exception {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(key, "HmacSHA256"));
    return mac.doFinal(data);
  }

  private static byte[] ascii(String value) {
    return value.getBytes(StandardCharsets.US_ASCII);
  }

  // java.util.Base64 needs Android 8 (API 26); the app supports Android 7 (API 24).
  static String encodeBase64(byte[] data) {
    StringBuilder out = new StringBuilder((data.length + 2) / 3 * 4);
    for (int i = 0; i < data.length; i += 3) {
      int b0 = data[i] & 0xff;
      int b1 = i + 1 < data.length ? data[i + 1] & 0xff : 0;
      int b2 = i + 2 < data.length ? data[i + 2] & 0xff : 0;
      out.append(BASE64[b0 >> 2]);
      out.append(BASE64[((b0 & 3) << 4) | (b1 >> 4)]);
      out.append(i + 1 < data.length ? BASE64[((b1 & 15) << 2) | (b2 >> 6)] : '=');
      out.append(i + 2 < data.length ? BASE64[b2 & 63] : '=');
    }
    return out.toString();
  }

  static byte[] decodeBase64(String value) {
    String clean = value.trim();
    if (clean.length() % 4 != 0) return null;
    int padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    byte[] out = new byte[clean.length() / 4 * 3 - padding];
    int o = 0;
    for (int i = 0; i < clean.length(); i += 4) {
      int[] n = new int[4];
      for (int j = 0; j < 4; j += 1) {
        char c = clean.charAt(i + j);
        if (c == '=' && i + j >= clean.length() - padding) {
          n[j] = 0;
        } else {
          n[j] = indexOf(c);
          if (n[j] < 0) return null;
        }
      }
      int triple = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3];
      if (o < out.length) out[o++] = (byte) (triple >> 16);
      if (o < out.length) out[o++] = (byte) (triple >> 8);
      if (o < out.length) out[o++] = (byte) triple;
    }
    return out;
  }

  private static int indexOf(char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
  }
}
