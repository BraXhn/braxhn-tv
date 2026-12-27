import Foundation

// Notisen när ett eget feedbackärende har uppdaterats, utan UIKit och UserNotifications (bara Foundation – ren logik).
// Servern (server/support.js) ger varje eget ärende unread och lastUpdate { status, text, ts, version? } i GET /api/support,
// och antalet olästa (updates) i GET /api/support/count. Appen (SupportWatch.swift) frågar vid start, när den kommer
// tillbaka, var 5:e minut medan den är öppen och i bakgrunden (BGAppRefreshTask), och visar en lokal notis per ny
// uppdatering. Vad som redan visats sparas per server och profil (UserDefaults), så att varje uppdatering bara ger en
// notis. Texterna väljs här som ett fall (Headline); appen översätter dem (L("…") i SupportWatch.swift).
// Testas i Tests/SupportNotifyCoreTests.swift.

/// En oläst uppdatering i ett eget ärende (ur Ticket.lastUpdate)
struct SupportNews: Equatable {
    let id: Int
    let status: String
    let text: String
    let ts: Int
    let version: String?
    /// Ärendets rubrik eller början av texten – notisens text när uppdateringen inte har något svar
    let subject: String
}

enum SupportNotifyCore {
    /// Hur ofta appen frågar medan den är öppen
    static let interval: TimeInterval = 5 * 60
    /// Tidigast så här länge efter att appen lagts undan får systemet köra bakgrundskontrollen
    static let backgroundDelay: TimeInterval = 15 * 60
    /// Bakgrundskontrollen (BGTaskSchedulerPermittedIdentifiers i project.yml)
    static let taskId = "net.braxhn.tv.support"
    /// Högst så många notiser vid ett och samma tillfälle (resten syns i Mina ärenden)
    static let maxAtOnce = 3
    /// Utdraget i notisen
    static let maxText = 140

    /// Det som redan visats: ärende-id (som text, för JSON) → tiden för uppdateringen som visades
    struct Shown: Codable, Equatable {
        var tickets: [String: Int] = [:]
    }

    /// Nyckeln i UserDefaults: en per server och profil
    static func storeKey(server: String, profile: Int) -> String {
        var s = server.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        while s.hasSuffix("/") { s.removeLast() }
        return "supportShown \(s) \(profile)"
    }

    static func decode(_ data: Data?) -> Shown {
        guard let data, let s = try? JSONDecoder().decode(Shown.self, from: data) else { return Shown() }
        return s
    }

    static func encode(_ s: Shown) -> Data? { try? JSONEncoder().encode(s) }

    /// Behöver appen hämta Mina ärenden? Bara när servern säger att något är oläst (äldre servrar: updates saknas → nej)
    static func needsList(updates: Int?) -> Bool { (updates ?? 0) > 0 }

    /// Uppdateringarna som inte har visats än (nyast först, högst maxAtOnce)
    static func fresh(_ news: [SupportNews], shown: Shown) -> [SupportNews] {
        let new = news.filter { n in n.ts > (shown.tickets[String(n.id)] ?? Int.min) }
        return Array(new.sorted { $0.ts != $1.ts ? $0.ts > $1.ts : $0.id > $1.id }.prefix(maxAtOnce))
    }

    /// Kommer ihåg alla olästa uppdateringar som visade (även de som inte fick plats i notiserna). Ärenden som inte
    /// längre är olästa glöms: en ny uppdatering i dem har alltid en senare tid.
    static func remember(_ news: [SupportNews], in shown: Shown) -> Shown {
        var out = Shown()
        for n in news {
            let k = String(n.id)
            out.tickets[k] = max(n.ts, shown.tickets[k] ?? Int.min)
        }
        return out
    }

    /// Notisens rubrik
    enum Headline: Equatable {
        case answered
        case needInfo
        case fixed(String?)
        case working
        case approved
        case rejected
        case reopened
        case updated
    }

    static func headline(_ n: SupportNews) -> Headline {
        let hasText = !excerpt(n.text).isEmpty
        switch n.status {
        case "fixed":
            let v = (n.version ?? "").trimmingCharacters(in: .whitespaces)
            return .fixed(v.isEmpty ? nil : v)
        case "needinfo": return .needInfo
        case "rejected": return .rejected
        case "reopened": return .reopened
        default: break
        }
        if hasText { return .answered }
        switch n.status {
        case "working": return .working
        case "approved": return .approved
        default: return .updated
        }
    }

    /// Notisens text: svaret, annars ärendets rubrik eller början av texten
    static func body(_ n: SupportNews) -> String {
        let t = excerpt(n.text)
        return t.isEmpty ? excerpt(n.subject) : t
    }

    /// Kort utdrag på en rad: radbrytningar och mellanslag i följd blir ett mellanslag, för lång text slutar med …
    static func excerpt(_ s: String, max: Int = maxText) -> String {
        let one = s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        guard one.count > max else { return one }
        let cut = String(one.prefix(Swift.max(1, max - 1)))
        // Helst vid ett ordslut, om det inte kapar bort för mycket
        if let sp = cut.lastIndex(of: " "), cut.distance(from: cut.startIndex, to: sp) > max / 2 {
            return String(cut[..<sp]) + "…"
        }
        return cut + "…"
    }

    /// Notisens id: samma uppdatering ersätter en notis som redan ligger kvar i stället för att visas två gånger
    static func notificationId(storeKey: String, _ n: SupportNews) -> String { "\(storeKey) \(n.id) \(n.ts)" }
}
