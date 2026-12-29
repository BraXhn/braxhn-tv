import Foundation

// Önska filmer och serier, som webben (web/js/views/requests.js och web/js/reqstatus.js): sök i TMDB via servern,
// önska det som saknas och följ önskan tills den finns att titta på. Här står de rena reglerna (bara Foundation):
// avkodningen av svaren, statustexterna, vad knappen vid en sökträff visar, nedladdningsförloppet i ord, vad
// administratören kan göra och felen i ord. Anropen och vyerna: Requests.swift. Testas i Tests/RequestsCoreTests.swift.
//
// Svaren avkodas tolerant: ett fält som saknas eller har fel typ blir standardvärdet, så att en äldre eller nyare
// server aldrig ger en tom vy. Texterna går genom tr (appen skickar L, testerna svenskan som den är).

enum RequestsCore {
    /// Filmer och serier (kind i API:et)
    static let kinds = ["movie", "show"]
    /// Så många obesvarade önskemål får en vanlig profil ha (servern svarar 429 efter det)
    static let maxPending = 20

    // MARK: Svaren

    /// En önskan (GET /api/requests items, svaret på POST /api/requests)
    struct Request: Decodable, Identifiable, Hashable {
        var id: Int = 0
        var kind: String = "movie"
        var tmdbId: Int = 0
        var title: String = ""
        var year: Int?
        var poster: String?
        var overview: String = ""
        var status: String = "pending"
        var note: String?
        var user: String?
        var userId: Int?
        var created: Int?
        /// Stegen som hänt (approved, declined, downloading, available) och de vars push nått fram (nyare servrar)
        var steps: [String] = []
        var pushed: [String] = []

        init(id: Int, kind: String = "movie", tmdbId: Int = 0, title: String = "", year: Int? = nil, poster: String? = nil, overview: String = "",
             status: String = "pending", note: String? = nil, user: String? = nil, userId: Int? = nil, created: Int? = nil,
             steps: [String] = [], pushed: [String] = []) {
            self.id = id; self.kind = kind; self.tmdbId = tmdbId; self.title = title; self.year = year; self.poster = poster
            self.overview = overview; self.status = status; self.note = note; self.user = user; self.userId = userId; self.created = created
            self.steps = steps; self.pushed = pushed
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            id = reqInt(c, .id) ?? 0
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "movie"
            tmdbId = reqInt(c, .tmdbId) ?? 0
            title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
            year = reqInt(c, .year)
            poster = (try? c.decodeIfPresent(String.self, forKey: .poster)) ?? nil
            overview = (try? c.decodeIfPresent(String.self, forKey: .overview)) ?? ""
            status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "pending"
            note = reqText(c, .note)
            user = reqText(c, .user)
            userId = reqInt(c, .userId)
            created = reqInt(c, .created)
            steps = ((try? c.decodeIfPresent([String].self, forKey: .steps)) ?? nil) ?? []
            pushed = ((try? c.decodeIfPresent([String].self, forKey: .pushed)) ?? nil) ?? []
        }

        private enum Keys: String, CodingKey { case id, kind, tmdbId, title, year, poster, overview, status, note, user, userId, created, steps, pushed }
    }

    /// GET /api/requests: får profilen önska, är Radarr/Sonarr inställt, ser man allas önskemål (administratören hemma)
    struct Overview: Decodable {
        var canRequest = false
        var radarr = false
        var sonarr = false
        var autoApprove = false
        var all = false
        var items: [Request] = []

        init(canRequest: Bool = false, radarr: Bool = false, sonarr: Bool = false, autoApprove: Bool = false, all: Bool = false, items: [Request] = []) {
            self.canRequest = canRequest; self.radarr = radarr; self.sonarr = sonarr; self.autoApprove = autoApprove; self.all = all; self.items = items
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            canRequest = (try? c.decodeIfPresent(Bool.self, forKey: .canRequest)) ?? false
            radarr = (try? c.decodeIfPresent(Bool.self, forKey: .radarr)) ?? false
            sonarr = (try? c.decodeIfPresent(Bool.self, forKey: .sonarr)) ?? false
            autoApprove = (try? c.decodeIfPresent(Bool.self, forKey: .autoApprove)) ?? false
            all = (try? c.decodeIfPresent(Bool.self, forKey: .all)) ?? false
            items = ((try? c.decodeIfPresent([Request].self, forKey: .items)) ?? nil)?.filter { $0.id > 0 } ?? []
        }

