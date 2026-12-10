import CommonCrypto
import CryptoKit
import Foundation

/// End-to-end encryption between Ma Voix and its caregiver apps.
/// Same format as Ma Voix (TypeScript), the Android Aidant app (Java) and
/// Ma Voix Pédale / Clavier (C#): keep all of them identical.
///
/// - proof = base64url(sha256(channel + "." + accessKey)), sent instead of the key.
/// - key = HMAC-SHA256(accessKey, "MaVoix-aidant-v1|" + channel).
/// - sealed value = "mvc1:" + base64( 1 | iv(16) | AES-256-CBC | HMAC-SHA256(1|iv|cipher) ),
///   with enc = HMAC(key, "enc") and mac = HMAC(key, "mac").
enum CaregiverCrypto {
    static let sealedPrefix = "mvc1:"
    static let unreadableText = "Message illisible : il a peut-être été envoyé avec un autre lien aidant."
    private static let keyLabel = "MaVoix-aidant-v1|"
    private static let formatVersion: UInt8 = 1

    static func isSealed(_ value: String?) -> Bool {
        guard let value else { return false }
        return value.hasPrefix(sealedPrefix)
    }

    static func accessProof(channel: String, accessKey: String) -> String {
        let digest = SHA256.hash(data: Data((channel + "." + accessKey).utf8))
        return Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// The proof for a link, or nil for an old link without a key.
    static func accessProofOrNil(channel: String, accessKey: String) -> String? {
        guard !channel.isEmpty, !accessKey.isEmpty else { return nil }
        return accessProof(channel: channel, accessKey: accessKey)
    }

    static func deriveKey(channel: String, accessKey: String) -> Data {
        hmac(key: Data(accessKey.utf8), data: Data((keyLabel + channel).utf8))
    }

    static func seal(key: Data, text: String, iv fixedIv: Data? = nil) -> String? {
        let iv: Data
        if let fixedIv {
            guard fixedIv.count == 16 else { return nil }
            iv = fixedIv
        } else {
            var bytes = [UInt8](repeating: 0, count: 16)
            guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
            iv = Data(bytes)
        }
        guard let cipher = aesCBC(encrypt: true, key: hmac(key: key, data: Data("enc".utf8)), iv: iv, input: Data(text.utf8)) else {
            return nil
        }
        var body = Data([formatVersion])
        body.append(iv)
        body.append(cipher)
        let tag = hmac(key: hmac(key: key, data: Data("mac".utf8)), data: body)
        return sealedPrefix + (body + tag).base64EncodedString()
    }

    static func open(key: Data, sealed: String) -> String? {
        guard isSealed(sealed),
              let bytes = Data(base64Encoded: String(sealed.dropFirst(sealedPrefix.count))),
              bytes.count >= 1 + 16 + 16 + 32,
              bytes.first == formatVersion else { return nil }
        let body = bytes.prefix(bytes.count - 32)
        let tag = bytes.suffix(32)
        let expected = hmac(key: hmac(key: key, data: Data("mac".utf8)), data: Data(body))
        guard constantTimeEqual(Data(tag), expected) else { return nil }
        let iv = Data(body.dropFirst(1).prefix(16))
        let cipher = Data(body.dropFirst(17))
        guard let plain = aesCBC(encrypt: false, key: hmac(key: key, data: Data("enc".utf8)), iv: iv, input: cipher) else {
            return nil
        }
        return String(data: plain, encoding: .utf8)
    }

    /// Plain text unchanged; a sealed value opened with the link's key or replaced by a readable notice.
    static func open(_ value: String, channel: String, accessKey: String) -> String {
        guard isSealed(value) else { return value }
        guard !channel.isEmpty, !accessKey.isEmpty else { return unreadableText }
        return open(key: deriveKey(channel: channel, accessKey: accessKey), sealed: value) ?? unreadableText
    }

    /// Opens every sealed text in a server reply or event (nested objects and lists included).
    static func openAll(_ value: Any, channel: String, accessKey: String) -> Any {
        if let text = value as? String { return open(text, channel: channel, accessKey: accessKey) }
        if let dict = value as? [String: Any] { return dict.mapValues { openAll($0, channel: channel, accessKey: accessKey) } }
        if let list = value as? [Any] { return list.map { openAll($0, channel: channel, accessKey: accessKey) } }
        return value
    }

    // Step "écrire chiffré": encrypt what the app sends only once the server
    // says every caregiver app can read it (CAREGIVER_SEALED_WRITES on the server).
    static let sealedWritesKey = "caregiverSealedWrites"

    static var sealedWrites: Bool {
        get { UserDefaults.standard.bool(forKey: sealedWritesKey) }
        set { UserDefaults.standard.set(newValue, forKey: sealedWritesKey) }
    }

    static func remember(reply: [String: Any]) {
        if let value = reply["sealedWrites"] as? Bool, value != sealedWrites { sealedWrites = value }
    }

    /// Sealed text when allowed, plain text otherwise: a message is never lost.
    static func sealIfAllowed(_ text: String, channel: String, accessKey: String, allowed: Bool = sealedWrites) -> String {
        guard allowed, !text.isEmpty, !channel.isEmpty, !accessKey.isEmpty else { return text }
        return seal(key: deriveKey(channel: channel, accessKey: accessKey), text: text) ?? text
    }

    private static func hmac(key: Data, data: Data) -> Data {
        Data(HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key)))
    }

    private static func constantTimeEqual(_ a: Data, _ b: Data) -> Bool {
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for (x, y) in zip(a, b) { diff |= x ^ y }
        return diff == 0
    }

    private static func aesCBC(encrypt: Bool, key: Data, iv: Data, input: Data) -> Data? {
        guard key.count == kCCKeySizeAES256, iv.count == kCCBlockSizeAES128 else { return nil }
        var output = Data(count: input.count + kCCBlockSizeAES128)
        let outputCapacity = output.count
        var written = 0
        let status = output.withUnsafeMutableBytes { outBytes in
            input.withUnsafeBytes { inBytes in
                key.withUnsafeBytes { keyBytes in
                    iv.withUnsafeBytes { ivBytes in
                        CCCrypt(
                            CCOperation(encrypt ? kCCEncrypt : kCCDecrypt),
                            CCAlgorithm(kCCAlgorithmAES),
                            CCOptions(kCCOptionPKCS7Padding),
                            keyBytes.baseAddress, key.count,
                            ivBytes.baseAddress,
                            inBytes.baseAddress, input.count,
                            outBytes.baseAddress, outputCapacity,
                            &written
                        )
                    }
                }
            }
        }
        guard status == kCCSuccess else { return nil }
        return output.prefix(written)
    }
}
