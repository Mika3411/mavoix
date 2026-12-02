import AVFoundation
import UIKit

struct AlarmSound: Identifiable, Hashable {
    let id: String
    let label: String
    var fileName: String { "alarm_\(id)" }

    static let defaultId = "ring"
    static let all: [AlarmSound] = [
        AlarmSound(id: "ring", label: "Ring"),
        AlarmSound(id: "reveil", label: "Réveil"),
        AlarmSound(id: "power", label: "Power"),
        AlarmSound(id: "energy", label: "Energy"),
        AlarmSound(id: "dream", label: "Dream"),
        AlarmSound(id: "slowly", label: "Slowly"),
        AlarmSound(id: "god_save_the_queen", label: "God save the queen"),
    ]

    static func find(_ id: String) -> AlarmSound {
        all.first(where: { $0.id == id }) ?? all[0]
    }
}

/// Plays the alarm while the app is open, and installs the chosen sound
/// as the notification sound (Library/Sounds/aidant-alarm.caf), which iOS
/// uses first for pushes whose sound is "aidant-alarm.caf".
final class AlarmPlayer {
    static let shared = AlarmPlayer()
    static let notificationSoundName = "aidant-alarm.caf"

    private var player: AVAudioPlayer?
    private var vibrationTimer: Timer?

    var isPlaying: Bool { player?.isPlaying == true }

    func play(soundId: String = LinkStore.alarmSoundId, loop: Bool = true) {
        stop()
        let sound = AlarmSound.find(soundId)
        guard let url = Bundle.main.url(forResource: sound.fileName, withExtension: "caf") else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            // .playback rings even with the silent switch on, while the app is open.
            try session.setCategory(.playback, mode: .default, options: [.duckOthers])
            try session.setActive(true)
            let newPlayer = try AVAudioPlayer(contentsOf: url)
            newPlayer.numberOfLoops = loop ? -1 : 0
            newPlayer.volume = 1.0
            newPlayer.prepareToPlay()
            newPlayer.play()
            player = newPlayer
        } catch {
            AudioServicesPlaySystemSound(1005)
        }
        if loop {
            vibrationTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in
                AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
            }
        }
    }

    func stop() {
        player?.stop()
        player = nil
        vibrationTimer?.invalidate()
        vibrationTimer = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    func playMessageBip() {
        guard let url = Bundle.main.url(forResource: "aidant-message", withExtension: "caf") else { return }
        var soundId: SystemSoundID = 0
        AudioServicesCreateSystemSoundID(url as CFURL, &soundId)
        AudioServicesPlaySystemSound(soundId)
    }

    /// Copies the chosen sound to Library/Sounds so notifications use it.
    static func installNotificationSound(soundId: String = LinkStore.alarmSoundId) {
        let fileManager = FileManager.default
        guard let library = fileManager.urls(for: .libraryDirectory, in: .userDomainMask).first,
              let source = Bundle.main.url(forResource: AlarmSound.find(soundId).fileName, withExtension: "caf") else { return }
        let soundsDir = library.appendingPathComponent("Sounds", isDirectory: true)
        let target = soundsDir.appendingPathComponent(notificationSoundName)
        try? fileManager.createDirectory(at: soundsDir, withIntermediateDirectories: true)
        try? fileManager.removeItem(at: target)
        try? fileManager.copyItem(at: source, to: target)
    }
}
