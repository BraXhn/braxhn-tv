import Foundation

// Önska från Sök: hittar sökningen inte det man letar efter visas förslag att önska under träffarna, en rubrik per typ
// (filmer, serier, poddar och musik), från GET /api/requests/suggest. Filmer och serier är samma träffar som på
// sidan Önskningar (RequestsCore.Hit, brickorna Önska/Önskad/Finns). En podd läggs till hela (prenumeration, servern
// hämtar avsnitten), och musik önskas som album: söker man på en låt föreslås albumet som låten finns på, och som
// reserv en singel eller EP med låten (servern väljer, server/songalbum.js). Här står de rena reglerna (bara
// Foundation): avkodningen, rubrikerna, texterna och knappen. Vyerna: RequestSuggest.swift. Testas i
// Tests/RequestSuggestCoreTests.swift.

enum RequestSuggestCore {
    /// Så länge väntar förslagen efter att sökningen i biblioteket är klar (sekunder): förslagen frågar flera tjänster
    static let delay: Double = 0.6

    // MARK: Svaret

    /// En podd ur Apples poddkatalog (via servern). added = poddens id när den redan är tillagd.
    struct Podcast: Decodable, Identifiable, Hashable {
        var title: String = ""
        var author: String = ""
        var feed: String = ""
        var genre: String = ""
        var episodes: Int = 0
        /// Omslaget via servern (/api/podcasts/search/art?u=…), hämtas med bildtoken
        var art: String?
        var added: Int?
        var id: String { feed }

        init(title: String = "", author: String = "", feed: String, genre: String = "", episodes: Int = 0, art: String? = nil, added: Int? = nil) {
            self.title = title; self.author = author; self.feed = feed; self.genre = genre; self.episodes = episodes; self.art = art; self.added = added
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            title = sgText(c, .title) ?? ""
            author = sgText(c, .author) ?? ""
            feed = sgText(c, .feed) ?? ""
            genre = sgText(c, .genre) ?? ""
            episodes = sgInt(c, .episodes) ?? 0
            art = sgText(c, .art)
            added = sgInt(c, .added).flatMap { $0 > 0 ? $0 : nil }
        }

        private enum Keys: String, CodingKey { case title, author, feed, genre, episodes, art, added }
    }

    /// Ett album eller en artist från Lidarr. song = låten man sökte på (albumet den finns på), single = reserven
    /// (låten finns bara på en singel eller EP).
    struct Music: Decodable, Identifiable, Hashable {
        var kind: String = "album"
        var mbid: String = ""
        var title: String = ""
        var artist: String = ""
        var year: Int?
        /// Lidarrs typ (Album, Single, EP …)
        var type: String?
        var overview: String = ""
        /// Omslaget via servern (/api/lidarr/cover?u=…), hämtas med bildtoken
        var poster: String?
        /// Finns i musikbiblioteket (som profilen får se)
        var inLibrary = false
        /// Önskans status, om någon redan önskat den
        var request: String?
        var song: String?
        var single = false
        var id: String { kind + ":" + mbid }

        init(kind: String = "album", mbid: String, title: String = "", artist: String = "", year: Int? = nil, type: String? = nil,
             poster: String? = nil, inLibrary: Bool = false, request: String? = nil, song: String? = nil, single: Bool = false) {
            self.kind = kind; self.mbid = mbid; self.title = title; self.artist = artist; self.year = year; self.type = type
            self.poster = poster; self.inLibrary = inLibrary; self.request = request; self.song = song; self.single = single
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            kind = sgText(c, .kind) == "artist" ? "artist" : "album"
            mbid = sgText(c, .mbid) ?? ""
            title = sgText(c, .title) ?? ""
            artist = sgText(c, .artist) ?? ""
            year = sgInt(c, .year).flatMap { $0 > 0 ? $0 : nil }
            type = sgText(c, .type)
            overview = sgText(c, .overview) ?? ""
            poster = sgText(c, .poster)
            // { album: id } eller { artist: id }
            inLibrary = ((try? c.decodeIfPresent([String: Int].self, forKey: .inLibrary)) ?? nil)?.isEmpty == false
            request = sgText(c, .request)
            song = sgText(c, .song)
            single = ((try? c.decodeIfPresent(Bool.self, forKey: .single)) ?? nil) ?? false
        }

        private enum Keys: String, CodingKey { case kind, mbid, title, artist, year, type, overview, poster, inLibrary, request, song, single }
    }

