import Foundation
import SwiftUI
import UIKit
import UserNotifications
import AVFoundation

@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    @Published var links: [PatientLink] = LinkStore.readLinks()
    @Published var selectedLinkId: String? = LinkStore.selectedLinkId
    @Published var messages: [String: [MessageItem]] = [:]
    @Published var connected: Set<String> = []
    @Published var activeAlert: AlertItem?
    @Published var recentAlerts: [AlertItem] = []
    @Published var banner: String?
    @Published var notificationStatus: UNAuthorizationStatus = .notDetermined
    @Published var criticalAllowed = false
    @Published var timeSensitiveAllowed = false
    @Published var pushRegistered = false
    @Published var alarmSoundId: String = LinkStore.alarmSoundId
    @Published var caregiverName: String = LinkStore.caregiverName
    @Published var testingSound = false
    @Published var selectedTab = 0

    private var streams: [String: EventStream] = [:]
    private var handledAlertIds: [String] = []
    private let speech = AVSpeechSynthesizer()

    var selectedLink: PatientLink? {
        links.first(where: { $0.id == selectedLinkId }) ?? links.first
    }

    func unreadCount(for linkId: String? = nil) -> Int {
        messages
            .filter { linkId == nil || $0.key == linkId }
            .flatMap { $0.value }
            .filter { $0.isIncoming && $0.readByCaregiverAt.isEmpty }
            .count
    }

    // MARK: - Links

    func addLink(from text: String) {
        do {
            let parsed = try LinkParser.parse(text)
            let result = LinkStore.addOrSelect(apiBase: parsed.apiBase, channel: parsed.channel, accessKey: parsed.accessKey)
            links = result.links
            selectedLinkId = result.link.id
            show(result.isNew ? "Patient ajouté. Vous recevrez ses appels." : "Ce patient est déjà enregistré.")
            registerPush(for: result.link)
            startStreams()
        } catch {
            show(error.localizedDescription)
        }
    }

    func rename(_ link: PatientLink, to name: String) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        links = links.map { $0.id == link.id ? PatientLink(id: $0.id, name: clean, apiBase: $0.apiBase, channel: $0.channel, accessKey: $0.accessKey) : $0 }
        LinkStore.writeLinks(links)
    }

    func delete(_ link: PatientLink) {
        streams[link.id]?.stop()
        streams[link.id] = nil
        if let token = LinkStore.pushToken {
            Task { await AidantAPI.removePushToken(token, for: link) }
        }
        links.removeAll { $0.id == link.id }
        messages[link.id] = nil
        LinkStore.writeLinks(links)
        if selectedLinkId == link.id {
            selectedLinkId = links.first?.id
            LinkStore.selectedLinkId = selectedLinkId
        }
    }

    func select(_ link: PatientLink) {
        selectedLinkId = link.id
        LinkStore.selectedLinkId = link.id
    }

    // MARK: - Notifications and push

    func refreshNotificationSettings() {
        if ScreenshotDemo.isActive { return }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            Task { @MainActor in
                self.notificationStatus = settings.authorizationStatus
                self.criticalAllowed = settings.criticalAlertSetting == .enabled
                self.timeSensitiveAllowed = settings.timeSensitiveSetting == .enabled
            }
        }
    }

    func requestNotifications() {
        var options: UNAuthorizationOptions = [.alert, .sound, .badge]
        if (Bundle.main.object(forInfoDictionaryKey: "MaVoixCriticalAlerts") as? String) == "YES" {
            options.insert(.criticalAlert)
        }
        UNUserNotificationCenter.current().requestAuthorization(options: options) { granted, _ in
            Task { @MainActor in
                self.refreshNotificationSettings()
                if granted {
                    UIApplication.shared.registerForRemoteNotifications()
                } else {
                    self.show("Notifications refusées. Ouvrez Réglages pour les autoriser.")
                }
            }
        }
    }

    func didReceivePushToken(_ token: String) {
        LinkStore.pushToken = token
        for link in links { registerPush(for: link) }
    }

    func registerPush(for link: PatientLink) {
        guard let token = LinkStore.pushToken else { return }
        Task {
            do {
                try await AidantAPI.registerPushToken(token, for: link)
                self.pushRegistered = true
            } catch {
                self.pushRegistered = false
                self.show("Alerte non activée pour \(link.name) : \(error.localizedDescription)")
            }
        }
    }

    // MARK: - Live connection while the app is open

    func startStreams() {
        if ScreenshotDemo.isActive { return }
        for link in links where streams[link.id] == nil {
            guard var components = URLComponents(string: link.apiBase + "/api/caregiver-messages/stream") else { continue }
            var items = [URLQueryItem(name: "role", value: "caregiver"), URLQueryItem(name: "channel", value: link.channel)]
            if let proof = CaregiverCrypto.accessProofOrNil(channel: link.channel, accessKey: link.accessKey) {
                items.append(URLQueryItem(name: "proof", value: proof))
            }
            components.queryItems = items
            guard let url = components.url else { continue }
            let linkId = link.id
            let stream = EventStream(url: url, onEvent: { [weak self] event, data in
                self?.handle(event: event, data: data, linkId: linkId)
            }, onState: { [weak self] isConnected in
                if isConnected { self?.connected.insert(linkId) } else { self?.connected.remove(linkId) }
            })
            streams[link.id] = stream
            stream.start()
        }
    }

    func stopStreams() {
        streams.values.forEach { $0.stop() }
        streams.removeAll()
        connected.removeAll()
    }

    private func handle(event: String, data: String, linkId: String) {
        guard let link = links.first(where: { $0.id == linkId }) else { return }
        let raw = (try? JSONSerialization.jsonObject(with: Data(data.utf8))) as? [String: Any] ?? [:]
        // Encrypted names and messages ("mvc1:...") are opened with this link's key.
        let json = CaregiverCrypto.openAll(raw, channel: link.channel, accessKey: link.accessKey) as? [String: Any] ?? raw
        switch event {
        case "caregiver-message-history":
            let items = (json["messages"] as? [[String: Any]] ?? []).compactMap { MessageItem(json: $0, linkId: linkId) }
            merge(items, into: linkId)
            let undelivered = items.filter { $0.isIncoming && $0.deliveredAt.isEmpty }.map(\.id)
            Task { await AidantAPI.sendReceipt("delivered", ids: undelivered, for: link) }
        case "caregiver-message":
            guard let item = MessageItem(json: json, linkId: linkId) else { return }
            merge([item], into: linkId)
            if item.isIncoming {
                AlarmPlayer.shared.playMessageBip()
                Task { await AidantAPI.sendReceipt("delivered", ids: [item.id], for: link) }
            }
        case "caregiver-message-receipt":
            applyReceipt(json, linkId: linkId)
        case "caregiver-alert":
            let alert = AlertItem(
                id: json["id"] as? String ?? UUID().uuidString,
                linkId: linkId,
                patientName: (json["profileName"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? link.name,
                message: json["message"] as? String ?? "J'ai besoin de mon aidant.",
                createdAt: DateParsing.parse(json["createdAt"] as? String) ?? Date()
            )
            triggerAlarm(alert)
        default:
            break
        }
    }

    private func merge(_ items: [MessageItem], into linkId: String) {
        var list = messages[linkId] ?? []
        for item in items {
            if let index = list.firstIndex(where: { $0.id == item.id }) {
                list[index] = item
            } else {
                list.append(item)
            }
        }
        list.sort { $0.createdAt < $1.createdAt }
        messages[linkId] = Array(list.suffix(120))
    }

    private func applyReceipt(_ json: [String: Any], linkId: String) {
        let ids = Set(json["messageIds"] as? [String] ?? [])
        guard !ids.isEmpty, var list = messages[linkId] else { return }
        let deliveredAt = json["deliveredAt"] as? String ?? ""
        let readAt = json["readAt"] as? String ?? ""
        let reader = json["readerRole"] as? String ?? ""
        for index in list.indices where ids.contains(list[index].id) {
            if !deliveredAt.isEmpty { list[index].deliveredAt = deliveredAt }
            if !readAt.isEmpty {
                if reader == "caregiver" { list[index].readByCaregiverAt = readAt } else { list[index].readByUserAt = readAt }
            }
        }
        messages[linkId] = list
    }

    func markRead(linkId: String) {
        if ScreenshotDemo.isActive { return }
        guard let link = links.first(where: { $0.id == linkId }), var list = messages[linkId] else { return }
        let ids = list.filter { $0.isIncoming && $0.readByCaregiverAt.isEmpty }.map(\.id)
        guard !ids.isEmpty else { return }
        let now = DateParsing.iso(Date())
        for index in list.indices where ids.contains(list[index].id) { list[index].readByCaregiverAt = now }
        messages[linkId] = list
        Task { await AidantAPI.sendReceipt("read", ids: ids, for: link) }
        let count = unreadCount()
        if #available(iOS 17.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(count) { _ in }
        } else {
            UIApplication.shared.applicationIconBadgeNumber = count
        }
    }

    func send(_ text: String, to link: PatientLink) async -> Bool {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        do {
            let json = try await AidantAPI.sendMessage(clean, senderName: caregiverName.isEmpty ? "Aidant" : caregiverName, to: link)
            if let payload = json["message"] as? [String: Any], let item = MessageItem(json: payload, linkId: link.id) {
                merge([item], into: link.id)
            }
            if (json["deliveredTo"] as? Int ?? 0) == 0 {
                show("Message envoyé. Le patient le verra en ouvrant Ma Voix.")
            }
            return true
        } catch {
            show("Message non envoyé : \(error.localizedDescription)")
            return false
        }
    }

    func speak(_ item: MessageItem) {
        let utterance = AVSpeechUtterance(string: item.message)
        utterance.voice = AVSpeechSynthesisVoice(language: "fr-FR")
        speech.stopSpeaking(at: .immediate)
        speech.speak(utterance)
    }

    // MARK: - Alarm

    func triggerAlarm(_ alert: AlertItem) {
        guard !handledAlertIds.contains(alert.id) else { return }
        handledAlertIds.append(alert.id)
        if handledAlertIds.count > 50 { handledAlertIds.removeFirst() }
        recentAlerts.insert(alert, at: 0)
        if recentAlerts.count > 30 { recentAlerts.removeLast() }
        activeAlert = alert
        if UIApplication.shared.applicationState == .active {
            AlarmPlayer.shared.play(soundId: alarmSoundId)
        }
    }

    /// Alert opened from a notification: show the screen, the notification already rang.
    func openAlertFromNotification(alertId: String, channel: String, patientName: String, message: String) {
        let linkId = links.first(where: { $0.channel == channel })?.id ?? selectedLink?.id ?? ""
        let alert = AlertItem(id: alertId.isEmpty ? UUID().uuidString : alertId, linkId: linkId, patientName: patientName, message: message, createdAt: Date())
        if !handledAlertIds.contains(alert.id) {
            handledAlertIds.append(alert.id)
            recentAlerts.insert(alert, at: 0)
        }
        activeAlert = alert
    }

    func acknowledgeActiveAlert() {
        AlarmPlayer.shared.stop()
        guard let alert = activeAlert else { return }
        activeAlert = nil
        acknowledge(alertId: alert.id, channel: links.first(where: { $0.id == alert.linkId })?.channel)
        show("C'est noté : le patient sait que vous arrivez.")
    }

    func acknowledge(alertId: String, channel: String?) {
        Task { await acknowledgeAndWait(alertId: alertId, channel: channel) }
    }

    /// Stops the repeated pushes and tells the patient "J'arrive".
    func acknowledgeAndWait(alertId: String, channel: String?) async {
        let targets = links.filter { channel == nil || $0.channel == channel }
        let name = caregiverName.isEmpty ? "Aidant" : caregiverName
        await withTaskGroup(of: Void.self) { group in
            for link in targets {
                group.addTask {
                    await AidantAPI.acknowledge(alertId: alertId, for: link)
                    _ = try? await AidantAPI.sendMessage("J'arrive.", senderName: name, to: link)
                }
            }
        }
        let center = UNUserNotificationCenter.current()
        let delivered = await center.deliveredNotifications()
        let ids = delivered
            .filter { ($0.request.content.userInfo["alertId"] as? String) == alertId }
            .map(\.request.identifier)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    func toggleTestSound() {
        if testingSound {
            AlarmPlayer.shared.stop()
            testingSound = false
        } else {
            AlarmPlayer.shared.play(soundId: alarmSoundId, loop: false)
            testingSound = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
                guard let self, self.testingSound else { return }
                AlarmPlayer.shared.stop()
                self.testingSound = false
            }
        }
    }

    func selectSound(_ id: String) {
        alarmSoundId = id
        LinkStore.alarmSoundId = id
        AlarmPlayer.installNotificationSound(soundId: id)
    }

    func saveCaregiverName(_ name: String) {
        caregiverName = name
        LinkStore.caregiverName = name
    }

    /// Sends a local notification exactly like a real call, to check sound and lock screen.
    func scheduleTestNotification() {
        let content = UNMutableNotificationContent()
        content.title = "Test Ma Voix Aidant"
        content.body = "Voici comment un appel arrivera, même téléphone verrouillé."
        content.sound = UNNotificationSound(named: UNNotificationSoundName(AlarmPlayer.notificationSoundName))
        content.interruptionLevel = .timeSensitive
        content.categoryIdentifier = "CAREGIVER_ALERT"
        content.userInfo = ["type": "caregiver-test"]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "test-\(UUID().uuidString)", content: content, trigger: trigger))
        show("Test dans 5 secondes. Vous pouvez verrouiller le téléphone.")
    }

    func loadHistory() async {
        if ScreenshotDemo.isActive { return }
        var all: [AlertItem] = []
        for link in links {
            if let items = try? await AidantAPI.history(for: link) { all += items }
        }
        let known = Set(recentAlerts.map(\.id))
        recentAlerts = (recentAlerts + all.filter { !known.contains($0.id) })
            .sorted { $0.createdAt > $1.createdAt }
    }

    func show(_ text: String) {
        banner = text
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            if self?.banner == text { self?.banner = nil }
        }
    }
}
