import Foundation

struct UserInfo: Codable, Equatable {
    let id: Int
    let name: String
    let is_admin: Int
    /// Barnprofil och nedladdningsrätt – bara i /api/status (inte i inloggningens svar), saknas hos äldre servrar
    var kid: Bool? = nil
    var canDownload: Bool? = nil
}

struct ServerStatus: Decodable {
    let needsSetup: Bool
    let version: String
    let user: UserInfo?
    let publicUrl: String?
    /// Anslutningen räknas som utanför hemmet (t.ex. via BraXhn Relay); bara när man är inloggad
    let remote: Bool?
    /// Ägarens donationslänk (valfri, nyare servrar) – visas bara i byggen med DONATION_LINK (Views.swift)
    let donateUrl: String?
}

struct LoginResponse: Decodable {
    let token: String
    let user: UserInfo
}

struct Library: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    let type: String
    let count: Int?
}

struct AudioStream: Decodable, Hashable, Identifiable {
    let index: Int
    let codec: String?
    let lang: String?
    let title: String?
    let channels: Int?
    let `default`: Bool?
    var id: Int { index }
    var label: String {
        [lang?.uppercased() ?? L("Ljud"), title, codec?.uppercased(), channels.map { "\($0)ch" }]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

struct SubtitleTrack: Decodable, Hashable, Identifiable {
    let id: String
    let label: String
    let lang: String?
    let forced: Bool?
    let bitmap: Bool?
}

struct Marker: Decodable, Hashable {
    let start: Double
    let end: Double
}

/// Film, serie eller avsnitt. Samma struktur används för listor och detaljvy (detaljfälten är valfria).
struct MediaItem: Decodable, Identifiable, Hashable {
    let id: Int
    let kind: String
    let title: String
    let year: Int?
    let poster: Bool
    let backdrop: Bool
    let thumb: Bool
    let duration: Double?
    /// Speltid före start i hela sekunder: runtime för filmer och avsnitt, episodeRuntime (median) och antal säsonger
    /// för serier. Saknas när längden är okänd och hos äldre servrar (RuntimeCore.swift)
    let runtime: Int?
    let episodeRuntime: Int?
    let seasons: Int?
    let rating: Double?
    let overview: String?
    let hdr: String?
    // avsnitt
    let season: Int?
    let episode: Int?
    let show: Int?
    let showTitle: String?
    // tittarstatus
    let position: Double?
    let watched: Bool?
    let episodes: Int?
    let watchedEpisodes: Int?
    let intro: Marker?
    let recap: Marker?
    let credits: Double?
    // detaljvy
    let children: [MediaItem]?
    let next: MediaItemRef?
    let audio: [AudioStream]?
    /// Ljudspåret efter profilens språk (index i audio; bara i detaljvyn, saknas hos äldre servrar)
    let defaultAudio: Int?
    let subtitles: [SubtitleTrack]?
    let nextId: Int?
    /// Nästa avsnitt för kortet i slutet: namn, nummer och bild (bara i detaljvyn, saknas hos äldre servrar; NextCore.swift)
    let nextEpisode: NextEpisode?
    let prevId: Int?
    let height: Int?
    let cast: [CastMember]?
    /// I Min lista (bara i detaljvyn; saknas hos äldre servrar)
    let inWatchlist: Bool?
    /// Förhandsbilder vid spolning finns (/api/items/:id/trickplay, TrickCore.swift; saknas hos äldre servrar)
    let trickplay: Bool?
    // Titelsidan och korten (Design.swift, DetailView.swift). Alla valfria: äldre servrar saknar dem.
    /// Genrer och åldersgräns (cert = landets märkning, t.ex. "15"; age = åldern som tal)
    let genres: [String]?
    let cert: String?
    let age: Int?
    /// Platshållarfärg ("#rrggbb") medan affischen, bakgrunden eller stillbilden laddas
    let ph: String?
    let phBackdrop: String?
    let phThumb: String?
    /// Bara i /api/items/:id: tagline, logotyp (/api/image/:id/logo) och originaltitel
    let tagline: String?
    let logo: Bool?
    let originalTitle: String?
    let studio: String?
    /// Liknande titlar (film och serie, bara i /api/items/:id)
    let similar: [MediaItem]?
    /// Filens bild och ljud (film och avsnitt, bara i /api/items/:id)
    let width: Int?
    let vcodec: String?
    let acodec: String?

    static func == (a: MediaItem, b: MediaItem) -> Bool { a.id == b.id && a.position == b.position && a.watched == b.watched }
    func hash(into h: inout Hasher) { h.combine(id) }

    var isShow: Bool { kind == "show" }
    var isEpisode: Bool { kind == "episode" }
    var sxe: String {
        guard let s = season, let e = episode else { return "" }
        return String(format: "S%02dE%02d", s, e)
    }
    /// Längden att visa: runtime, annars filens längd (äldre servrar)
    var length: Double? { runtime.map(Double.init) ?? duration }
    var progress: Double {
        guard let p = position, let d = duration, d > 0 else { return 0 }
        return min(1, p / d)
    }
    var subtitleLine: String {
        if isEpisode { return showTitle.map { "\($0) · \(sxe)" } ?? sxe }
        if isShow { return [year.map(String.init), episodes.map { String(format: L("%d avsnitt"), $0) }].compactMap { $0 }.joined(separator: " · ") }
        return year.map(String.init) ?? ""
    }
}

/// "Nästa avsnitt" i serievyn – innehåller bara det vi behöver för att starta uppspelning.
struct CastMember: Decodable, Hashable {
    let id: Int
    let name: String
    let role: String?
    let character: String?
    /// Personen har en bild (/api/people/:pid/image; saknas hos äldre servrar)
    let image: Bool?
}

/// Rollistan som en textrad, t.ex. "Regi: X · Medverkande: A, B, C" (nil om den saknas)
func castLine(_ cast: [CastMember]?) -> String? {
    guard let cast = cast, !cast.isEmpty else { return nil }
    var lead: [String] = []
    for c in cast where (c.role ?? "cast") != "cast" && !lead.contains(c.name) { lead.append(c.name) }
    let actors = cast.filter { ($0.role ?? "cast") == "cast" }.prefix(8).map { $0.name }
    var parts: [String] = []
    if !lead.isEmpty { parts.append((cast.contains { $0.role == "creator" } ? L("Skapad av: ") : L("Regi: ")) + lead.joined(separator: ", ")) }
    if !actors.isEmpty { parts.append(L("Medverkande: ") + actors.joined(separator: ", ")) }
    return parts.isEmpty ? nil : parts.joined(separator: "  ·  ")
}

struct MediaItemRef: Decodable, Hashable {
    let id: Int
    let season: Int?
    let episode: Int?
    let position: Double?
}

struct HomeRow: Decodable, Identifiable {
    let library: Library
    let title: String
    let items: [MediaItem]
    var id: Int { library.id }
}

struct HomeResponse: Decodable {
    let continueWatching: [MediaItem]
    let rows: [HomeRow]
    /// Nya avsnitt av serier man följer (saknas hos äldre servrar)
    let forYou: [MediaItem]?
    // Hyllor som nyare servrar skickar (Home.swift). Alla är valfria och avkodas med try? – ett fält med
    // oväntad form ger bara en hylla mindre, aldrig en tom startsida.
    let watchlist: [MediaItem]?
    let recommended: [MediaItem]?
    let customCollections: [CustomShelf]?
    let upcoming: [UpcomingEntry]?
    let because: [BecauseShelf]?
    let topRated: [MediaItem]?
    let hiddenGems: [MediaItem]?
    let shortTonight: [MediaItem]?
    let onThisDay: [MediaItem]?
    let genreOfDay: GenreShelf?
    let listening: [ListeningEntry]?
    let homeLayout: HomeLayout?
    /// Utvalt enligt Anpassa startsidan: titlar (id) som inte ska visas där, och serverns egna förslag som reserv
    let heroSkip: [Int]?
    let featured: [MediaItem]?
    enum CodingKeys: String, CodingKey {
        case continueWatching = "continue", rows, forYou, watchlist, recommended, customCollections, upcoming, because
        case topRated, hiddenGems, shortTonight, onThisDay, genreOfDay, listening, homeLayout, heroSkip, featured
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        continueWatching = try c.decode([MediaItem].self, forKey: .continueWatching)
        rows = try c.decode([HomeRow].self, forKey: .rows)
        forYou = try c.decodeIfPresent([MediaItem].self, forKey: .forYou)
        watchlist = (try? c.decodeIfPresent([MediaItem].self, forKey: .watchlist)) ?? nil
        recommended = (try? c.decodeIfPresent([MediaItem].self, forKey: .recommended)) ?? nil
        customCollections = (try? c.decodeIfPresent([CustomShelf].self, forKey: .customCollections)) ?? nil
        upcoming = (try? c.decodeIfPresent([UpcomingEntry].self, forKey: .upcoming)) ?? nil
        because = (try? c.decodeIfPresent([BecauseShelf].self, forKey: .because)) ?? nil
        topRated = (try? c.decodeIfPresent([MediaItem].self, forKey: .topRated)) ?? nil
        hiddenGems = (try? c.decodeIfPresent([MediaItem].self, forKey: .hiddenGems)) ?? nil
        shortTonight = (try? c.decodeIfPresent([MediaItem].self, forKey: .shortTonight)) ?? nil
        onThisDay = (try? c.decodeIfPresent([MediaItem].self, forKey: .onThisDay)) ?? nil
        genreOfDay = (try? c.decodeIfPresent(GenreShelf.self, forKey: .genreOfDay)) ?? nil
        listening = (try? c.decodeIfPresent([ListeningEntry].self, forKey: .listening)) ?? nil
        homeLayout = (try? c.decodeIfPresent(HomeLayout.self, forKey: .homeLayout)) ?? nil
        heroSkip = (try? c.decodeIfPresent([Int].self, forKey: .heroSkip)) ?? nil
        featured = (try? c.decodeIfPresent([MediaItem].self, forKey: .featured)) ?? nil
    }
}

struct LibraryItems: Decodable {
    let library: Library
    let items: [LibraryEntry]
    /// Antalet titlar med filtret (när limit/offset eller filter används; Browse.swift LibraryView hämtar sidor)
    let total: Int?
}

struct PlaybackSubtitle: Decodable, Hashable {
    let id: String
    let label: String
    let lang: String?
    let url: String
    /// Tillägg (saknas hos äldre servrar): tvingad, var filen kommer ifrån (embedded/external/downloaded), automatiskt
    /// hämtad från OpenSubtitles ({ exact, sync }: spelaren märker den "kanske inte synkad", PlayerCore.maybeUnsynced) och
    /// key = "<källa>:<filnamn>" (id kan flyttas när en fil tillkommer)
    let forced: Bool?
    let source: String?
    let fetched: SubFetched?
    let key: String?
    /// Tillägg (saknas hos äldre servrar): undertextfilen kan synkas mot ljudet, och synken som servern redan lägger på i
    /// url ({ offset, ratio }, saknas = ingen). sync ändras i spelaren efter Synka automatiskt, Spara och Ångra
    /// (SubSyncCore.swift); Adjust avkodas tolerant, så fel form ger ingen synk i stället för ett fel.
    let syncable: Bool?
    var sync: SubSyncCore.Adjust?
}

/// fetched i undertextlistan: exakt träff mot filen, och serverns synk (queued, running, done, unsure, error)
struct SubFetched: Decodable, Hashable {
    let exact: Bool?
    let sync: String?
}

struct Playback: Decodable {
    let mode: String
    let url: String
    let reasons: [String]
    let subtitles: [PlaybackSubtitle]
    let intro: Marker?
    let recap: Marker?
    let credits: Double?
    let duration: Double?
    let quality: String?
    let remote: Bool?
    let tonemap: Bool?
    let chapters: [Chapter]?
    let audio: [AudioStream]?
    let audioSelected: String?
    /// Bio-läge: trailers/förfilm före filmen (bara med cinema=1 och när bio-läget är på; Player.swift)
    let preroll: [PrerollEntry]?
    /// Kontots val Spela nästa avsnitt automatiskt: { enabled, countdown } (saknas hos äldre servrar; NextCore.swift)
    let autoNext: AutoNext?
    /// Kontots val att hoppa över sammanfattning, intro och eftertexter av sig själv (saknas hos äldre servrar; SkipCore.swift)
    let autoSkip: AutoSkip?
    /// TS-remux av en fil med öppen GOP ("tc", saknas hos äldre servrar): AVPlayer kan inte börja mitt i den – spolning
    /// utanför bufferten startar om strömmen vid målet (SeekCore.GopWatch). gopIdr: andra nyckelbilden (före den IDR)
    let gop: String?
    let gopIdr: Double?
    /// Tillägg (saknas hos äldre servrar): profilens förvalda undertext (ett id i subtitles), språken som servern hämtar
    /// undertext för just nu (spelaren frågar /subfetch tills den finns) och filen som spelas när titeln har flera
    /// versioner (Sök undertext… gäller den filen)
    let defaultSub: String?
    let subsFetching: [String]?
    let version: Int?
    /// Profilens val att synka nedladdade undertexter mot ljudet av sig själv (Mitt konto → Uppspelning; saknas hos
    /// äldre servrar = av; SubSyncCore.wantsAuto)
    let subAutoSync: Bool?
    /// Tillägg (saknas hos äldre servrar): bildundertexterna (PGS) som appen ritar själv ovanpå bilden (BitmapSubCore),
    /// och bildundertexten som servern bränner in i bilden (nil = ingen). En äldre server bränner in även när appen
    /// skickar bsub=1 – då ritar appen inte samma undertext en gång till.
    let imageSubs: [BitmapSubCore.Track]?
    let burn: String?
}

struct Chapter: Decodable, Hashable, Identifiable {
    let start: Double
    let end: Double
    let title: String
    var id: Double { start }
}

struct APIError: LocalizedError {
    let message: String
    var need2fa: Bool = false
    /// Profilbyte (POST /api/profiles/switch): profilen kräver PIN, eller huvudkontots lösenord från en barnprofil
    var needPin: Bool = false
    var needPassword: Bool = false
    /// HTTP-status (0 = inget svar) och serverns felkod (t.ex. "screen_time")
    var status: Int = 0
    var code: String? = nil
    var errorDescription: String? { message }
}

struct TokenResponse: Decodable {
    let token: String
    /// Hur länge bildtoken gäller i sekunder (saknas hos äldre servrar: 7 dagar)
    let ttl: Int?
}

/// Inloggning med kod (POST /api/quickconnect): koden visas på skärmen, nyckeln används för att polla
struct QuickConnectStart: Decodable {
    let secret: String
    let code: String
}

/// Svar från GET /api/quickconnect/:secret – status pending, approved eller expired; token och user bara vid approved
struct QuickConnectPoll: Decodable {
    let status: String
    let token: String?
    let user: UserInfo?
}

/// Svar på framstegsanropen (filmer/avsnitt, ljudböcker, poddavsnitt). stop = sluta spela: Föräldraöversiktens eller
/// administratörens Stoppa, eller skärmtiden (screenTime.allowed = false med en förklaring i message).
struct ProgressReply: Decodable {
    let stop: Bool?
    let screenTime: ScreenTimeInfo?
}

struct ScreenTimeInfo: Decodable {
    let allowed: Bool?
    let message: String?
}

// MARK: - Samlingar (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)

/// Ett kort i biblioteket: en titel, eller (filmbibliotek med collections=1) en samling med två eller fler filmer
/// (kind = "collection"). Äldre servrar skickar bara titlar.
enum LibraryEntry: Decodable, Identifiable, Hashable {
    case item(MediaItem)
    case collection(CollectionCard)

    private enum Keys: String, CodingKey { case kind }

    init(from decoder: Decoder) throws {
        let kind = try decoder.container(keyedBy: Keys.self).decode(String.self, forKey: .kind)
        self = kind == "collection" ? .collection(try CollectionCard(from: decoder)) : .item(try MediaItem(from: decoder))
    }

    /// Titlar och samlingar har var sin nummerserie
    var id: String {
        switch self {
        case .item(let i): return "i\(i.id)"
        case .collection(let c): return "c\(c.id)"
        }
    }

    /// Namnet som registret (A–Ö) sorterar på
    var title: String {
        switch self {
        case .item(let i): return i.title
        case .collection(let c): return c.name
        }
    }
}

/// Samlingskortet i biblioteket (server/routes/library.js collapseCollections). Affischen: /api/collection-image/:id/poster
struct CollectionCard: Decodable, Hashable {
    let id: Int
    let name: String
    let poster: Bool
    let count: Int
    /// Första och sista årtalet (tom när åren saknas)
    let years: [Int]?
}

/// En samling med filmerna i utgivningsordning (/api/collections/:id)
struct CollectionDetail: Decodable {
    let id: Int
    let name: String
    let overview: String?
    let poster: Bool?
    let backdrop: Bool?
    let items: [MediaItem]
}