        private enum Keys: String, CodingKey { case canRequest, radarr, sonarr, autoApprove, all, items }

        /// Laddas något ner av sig självt när det godkänts?
        var downloads: Bool { radarr || sonarr }
    }

    /// En träff i GET /api/requests/search (TMDB:s id, och vad servern vet om den)
    struct Hit: Decodable, Identifiable, Hashable {
        var id: Int = 0
        var kind: String = "movie"
        var title: String = ""
        var original: String?
        var year: Int?
        var overview: String = ""
        var poster: String?
        /// Bakgrundsbilden (TMDB, w780) för detaljarket – nyare servrar
        var backdrop: String?
        /// Titeln i biblioteket (som profilen får se), annars nil
        var inLibrary: Int?
        /// Önskans status, om någon redan önskat den
        var request: String?
        /// Den egna önskans id (administratören: allas) – för nedladdningsstatusen
        var requestId: Int?
        /// Tjänster ni har där den redan finns
        var streaming: [String] = []

        init(id: Int, kind: String = "movie", title: String = "", year: Int? = nil, overview: String = "", poster: String? = nil,
             backdrop: String? = nil, inLibrary: Int? = nil, request: String? = nil, requestId: Int? = nil, streaming: [String] = []) {
            self.id = id; self.kind = kind; self.title = title; self.year = year; self.overview = overview; self.poster = poster
            self.backdrop = backdrop; self.inLibrary = inLibrary; self.request = request; self.requestId = requestId; self.streaming = streaming
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            id = reqInt(c, .id) ?? 0
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "movie"
            title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
            original = reqText(c, .original)
            year = reqInt(c, .year)
            overview = (try? c.decodeIfPresent(String.self, forKey: .overview)) ?? ""
            poster = reqText(c, .poster)
            backdrop = reqText(c, .backdrop)
            inLibrary = reqInt(c, .inLibrary).flatMap { $0 > 0 ? $0 : nil }
            request = reqText(c, .request)
            requestId = reqInt(c, .requestId).flatMap { $0 > 0 ? $0 : nil }
            streaming = ((try? c.decodeIfPresent([String].self, forKey: .streaming)) ?? nil) ?? []
        }

        private enum Keys: String, CodingKey { case id, kind, title, original, year, overview, poster, backdrop, inLibrary, request, requestId, streaming }
    }

    /// Träfflistan: en träff som inte går att läsa tas bort, inte hela listan
    static func decodeHits(_ data: Data) throws -> [Hit] {
        cleanHits(try JSONDecoder().decode([Failable<Hit>].self, from: data))
    }

    /// Träffarna som går att visa (ett TMDB-id och en titel)
    static func cleanHits(_ list: [Failable<Hit>]) -> [Hit] {
        list.compactMap(\.value).filter { $0.id > 0 && !$0.title.isEmpty }
    }

    /// En säsongs avsnitt (serier)
    struct Season: Decodable, Hashable {
        var season: Int = 0
        var have: Int = 0
        var total: Int = 0
        var downloading: Int = 0

        init(season: Int, have: Int, total: Int, downloading: Int = 0) {
            self.season = season; self.have = have; self.total = total; self.downloading = downloading
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            season = reqInt(c, .season) ?? 0
            have = reqInt(c, .have) ?? 0
            total = reqInt(c, .total) ?? 0
            downloading = reqInt(c, .downloading) ?? 0
        }

        private enum Keys: String, CodingKey { case season, have, total, downloading }
    }

    /// Nedladdningsstatus från Radarr/Sonarr (GET /api/requests/progress, items[id])
    struct Download: Decodable, Hashable {
        var state: String = ""
        var service: String = "Radarr"
        var percent: Double?
        var eta: Double?
        var have: Int = 0
        var total: Int = 0
        var downloading: Int = 0
        var queued: Int = 0
        var error: String?
        var reason: String?
        var warning: String?
        var libraryId: Int?
        var seasons: [Season] = []

