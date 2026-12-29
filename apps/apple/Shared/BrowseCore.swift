import Foundation

// Bläddrandet utan SwiftUI (bara Foundation – ren logik, testas i Tests/BrowseCoreTests.swift):
// bildstorlek ur serverns fasta bredder, hjältens titlar på startsidan, bibliotekets sortering och filter som fråga,
// bokstavsregistret, senaste sökningar och etiketterna för bild och ljud på titelsidan.

enum BrowseCore {
    // MARK: Bilder

    /// Serverns fasta bredder för ?w= (server/imgsize.js SIZES)
    static let imageWidths: [Int] = [160, 240, 320, 480, 720, 1280]

    /// Minsta bredd som räcker för så många bildpunkter (lite marginal), annars den största
    static func imageVariant(forPixels px: Double) -> Int {
        imageWidths.first { Double($0) >= px * 0.92 } ?? imageWidths[imageWidths.count - 1]
    }

    // MARK: Startsidans hjälte

    /// Titlarna i hjälten: listorna turvis (den nyaste i varje bibliotek först), bara de som duger (t.ex. har en
    /// bakgrundsbild), varje titel en gång och högst max stycken.
    static func heroPicks<T>(_ lists: [[T]], id: (T) -> Int, ok: (T) -> Bool, max: Int) -> [T] {
        var out: [T] = []
        var seen = Set<Int>()
        let longest = lists.map(\.count).max() ?? 0
        var i = 0
        while i < longest && out.count < max {
            for l in lists where i < l.count && out.count < max {
                let x = l[i]
                if ok(x) && seen.insert(id(x)).inserted { out.append(x) }
            }
            i += 1
        }
        return out
    }

    // MARK: Biblioteket

    /// Sorteringarna som servern har (/api/libraries/:id/items sort=), i menyns ordning
    static let sorts: [String] = ["title", "added", "year", "rating", "lastwatched", "duration"]

    /// Ordningen som ska gälla när man väljer sorteringen: titel A–Ö, annars nyast/högst först
    static func defaultOrder(_ sort: String) -> String { sort == "title" ? "asc" : "desc" }

    /// Bibliotekets val i menyn
    struct LibraryFilter: Equatable {
        var sort = "title"
        var order = "asc"
        var genre: String? = nil
        /// Decenniet, t.ex. 1990 (1990–1999)
        var decade: Int? = nil
        var unwatched = false
        var inProgress = false

        /// Något filter (inte sorteringen) är valt
        var active: Bool { genre != nil || decade != nil || unwatched || inProgress }
        var activeCount: Int { (genre != nil ? 1 : 0) + (decade != nil ? 1 : 0) + (unwatched || inProgress ? 1 : 0) }
    }

    /// Frågan till /api/libraries/:id/items för valen och sidan (limit/offset). Okända värden ignorerar servern.
    /// collections = filmer i samma samling som ett kort (collections=1, limit/offset räknar då kort)
    static func libraryQuery(_ f: LibraryFilter, limit: Int, offset: Int, collections: Bool = false) -> [URLQueryItem] {
        var q = [URLQueryItem(name: "sort", value: f.sort), URLQueryItem(name: "order", value: f.order)]
        if let g = f.genre { q.append(URLQueryItem(name: "genre", value: g)) }
        if let d = f.decade {
            q.append(URLQueryItem(name: "yearMin", value: String(d)))
            q.append(URLQueryItem(name: "yearMax", value: String(d + 9)))
        }
        if f.inProgress { q.append(URLQueryItem(name: "filter", value: "inprogress")) }
        else if f.unwatched { q.append(URLQueryItem(name: "filter", value: "unwatched")) }
        if collections { q.append(URLQueryItem(name: "collections", value: "1")) }
        q.append(URLQueryItem(name: "limit", value: String(limit)))
        q.append(URLQueryItem(name: "offset", value: String(offset)))
        return q
    }

    // MARK: Samlingar

    /// Inställningen per bibliotek (som webbens cols.<id>): filmer i samma samling som ett kort. Saknas = på.
    static func collectionsKey(_ library: Int) -> String { "library.collections.\(library)" }

    /// Samlingar finns bara i filmbibliotek (servern ignorerar collections=1 för andra)
    static func groupsCollections(libraryType: String, setting: Bool) -> Bool { libraryType == "movie" && setting }

    /// Åren på samlingskortet: "2010–2024", ett år, eller tomt när åren saknas
    static func yearSpan(_ years: [Int]?) -> String {
        guard let y = years, let lo = y.min(), let hi = y.max() else { return "" }
        return lo == hi ? String(lo) : "\(lo)–\(hi)"
    }

