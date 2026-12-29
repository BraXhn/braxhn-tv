import SwiftUI
#if os(iOS)
import UserNotifications
import BackgroundTasks
#endif

// Notis när ett eget feedbackärende har uppdaterats (teamet har svarat, ändrat status eller en administratör har svarat
// eller öppnat det igen). Servern skickar ingenting själv: appen frågar GET /api/support/count vid start, när den kommer
// tillbaka i förgrunden, var 5:e minut medan den är öppen (BraXhnTVApp.swift) och i bakgrunden när systemet tillåter
// (BGAppRefreshTask, bara iPhone och iPad). Ökar updates hämtas Mina ärenden och varje ny uppdatering ger en lokal notis
// på enheten. Reglerna (vad som är nytt, texten, vad som redan visats per server och profil): SupportNotifyCore.swift.
// Ett tryck på notisen öppnar Mina ärenden vid ärendet. På Apple TV visas bara siffran under Inställningar → Feedback.
// Appen frågar om lov att visa notiser först när man skickat ett ärende eller öppnar Mina ärenden – aldrig vid start.

/// Ärendet som ska visas efter ett tryck på notisen (0 = bara Mina ärenden)
struct SupportOpen: Identifiable, Equatable {
    let id: Int
}

extension Ticket {
    /// Den olästa uppdateringen som SupportNotifyCore räknar med (nil = läst eller inget har hänt)
    var news: SupportNews? {
        guard unread, let u = lastUpdate else { return nil }
        let subject = (title ?? "").isEmpty ? text : (title ?? "")
        return SupportNews(id: id, status: u.status, text: u.text ?? "", ts: u.ts, version: u.version, subject: subject)
    }
}

@MainActor
final class SupportWatch: ObservableObject {
    static let shared = SupportWatch()
    /// Egna ärenden med en oläst uppdatering (siffran på fliken Mer och vid Mina ärenden)
    @Published private(set) var updates = 0
    /// Notisen trycktes: Mina ärenden visas (BraXhnTVApp.swift)
    @Published var opening: SupportOpen?
    private var checking = false

    /// Servern och profilen som kontrollerades senast i förgrunden – bakgrundskontrollen använder samma
    private static let lastServerKey = "supportWatch.server"
    private static let lastProfileKey = "supportWatch.profile"

    // MARK: Kontrollen

    /// Kontrollerar med den inloggade profilen
    func check(_ model: AppModel) async {
        guard model.isLoggedIn, let uid = model.user?.id else { return }
        let server = model.server
        UserDefaults.standard.set(server, forKey: Self.lastServerKey)
        UserDefaults.standard.set(uid, forKey: Self.lastProfileKey)
        await run(server: server, profile: uid) { path in try await model.data(path) }
    }

    /// Var 5:e minut medan appen är öppen. Avbryts när servern eller profilen byts (.task(id:) i BraXhnTVApp.swift).
    func poll(_ model: AppModel) async {
        updates = 0 // aldrig förra profilens siffra
        while !Task.isCancelled {
            await check(model)
            try? await Task.sleep(nanoseconds: UInt64(SupportNotifyCore.interval * 1_000_000_000))
        }
    }

    /// Siffran, och notiser för det som är nytt (ärenden och egna önskemål). Ger false när servern inte gick att nå.
    @discardableResult
    private func run(server: String, profile: Int, fetch: (String) async throws -> Data) async -> Bool {
        guard !checking else { return true }
        checking = true
        defer { checking = false }
        let ok = await runSupport(server: server, profile: profile, fetch: fetch)
        await runRequests(server: server, profile: profile, fetch: fetch)
        return ok
    }

    /// Egna önskemål: en lokal notis för varje steg som serverns push inte fick fram (RequestsCore.newSteps), som reserv
    /// när push inte är inställt. Bara när profilen får önska; första gången sparas allt utan notiser.
    private func runRequests(server: String, profile: Int, fetch: (String) async throws -> Data) async {
        guard let data = try? await fetch("/api/requests"),
              let o = try? JSONDecoder().decode(RequestsCore.Overview.self, from: data), o.canRequest else { return }
        let key = RequestsCore.shownKey(server: server, profile: profile)
        let (notes, shown) = RequestsCore.newSteps(o.items, profile: profile, shown: RequestsCore.decodeShown(UserDefaults.standard.data(forKey: key)))
        UserDefaults.standard.set(RequestsCore.encodeShown(shown), forKey: key)
        #if os(iOS)
        for n in notes { await Self.post(n, key: key) }
        #else
        _ = notes // Apple TV: inga notiser
        #endif
    }