        init(state: String, service: String = "Radarr", percent: Double? = nil, eta: Double? = nil, have: Int = 0, total: Int = 0,
             downloading: Int = 0, queued: Int = 0, error: String? = nil, reason: String? = nil, warning: String? = nil,
             libraryId: Int? = nil, seasons: [Season] = []) {
            self.state = state; self.service = service; self.percent = percent; self.eta = eta; self.have = have; self.total = total
            self.downloading = downloading; self.queued = queued; self.error = error; self.reason = reason; self.warning = warning
            self.libraryId = libraryId; self.seasons = seasons
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
            service = reqText(c, .service) ?? "Radarr"
            percent = reqNum(c, .percent)
            eta = reqNum(c, .eta)
            have = reqInt(c, .have) ?? 0
            total = reqInt(c, .total) ?? 0
            downloading = reqInt(c, .downloading) ?? 0
            queued = reqInt(c, .queued) ?? 0
            error = reqText(c, .error)
            reason = reqText(c, .reason)
            warning = reqText(c, .warning)
            libraryId = reqInt(c, .libraryId).flatMap { $0 > 0 ? $0 : nil }
            seasons = ((try? c.decodeIfPresent([Failable<Season>].self, forKey: .seasons)) ?? nil)?.compactMap(\.value) ?? []
        }

        private enum Keys: String, CodingKey { case state, service, percent, eta, have, total, downloading, queued, error, reason, warning, libraryId, seasons }

        /// Klar eller borta: ingen idé att fråga igen
        var settled: Bool { state == "available" || state == "gone" }
        /// Förloppsstapeln (0…1) medan något laddas ner eller är pausat, annars nil
        var bar: Double? {
            guard state == "downloading" || state == "paused" else { return nil }
            return max(0, min(1, (percent ?? 0) / 100))
        }
    }

    /// GET /api/requests/progress: { items: { "12": {…} } } → [12: Download]
    struct ProgressReply: Decodable {
        var items: [Int: Download] = [:]

        init(items: [Int: Download] = [:]) { self.items = items }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            let raw = ((try? c.decodeIfPresent([String: Failable<Download>].self, forKey: .items)) ?? nil) ?? [:]
            var out: [Int: Download] = [:]
            for (k, v) in raw { if let id = Int(k), id > 0, let d = v.value { out[id] = d } }
            items = out
        }

