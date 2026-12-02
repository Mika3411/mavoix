import Foundation

/// Saved patients and settings, kept on the iPhone only.
enum LinkStore {
    private static let linksKey = "aidant.links.v1"
    private static let selectedKey = "aidant.selectedLink"
    private static let soundKey = "aidant.alarmSound"
    private static let caregiverNameKey = "aidant.caregiverName"
    private static let pushTokenKey = "aidant.pushToken"

    static var defaults: UserDefaults { .standard }

    static func readLinks() -> [PatientLink] {
        guard let data = defaults.data(forKey: linksKey),
              let links = try? JSONDecoder().decode([PatientLink].self, from: data) else { return [] }
        return links
    }

    static func writeLinks(_ links: [PatientLink]) {
        if let data = try? JSONEncoder().encode(links) {
            defaults.set(data, forKey: linksKey)
        }
    }

    /// Adds the patient, or returns the existing one if the same link was already saved.
    static func addOrSelect(apiBase: String, channel: String, accessKey: String) -> (links: [PatientLink], link: PatientLink, isNew: Bool) {
        var links = readLinks()
        if let existing = links.first(where: { $0.apiBase == apiBase && $0.channel == channel }) {
            var updated = existing
            if !accessKey.isEmpty && accessKey != existing.accessKey {
                updated.accessKey = accessKey
                links = links.map { $0.id == existing.id ? updated : $0 }
                writeLinks(links)
            }
            selectedLinkId = updated.id
            return (links, updated, false)
        }
        let link = PatientLink(
            id: UUID().uuidString,
            name: "Patient \(links.count + 1)",
            apiBase: apiBase,
            channel: channel,
            accessKey: accessKey
        )
        links.append(link)
        writeLinks(links)
        selectedLinkId = link.id
        return (links, link, true)
    }

    static var selectedLinkId: String? {
        get { defaults.string(forKey: selectedKey) }
        set { defaults.set(newValue, forKey: selectedKey) }
    }

    static var alarmSoundId: String {
        get { defaults.string(forKey: soundKey) ?? AlarmSound.defaultId }
        set { defaults.set(newValue, forKey: soundKey) }
    }

    static var caregiverName: String {
        get { defaults.string(forKey: caregiverNameKey) ?? "" }
        set { defaults.set(newValue, forKey: caregiverNameKey) }
    }

    static var pushToken: String? {
        get { defaults.string(forKey: pushTokenKey) }
        set { defaults.set(newValue, forKey: pushTokenKey) }
    }
}