    private func runSupport(server: String, profile: Int, fetch: (String) async throws -> Data) async -> Bool {
        guard let data = try? await fetch("/api/support/count"),
              let count = try? JSONDecoder().decode(SupportCount.self, from: data) else { return false }
        updates = count.updates ?? 0
        let key = SupportNotifyCore.storeKey(server: server, profile: profile)
        guard SupportNotifyCore.needsList(updates: count.updates) else {
            // Allt är läst: det sparade behövs inte (en ny uppdatering har alltid en senare tid)
            if count.updates != nil { UserDefaults.standard.removeObject(forKey: key) }
            return true
        }
        guard let listData = try? await fetch("/api/support"),
              let list = try? JSONDecoder().decode(TicketList.self, from: listData) else { return false }
        let news = list.tickets.compactMap(\.news)
        let shown = SupportNotifyCore.decode(UserDefaults.standard.data(forKey: key))
        let fresh = SupportNotifyCore.fresh(news, shown: shown)
        UserDefaults.standard.set(SupportNotifyCore.encode(SupportNotifyCore.remember(news, in: shown)), forKey: key)
        #if os(iOS)
        for n in fresh { await Self.post(n, key: key) }
        #else
        _ = fresh // Apple TV: bara siffran
        #endif
        return true
    }

    /// Mina ärenden har visat ärendena: de olästa markeras som sedda på servern och siffran räknas ned
    func seen(_ tickets: [Ticket], model: AppModel) async {
        let ids = tickets.filter(\.unread).map(\.id)
        guard !ids.isEmpty else { return }
        for id in ids { try? await model.post("/api/support/\(id)/seen") }
        updates = max(0, updates - ids.count)
    }

    /// Ett tryck på notisen
    func show(ticket id: Int) { opening = SupportOpen(id: id) }

    // MARK: Notiserna (iPhone och iPad)

    /// Frågar om lov att visa notiser – bara om inget val gjorts än (efter ett skickat ärende och i Mina ärenden)
    /// then: true när användaren just sa ja (Push.swift registrerar då enheten för push från reläet)
    func askPermission(then: (@MainActor (Bool) -> Void)? = nil) {
        #if os(iOS)
        Task { @MainActor in
            let center = UNUserNotificationCenter.current()
            guard await center.notificationSettings().authorizationStatus == .notDetermined else { return }
            let granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
            then?(granted)
        }
        #endif
    }

    /// Rubriken på svenska eller engelska
    static func title(_ h: SupportNotifyCore.Headline) -> String {
        switch h {
        case .answered: return L("Ditt ärende har fått svar")
        case .needInfo: return L("Teamet behöver mer information om ditt ärende")
        case .fixed(.some(let v)): return String(format: L("Ditt ärende är åtgärdat i %@"), v)
        case .fixed(.none): return L("Ditt ärende är åtgärdat")
        case .working: return L("Ditt ärende åtgärdas")
        case .approved: return L("Ditt ärende är skickat till teamet")
        case .rejected: return L("Ditt ärende har avslagits")
        case .reopened: return L("Ditt ärende har öppnats igen")
        case .updated: return L("Ditt ärende har uppdaterats")
        }
    }

    #if os(iOS)
    private static func post(_ n: SupportNews, key: String) async {
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional || status == .ephemeral else { return }
        let content = UNMutableNotificationContent()
        content.title = title(SupportNotifyCore.headline(n))
        content.body = SupportNotifyCore.body(n)
        content.sound = .default
        content.threadIdentifier = "support"
        content.userInfo = ["supportTicket": n.id]
        let request = UNNotificationRequest(identifier: SupportNotifyCore.notificationId(storeKey: key, n), content: content, trigger: nil)
        try? await center.add(request)
    }

