import Foundation
#if os(iOS)
import UIKit
import UserNotifications
#endif

/// Push-notiser (APNs) via BraXhn Relay på iPhone och iPad. Reglerna står i PushCore.swift, servern i server/push.js.
///
/// - Appen ber om enhetens token när användaren har tillåtit notiser och skickar den till servern efter inloggningen,
///   vid profilbyte och vid varje start (`sync`, från BraXhnTVApp.swift). Servern skickar via reläet, som har Apples
///   nyckel – utan relä med push händer ingenting, och appen fungerar som förut.
/// - Vid utloggning glömmer servern enheten själv (inloggningen tas bort), och appen glömmer vad den skickat.
/// - Ett tryck på en notis om ett ärende sätter `AppModel.openSupportTicket` och skickar `.bxOpenSupportTicket`;
///   BraXhnTVApp.swift öppnar då Mina ärenden.
/// - Tillåtelse frågas efter att man skickat ett ärende (`ask`, Feedback.swift) – då vet man varför appen frågar.
/// Apple TV har inga push-notiser: där gör allt här ingenting.
@MainActor
final class PushRegistration {
    static let shared = PushRegistration()
    private weak var model: AppModel?
    private var deviceToken: String?
    private var sentKey: String?
    /// Ett tryck på en notis innan modellen fanns (appen startades av trycket): öppnas vid första sync
    private var pendingTicket: Int?

    /// Inloggningen ändrades eller appen startade: registrera enheten om notiser är tillåtna
    func sync(_ model: AppModel) {
        self.model = model
        if let id = pendingTicket { pendingTicket = nil; model.openSupportTicket = id }
        #if os(iOS)
        guard model.isLoggedIn else { sentKey = nil; return }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status = settings.authorizationStatus
            Task { @MainActor in
                if status == .authorized || status == .provisional || status == .ephemeral {
                    // Ger application(_:didRegisterForRemoteNotificationsWithDeviceToken:) direkt om enheten redan har en token
                    UIApplication.shared.registerForRemoteNotifications()
                } else if status == .denied {
                    await self.unregister()
                }
            }
        }
        #endif
    }

    /// Fråga om tillåtelse för notiser och registrera om svaret är ja. Frågan ställs på ett ställe i appen
    /// (SupportWatch.askPermission, bara om inget val gjorts än); sync registrerar enheten när notiser är tillåtna.
    func ask(_ model: AppModel) {
        self.model = model
        SupportWatch.shared.askPermission { granted in if granted { self.sync(model) } }
    }

    /// Apple gav enhetens token (AppDelegate)
    func didRegister(_ data: Data) {
        deviceToken = PushCore.hex(data)
        Task { await send() }
    }

    /// Utloggad: servern har redan glömt enheten (inloggningen togs bort), nästa inloggning registrerar igen
    func loggedOut() { sentKey = nil }

    private func send() async {
        guard let m = model, m.isLoggedIn, let auth = m.token, let device = deviceToken else { return }
        let key = PushCore.registrationKey(server: m.server, auth: auth, device: device)
        if key == sentKey { return }
        #if DEBUG
        let env = PushCore.environment(debug: true)
        #else
        let env = PushCore.environment(debug: false)
        #endif
        #if os(iOS)
        let platform = PushCore.platform(isPad: UIDevice.current.userInterfaceIdiom == .pad)
        #else
        let platform = PushCore.platform(isPad: false)
        #endif
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        do {
            try await m.post("/api/push/register", PushCore.registerBody(token: device, env: env, platform: platform, appVersion: version))
            sentKey = key
        } catch {
            // En äldre server utan push (404) eller inget nät: inget att visa, nästa start försöker igen
        }
    }

    /// Notiser avstängda i Inställningar: servern glömmer enheten
    private func unregister() async {
        guard let m = model, m.isLoggedIn, sentKey != nil || deviceToken != nil else { return }
        var body: [String: Any] = [:]
        if let d = deviceToken { body["token"] = d }
        _ = try? await m.deleteWithBody("/api/push/register", body)
        sentKey = nil
    }

    /// Ett tryck på en notis (AppDelegate): öppna det den gäller
    func open(_ info: [AnyHashable: Any]) {
        // En egen önskan: Önskningar med raden markerad (BraXhnTVApp.swift visar sidan när någon är inloggad)
        if case .request(let rid) = PushCore.target(info) { RequestsWatch.shared.show(request: rid); return }
        guard case .supportTicket(let id) = PushCore.target(info) else { return }
        if let m = model { m.openSupportTicket = id } else { pendingTicket = id }
        NotificationCenter.default.post(name: .bxOpenSupportTicket, object: nil, userInfo: ["id": id])
    }
}

extension Notification.Name {
    /// Ett tryck på en notis om ett ärende (userInfo["id"] = ärendets nummer) – Mina ärenden kan visa just det
    static let bxOpenSupportTicket = Notification.Name("bxOpenSupportTicket")
}

/// Ärendet som en notis vill öppna, som `sheet(item:)` i BraXhnTVApp.swift behöver
struct SupportTicketLink: Identifiable, Equatable {
    let id: Int
}
