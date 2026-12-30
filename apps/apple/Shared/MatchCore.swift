import Foundation

// Fel titel? Välj rätt film eller serie (bara Foundation – ren logik). En administratör kan rätta en film eller serie som
// matchats mot fel titel, som "Fel titel?" på webben (web/js/views/item.js matchItem). GET /api/items/:id/match söker:
// utan sökord söker servern på mappens eller filens titel och år och svarar med dem i query, så att fälten kan fyllas i.
// POST /api/items/:id/match med tmdbId väljer titeln och låser matchningen; med unlock: true matchas titeln automatiskt
// igen vid nästa skanning. Servern kräver rättigheten curate (administratör). Vyn: Match.swift, knappen på titelsidan:
// DetailView.swift (matchButton). Provas med XCTest i Tests/MatchCoreTests.swift (målet CoreTests) och statiskt i
// test/apple-match.test.js. tr = översättningen (L i appen).

/// En träff i sökningen (server/scanner.js tmdbHit): poster är en hel adress hos TMDB
struct MatchHit: Decodable, Hashable, Identifiable {
    let id: Int
    let title: String
    let year: Int?
    let original: String?
    let overview: String?
    let poster: String?
}

/// Det som sökningen gav: titeln den är matchad mot nu, om matchningen är låst och vad servern sökte på
struct MatchReply: Decodable {
    struct Query: Decodable {
        let q: String?
        let year: Int?
    }
    let current: Int?
    let locked: Bool?
    let query: Query?
    let results: [MatchHit]?
}

enum MatchCore {
    /// Adressen för sökningen och valet
    static func path(_ id: Int) -> String { "/api/items/\(id)/match" }

    /// Valet syns bara för administratörer och bara för filmer och serier (inte avsnitt)
    static func canMatch(isAdmin: Bool, isEpisode: Bool) -> Bool { isAdmin && !isEpisode }

    /// Frågan till sökningen. Första gången (first) utan sökord: servern söker på mappens eller filens titel och år.
    /// Annars sökorden och året (tomt år = alla år).
    static func query(_ q: String, year: String, first: Bool) -> [(name: String, value: String)] {
        if first { return [] }
        let y = parseYear(year).map(String.init) ?? ""
        return [("q", q.trimmingCharacters(in: .whitespacesAndNewlines)), ("year", y)]
    }

    /// Året i fältet: fyra siffror mellan 1870 och 2100, annars inget år
    static func parseYear(_ s: String) -> Int? {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count == 4, let y = Int(t), (1870...2100).contains(y) else { return nil }
        return y
    }

    /// Kan man söka? Minst ett tecken (utan mellanslag runt)
    static func canSearch(_ q: String) -> Bool { !q.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Kroppen när en titel väljs
    static func pickBody(_ tmdbId: Int) -> [String: Any] { ["tmdbId": tmdbId] }

    /// Kroppen för Lås upp (automatisk matchning)
    static func unlockBody() -> [String: Any] { ["unlock": true] }

    /// Fälten efter första sökningen: serverns förslag, annars titelns namn och år
    static func fields(_ r: MatchReply, title: String, year: Int?) -> (q: String, year: String) {
        let q = r.query?.q.flatMap { $0.isEmpty ? nil : $0 } ?? title
        let y = r.query?.year ?? (r.query == nil ? year : nil)
        return (q, y.map(String.init) ?? "")
    }

    /// Rubriken: "Välj rätt film" eller "Välj rätt serie"
    static func title(isShow: Bool, tr: (String) -> String = { $0 }) -> String {
        tr(isShow ? "Välj rätt serie" : "Välj rätt film")
    }

    /// Texten under knappen på titelsidan
    static func buttonTitle(tr: (String) -> String = { $0 }) -> String { tr("Fel titel?") }

    /// Är träffen den titel som filmen eller serien är matchad mot nu?
    static func isCurrent(_ hit: MatchHit, _ r: MatchReply?) -> Bool { r?.current != nil && hit.id == r?.current }

    /// Raden under titeln: "1999 · The Matrix" (originaltiteln bara när den skiljer sig från titeln)
    static func detail(_ hit: MatchHit) -> String {
        var bits: [String] = []
        if let y = hit.year { bits.append(String(y)) }
        if let o = hit.original?.trimmingCharacters(in: .whitespacesAndNewlines), !o.isEmpty, o != hit.title { bits.append(o) }
        return bits.joined(separator: " · ")
    }

    /// Beskrivningen, kort: nil när den saknas
    static func overview(_ hit: MatchHit) -> String? {
        let o = (hit.overview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return o.isEmpty ? nil : o
    }

    /// Affischens adress (bara TMDB:s https). large: en större storlek (Apple TV), w342 i stället för w154
    static func posterURL(_ s: String?, large: Bool = false) -> URL? {
        guard let s, s.hasPrefix("https://image.tmdb.org/") else { return nil }
        return URL(string: large ? s.replacingOccurrences(of: "/t/p/w154/", with: "/t/p/w342/") : s)
    }

    /// Texten om låset (nil = inte låst)
    static func lockText(_ r: MatchReply?, tr: (String) -> String = { $0 }) -> String? {
        r?.locked == true ? tr("Matchningen är låst och ändras inte vid omskanning.") : nil
    }

    /// Uppläst text för en träff: "The Matrix, 1999, The Matrix, vald nu"
    static func accessibilityLabel(_ hit: MatchHit, current: Bool, tr: (String) -> String = { $0 }) -> String {
        var bits = [hit.title]
        let d = detail(hit)
        if !d.isEmpty { bits.append(d.replacingOccurrences(of: " · ", with: ", ")) }
        if current { bits.append(tr("vald nu")) }
        return bits.joined(separator: ", ")
    }
}
