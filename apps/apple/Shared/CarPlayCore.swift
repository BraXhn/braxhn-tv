import Foundation

// CarPlay (iPhone): vilka rader som visas i bilen, texterna på dem, ordningen och CarPlays gränser – utan CarPlay och
// UIKit (bara Foundation, ren logik). Mallarna och uppspelningen står i CarPlay.swift; där spelas allt i appens egna
// spelare (MusicPlayer och SpokenPlayer), så kön, Fortsätt lyssna, framstegen och de nedladdade filerna gäller även i
// bilen. Bara ljud: musik, poddar och ljudböcker (Apple tillåter inte video i CarPlay). Provas med XCTest i
// Tests/CarPlayCoreTests.swift (målet CoreTests) och statiskt i test/apple-carplay.test.js. tr = översättningen (L i appen).

enum CarPlayCore {
    // MARK: Flikarna

    enum Tab: String, CaseIterable {
        case resume, music, podcasts, books
    }

    /// Flikarna i bilen. En barnprofil har inga poddar (servern ger en tom lista), som i appen
    static func tabs(kid: Bool) -> [Tab] {
        kid ? [.resume, .music, .books] : Tab.allCases
    }

    static func title(_ t: Tab, tr: (String) -> String = { $0 }) -> String {
        switch t {
        case .resume: return tr("Fortsätt lyssna")
        case .music: return tr("Musik")
        case .podcasts: return tr("Poddar")
        case .books: return tr("Ljudböcker")
        }
    }

    /// Symbolen på fliken (SF Symbols)
    static func symbol(_ t: Tab) -> String {
        switch t {
        case .resume: return "play.circle"
        case .music: return "music.note"
        case .podcasts: return "mic"
        case .books: return "book"
        }
    }

    // MARK: Gränser

    /// CarPlay säger hur många rader och avsnitt en lista får ha (CPListTemplate.maximumItemCount och
    /// maximumSectionCount, mindre under körning i vissa bilar). 0 eller mindre: reserven fallback
    static func limit(_ n: Int, fallback: Int = 12) -> Int { n > 0 ? n : fallback }

    static func capped<T>(_ items: [T], max n: Int) -> [T] { Array(items.prefix(limit(n))) }

    struct Section<T> {
        var title: String?
        var items: [T]
    }

    /// Tomma avsnitt tas bort, högst maxSections avsnitt och högst maxItems rader sammanlagt (de första vinner)
    static func fit<T>(_ sections: [Section<T>], maxItems: Int, maxSections: Int) -> [Section<T>] {
        var left = limit(maxItems)
        var out: [Section<T>] = []
        for s in sections where !s.items.isEmpty {
            guard out.count < limit(maxSections, fallback: 4), left > 0 else { break }
            let items = Array(s.items.prefix(left))
            left -= items.count
            out.append(Section(title: s.title, items: items))
        }
        return out
    }

    // MARK: Nät

    /// Ett fel utan svar från servern (status 0: inget nät, servern nere) visar det som är nedladdat. Ett svar med fel
    /// (t.ex. 403, 500) gör det inte: då säger listan vad som hände
    static func offline(status: Int?) -> Bool { (status ?? 0) == 0 }

    static func loginTitle(tr: (String) -> String = { $0 }) -> String {
        tr("Öppna BraXhn TV på telefonen och logga in.")
    }

    static func offlineNote(tr: (String) -> String = { $0 }) -> String {
        tr("Ingen kontakt med servern – visar det som är nedladdat.")
    }

    static func emptyText(offline: Bool, tr: (String) -> String = { $0 }) -> String {
        offline ? tr("Inget nedladdat att spela utan nät.") : tr("Inget här ännu.")
    }

    // MARK: Fortsätt lyssna

    enum Kind: Equatable { case book, episode, music }

    /// En rad i Fortsätt lyssna: en påbörjad ljudbok eller ett påbörjat poddavsnitt (serverns listening i /api/home, eller
    /// en nedladdad fil utan nät), eller musiken som ligger i spelaren
    struct Resume: Equatable {
        let kind: Kind
        let id: Int
        var title: String
        var subtitle: String?
        var podcast: Int? = nil
        var duration: Double? = nil
        var position: Double? = nil
        /// Senast lyssnat (unix-sekunder) för en nedladdad fil utan nät
        var at: Double? = nil
        var key: String { (kind == .book ? "b" : kind == .episode ? "p" : "m") + String(id) }
    }

    /// Det som ligger i spelaren först (det man nyss lyssnade på), sedan serverns lista; samma bok eller avsnitt en gång
    static func resume(current: Resume?, listening: [Resume]) -> [Resume] {
        var seen = Set<String>()
        return ([current].compactMap { $0 } + listening).filter { seen.insert($0.key).inserted }
    }

    /// Utan nät: de nedladdade böckerna och avsnitten som är påbörjade (senast lyssnat först), sedan de andra i
    /// nedladdningarnas ordning. En fil som lyssnats nästan klart (sista halvminuten) räknas inte som påbörjad
    static func offlineResume(_ downloaded: [Resume]) -> [Resume] {
        func started(_ r: Resume) -> Bool {
            guard let p = r.position, p > 5 else { return false }
            guard let d = r.duration, d > 0 else { return true }
            return p < d - 30
        }
        let begun = downloaded.filter(started).sorted { ($0.at ?? 0) > ($1.at ?? 0) }
        return begun + downloaded.filter { !started($0) }
    }

