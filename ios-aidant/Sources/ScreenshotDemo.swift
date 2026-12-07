import Foundation
import UserNotifications

/// Example data for the App Store screenshots, only when the app is launched
/// with `-ScreenshotDemo <screen>` (CI simulator). Never active for users:
/// nothing in the app sets this value, and no network call is made in this mode.
enum ScreenshotDemo {
    static var screen: String? {
        let value = UserDefaults.standard.string(forKey: "ScreenshotDemo") ?? ""
        return value.isEmpty ? nil : value
    }

    static var isActive: Bool { screen != nil }

    @MainActor
    static func apply(to model: AppModel) {
        guard let screen else { return }
        let marie = PatientLink(id: "demo-marie", name: "Marie", apiBase: "https://demo.invalid", channel: "demomarie", accessKey: "")
        let jean = PatientLink(id: "demo-jean", name: "Papa", apiBase: "https://demo.invalid", channel: "demojean", accessKey: "")
        model.links = [marie, jean]
        model.selectedLinkId = marie.id
        model.connected = [marie.id, jean.id]
        model.notificationStatus = .authorized
        model.timeSensitiveAllowed = true
        model.caregiverName = "Sophie"
        LinkStore.caregiverName = "Sophie"

        let now = Date()
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        model.recentAlerts = [
            AlertItem(id: "a1", linkId: marie.id, patientName: "Marie", message: "J'ai besoin de mon aidant.", createdAt: ago(12)),
            AlertItem(id: "a2", linkId: jean.id, patientName: "Papa", message: "Pouvez-vous me tourner ?", createdAt: ago(190)),
            AlertItem(id: "a3", linkId: marie.id, patientName: "Marie", message: "J'ai soif.", createdAt: ago(60 * 20)),
        ]

        func message(_ id: String, role: String, name: String, text: String, at date: Date, read: Bool = true) -> MessageItem? {
            MessageItem(json: [
                "id": id, "senderRole": role, "senderName": name, "message": text, "messageType": "text",
                "createdAt": DateParsing.iso(date), "deliveredAt": DateParsing.iso(date),
                "readByUserAt": read ? DateParsing.iso(date) : "", "readByCaregiverAt": DateParsing.iso(date),
            ], linkId: marie.id)
        }
        model.messages[marie.id] = [
            message("m1", role: "user", name: "Marie", text: "Bonjour Sophie, tu peux passer vers 18 h ?", at: ago(95)),
            message("m2", role: "caregiver", name: "Sophie", text: "Oui, je serai là à 18 h.", at: ago(90)),
            message("m3", role: "user", name: "Marie", text: "Merci ! Pense à prendre du pain.", at: ago(88)),
            message("m4", role: "caregiver", name: "Sophie", text: "C'est noté. À tout à l'heure !", at: ago(85)),
            message("m5", role: "user", name: "Marie", text: "Peux-tu ouvrir un peu la fenêtre en arrivant ?", at: ago(5)),
        ].compactMap { $0 }

        switch screen {
        case "messages": model.selectedTab = 1
        case "patients": model.selectedTab = 2
        case "settings": model.selectedTab = 3
        case "alarm":
            model.selectedTab = 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                model.activeAlert = AlertItem(id: "a0", linkId: marie.id, patientName: "Marie", message: "J'ai besoin de mon aidant.", createdAt: Date())
            }
        default: model.selectedTab = 0
        }
    }
}
