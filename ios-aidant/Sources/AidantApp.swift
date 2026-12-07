import SwiftUI
import UIKit
import UserNotifications

@main
struct AidantApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.dark)
                .onAppear { ScreenshotDemo.apply(to: model) }
                .onOpenURL { url in
                    model.addLink(from: url.absoluteString)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { model.addLink(from: url.absoluteString) }
                }
        }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .active:
                if ScreenshotDemo.isActive { break }
                model.refreshNotificationSettings()
                model.startStreams()
                UIApplication.shared.registerForRemoteNotifications()
            case .background:
                model.stopStreams()
                AlarmPlayer.shared.stop()
            default:
                break
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let alertCategory = "CAREGIVER_ALERT"
    static let comingAction = "COMING"

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let coming = UNNotificationAction(identifier: Self.comingAction, title: "J'arrive", options: [])
        let category = UNNotificationCategory(identifier: Self.alertCategory, actions: [coming], intentIdentifiers: [], options: [])
        center.setNotificationCategories([category])
        AlarmPlayer.installNotificationSound()
        center.getNotificationSettings { settings in
            if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
                DispatchQueue.main.async { application.registerForRemoteNotifications() }
            }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in AppModel.shared.didReceivePushToken(token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in AppModel.shared.show("Notifications Apple indisponibles : \(error.localizedDescription)") }
    }

    // App open: show our own alarm screen instead of the banner for calls.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let info = notification.request.content.userInfo
        if info["type"] as? String == "caregiver-alert" {
            Task { @MainActor in
                let model = AppModel.shared
                model.triggerAlarm(AlertItem(
                    id: info["alertId"] as? String ?? UUID().uuidString,
                    linkId: model.links.first(where: { $0.channel == info["channel"] as? String })?.id ?? "",
                    patientName: info["profileName"] as? String ?? "Patient",
                    message: notification.request.content.body,
                    createdAt: Date()
                ))
            }
            completionHandler([])
            return
        }
        if info["type"] as? String == "caregiver-message" {
            // The live connection already shows it.
            completionHandler([.list])
            return
        }
        completionHandler([.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let alertId = info["alertId"] as? String ?? ""
        let channel = info["channel"] as? String
        Task { @MainActor in
            let model = AppModel.shared
            if info["type"] as? String == "caregiver-alert" {
                if response.actionIdentifier == Self.comingAction {
                    await model.acknowledgeAndWait(alertId: alertId, channel: channel)
                } else {
                    model.openAlertFromNotification(
                        alertId: alertId,
                        channel: channel ?? "",
                        patientName: info["profileName"] as? String ?? "Patient",
                        message: response.notification.request.content.body
                    )
                }
            }
            completionHandler()
        }
    }
}