    /// "Ljudbok · 20 min kvar", "Avsnitt · Poddens namn · 12 min kvar" eller "Musik · Artisten"
    static func resumeDetail(_ r: Resume, tr: (String) -> String = { $0 }) -> String {
        let what: String
        switch r.kind {
        case .book: what = tr("Ljudbok")
        case .episode: what = tr("Avsnitt")
        case .music: what = tr("Musik")
        }
        return join([what, r.subtitle, left(duration: r.duration, position: r.position, tr: tr)])
    }

    /// "20 min kvar" när något är påbörjat och inte slut, annars nil
    static func left(duration: Double?, position: Double?, tr: (String) -> String = { $0 }) -> String? {
        guard let rest = RuntimeCore.remaining(runtime: duration, position: position, watched: false),
              let a = RuntimeCore.amount(rest, tr: tr) else { return nil }
        return String(format: tr("%@ kvar"), a)
    }

    // MARK: Poddar

    struct Episode: Equatable {
        let id: Int
        var title: String
        var published: Double?
        var duration: Double?
        var position: Double
        var played: Bool
    }

    /// Nyaste först; avsnitt utan datum sist, och samma datum: högst id först (senast tillagt)
    static func newestFirst(_ list: [Episode]) -> [Episode] {
        list.sorted { a, b in
            switch (a.published, b.published) {
            case let (x?, y?) where x != y: return x > y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return a.id > b.id
            }
        }
    }

    /// Avsnittets rad: "Spelad · 12 dec · 45 min", "12 dec · 20 min kvar" eller "Ny · 12 dec · 45 min". published i
    /// sekunder eller millisekunder sedan 1970
    static func episodeDetail(_ e: Episode, now: Date = Date(), locale: Locale = .autoupdatingCurrent,
                              timeZone: TimeZone = .autoupdatingCurrent, tr: (String) -> String = { $0 }) -> String {
        let begun = !e.played && e.position > 0
        let state: String? = e.played ? tr("Spelad") : begun ? nil : tr("Ny")
        let time = begun ? left(duration: e.duration, position: e.position, tr: tr) : RuntimeCore.amount(e.duration, tr: tr)
        return join([state, day(e.published, now: now, locale: locale, timeZone: timeZone), time])
    }

    /// Poddens rad: "Upphovet · 3 nya"
    static func podcastDetail(author: String?, unplayed: Int?, tr: (String) -> String = { $0 }) -> String {
        let n = unplayed ?? 0
        return join([author, n > 0 ? String(format: tr("%d nya"), n) : nil])
    }

    /// "12 dec" (i år) eller "12 dec 2025"; nil när datumet saknas eller är orimligt
    static func day(_ published: Double?, now: Date = Date(), locale: Locale = .autoupdatingCurrent,
                    timeZone: TimeZone = .autoupdatingCurrent) -> String? {
        guard var s = published, s.isFinite, s > 0 else { return nil }
        if s > 1e12 { s /= 1000 } // millisekunder (som avsnittsraden i Listen.swift)
        let d = Date(timeIntervalSince1970: s)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = timeZone
        f.setLocalizedDateFormatFromTemplate(cal.component(.year, from: d) == cal.component(.year, from: now) ? "dMMM" : "dMMMy")
        return f.string(from: d).replacingOccurrences(of: ".", with: "")
    }

    // MARK: Ljudböcker och musik

    /// Bokens rad: "Författaren · 3 h 20 min kvar", "Författaren · Lyssnad" eller "Författaren · 9 h 5 min"
    static func bookDetail(author: String?, duration: Double?, position: Double, finished: Bool, tr: (String) -> String = { $0 }) -> String {
        let state = finished ? tr("Lyssnad") : left(duration: duration, position: position, tr: tr) ?? RuntimeCore.amount(duration, tr: tr)
        return join([author, state])
    }

    /// "Artisten · Albumet"
    static func trackDetail(artist: String?, album: String?) -> String { join([artist, album]) }

    /// "Artisten · 2021"
    static func albumDetail(artist: String?, year: Int?) -> String { join([artist, year.map(String.init)]) }

    /// "12 låtar"
    static func tracksText(_ n: Int?, tr: (String) -> String = { $0 }) -> String? {
        guard let n, n > 0 else { return nil }
        return String(format: tr("%d låtar"), n)
    }

    // MARK: Spelas nu

    /// Nästa hastighet för ljudböcker och poddar (knappen i Spelas nu): samma steg som appen, runt till början
    static func nextSpeed(_ s: Float) -> Float {
        let steps = NowPlayingCore.speeds
        guard let i = steps.firstIndex(where: { $0 >= s - 0.01 }) else { return steps[0] }
        if abs(steps[i] - s) > 0.01 { return steps[i] } // mellan två steg: nästa steg uppåt
        return steps[(i + 1) % steps.count]
    }

    /// Knapparna i Spelas nu: hastighet för tal, blanda och upprepa för musik
    enum Control: Equatable { case rate, shuffle, repeating }

    static func controls(spoken: Bool) -> [Control] { spoken ? [.rate] : [.shuffle, .repeating] }

    // MARK: Hjälp

    static func join(_ parts: [String?]) -> String {
        parts.compactMap { $0?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
