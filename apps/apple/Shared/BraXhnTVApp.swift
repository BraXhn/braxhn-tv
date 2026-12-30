import SwiftUI
#if os(iOS)
import UserNotifications
#endif

@main
struct BraXhnTVApp: App {
    @StateObject private var model = AppModel.shared
    /// Notiser och siffran för egna feedbackärenden (SupportWatch.swift)
    @StateObject private var supportWatch = SupportWatch.shared
    /// Ett tryck på en push om en egen önskan (Requests.swift)
    @StateObject private var requestsWatch = RequestsWatch.shared
    @StateObject private var reviewsWatch = ReviewsWatch.shared
    @Environment(\.scenePhase) private var phase
    #if os(iOS)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    /// Inbjudan och anslut-länkar (Invite.swift)
    @StateObject private var links = AppLinks.shared
    #endif
    var body: some Scene {
        WindowGroup {
            RootView()
                #if os(iOS)
                // En länk fyllde i serverns adress: inloggningssidan byggs om och visar den (Invite.swift)
                .id(links.generation)
                #endif
                .environmentObject(model)
                .preferredColorScheme(.dark)
                // Nedladdningarna (iPhone/iPad) och köade positioner gäller profilen som är inloggad (Offline.swift);
                // på iPhone/iPad återansluter det också till nedladdningarnas bakgrundssession direkt vid start
                .onAppear { OfflineProfile.changed(model) }
                // Köade positioner skickas och den automatiska offline-synken körs när appen kommer till förgrunden
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
                    PendingPositions.shared.flush()
                    Task { await SupportWatch.shared.check(model) }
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
                // Push om en egen önskan (godkänd, nekad, laddas ner, finns): Önskningar med raden markerad
                .sheet(item: Binding(get: { model.isLoggedIn ? requestsWatch.opening : nil }, set: { requestsWatch.opening = $0 })) { o in
                    NavigationStack {
                        RequestsView(focus: o.id)
                            .withRoutes()
                            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { requestsWatch.opening = nil } } }
                    }
                    .environmentObject(model)
                }
                // Push om ett nytt svar på ett omdöme: titelsidan (omdömena står längst ned)
                .sheet(item: Binding(get: { model.isLoggedIn ? reviewsWatch.opening : nil }, set: { reviewsWatch.opening = $0 })) { o in
                    NavigationStack {
                        ItemDetailView(id: o.id)
                            .withRoutes()
                            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { reviewsWatch.opening = nil } } }
                    }
                    .environmentObject(model)
                }
                #endif
                // Egna feedbackärenden: vid start och var 5:e minut, om igen när servern eller profilen byts
                .task(id: "\(model.isLoggedIn) \(model.server) \(model.user?.id ?? 0)") { await SupportWatch.shared.poll(model) }
                #if os(iOS)
                // Bakgrundskontrollen när appen läggs undan (systemet väljer när den körs)
                .onChange(of: phase) { p in if p == .background && model.isLoggedIn { SupportWatch.scheduleBackground() } }
                #endif
                // Ett tryck på notisen: Mina ärenden vid ärendet
                .sheet(item: Binding(get: { model.isLoggedIn ? supportWatch.opening : nil }, set: { supportWatch.opening = $0 })) { o in
                    NavigationStack {
                        TicketsView(focus: o.id)
                            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { supportWatch.opening = nil } } }
                    }
                    .environmentObject(model)
                }
                #if os(iOS)
                // braxhntv://invite och braxhntv://connect från webbens inbjudningssida (Invite.swift)
                .modifier(AppLinkHandling(model: model))
                #endif
        }
    }
}

#if os(iOS)
/// Systemet startar appen i bakgrunden när en nedladdning blivit klar. Återanslut till sessionen så att
/// filen flyttas på plats direkt (inte först när appen öppnas), och meddela systemet när allt är hanterat.
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// Notiser för feedbackärenden, bakgrundskontrollen och tryck på notiser (lokala och push) – SupportWatch.swift.
    /// Måste registreras under starten
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        SupportWatch.launch()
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
}
#endif