        private enum Keys: String, CodingKey { case items }
    }

    // MARK: Statustexter

    /// Hur det går med en önskan (samma texter som webbens REQ_STATUS)
    static func statusText(_ status: String?, tr: (String) -> String = { $0 }) -> String {
        switch status {
        case "pending": return tr("Väntar på godkännande")
        case "approved": return tr("Godkänd")
        case "sent": return tr("Skickad för nedladdning")
        case "available": return tr("Finns att titta på")
        case "declined": return tr("Nekad")
        case "failed": return tr("Misslyckades")
        default: return tr("Önskad")
        }
    }

    enum Tone: Equatable { case ok, warn, err }

    /// Färgen för en status: grön när det går framåt, gul när något väntar eller stoppats
    static func statusTone(_ status: String?) -> Tone {
        switch status {
        case "approved", "sent", "available": return .ok
        case "failed": return .err
        default: return .warn
        }
    }

    /// Färgen för en nedladdningsstatus (som webbens tone i reqstatus.js)
    static func downloadTone(_ state: String) -> Tone {
        switch state {
        case "error", "offline", "gone": return .err
        case "notFound", "unreleased", "paused": return .warn
        default: return .ok
        }
    }

    /// "12 min", "1 h 5 min", "under en minut" (tiden kvar av en nedladdning)
    static func eta(_ seconds: Double, tr: (String) -> String = { $0 }) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "" }
        if seconds < 60 { return tr("under en minut") }
        let m = max(1, Int((seconds / 60).rounded()))
        if m >= 60 {
            return m % 60 == 0 ? String(format: tr("%d h"), m / 60) : String(format: tr("%d h %d min"), m / 60, m % 60)
        }
        return String(format: tr("%d min"), m)
    }

    /// Nedladdningens huvudrad, som webbens dlText: "Laddas ner – 64 %, klar om 12 min"
    static func downloadText(_ d: Download, tr: (String) -> String = { $0 }) -> String {
        let p = Int((d.percent ?? 0).rounded())
        switch d.state {
        case "searching": return tr("Söker…")
        case "queued": return tr("Väntar på nedladdning")
        case "downloading":
            if let e = d.eta, e.isFinite, e >= 0 { return String(format: tr("Laddas ner – %d %%, klar om %@"), p, eta(e, tr: tr)) }
            return String(format: tr("Laddas ner – %d %%"), p)
        case "paused": return String(format: tr("Nedladdningen är pausad – %d %%"), p)
        case "importing": return tr("Läggs in i biblioteket…")
        case "notFound": return String(format: tr("Hittades inte än – %@ letar vidare"), d.service)
        case "unreleased": return d.total == 0 && d.service == "Sonarr" ? tr("Inga avsnitt har sänts än") : tr("Inte utgiven än – laddas ner när den släpps")
        case "error":
            if d.reason == "client" { return tr("Fel: nedladdningsprogrammet svarar inte") }
            if let e = d.error, !e.isEmpty { return String(format: tr("Fel: %@"), e) }
            return tr("Fel vid nedladdningen")
        case "gone": return String(format: tr("Finns inte längre i %@"), d.service)
        case "offline": return String(format: tr("Kan inte nå %@ just nu"), d.service)
        case "available": return tr("Finns nu")
        default: return ""
        }
    }

    /// Serier: "3 av 10 avsnitt klara, 2 laddas ner, 1 väntar" (nil för filmer)
    static func episodeText(_ d: Download, tr: (String) -> String = { $0 }) -> String? {
        guard d.service == "Sonarr", d.total > 0 else { return nil }
        var parts = [d.total == 1 ? String(format: tr("%d av 1 avsnitt klart"), d.have) : String(format: tr("%d av %d avsnitt klara"), d.have, d.total)]
        if d.downloading > 0 { parts.append(String(format: tr("%d laddas ner"), d.downloading)) }
        if d.queued > 0 { parts.append(String(format: tr("%d väntar"), d.queued)) }
        return parts.joined(separator: ", ")
    }

    /// Ofärdiga säsonger när serien har flera: "Säsong 2: 3 av 10 (2 laddas ner) · Säsong 3: 0 av 8" (nil annars)
    static func seasonsText(_ d: Download, tr: (String) -> String = { $0 }) -> String? {
        guard d.seasons.count > 1 else { return nil }
        let open = d.seasons.filter { $0.have < $0.total }.prefix(6)
        guard !open.isEmpty else { return nil }
        return open.map { s in
            let base = String(format: tr("Säsong %d: %d av %d"), s.season, s.have, s.total)
            return s.downloading > 0 ? base + " (" + String(format: tr("%d laddas ner"), s.downloading) + ")" : base
        }.joined(separator: " · ")
    }

    /// Knappen till titeln när något av den finns i biblioteket
    static func watchLabel(_ d: Download, tr: (String) -> String = { $0 }) -> String? {
        guard d.libraryId != nil else { return nil }
        return d.state == "available" ? tr("Finns nu – titta") : tr("Titta på det som finns")
    }

    // MARK: Sökträffar

    /// Vad som visas vid en sökträff
    enum HitAction: Equatable {
        /// Finns redan i biblioteket: öppna titeln
        case open(Int)
        /// Någon har redan önskat den: statusen (eller nedladdningen) i ord
        case status(String, Tone)
        /// Kan önskas (streaming = tjänster ni har där den redan finns)
        case request(streaming: [String])
    }

    static func action(for hit: Hit, download: Download? = nil, tr: (String) -> String = { $0 }) -> HitAction {
        if let id = hit.inLibrary { return .open(id) }
        if let st = hit.request {
            if let d = download, !downloadText(d, tr: tr).isEmpty { return .status(downloadText(d, tr: tr), downloadTone(d.state)) }
            return .status(statusText(st, tr: tr), statusTone(st))
        }
        return .request(streaming: hit.streaming)
    }

    /// Knappens text för ett val ("Finns redan – titta", "Önska") eller statusen
    static func label(_ a: HitAction, tr: (String) -> String = { $0 }) -> String {
        switch a {
        case .open: return tr("Finns redan – titta")
        case .status(let s, _): return s
        case .request: return tr("Önska")
        }
    }

    /// "Finns redan på Netflix, Max" när den finns på en tjänst ni har (nil annars)
    static func streamingText(_ services: [String], tr: (String) -> String = { $0 }) -> String? {
        let s = services.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard !s.isEmpty else { return nil }
        return String(format: tr("Finns redan på %@ – den behöver inte laddas ner"), s.joined(separator: ", "))
    }

    /// Träffen efter en lyckad önskan: statusen och önskans id (för nedladdningen)
    static func applying(_ r: Request, to hit: Hit) -> Hit {
        var h = hit
        h.request = r.status
        if r.id > 0 { h.requestId = r.id }
        return h
    }

    /// Önskningarna vars nedladdning ska visas i träfflistan
    static func progressIds(_ hits: [Hit]) -> [Int] {
        hits.compactMap { $0.request != nil ? $0.requestId : nil }
    }

    /// Kroppen till POST /api/requests (bilden bara från TMDB, som servern kräver)
    static func body(for hit: Hit, kind: String) -> [String: Any] {
        var b: [String: Any] = ["kind": kinds.contains(kind) ? kind : "movie", "tmdbId": hit.id, "title": hit.title, "overview": hit.overview]
        if let y = hit.year, y > 0 { b["year"] = y }
        if let p = hit.poster, isTmdbImage(p) { b["poster"] = p }
        return b
    }

    // MARK: Bilder

    static func isTmdbImage(_ s: String) -> Bool { s.hasPrefix("https://image.tmdb.org/") }

    /// Affischens adress (bara TMDB:s https). large: en större storlek (Apple TV och iPad), w342 i stället för w154
    static func posterURL(_ s: String?, large: Bool = false) -> URL? {
        guard let s, isTmdbImage(s) else { return nil }
        let sized = large ? s.replacingOccurrences(of: "/t/p/w154/", with: "/t/p/w342/") : s
        return URL(string: sized)
    }

    /// Detaljarkets bakgrundsbild (bara TMDB:s https); utan en bakgrund används affischen i större storlek
    static func backdropURL(_ hit: Hit) -> URL? {
        if let b = hit.backdrop, isTmdbImage(b), let u = URL(string: b) { return u }
        return posterURL(hit.poster, large: true)
    }

    // MARK: Sökningen

    /// Så länge väntar sökningen efter senaste tangenten (sekunder)
    static let searchDelay: Double = 0.45

    /// Söks det medan man skriver? Minst två tecken (utan mellanslag runt)
    static func shouldSearch(_ q: String) -> Bool {
        q.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2
    }

    // MARK: Mina önskemål

    /// Önskningarna vars nedladdning följs: skickade, och serier som finns men kan få fler avsnitt
    static func liveIds(_ items: [Request]) -> [Int] {
        items.filter { $0.status == "sent" || ($0.status == "available" && $0.kind == "show") }.map(\.id)
    }

    /// Fråga igen? Så länge något inte är klart (eller borta)
    static func keepPolling(_ got: [Int: Download]) -> Bool { got.values.contains { !$0.settled } }

    /// Vad man kan göra med en önskan i listan
    enum Action: Equatable {
        /// Administratören: Godkänn, Skicka (godkänd men inte skickad) eller Försök igen (misslyckades)
        case approve(String)
        /// Administratören: Neka (bara väntande)
        case decline
        /// Ta bort: administratören allt, andra sin egen väntande
        case delete
    }

    /// admin = administratören hemma (all i GET /api/requests), me = profilens id
    static func actions(for r: Request, admin: Bool, me: Int?, tr: (String) -> String = { $0 }) -> [Action] {
        var out: [Action] = []
        if admin {
            switch r.status {
            case "pending": out.append(.approve(tr("Godkänn")))
            case "approved": out.append(.approve(tr("Skicka")))
            case "failed": out.append(.approve(tr("Försök igen")))
            default: break
            }
            if r.status == "pending" { out.append(.decline) }
        }
        if admin || (me != nil && r.userId == me && r.status == "pending") { out.append(.delete) }
        return out
    }

    static func kindName(_ kind: String, tr: (String) -> String = { $0 }) -> String {
        kind == "show" ? tr("Serie") : tr("Film")
    }

    /// Raden under titeln: "Film · Anna · 12 dec. 2026 · anledningen" (vem bara när man ser allas)
    static func metaLine(_ r: Request, date: String?, showUser: Bool, tr: (String) -> String = { $0 }) -> String {
        var parts = [kindName(r.kind, tr: tr)]
        if showUser, let u = r.user, !u.isEmpty { parts.append(u) }
        if let d = date, !d.isEmpty { parts.append(d) }
        if let n = r.note, !n.isEmpty { parts.append(n) }
        return parts.joined(separator: " · ")
    }

    /// Rubriken på sidan, som webben
    static func intro(_ o: Overview, tr: (String) -> String = { $0 }) -> String {
        o.downloads ? tr("Önska filmer och serier som saknas – de laddas ner automatiskt när de godkänts.") : tr("Önska filmer och serier som saknas.")
    }

    /// Betrodda profiler (och allt när servern godkänner automatiskt): önskan skickas direkt (autoApprove)
    static func autoText(_ o: Overview, tr: (String) -> String = { $0 }) -> String? {
        o.autoApprove ? tr("Godkänns direkt: dina önskemål behöver inte vänta på en administratör.") : nil
    }

    static func listTitle(_ o: Overview, tr: (String) -> String = { $0 }) -> String {
        o.all ? tr("Alla önskemål") : tr("Mina önskemål")
    }

    // MARK: Brickan på korten

    /// Brickans färg: action = går att önska (accentfärgen), info = finns på en tjänst ni har
    enum BadgeTone: Equatable { case action, ok, warn, err, info }

    /// Den korta texten på ett affischkort: "Önska", "Önskad", "Laddas ner 45 %", "Finns – titta", "På Netflix"
    struct Badge: Equatable {
        let text: String
        /// SF Symbol
        let symbol: String
        let tone: BadgeTone
    }

    static func badge(for hit: Hit, download: Download? = nil, tr: (String) -> String = { $0 }) -> Badge {
        if hit.inLibrary != nil { return Badge(text: tr("Finns – titta"), symbol: "play.fill", tone: .ok) }
        if let st = hit.request {
            if let d = download {
                switch d.state {
                case "downloading":
                    return Badge(text: String(format: tr("Laddas ner %d %%"), Int(max(0, min(100, d.percent ?? 0)).rounded())), symbol: "arrow.down.circle.fill", tone: .ok)
                case "paused":
                    return Badge(text: String(format: tr("Pausad %d %%"), Int(max(0, min(100, d.percent ?? 0)).rounded())), symbol: "pause.circle.fill", tone: .warn)
                case "importing": return Badge(text: tr("Läggs in"), symbol: "tray.and.arrow.down.fill", tone: .ok)
                case "available": return Badge(text: tr("Finns nu"), symbol: "checkmark.circle.fill", tone: .ok)
                case "searching", "queued", "notFound": return Badge(text: tr("Letas efter"), symbol: "magnifyingglass", tone: .warn)
                case "unreleased": return Badge(text: tr("Inte utgiven än"), symbol: "calendar", tone: .warn)
                default: break
                }
            }
            switch st {
            case "pending": return Badge(text: tr("Önskad"), symbol: "clock.fill", tone: .warn)
            case "approved": return Badge(text: tr("Godkänd"), symbol: "checkmark", tone: .ok)
            case "sent": return Badge(text: tr("På väg"), symbol: "arrow.down.circle.fill", tone: .ok)
            case "available": return Badge(text: tr("Finns nu"), symbol: "checkmark.circle.fill", tone: .ok)
            case "declined": return Badge(text: tr("Nekad"), symbol: "xmark", tone: .err)
            case "failed": return Badge(text: tr("Misslyckades"), symbol: "exclamationmark.triangle.fill", tone: .err)
            default: return Badge(text: tr("Önskad"), symbol: "clock.fill", tone: .warn)
            }
        }
        let services = hit.streaming.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if let first = services.first {
            return Badge(text: String(format: tr("På %@"), services.count > 1 ? first + " +\(services.count - 1)" : first), symbol: "tv", tone: .info)
        }
        return Badge(text: tr("Önska"), symbol: "plus", tone: .action)
    }

    /// Kortets röst för VoiceOver: "Dune, 2021, Film, Önskad"
    static func cardLabel(_ hit: Hit, badge: Badge, tr: (String) -> String = { $0 }) -> String {
        var parts = [hit.title]
        if let y = hit.year, y > 0 { parts.append(String(y)) }
        parts.append(kindName(hit.kind, tr: tr))
        parts.append(badge.text)
        return parts.joined(separator: ", ")
    }

    // MARK: Grupperna i Mina önskemål

    /// Pågår (godkända, skickade, misslyckade), Väntar (på godkännande), Klara och Nekade
    enum Group: String, CaseIterable, Equatable { case active, pending, done, declined }

    static func group(of status: String) -> Group {
        switch status {
        case "pending": return .pending
        case "available": return .done
        case "declined": return .declined
        default: return .active
        }
    }

    /// Grupperna som har något, i den ordning de visas. Administratören har det som väntar på svar först.
    struct GroupList: Equatable, Identifiable {
        let group: Group
        let items: [Request]
        var id: String { group.rawValue }
    }

    static func grouped(_ items: [Request], admin: Bool) -> [GroupList] {
        let order: [Group] = admin ? [.pending, .active, .done, .declined] : [.active, .pending, .done, .declined]
        return order.compactMap { g in
            let list = items.filter { group(of: $0.status) == g }
            return list.isEmpty ? nil : GroupList(group: g, items: list)
        }
    }

    static func groupTitle(_ g: Group, tr: (String) -> String = { $0 }) -> String {
        switch g {
        case .active: return tr("Pågår")
        case .pending: return tr("Väntar på svar")
        case .done: return tr("Klara")
        case .declined: return tr("Nekade")
        }
    }

    // MARK: Notiser utan push

    // Når serverns push inte fram (push inte inställt, enheten inte registrerad) visar appen samma notis själv när den
    // tittar efter nyheter (SupportWatch.swift: vid start, var 5:e minut och i bakgrunden). Bara egna önskemål, bara
    // steg som servern inte fått fram med push, och varje steg en gång per enhet.

    /// Stegen som ger en notis, i ordning
    static let noteSteps = ["approved", "declined", "downloading", "available"]
    /// Högst så många notiser vid ett och samma tillfälle (resten syns i Mina önskemål)
    static let maxNotesAtOnce = 3

    /// Det som redan visats (eller fanns när appen tittade första gången): "id steg"
    struct Shown: Codable, Equatable {
        var seen: [String] = []
    }

    /// Ett steg att visa som notis
    struct StepNote: Equatable {
        let id: Int
        let step: String
        /// "Titel (år)", som serverns push
        let title: String
    }

    /// Nyckeln i UserDefaults: en per server och profil
    static func shownKey(server: String, profile: Int) -> String {
        var s = server.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        while s.hasSuffix("/") { s.removeLast() }
        return "requestsShown \(s) \(profile)"
    }

    /// nil = inget sparat (första gången)
    static func decodeShown(_ data: Data?) -> Shown? {
        guard let data else { return nil }
        return try? JSONDecoder().decode(Shown.self, from: data)
    }

    static func encodeShown(_ s: Shown) -> Data? { try? JSONEncoder().encode(s) }

    /// "Titel (år)"
    static func displayTitle(_ r: Request) -> String {
        if let y = r.year, y > 0 { return "\(r.title) (\(y))" }
        return r.title
    }

    /// Notiserna att visa och det som ska sparas. Första gången (shown nil) sparas allt som redan hänt, utan notiser.
    /// Önskemål som inte längre finns i listan glöms.
    static func newSteps(_ items: [Request], profile: Int, shown: Shown?) -> (notes: [StepNote], shown: Shown) {
        let own = items.filter { $0.userId == profile && $0.id > 0 }
        var all: [String] = []
        var notes: [StepNote] = []
        let before = Set(shown?.seen ?? [])
        for r in own {
            for step in noteSteps where r.steps.contains(step) {
                let k = "\(r.id) \(step)"
                all.append(k)
                if shown != nil, !before.contains(k), !r.pushed.contains(step) {
                    notes.append(StepNote(id: r.id, step: step, title: displayTitle(r)))
                }
            }
        }
        let ids = Set(own.map { String($0.id) })
        let kept = (shown?.seen ?? []).filter { ids.contains(String($0.split(separator: " ").first ?? "")) }
        let next = Shown(seen: Array(Set(kept + all)).sorted())
        return (Array(notes.prefix(maxNotesAtOnce)), next)
    }

    /// Notisens rubrik, samma som serverns push (requestPushMessage i server/arr.js)
    static func noteTitle(_ step: String, tr: (String) -> String = { $0 }) -> String {
        switch step {
        case "approved": return tr("Din önskan är godkänd")
        case "declined": return tr("Din önskan blev inte av")
        case "downloading": return tr("Nedladdningen har börjat")
        default: return tr("Finns nu att titta på")
        }
    }

    /// Notisens text, samma som serverns push
    static func noteBody(_ n: StepNote, tr: (String) -> String = { $0 }) -> String {
        switch n.step {
        case "approved": return String(format: tr("%@ ska laddas ner. Du får en notis när den finns att titta på."), n.title)
        case "declined": return String(format: tr("%@ läggs inte till just nu. Öppna Önska för att se varför."), n.title)
        case "downloading": return String(format: tr("%@ har hittats och laddas ner nu."), n.title)
        default: return String(format: tr("%@ som du önskade finns nu i biblioteket."), n.title)
        }
    }

    /// Notisens data: ett tryck öppnar Önskningar som pushen gör (PushCore.target)
    static func noteInfo(_ n: StepNote) -> [String: Any] { ["kind": "request", "id": n.id] }

    /// Notisens id (samma steg ersätter, aldrig två)
    static func noteId(storeKey: String, _ n: StepNote) -> String { "\(storeKey) \(n.id) \(n.step)" }

    // MARK: Fel

    /// Var felet kom
    enum Step: Equatable { case load, search, request, approve, decline, delete }

    /// Felet i ord, med vad man kan göra. status = HTTP-status (0 = inget svar), message = serverns förklaring.
    static func errorText(status: Int, message: String?, step: Step, tr: (String) -> String = { $0 }) -> String {
        let msg = message?.trimmingCharacters(in: .whitespacesAndNewlines).reqNonEmpty
        switch status {
        case 403:
            if step == .delete { return tr("Du kan bara ta bort dina egna önskemål som inte har godkänts än.") }
            if step == .approve || step == .decline { return tr("Bara en administratör hemma kan godkänna eller neka önskemål.") }
            return tr("Du kan inte önska filmer och serier från den här profilen. Fråga den som sköter servern.")
        case 400:
            if step == .search { return tr("Sökningen fungerar inte än: servern behöver en nyckel till filmdatabasen TMDB. Be den som sköter servern lägga in den under Administration → Inställningar.") }
            return tr("Önskan gick inte att skicka. Sök upp titeln igen och försök en gång till.")
        case 404:
            return tr("Önskan finns inte längre. Listan hämtas igen.")
        case 429:
            return String(format: tr("Du har redan %d önskemål som väntar på svar. Vänta tills några har godkänts, eller ta bort något du inte behöver längre."), maxPending)
        case 502:
            if step == .search { return tr("Filmdatabasen TMDB svarar inte just nu. Försök igen om en stund.") }
            if step == .request { return tr("Önskan är sparad, men den gick inte att skicka för nedladdning. Administratören kan försöka igen under Önskningar.") }
            if step == .approve {
                let base = tr("Det gick inte att skicka den för nedladdning. Kontrollera Radarr och Sonarr under Administration och försök igen.")
                return msg.map { base + " (" + $0 + ")" } ?? base
            }
            return msg ?? tr("Servern svarar inte just nu. Försök igen om en stund.")
        default:
            return msg ?? tr("Något gick fel. Försök igen om en stund.")
        }
    }

    // MARK: Avkodning

    /// Ett element som inte går att avkoda blir nil (resten av listan läses ändå)
    struct Failable<T: Decodable>: Decodable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }
}

/// Heltal, även när servern skickar ett decimaltal eller en sträng med siffror
private func reqInt<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ k: K) -> Int? {
    if let v = try? c.decodeIfPresent(Int.self, forKey: k) { return v }
    if let d = try? c.decodeIfPresent(Double.self, forKey: k), d.isFinite, abs(d) < 1e15 { return Int(d) }
    if let s = try? c.decodeIfPresent(String.self, forKey: k) { return Int(s) }
    return nil
}

private func reqNum<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ k: K) -> Double? {
    if let d = try? c.decodeIfPresent(Double.self, forKey: k), d.isFinite { return d }
    return nil
}

/// Text som inte är tom (nil annars)
private func reqText<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ k: K) -> String? {
    ((try? c.decodeIfPresent(String.self, forKey: k)) ?? nil)?.reqNonEmpty
}

private extension String {
    var reqNonEmpty: String? { isEmpty ? nil : self }
}