    /// GET /api/requests/suggest. nil = typen går inte här (inte inställd eller inte tillåten), tom = inga förslag.
    struct Reply: Decodable {
        var movies: [RequestsCore.Hit]?
        var shows: [RequestsCore.Hit]?
        var podcasts: [Podcast]?
        var music: [Music]?
        /// Varför en låt inte gick att önska: "noAlbum" eller "notInLidarr"
        var musicNote: String?

        init(movies: [RequestsCore.Hit]? = nil, shows: [RequestsCore.Hit]? = nil, podcasts: [Podcast]? = nil, music: [Music]? = nil, musicNote: String? = nil) {
            self.movies = movies; self.shows = shows; self.podcasts = podcasts; self.music = music; self.musicNote = musicNote
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            movies = Self.list(c, .movies, RequestsCore.Hit.self)?.filter { $0.id > 0 }
            shows = Self.list(c, .shows, RequestsCore.Hit.self)?.filter { $0.id > 0 }
            podcasts = Self.list(c, .podcasts, Podcast.self)?.filter { $0.feed.hasPrefix("http") }
            music = Self.list(c, .music, Music.self)?.filter { !$0.mbid.isEmpty }
            musicNote = sgText(c, .musicNote)
        }

        /// En post som inte går att läsa tas bort, inte hela listan
        private static func list<T: Decodable>(_ c: KeyedDecodingContainer<Keys>, _ k: Keys, _ t: T.Type) -> [T]? {
            guard let raw = (try? c.decodeIfPresent([RequestsCore.Failable<T>].self, forKey: k)) ?? nil else { return nil }
            return raw.compactMap { $0.value }
        }

        private enum Keys: String, CodingKey { case movies, shows, podcasts, music, musicNote }
    }

    // MARK: Rubrikerna

    enum Section: String, CaseIterable, Equatable { case movies, shows, podcasts, music }

    /// Rubrikerna som har förslag, i ordning. Musik visas även utan träffar när en låt inte gick att önska (förklaringen).
    static func sections(_ r: Reply) -> [Section] {
        var out: [Section] = []
        if !(r.movies ?? []).isEmpty { out.append(.movies) }
        if !(r.shows ?? []).isEmpty { out.append(.shows) }
        if !(r.podcasts ?? []).isEmpty { out.append(.podcasts) }
        if !(r.music ?? []).isEmpty || (r.music != nil && noteText(r.musicNote) != nil) { out.append(.music) }
        return out
    }

    static func title(_ s: Section, tr: (String) -> String = { $0 }) -> String {
        switch s {
        case .movies: return tr("Filmer att önska")
        case .shows: return tr("Serier att önska")
        case .podcasts: return tr("Poddar att lägga till")
        case .music: return tr("Musik att önska")
        }
    }

    /// Titlar som redan finns i biblioteket sist (de syns oftast redan bland träffarna ovanför)
    static func ordered(_ hits: [RequestsCore.Hit]) -> [RequestsCore.Hit] {
        hits.filter { $0.inLibrary == nil } + hits.filter { $0.inLibrary != nil }
    }

    // MARK: Musik

    /// Raden under titeln: "Album · ABBA · 1976", "Singel · Robyn", "Artist"
    static func musicLine(_ m: Music, tr: (String) -> String = { $0 }) -> String {
        if m.kind == "artist" { return tr("Artist") }
        var parts = [musicType(m, tr: tr)]
        if !m.artist.isEmpty { parts.append(m.artist) }
        if let y = m.year { parts.append(String(y)) }
        return parts.joined(separator: " · ")
    }

    static func musicType(_ m: Music, tr: (String) -> String = { $0 }) -> String {
        switch (m.type ?? "").lowercased() {
        case "single": return tr("Singel")
        case "ep": return tr("EP")
        default: return tr("Album")
        }
    }