    /// Decennierna mellan två år, nyast först (1987–2024 → 2020, 2010, 2000, 1990, 1980)
    static func decades(min: Int?, max: Int?) -> [Int] {
        guard let lo = min, let hi = max, lo > 1800, hi >= lo, hi < 3000 else { return [] }
        return Array(stride(from: hi / 10 * 10, through: lo / 10 * 10, by: -10))
    }

    // MARK: Bokstavsregistret

    /// Bokstäverna i registret (svenska: Å, Ä och Ö sist, "#" för siffror och tecken)
    static let letters: [String] = ["#"] + "ABCDEFGHIJKLMNOPQRSTUVWXYZÅÄÖ".map { String($0) }

    /// Bokstaven som en titel sorteras under: inledande "The ", "A ", "An " och "En ", "Ett ", "Den ", "Det " räknas
    /// inte (som serverns sort_title, server/itemmeta.js), accenter tas bort utom på å, ä och ö
    static func letter(_ title: String) -> String {
        var t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        for p in ["The ", "A ", "An ", "En ", "Ett ", "Den ", "Det "] where t.count > p.count && t.lowercased().hasPrefix(p.lowercased()) {
            t = String(t.dropFirst(p.count))
            break
        }
        guard let c = t.first else { return "#" }
        let up = String(c).uppercased()
        if ["Å", "Ä", "Ö"].contains(up) { return up }
        let plain = up.folding(options: [.diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        if plain == "Æ" { return "Ä" }
        if plain == "Ø" { return "Ö" }
        return letters.contains(plain) && plain != "#" ? plain : "#"
    }

    /// Första index för varje bokstav som finns i listan (titlarna i den ordning de visas)
    static func letterIndex(_ titles: [String]) -> [String: Int] {
        var out: [String: Int] = [:]
        for (i, t) in titles.enumerated() {
            let l = letter(t)
            if out[l] == nil { out[l] = i }
        }
        return out
    }

    /// Registret visas när listan är sorterad på titel A–Ö och är så lång att det lönar sig
    static func showsLetters(sort: String, order: String, count: Int) -> Bool {
        sort == "title" && order == "asc" && count > 30
    }

    /// Bokstäverna som går att välja. complete = hela listan är hämtad: då bara de som har titlar (de andra visas
    /// nedtonade); annars alla, eftersom resten av listan hämtas när man väljer en bokstav.
    static func selectableLetters(_ index: [String: Int], complete: Bool) -> Set<String> {
        complete ? Set(index.keys) : Set(letters)
    }

    /// Bokstaven att hoppa till: den valda om den finns, annars närmaste efter (sist: närmaste före)
    static func nearestLetter(_ wanted: String, in index: [String: Int]) -> String? {
        guard let w = letters.firstIndex(of: wanted) else { return nil }
        for l in letters[w...] where index[l] != nil { return l }
        for l in letters[..<w].reversed() where index[l] != nil { return l }
        return nil
    }

    // MARK: Sök

    /// Senaste sökningar: den nya först, samma sökning (oavsett skiftläge) bara en gång, högst limit
    static func recentSearches(adding q: String, to list: [String], limit: Int = 10) -> [String] {
        let t = q.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count >= 2 else { return list }
        return Array(([t] + list.filter { $0.lowercased() != t.lowercased() }).prefix(limit))
    }

    // MARK: Titelsidan

    /// Bildkvaliteten: "4K", "1080p", "720p" eller "SD" ur bildens mått (nil = okänt)
    static func resolution(width: Int?, height: Int?) -> String? {
        let w = width ?? 0, h = height ?? 0
        guard w > 0 || h > 0 else { return nil }
        if w >= 3200 || h >= 1600 { return "4K" }
        if w >= 1800 || h >= 900 { return "1080p" }
        if w >= 1200 || h >= 650 { return "720p" }
        return "SD"
    }

    /// HDR-etiketten: "Dolby Vision", "HDR10", "HLG" eller "HDR" (nil = SDR/okänt)
    static func hdrLabel(_ hdr: String?) -> String? {
        guard let h = hdr?.lowercased(), !h.isEmpty, h != "sdr" else { return nil }
        if h.contains("dovi") || h.contains("dolby") || h == "dv" { return "Dolby Vision" }
        if h.contains("hdr10+") || h.contains("hdr10plus") { return "HDR10+" }
        if h.contains("hdr10") { return "HDR10" }
        if h.contains("hlg") { return "HLG" }
        return "HDR"
    }

    /// Ljudets etikett ur spårens kanaler och namn: "Atmos", "7.1", "5.1" eller "Stereo" (nil = okänt)
    static func audioLabel(channels: [Int], names: [String]) -> String? {
        if names.contains(where: { $0.lowercased().contains("atmos") }) { return "Atmos" }
        guard let c = channels.max(), c > 0 else { return nil }
        if c >= 8 { return "7.1" }
        if c >= 6 { return "5.1" }
        return c >= 2 ? "Stereo" : "Mono"
    }
}