    /// Ett steg i en egen önskan (samma text som serverns push); ett tryck öppnar Önskningar
    private static func post(_ n: RequestsCore.StepNote, key: String) async {
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional || status == .ephemeral else { return }
        let content = UNMutableNotificationContent()
        content.title = RequestsCore.noteTitle(n.step, tr: L)
        content.body = RequestsCore.noteBody(n, tr: L)
        content.sound = .default
        content.threadIdentifier = "requests"
        content.userInfo = RequestsCore.noteInfo(n)
        let request = UNNotificationRequest(identifier: RequestsCore.noteId(storeKey: key, n), content: content, trigger: nil)
        try? await center.add(request)
    }

    // MARK: Start och bakgrunden (iPhone och iPad)

    /// Från AppDelegate när appen startar: bakgrundskontrollen måste registreras innan starten är klar
    nonisolated static func launch() {
        UNUserNotificationCenter.current().delegate = supportReceiver
        BGTaskScheduler.shared.register(forTaskWithIdentifier: SupportNotifyCore.taskId, using: nil) { task in
            scheduleBackground()
            let work = Task { @MainActor in
                let ok = await SupportWatch.shared.checkInBackground()
                task.setTaskCompleted(success: ok)
            }
            task.expirationHandler = { work.cancel() }
        }
    }

    /// Ber systemet om en bakgrundskontroll (när appen läggs undan och efter varje bakgrundskontroll)
    nonisolated static func scheduleBackground() {
        let r = BGAppRefreshTaskRequest(identifier: SupportNotifyCore.taskId)
        r.earliestBeginDate = Date(timeIntervalSinceNow: SupportNotifyCore.backgroundDelay)
        try? BGTaskScheduler.shared.submit(r)
    }

    /// Bakgrundskontrollen: den sparade servern och inloggningen, utan resten av appen (ingen utloggning vid fel)
    func checkInBackground() async -> Bool {
        let d = UserDefaults.standard
        guard let server = d.string(forKey: "server"), !server.isEmpty, server == d.string(forKey: Self.lastServerKey),
              let token = Keychain.read("token") else { return false }
        let profile = d.integer(forKey: Self.lastProfileKey)
        guard profile > 0 else { return false }
        return await run(server: server, profile: profile) { path in
            try await Self.backgroundGet(server: server, token: token, path: path)
        }
    }

    nonisolated private static func backgroundGet(server: String, token: String, path: String) async throws -> Data {
        guard let u = URL(string: server + path) else { throw URLError(.badURL) }
        var r = URLRequest(url: u)
        r.timeoutInterval = 20
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: r)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
    #endif
}

#if os(iOS)
/// Notisernas mottagare, den enda i appen: lokala notiser och push (delegate är svag – den här håller den kvar)
private let supportReceiver = SupportNotificationReceiver()

/// Tar emot notiserna: visas som banner även när appen är öppen, och ett tryck öppnar ärendet
final class SupportNotificationReceiver: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        // Lokal notis (supportTicket) eller push från reläet (kind: support, id – PushCore.target)
        var id = info["supportTicket"] as? Int
        if id == nil, case .supportTicket(let p) = PushCore.target(info) { id = p }
        if let id { Task { @MainActor in SupportWatch.shared.show(ticket: id) } }
        // Push om en egen önskan (kind: request, id): Önskningar med raden markerad
        if case .request(let rid) = PushCore.target(info) { Task { @MainActor in RequestsWatch.shared.show(request: rid) } }
        // Push om ett nytt svar på ett omdöme (kind: review, id = titeln): titelsidan
        if case .reviewItem(let iid) = PushCore.target(info) { Task { @MainActor in ReviewsWatch.shared.show(item: iid) } }
        completionHandler()
    }
}
#endif

// MARK: - Siffran

private struct SupportBadge: ViewModifier {
    @ObservedObject private var watch = SupportWatch.shared
    @ViewBuilder func body(content: Content) -> some View {
        #if os(iOS)
        content.badge(watch.updates)
        #else
        content
        #endif
    }
}

extension View {
    /// Antalet egna ärenden med en oläst uppdatering som märke på fliken (fliken Mer på iPhone och iPad)
    func supportBadge() -> some View { modifier(SupportBadge()) }
}

/// Liten siffra bredvid Mina ärenden
struct SupportCountBadge: View {
    let count: Int
    var body: some View {
        Text(verbatim: count > 99 ? "99+" : String(count))
            .font(.caption2.bold())
            .foregroundStyle(.white)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(Capsule().fill(Color.red))
            .accessibilityLabel(String(format: L("%d uppdaterade ärenden"), count))
    }
}
