import Foundation

/// Calls to the Ma Voix server (same API as the Android Aidant app).
enum AidantAPI {
    static let bundleId = Bundle.main.bundleIdentifier ?? "fr.thorez.mavoix.aidant"

    static var pushEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    struct APIError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    @discardableResult
    static func post(_ link: PatientLink, path: String, body: [String: Any]) async throws -> [String: Any] {
        guard let url = URL(string: link.apiBase + path) else { throw APIError(message: "Adresse invalide.") }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        var payload = body
        payload["channel"] = link.channel
        // The proof replaces the key: the server never sees the key that opens the messages.
        if let proof = CaregiverCrypto.accessProofOrNil(channel: link.channel, accessKey: link.accessKey) {
            payload["accessProof"] = proof
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(status) else {
            let message = json["details"] as? String ?? json["error"] as? String ?? "Erreur serveur (\(status))."
            throw APIError(message: message)
        }
        CaregiverCrypto.remember(reply: json)
        return CaregiverCrypto.openAll(json, channel: link.channel, accessKey: link.accessKey) as? [String: Any] ?? json
    }

    static func registerPushToken(_ token: String, for link: PatientLink) async throws {
        try await post(link, path: "/api/caregiver-device-token", body: [
            "platform": "ios",
            "token": token,
            "environment": pushEnvironment,
            "bundleId": bundleId,
        ])
    }

    static func removePushToken(_ token: String, for link: PatientLink) async {
        _ = try? await post(link, path: "/api/caregiver-device-token/remove", body: [
            "platform": "ios",
            "token": token,
        ])
    }

    /// "J'arrive": stops the repeated alert notifications for everyone.
    static func acknowledge(alertId: String?, for link: PatientLink) async {
        var body: [String: Any] = [:]
        if let alertId, !alertId.isEmpty { body["id"] = alertId }
        _ = try? await post(link, path: "/api/caregiver-alert/ack", body: body)
    }

    static func sendMessage(_ text: String, senderName: String, to link: PatientLink) async throws -> [String: Any] {
        try await post(link, path: "/api/caregiver-messages", body: [
            "senderRole": "caregiver",
            "senderName": CaregiverCrypto.sealIfAllowed(senderName, channel: link.channel, accessKey: link.accessKey),
            "message": CaregiverCrypto.sealIfAllowed(text, channel: link.channel, accessKey: link.accessKey),
        ])
    }

    static func sendReceipt(_ type: String, ids: [String], for link: PatientLink) async {
        guard !ids.isEmpty else { return }
        let roleField = type == "read" ? "readerRole" : "recipientRole"
        _ = try? await post(link, path: "/api/caregiver-messages/\(type)", body: [
            roleField: "caregiver",
            "messageIds": ids,
        ])
    }

    /// Alerts of the last days, for the history screen.
    static func history(for link: PatientLink, days: Int = 7) async throws -> [AlertItem] {
        let end = Date()
        let start = end.addingTimeInterval(-Double(days) * 86400)
        let json = try await post(link, path: "/api/caregiver-alert/history", body: [
            "start": DateParsing.iso(start),
            "end": DateParsing.iso(end),
            "offset": 0,
        ])
        let rows = json["alerts"] as? [[String: Any]] ?? []
        return rows.compactMap { row in
            let id = (row["id"] as? String) ?? (row["id"].map { "\($0)" } ?? "")
            guard !id.isEmpty else { return nil }
            let createdAt = DateParsing.parse(row["createdAt"] as? String ?? row["created_at"] as? String) ?? Date()
            let name = row["profileName"] as? String ?? row["profile_name"] as? String ?? ""
            return AlertItem(
                id: id,
                linkId: link.id,
                patientName: name.isEmpty ? link.name : name,
                message: row["message"] as? String ?? "Appel",
                createdAt: createdAt
            )
        }
    }
}