    /// Raden på kortet: "ABBA · Har låten Dancing Queen", "Robyn · Singel med låten Dansa", "ABBA · Album · 1976", "Artist"
    static func cardLine(_ m: Music, tr: (String) -> String = { $0 }) -> String {
        if m.kind == "artist" { return tr("Artist") }
        guard let s = m.song, !s.isEmpty else { return musicLine(m, tr: tr) }
        let why = m.single ? String(format: tr("%@ med låten %@"), musicType(m, tr: tr), s) : String(format: tr("Har låten %@"), s)
        return [m.artist, why].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// Varför just det här albumet: "Har låten Dancing Queen" eller reserven "Låten finns bara som singel"
    static func songLine(_ m: Music, tr: (String) -> String = { $0 }) -> String? {
        guard let s = m.song, !s.isEmpty else { return nil }
        if m.single { return String(format: tr("Låten %@ finns inte på något album – önska singeln eller EP:n i stället."), s) }
        return String(format: tr("Har låten %@"), s)
    }

    /// Förklaringen när en låt inte gick att önska alls
    static func noteText(_ note: String?, tr: (String) -> String = { $0 }) -> String? {
        switch note {
        case "noAlbum": return tr("Låten finns inte på något album eller någon singel som går att önska. Prova att söka på artisten i stället.")
        case "notInLidarr": return tr("Albumet med låten går inte att önska just nu. Prova att söka på albumets eller artistens namn.")
        case "slow": return tr("Musiksökningen tog för lång tid. Försök igen om en stund.")
        default: return nil
        }
    }

    // MARK: Knappen

    enum Action: Equatable {
        /// Går att önska eller lägga till
        case request
        /// Redan önskad, tillagd eller i biblioteket: texten
        case status(String)
    }

    static func action(for m: Music, tr: (String) -> String = { $0 }) -> Action {
        if m.inLibrary { return .status(tr("Finns i musikbiblioteket")) }
        if let st = m.request { return .status(st == "pending" ? tr("Önskad – väntar på svar") : RequestsCore.statusText(st, tr: tr)) }
        return .request
    }

    static func action(for p: Podcast, tr: (String) -> String = { $0 }) -> Action {
        p.added != nil ? .status(tr("Tillagd – finns under Lyssna")) : .request
    }

    /// Brickan på omslaget
    static func badge(for m: Music, tr: (String) -> String = { $0 }) -> RequestsCore.Badge {
        if m.inLibrary { return RequestsCore.Badge(text: tr("Finns"), symbol: "checkmark.circle.fill", tone: .ok) }
        if m.request != nil { return RequestsCore.Badge(text: tr("Önskad"), symbol: "clock.fill", tone: .info) }
        return RequestsCore.Badge(text: tr("Önska"), symbol: "plus", tone: .action)
    }

    static func badge(for p: Podcast, tr: (String) -> String = { $0 }) -> RequestsCore.Badge {
        p.added != nil ? RequestsCore.Badge(text: tr("Tillagd"), symbol: "checkmark.circle.fill", tone: .ok)
            : RequestsCore.Badge(text: tr("Lägg till"), symbol: "plus", tone: .action)
    }

    /// Texten på knappen i detaljarket
    static func buttonTitle(for m: Music, tr: (String) -> String = { $0 }) -> String {
        m.kind == "artist" ? tr("Önska artisten") : m.single ? tr("Önska singeln") : tr("Önska albumet")
    }

    /// Vad som händer efter tryck (under knappen)
    static func buttonHint(for m: Music, autoApprove: Bool, tr: (String) -> String = { $0 }) -> String {
        let what = m.kind == "artist" ? tr("Alla artistens album önskas.") : tr("Hela albumet önskas, inte bara en låt.")
        return what + " " + (autoApprove ? tr("Godkänns direkt och börjar laddas ner.") : tr("En administratör tittar på önskan."))
    }

    static func podcastLine(_ p: Podcast, tr: (String) -> String = { $0 }) -> String {
        var parts: [String] = []
        if !p.author.isEmpty { parts.append(p.author) }
        if p.episodes > 0 { parts.append(p.episodes == 1 ? tr("1 avsnitt") : String(format: tr("%d avsnitt"), p.episodes)) }
        return parts.joined(separator: " · ")
    }

    /// Kroppen till POST /api/music-requests
    static func body(for m: Music) -> [String: Any] { ["kind": m.kind, "mbid": m.mbid] }

    /// Efter en önskan: kortet visar den nya statusen
    static func applying(status: String, to m: Music) -> Music {
        var x = m
        if status == "available" { x.inLibrary = true } else { x.request = status }
        return x
    }

    /// Efter att podden lagts till
    static func applying(added id: Int, to p: Podcast) -> Podcast {
        var x = p
        x.added = id > 0 ? id : p.added
        return x
    }

    /// Tillgänglighetsetikett för ett kort: "Arrival, Album · ABBA · 1976, Önska"
    static func cardLabel(_ title: String, _ line: String, badge: RequestsCore.Badge) -> String {
        [title, line, badge.text].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

private func sgText<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ k: K) -> String? {
    guard let s = (try? c.decodeIfPresent(String.self, forKey: k)) ?? nil else { return nil }
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? nil : t
}

private func sgInt<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ k: K) -> Int? {
    if let i = (try? c.decodeIfPresent(Int.self, forKey: k)) ?? nil { return i }
    if let d = (try? c.decodeIfPresent(Double.self, forKey: k)) ?? nil, d.isFinite, abs(d) < 1e15 { return Int(d) }
    return nil
}
