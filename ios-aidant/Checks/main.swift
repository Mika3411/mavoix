import Foundation

// Checks CaregiverCrypto.swift against the vector shared with Ma Voix (TypeScript),
// the Android Aidant app (Java) and Ma Voix Pédale / Clavier (C#).
// Run on macOS (the CI does it):
//   swiftc ios-aidant/Sources/CaregiverCrypto.swift ios-aidant/Checks/main.swift -o crypto-check && ./crypto-check

var checks = 0
func check(_ ok: Bool, _ message: String) {
    checks += 1
    if !ok {
        FileHandle.standardError.write(Data("ÉCHEC : \(message)\n".utf8))
        exit(1)
    }
}

let channel = "vecteurCanal_0001"
let accessKey = "VecteurCleAidant_abcdefghij012345"
let text = "J'ai soif, peux-tu venir ? Merci 🙏"
let iv = Data((0..<16).map { UInt8($0) })
let expectedSealed = "mvc1:AQABAgMEBQYHCAkKCwwNDg9HS23YkHItMH37qKA5N9uZH9yiYUSFGpilYqirhbryDR1CxH2UnTHMvuu1RoJCdyA7Yec4GXr3aPSA1V7kJLViySnzEdcNojhiaw+FRak2OA=="

check(CaregiverCrypto.accessProof(channel: channel, accessKey: accessKey) == "SGJgbgxDpNnvhuPw2pjhmbDCMGE-akEbA8znZmFO_YA", "preuve du vecteur")
check(CaregiverCrypto.accessProofOrNil(channel: channel, accessKey: "") == nil, "ancien lien sans clé : pas de preuve")

let key = CaregiverCrypto.deriveKey(channel: channel, accessKey: accessKey)
check(key.map { String(format: "%02x", $0) }.joined() == "49c74f0a46218b51525c84bc38db93cb7e6929fda9cabb78eaafc056fc94c8c8", "clé du vecteur")
check(CaregiverCrypto.seal(key: key, text: text, iv: iv) == expectedSealed, "chiffré identique aux autres langages")
check(CaregiverCrypto.open(key: key, sealed: expectedSealed) == text, "ouverture du vecteur")

let random = CaregiverCrypto.seal(key: key, text: text)
check(random != nil && random != expectedSealed, "IV aléatoire")
check(random.flatMap { CaregiverCrypto.open(key: key, sealed: $0) } == text, "ouverture avec IV aléatoire")

let otherKey = CaregiverCrypto.deriveKey(channel: channel, accessKey: "AutreCleAidant_abcdefghij0123456")
check(CaregiverCrypto.open(key: otherKey, sealed: expectedSealed) == nil, "mauvaise clé refusée")
var tampered = Array(expectedSealed)
tampered[20] = tampered[20] == "A" ? "B" : "A"
check(CaregiverCrypto.open(key: key, sealed: String(tampered)) == nil, "message modifié refusé")

check(CaregiverCrypto.open("Bonjour", channel: channel, accessKey: accessKey) == "Bonjour", "texte en clair inchangé")
check(CaregiverCrypto.open(expectedSealed, channel: channel, accessKey: "") == CaregiverCrypto.unreadableText, "sans clé : message illisible, pas de plantage")
check(CaregiverCrypto.open(expectedSealed, channel: channel, accessKey: "AutreCleAidant_abcdefghij0123456") == CaregiverCrypto.unreadableText, "autre lien : message illisible")

let event: [String: Any] = ["messages": [["id": "m1", "senderName": expectedSealed, "message": "clair"]], "sealedWrites": true, "count": 2]
let opened = CaregiverCrypto.openAll(event, channel: channel, accessKey: accessKey) as? [String: Any]
let first = (opened?["messages"] as? [[String: Any]])?.first
check(first?["senderName"] as? String == text && first?["message"] as? String == "clair" && first?["id"] as? String == "m1", "ouverture dans une réponse du serveur")
check(opened?["sealedWrites"] as? Bool == true && opened?["count"] as? Int == 2, "les autres valeurs ne bougent pas")

check(CaregiverCrypto.sealIfAllowed(text, channel: channel, accessKey: accessKey, allowed: false) == text, "réglage coupé : envoi en clair")
let sealedNow = CaregiverCrypto.sealIfAllowed(text, channel: channel, accessKey: accessKey, allowed: true)
check(CaregiverCrypto.isSealed(sealedNow) && CaregiverCrypto.open(key: key, sealed: sealedNow) == text, "réglage allumé : envoi chiffré")
check(CaregiverCrypto.sealIfAllowed(text, channel: channel, accessKey: "", allowed: true) == text, "ancien lien : envoi en clair, rien n'est perdu")

print("OK : \(checks) vérifications du chiffrement aidant (vecteur commun).")
