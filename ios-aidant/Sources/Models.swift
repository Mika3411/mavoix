import Foundation

/// One patient this iPhone watches. Same link as the Android app:
/// https://mavoix.onrender.com/aidant-alerte?channel=XXX&key=YYY
struct PatientLink: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var apiBase: String
    var channel: String
    var accessKey: String

    var shareURL: URL? {
        var components = URLComponents(string: apiBase + "/aidant-alerte")
        var items = [URLQueryItem(name: "channel", value: channel)]
        if !accessKey.isEmpty { items.append(URLQueryItem(name: "key", value: accessKey)) }
        components?.queryItems = items
        return components?.url
    }
}

enum LinkParser {
    static let defaultApiBase = "https://mavoix.onrender.com"
    static let productionHost = "mavoix.onrender.com"

    enum ParseError: LocalizedError {
        case empty, noChannel, serverNotAllowed, invalid
        var errorDescription: String? {
            switch self {
            case .empty: return "Lien manquant."
            case .noChannel: return "Le lien ne contient pas de canal valide."
            case .serverNotAllowed: return "Serveur non autorisé pour ce lien."
            case .invalid: return "Lien invalide."
            }
        }
    }

    /// Finds the first link-looking text in what was pasted (SMS often adds words around it).
    static func extractURLText(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
            let range = NSRange(text.startIndex..., in: text)
            for match in detector.matches(in: text, range: range) {
                if let url = match.url, url.query?.contains("channel=") == true {
                    return url.absoluteString
                }
            }
        }
        if let start = text.range(of: "mavoix-aidant:") {
            return String(text[start.lowerBound...]).components(separatedBy: .whitespacesAndNewlines).first ?? text
        }
        return text
    }

    static func parse(_ raw: String) throws -> (apiBase: String, channel: String, accessKey: String) {
        let text = extractURLText(raw)
        guard !text.isEmpty else { throw ParseError.empty }
        guard let components = URLComponents(string: text), let scheme = components.scheme?.lowercased() else {
            throw ParseError.invalid
        }
        func query(_ name: String) -> String? {
            components.queryItems?.first(where: { $0.name == name })?.value?
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let channel = query("channel") ?? ""
        let key = query("key").flatMap { $0.isEmpty ? nil : $0 } ?? query("accessKey") ?? ""

        var apiBase: String?
        if scheme == "http" || scheme == "https" {
            apiBase = normalize(text)
        } else if scheme == "mavoix-aidant" {
            apiBase = query("apiBase").flatMap(normalize)
        }
        guard channel.count >= 8,
              channel.range(of: "^[a-zA-Z0-9_-]{8,80}$", options: .regularExpression) != nil else {
            throw ParseError.noChannel
        }
        let base = apiBase ?? defaultApiBase
        guard isAllowed(base) else { throw ParseError.serverNotAllowed }
        return (base, channel, key)
    }

    static func normalize(_ raw: String) -> String? {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = components.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = components.host?.lowercased(), !host.isEmpty else { return nil }
        var base = "\(scheme)://\(host)"
        if let port = components.port { base += ":\(port)" }
        return base
    }

    static func isAllowed(_ apiBase: String) -> Bool {
        guard let components = URLComponents(string: apiBase) else { return false }
        if components.scheme == "https" && components.host == productionHost { return true }
        #if DEBUG
        let host = components.host ?? ""
        return host == "localhost" || host == "127.0.0.1" || host.hasPrefix("192.168.") || host.hasPrefix("10.") || host.hasSuffix(".local")
        #else
        return false
        #endif
    }
}

struct MessageItem: Identifiable, Equatable {
    var id: String
    var linkId: String
    var senderRole: String
    var senderName: String
    var message: String
    var messageType: String
    var createdAt: Date
    var deliveredAt: String
    var readByUserAt: String
    var readByCaregiverAt: String

    var isIncoming: Bool { senderRole != "caregiver" }
    var isAudio: Bool { messageType == "audio" }

    init?(json: [String: Any], linkId: String) {
        guard let id = json["id"] as? String, !id.isEmpty else { return nil }
        self.id = id
        self.linkId = linkId
        senderRole = json["senderRole"] as? String ?? "user"
        senderName = json["senderName"] as? String ?? ""
        message = json["message"] as? String ?? ""
        messageType = json["messageType"] as? String ?? "text"
        createdAt = DateParsing.parse(json["createdAt"] as? String) ?? Date()
        deliveredAt = json["deliveredAt"] as? String ?? ""
        readByUserAt = json["readByUserAt"] as? String ?? ""
        readByCaregiverAt = json["readByCaregiverAt"] as? String ?? ""
    }
}

struct AlertItem: Identifiable, Equatable {
    var id: String
    var linkId: String
    var patientName: String
    var message: String
    var createdAt: Date
}

enum DateParsing {
    private static let withFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let plain = ISO8601DateFormatter()

    static func parse(_ value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        return withFraction.date(from: value) ?? plain.date(from: value)
    }

    static func iso(_ date: Date) -> String { withFraction.string(from: date) }
}
