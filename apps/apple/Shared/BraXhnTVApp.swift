import SwiftUI
#if os(iOS)
import UserNotifications
#endif

@main
struct BraXhnTVApp: App {
    @StateObject private var model = AppModel()
    #if os(iOS)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    #endif
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.dark)
                // Nedladdningarna (iPhone/iPad) och köade positioner gäller profilen som är inloggad (Offline.swift);
                // på iPhone/iPad återansluter det också till nedladdningarnas bakgrundssession direkt vid start
                .onAppear { OfflineProfile.changed(model) }
                // Köade positioner skickas och den automatiska offline-synken körs när appen kommer till förgrunden
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
                    PendingPositions.shared.flush()
                    #if os(iOS)
                    Task { await Downloads.shared.autoSync(model: model) }
                    // Notiser kan ha slagits på (eller av) i Inställningar medan appen var i bakgrunden
                    PushRegistration.shared.sync(model)
                    #endif
                }
                #if os(iOS)
                .task { await Downloads.shared.autoSync(model: model) }
                // Push-notiser (Push.swift): enheten registreras vid start, inloggning och profilbyte (ny token)
                .onReceive(model.$token) { _ in PushRegistration.shared.sync(model) }
                // Ett tryck på en notis om ett ärende: Mina ärenden (där syns ärendet med svaret)
                .sheet(item: Binding(get: { model.openSupportTicket.map { SupportTicketLink(id: $0) } },
                                     set: { model.openSupportTicket = $0?.id })) { _ in
                    NavigationStack {
                        TicketsView()
                            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { model.openSupportTicket = nil } } }
                    }
                    .environmentObject(model)
                }
                #endif
        }
    }
}

#if os(iOS)
/// Systemet startar appen i bakgrunden när en nedladdning blivit klar. Återanslut till sessionen så att
/// filen flyttas på plats direkt (inte först när appen öppnas), och meddela systemet när allt är hanterat.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // Tryck på notiser (även när appen startas av trycket) och notiser medan appen är öppen
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        BackgroundDownloadEvents.shared.set(completionHandler)
        Task { @MainActor in _ = Downloads.shared }
    }

    // MARK: Push-notiser (Push.swift)

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in PushRegistration.shared.didRegister(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // Ingen push (t.ex. simulatorn eller ett bygge utan push-rätten): appen fungerar som förut
    }

    /// Notisen visas även när appen är öppen
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    /// Ett tryck på notisen: öppna det den gäller (ärendet)
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        Task { @MainActor in
            PushRegistration.shared.open(info)
            completionHandler()
        }
    }
}
#endif
