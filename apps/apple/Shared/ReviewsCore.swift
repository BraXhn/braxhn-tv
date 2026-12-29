import Foundation

// Omdömen om filmer och serier (server/reviews.js, docs/api.md "Omdömen"): stjärnor 1–5 i halva steg och en valfri
// text som alla som får se titeln kan läsa, med svar i en tråd som en chatt. Bara Foundation (ren logik), så att den
// provas med XCTest i Tests/ReviewsCoreTests.swift (målet CoreTests). Vyerna står i Reviews.swift. tr = översättningen
// (L i appen).

/// Den som skrev ett omdöme eller ett svar
struct ReviewAuthor: Decodable, Equatable {
    let id: Int
    let name: String
}

/// Ett svar i tråden under ett omdöme
struct ReviewReply: Decodable, Identifiable, Equatable {
    let id: Int
    let text: String
    let created: Int
    let by: ReviewAuthor
    var mine: Bool?
    var canDelete: Bool?
}

/// Ett omdöme: stjärnor (1–5 i halva steg), text (kan vara tom) och tråden
struct Review: Decodable, Identifiable, Equatable {
    let id: Int
    let stars: Double
    var text: String?
    let created: Int
    var updated: Int?
    let by: ReviewAuthor
    var mine: Bool?
    var canDelete: Bool?
    var replies: [ReviewReply]?
}

/// Svaret från GET/PUT/DELETE …/reviews och …/replies: hela listan för titeln
struct ReviewList: Decodable, Equatable {
    var itemId: Int?
    let count: Int
    var average: Double?
    let canWrite: Bool
    var maxText: Int?
    var maxReply: Int?
    let reviews: [Review]
}

enum ReviewsCore {
    static let maxText = 1000
    static let maxReply = 500
    /// Så många svar syns innan "Visa alla svar"
    static let shownReplies = 3

    enum Fill: Equatable { case full, half, empty }

    /// Fem stjärnor för ett värde: 3,5 → hel, hel, hel, halv, tom
    static func fills(_ value: Double) -> [Fill] {
        (1...5).map { n in
            let v = Double(n)
            return value >= v ? .full : value >= v - 0.5 ? .half : .empty
        }
    }

    /// Ett giltigt omdöme: 1–5 i halva steg (samma regel som servern, ratings.parseStars)
    static func valid(_ value: Double) -> Bool {
        value.isFinite && value >= 1 && value <= 5 && (value * 2).rounded() == value * 2
    }

    /// Tryck på stjärna n: en annan stjärna ger hela n, samma hela stjärna igen ger en halv (n − 0,5) och den halva
    /// igen hela n. Stjärna 1 går inte under 1 (ett omdöme har minst en stjärna).
    static func tap(_ n: Int, current: Double) -> Double {
        let v = Double(min(5, max(1, n)))
        if current == v && v > 1 { return v - 0.5 }
        return v
    }

    /// Ett halvt steg upp eller ned (Apple TV: vänster och höger, VoiceOver: dra upp och ned), mellan 1 och 5
    static func step(_ value: Double, up: Bool) -> Double {
        if value < 1 { return up ? 1 : 0 }
        return min(5, max(1, value + (up ? 0.5 : -0.5)))
    }

    /// "4,5" med enhetens decimaltecken, "4" utan decimal
    static func starsText(_ value: Double, locale: Locale = .autoupdatingCurrent) -> String {
        let f = NumberFormatter()
        f.locale = locale
        f.minimumFractionDigits = 0
        f.maximumFractionDigits = 1
        return f.string(from: NSNumber(value: value)) ?? String(value)
    }

    /// Antalet: "1 omdöme", "3 omdömen"
    static func countText(_ n: Int, tr: (String) -> String = { $0 }) -> String {
        n == 1 ? tr("1 omdöme") : String(format: tr("%d omdömen"), n)
    }

    /// Raden under rubriken: "4,3 av 5 · 3 omdömen", eller "Inga omdömen än"
    static func summary(count: Int, average: Double?, locale: Locale = .autoupdatingCurrent, tr: (String) -> String = { $0 }) -> String {
        guard count > 0, let a = average else { return tr("Inga omdömen än") }
        return "\(String(format: tr("%@ av 5"), starsText(a, locale: locale))) · \(countText(count, tr: tr))"
    }

    /// Det egna omdömet (servern lägger det först, men appen litar inte på ordningen)
    static func mine(_ list: ReviewList?) -> Review? { list?.reviews.first { $0.mine == true } }

    /// Texten som skickas: utan blanktecken runt om
    static func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Kroppen till PUT /api/items/:id/reviews (nil = stjärnorna är inte giltiga)
    static func putBody(stars: Double, text: String) -> [String: Any]? {
        guard valid(stars) else { return nil }
        return ["stars": stars, "text": String(trimmed(text).prefix(maxText))]
    }

    /// Ett svar kan skickas: något att säga och inte för långt
    static func canSend(_ text: String, max: Int = maxReply) -> Bool {
        let t = trimmed(text)
        return !t.isEmpty && t.count <= max
    }

    /// Svaren som syns: alla när tråden är öppnad eller kort, annars de senaste. hidden = hur många som döljs
    static func visibleReplies(_ replies: [ReviewReply], expanded: Bool, limit: Int = shownReplies) -> (shown: [ReviewReply], hidden: Int) {
        if expanded || replies.count <= limit { return (replies, 0) }
        return (Array(replies.suffix(limit)), replies.count - limit)
    }

    /// Första bokstaven i namnet (den runda bilden), "?" utan namn
    static func initial(_ name: String) -> String {
        guard let c = trimmed(name).first else { return "?" }
        return String(c).uppercased()
    }

    /// "29 dec. 14:05" efter enhetens språk; " · ändrat" när omdömet ändrats mer än en minut efteråt
    static func when(created: Int, updated: Int? = nil, locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent,
                     tr: (String) -> String = { $0 }) -> String {
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = timeZone
        f.setLocalizedDateFormatFromTemplate("dMMMHHmm")
        let d = f.string(from: Date(timeIntervalSince1970: TimeInterval(created)))
        if let u = updated, u > created + 60 { return "\(d) · \(tr("ändrat"))" }
        return d
    }

    /// Texten för skärmläsaren: "4,5 av 5 stjärnor"
    static func starsLabel(_ value: Double, locale: Locale = .autoupdatingCurrent, tr: (String) -> String = { $0 }) -> String {
        value >= 1 ? String(format: tr("%@ av 5 stjärnor"), starsText(value, locale: locale)) : tr("Inga stjärnor valda")
    }
}
