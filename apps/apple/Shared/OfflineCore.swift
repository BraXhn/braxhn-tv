import Foundation

// Nedladdningar per server och profil, positioner som väntar på nätet och skärmtiden utan nät – utan filer, nät eller
// SwiftUI. Samma regler som Android-appen (apps/automotive/.../DownloadCore.kt och OfflineCore.kt ProgressQueue och
// ScreenClock) och Expo-appen (apps/expo/src/offlinecore.ts scopeOf, progressRequest, ackSent, screenGate). Filerna, bakgrundssessionen och anropen sköter
// Offline.swift. Reglerna kontrolleras statiskt i test/apple-offline.test.js; skärmtiden utan nät (ScreenClock) provas
// också i Tests/OfflineCoreTests.swift (målet CoreTests).

/// En nedladdad titel. file = filens namn i profilens mapp (Downloads/<server>-<profil>/)
struct DownloadRecord: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let subtitle: String
    let duration: Double?
    let file: String
    let size: Int64
}

enum DownloadScope {
    /// Serverns del av namnet: bara bokstäver och siffror
    static func clean(_ server: String) -> String {
        String(server.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(60))
    }

    /// "server-profil": mappen och listan för en profil på en server
    static func of(server: String, uid: Int) -> String { clean(server) + "-" + String(uid) }

    /// Hör mappen till servern (någon av dess profiler)?
    static func ofServer(_ scope: String, server: String) -> Bool {
        let c = clean(server)
        return !c.isEmpty && scope.hasPrefix(c + "-")
    }

    static func sameServer(_ a: String, _ b: String) -> Bool {
        let c = clean(a)
        return !c.isEmpty && c == clean(b)
    }
}

/// Bakgrundsnedladdningens märkning (taskDescription): "id" för de gamla från före profilerna, annars "id profil".
/// Märkningen följer med filen, så att den hamnar hos profilen som startade nedladdningen även om en annan är inloggad nu.
enum DownloadTag {
    static func make(id: Int, scope: String) -> String { scope.isEmpty ? String(id) : "\(id) \(scope)" }

    static func parse(_ s: String?) -> (id: Int, scope: String)? {
        guard let s, !s.isEmpty else { return nil }
        let parts = s.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: false)
        guard let id = Int(parts[0]), id > 0 else { return nil }
        return (id, parts.count > 1 ? String(parts[1]) : "")
    }
}

/// Nedladdningar från före profilerna (en gemensam lista för alla). server = den sparade adressen och fp =
/// fingeravtrycket av inloggningen ("" = utloggad) när appen uppdaterades. ownerOnly = det går inte att veta vilken
/// profil som laddade ner: bara huvudkontot får dem.
struct LegacyDownloads: Codable, Equatable {
    var server: String
    var fp: String
    var ownerOnly: Bool = false
}

/// Vad som händer med de gamla nedladdningarna just nu
enum LegacyFate: Equatable {
    /// Flyttas till profilens mapp och lista
    case assign(Int)
    /// Samma inloggning som vid uppdateringen men profilen är inte känd än (servern har inte svarat): visas som förut
    case showHere
    /// Visas inte (en annan inloggning, eller väntar på att huvudkontot loggar in)
    case hidden
}

enum DownloadMigration {
    /// De gamla nedladdningarna hör till profilen som var inloggad när appen uppdaterades. Går det inte att veta (ingen
    /// var inloggad, eller inloggningen byttes innan servern hann säga vilken profil den hörde till) får huvudkontot dem.
    /// server = den sparade adressen nu, fp = inloggningen nu (nil = utloggad), uidOf = profilen för ett fingeravtryck
    /// om servern har sagt den, ownerUid = huvudkontot på servern om det är känt. ownerOnly ändras aldrig tillbaka.
    static func fate(_ l: LegacyDownloads, server: String, fp: String?, uidOf: (String) -> Int?, ownerUid: Int?) -> (LegacyDownloads, LegacyFate) {
        var cur = l
        if !cur.ownerOnly {
            if !cur.fp.isEmpty, let uid = uidOf(cur.fp) { return (cur, .assign(uid)) }
            if !cur.fp.isEmpty, fp == cur.fp, DownloadScope.sameServer(server, cur.server) { return (cur, .showHere) }
            // Inloggningen från uppdateringen finns inte längre (eller fanns aldrig) och dess profil blev aldrig känd
            if fp != cur.fp { cur.ownerOnly = true } else { return (cur, .hidden) }
        }
        if let o = ownerUid, DownloadScope.sameServer(server, cur.server) { return (cur, .assign(o)) }
        return (cur, .hidden)
    }

    /// Lägger de gamla posterna i profilens lista. En titel som profilen redan har behålls som den är (den gamla filen
    /// behövs inte). Ger den nya listan och posterna vars filer ska flyttas till profilens mapp.
    static func merge(own: [DownloadRecord], legacy: [DownloadRecord]) -> (list: [DownloadRecord], move: [DownloadRecord]) {
        var have = Set(own.map { $0.id })
        var move: [DownloadRecord] = []
        for r in legacy where !have.contains(r.id) { have.insert(r.id); move.append(r) }
        return (own + move, move)
    }
}

// MARK: - Positioner som väntar på nätet

/// Position som inte kom fram till servern: skickas med at (Unix-sekunder) när nätet är tillbaka.
/// shuffle: avsnittet spelades i Blanda (skickas som shuffle: true; saknas i köer sparade av äldre versioner = nej)
struct PendingProgress: Codable, Equatable {
    let id: Int
    let position: Int64
    let duration: Double
    let at: Int64
    let kind: String
    var speed: Double? = nil
    var shuffle: Bool? = nil
}

enum ProgressQueue {
    static let item = "item"
    static let book = "book"
    static let pod = "pod"
    /// Fler väntande titlar än så sparas inte (de äldsta släpps)
    static let max = 200
    /// Äldre än så skickas inte längre (60 dygn)
    static let maxAge: Int64 = 60 * 86400

    /// En post per titel (och slag), den senaste gäller. Kön står i den ordning positionerna sparades. now = när
    /// positionen gällde: ett anrop som startade före en position som redan sparats ersätter inte den nyare.
    /// shuffle: spelat i Blanda (bara filmer och avsnitt, kind == item).
    static func record(_ list: [PendingProgress], id: Int, position: Double, duration: Double, kind: String,
                       speed: Double? = nil, shuffle: Bool = false, now: Date) -> [PendingProgress] {
        let at = Int64(now.timeIntervalSince1970)
        let p = PendingProgress(id: id, position: Int64(Swift.max(0, position.isFinite ? position : 0).rounded()),
                                duration: duration > 0 && duration.isFinite ? duration : 0, at: at, kind: kind, speed: speed,
                                shuffle: shuffle && kind == item ? true : nil)
        if let old = list.first(where: { $0.id == id && $0.kind == kind }), old.at > p.at { return prune(list, now: now) }
        return prune(list.filter { $0.id != id || $0.kind != kind } + [p], now: now)
    }

    /// Ordning (äldst först), högst max poster och inga som är för gamla
    static func prune(_ list: [PendingProgress], now: Date) -> [PendingProgress] {
        let t = Int64(now.timeIntervalSince1970)
        return Array(list.filter { t - $0.at <= maxAge }.sorted { $0.at < $1.at }.suffix(max))
    }

    static func path(kind: String, id: Int) -> String {
        switch kind {
        case book: return "/api/audiobooks/book/\(id)/progress"
        case pod: return "/api/podcasts/episodes/\(id)/progress"
        default: return "/api/items/\(id)/progress"
        }
    }

    /// Kroppen i POST …/progress. Servern behåller ett senare framsteg från en annan enhet (at) för filmer, avsnitt och
    /// ljudböcker; poddavsnittens framsteg tar inte emot at än (server/podcasts.js) – där gäller den som kommer fram sist.
    static func body(_ p: PendingProgress) -> [String: Any] {
        var b: [String: Any] = ["position": p.position, "at": p.at]
        if p.kind == item, p.duration > 0 { b["duration"] = p.duration }
        if p.kind == book, let s = p.speed, s > 0 { b["speed"] = s }
        if p.kind == item, p.shuffle == true { b["shuffle"] = true } // Blanda: rubbar inte Fortsätt titta
        return b
    }

    /// Klart med posten: servern tog emot den (även som för gammal), eller titeln finns inte / får inte ses längre
    static func finished(_ status: Int) -> Bool { (200..<300).contains(status) || status == 403 || status == 404 }

    /// Bara just den skickade posten tas bort: har en nyare position sparats under tiden ligger den kvar
    static func ack(_ list: [PendingProgress], sent: PendingProgress, status: Int) -> [PendingProgress] {
        finished(status) ? list.filter { $0 != sent } : list
    }

    /// Skicka nästa i kön? Inget svar (0), utloggad, för många anrop eller serverfel: vänta till nästa gång
    static func keepGoing(_ status: Int) -> Bool { status != 0 && status != 401 && status != 429 && status < 500 }
}

// MARK: - Kontrollen av nedladdade titlar när servern svarar igen

enum DownloadAccess {
    /// Högst så ofta per profil (6 timmar)
    static let every: TimeInterval = 6 * 3600

    enum Verdict: Equatable { case keep, remove, stop }

    static func due(last: Date?, now: Date) -> Bool {
        guard let last else { return true }
        return now.timeIntervalSince(last) >= every
    }

    /// Svaret på GET /api/items/:id. 403 (profilen får inte se titeln längre: åldersgräns, bibliotek, familjefilter) och
    /// 404 (finns inte kvar): tas bort. Inget svar, utloggad eller för många anrop: sluta och försök nästa gång.
    /// Annat (serverfel): behåll.
    static func verdict(_ status: Int) -> Verdict {
        switch status {
        case 403, 404: return .remove
        case 0, 401, 429: return .stop
        default: return .keep
        }
    }

    /// Får kontot inte ladda ner längre (canDownload i /api/status) tas allt som profilen laddat ner bort
    static func removeAll(canDownload: Bool, count: Int) -> Bool { !canDownload && count > 0 }
}

// MARK: - Skärmtid utan nät

// Servern räknar skärmtiden (server/screentime.js) och säger stopp i svaret på framstegen. Utan nät följer appen den
// senaste statusen den fick (GET /api/screentime eller screenTime i framstegssvaret) och räknar själv tiden som spelats
// utan kontakt. Servern räknar inte framsteg som skickas i efterhand (med at), så den tiden finns bara i appen. Samma
// regler som Android-appens ScreenClock (OfflineCore.kt) och Expo-appens screenGate (offlinecore.ts).

/// Serverns status (GET /api/screentime, screenTime i framstegssvaret). remaining och used i sekunder, daily i minuter.
/// Fält som saknas (t.ex. { limited: false }) får sina standardvärden. allowed och left (sekunder kvar: det som tar slut
/// först av dagens tid och sluttiden; saknas hos äldre servrar) visar tiden kvar i spelaren (ScreenLeftCore) – räkningen
/// utan nät (ScreenClock.gate) använder dem inte. week = veckans regler (index 0 = söndag, utan extra tid; saknas hos
/// äldre servrar): en ny dag utan nät räknas med den dagens regel.
struct ScreenStatus: Codable, Equatable {
    var limited: Bool
    var day: String?
    var daily: Int?
    var used: Double
    var extra: Int
    var remaining: Double?
    var from: String?
    var until: String?
    var audio: Bool
    var allowed: Bool?
    var left: Double?
    var week: [ScreenDay]?

    init(limited: Bool = false, day: String? = nil, daily: Int? = nil, used: Double = 0, extra: Int = 0,
         remaining: Double? = nil, from: String? = nil, until: String? = nil, audio: Bool = false,
         allowed: Bool? = nil, left: Double? = nil, week: [ScreenDay]? = nil) {
        self.limited = limited
        self.day = day
        self.daily = daily
        self.used = used
        self.extra = extra
        self.remaining = remaining
        self.from = from
        self.until = until
        self.audio = audio
        self.allowed = allowed
        self.left = left
        self.week = week
    }

    private enum CodingKeys: String, CodingKey { case limited, day, daily, used, extra, remaining, from, until, audio, allowed, left, week }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        /// Tal som servern skickar som heltal eller decimaltal
        func num(_ k: CodingKeys) -> Double? {
            if let i = try? c.decodeIfPresent(Int.self, forKey: k) { return Double(i) }
            return try? c.decodeIfPresent(Double.self, forKey: k)
        }
        limited = (try? c.decodeIfPresent(Bool.self, forKey: .limited)) ?? false
        day = try? c.decodeIfPresent(String.self, forKey: .day)
        daily = num(.daily).map { Int($0.rounded()) }
        used = num(.used) ?? 0
        extra = num(.extra).map { Int($0.rounded()) } ?? 0
        remaining = num(.remaining)
        from = try? c.decodeIfPresent(String.self, forKey: .from)
        until = try? c.decodeIfPresent(String.self, forKey: .until)
        audio = (try? c.decodeIfPresent(Bool.self, forKey: .audio)) ?? false
        allowed = try? c.decodeIfPresent(Bool.self, forKey: .allowed)
        left = num(.left)
        week = try? c.decodeIfPresent([ScreenDay].self, forKey: .week)
    }
}

/// En veckodags regel i statusens week: daily i minuter, from/until "HH:MM" (nil = ingen gräns)
struct ScreenDay: Codable, Equatable {
    var daily: Int?
    var from: String?
    var until: String?

    init(daily: Int? = nil, from: String? = nil, until: String? = nil) {
        self.daily = daily
        self.from = from
        self.until = until
    }

    private enum CodingKeys: String, CodingKey { case daily, from, until }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let i = try? c.decodeIfPresent(Int.self, forKey: .daily) { daily = i }
        else if let d = try? c.decodeIfPresent(Double.self, forKey: .daily) { daily = Int(d.rounded()) }
        else { daily = nil }
        from = try? c.decodeIfPresent(String.self, forKey: .from)
        until = try? c.decodeIfPresent(String.self, forKey: .until)
    }
}

/// Senaste statusen och tiden som spelats utan kontakt sedan dess (för dagen offDay, yyyy-MM-dd)
struct ScreenCache: Codable, Equatable {
    var status: ScreenStatus
    var offDay: String? = nil
    var offSeconds: Double = 0
}

/// Får profilen spela nu? left = sekunder kvar (nil = ingen gräns). reason "limit" (dagens tid slut) eller "window"
/// (utanför klockslagen) när det inte går – med det som behövs för samma besked som servern ger: usedMinutes och
/// totalMinutes ("du har tittat 60 av 60 minuter"), from/until och veckodagen (0 = söndag, som servern).
struct ScreenGate: Equatable {
    var allowed: Bool
    var left: Int?
    var reason: String? = nil
    var usedMinutes = 0
    var totalMinutes = 0
    var from: String? = nil
    var until: String? = nil
    var weekday = 0
}

enum ScreenClock {
    /// Längsta glapp som räknas på en gång (som servern: längre glapp är paus eller avbrott)
    static let cap: Double = 45
    static let ok = ScreenGate(allowed: true, left: nil)

    /// Kalendern som dagarna och klockslagen räknas i: gregoriansk i enhetens tidszon (som serverns lokala tid)
    static func calendar(_ zone: TimeZone = .current) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        return c
    }

    /// yyyy-MM-dd, som serverns localDay
    static func localDay(_ d: Date, _ cal: Calendar) -> String {
        let c = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// Ny status från servern: den räknade tiden ersätter det som räknats i appen. nil/saknas = ingen skärmtid.
    static func fresh(_ status: ScreenStatus?) -> ScreenCache { ScreenCache(status: status ?? ScreenStatus(limited: false)) }

    /// Lägger till tid som spelats utan kontakt, på dagen den spelades (högst cap sekunder per gång). audio = ljudbok
    /// eller poddavsnitt: räknas bara när profilens regel gäller ljud (status.audio), som servern
    static func addOffline(_ c: ScreenCache?, now: Date, seconds: Double, audio: Bool = false,
                           calendar cal: Calendar = ScreenClock.calendar()) -> ScreenCache? {
        guard var c, c.status.limited, seconds > 0, !audio || c.status.audio else { return c }
        let day = localDay(now, cal)
        let prev = c.offDay == day ? c.offSeconds : 0
        c.offDay = day
        c.offSeconds = prev + min(cap, seconds)
        return c
    }

    /// Regeln som gäller dagen med veckodagen weekday (0 = söndag). Statusens egen dag (same): statusens (sluttiden med
    /// dagens extra tid). En annan dag: veckodagens regel ur week. Äldre servrar utan week: statusens regel utan extra
    /// tid. Samma regel som Android-appens dayRule, webbens dayRule och Expo-appens screenDay.
    static func dayRule(_ s: ScreenStatus, weekday: Int, same: Bool) -> ScreenDay {
        if same { return ScreenDay(daily: s.daily, from: s.from, until: s.until) }
        if let w = s.week, w.count == 7, (0..<7).contains(weekday) { return w[weekday] }
        return ScreenDay(daily: s.daily, from: s.from, until: endMin(s.until).map { hhmm(max(0, $0 - s.extra)) }) // statusens sluttid har dagens extra tid
    }

    /**
     * Samma dag som statusen gäller dess tid kvar och klockslag (med dagens extra tid); en ny dag den veckodagens regel
     * (dayRule) utan extra tid. Klockslagen följer väggklockan (som servern); tiden kvar till sluttiden räknas i riktig
     * tid, så att sommartiden blir rätt.
     */
    static func gate(_ c: ScreenCache?, now: Date, calendar cal: Calendar = ScreenClock.calendar(), audio: Bool = false) -> ScreenGate {
        guard let c else { return ok }
        let s = c.status
        if !s.limited || (audio && !s.audio) { return ok }
        let day = localDay(now, cal)
        let same = s.day == day
        let weekday = (cal.component(.weekday, from: now) + 6) % 7 // söndag = 0, som servern
        let rule = dayRule(s, weekday: weekday, same: same)
        let off = c.offDay == day ? c.offSeconds : 0
        let remaining: Double? = same ? s.remaining.map { $0 - off } : rule.daily.map { Double($0) * 60 - off }
        let from = toMin(rule.from)
        let until = endMin(rule.until)
        let hms = cal.dateComponents([.hour, .minute, .second], from: now)
        let nowMin = Double((hms.hour ?? 0) * 60 + (hms.minute ?? 0)) + Double(hms.second ?? 0) / 60
        var inWindow = true
        var windowLeft: Int?
        if from != nil || until != nil {
            let f = from ?? 0
            let e = until ?? 1440
            if f <= e {
                inWindow = nowMin >= Double(f) && nowMin < Double(e)
                if inWindow, until != nil { windowLeft = secondsTo(now, days: 0, minutes: e, cal) }
            } else { // över midnatt, t.ex. 20:00–02:00
                inWindow = nowMin >= Double(f) || nowMin < Double(e)
                if inWindow, until != nil { windowLeft = secondsTo(now, days: nowMin >= Double(f) ? 1 : 0, minutes: e, cal) }
            }
        }
        if let r = remaining, r <= 0 {
            let used = (same ? s.used : 0) + off
            let total = (rule.daily ?? 0) + (same ? s.extra : 0)
            return ScreenGate(allowed: false, left: 0, reason: "limit", usedMinutes: Int((used / 60).rounded()), totalMinutes: total, weekday: weekday)
        }
        if !inWindow {
            return ScreenGate(allowed: false, left: 0, reason: "window", from: rule.from, until: until.map { hhmm($0) } ?? rule.until, weekday: weekday)
        }
        let r = remaining.map { Int($0.rounded()) }
        let left: Int?
        if let r, let w = windowLeft { left = min(r, w) } else { left = r ?? windowLeft }
        return ScreenGate(allowed: true, left: left)
    }

    /// "HH:MM" i minuter (nil om det inte är ett klockslag)
    static func toMin(_ s: String?) -> Int? {
        guard let s else { return nil }
        let p = s.split(separator: ":", omittingEmptySubsequences: false)
        guard p.count == 2, (1...2).contains(p[0].count), p[1].count == 2,
              p[0].allSatisfy({ $0.isASCII && $0.isNumber }), p[1].allSatisfy({ $0.isASCII && $0.isNumber }),
              let h = Int(p[0]), let m = Int(p[1]), h < 24, m < 60 else { return nil }
        return h * 60 + m
    }

    /// Sluttiden i minuter: "24:00" (servern) och "00:00" (äldre servrar, en regel "till 00:00") är midnatt i slutet av dagen
    static func endMin(_ s: String?) -> Int? {
        if s == "24:00" { return 1440 }
        return toMin(s).map { $0 == 0 ? 1440 : $0 }
    }

    /// Klockslaget för minuter; 1440 (midnatt som sluttid) blir "24:00"
    static func hhmm(_ m: Int) -> String { m >= 1440 ? "24:00" : String(format: "%02d:%02d", (m / 60) % 24, m % 60) }

    /// Sekunder (riktig tid) från now till klockslaget minutes på dagen days dagar fram; 1440 = midnatt efter
    static func secondsTo(_ now: Date, days: Int, minutes: Int, _ cal: Calendar) -> Int {
        let start = cal.startOfDay(for: now)
        guard let date = cal.date(byAdding: .day, value: days + (minutes >= 1440 ? 1 : 0), to: start) else { return 0 }
        var end = date
        if minutes < 1440 {
            var dc = cal.dateComponents([.year, .month, .day], from: date)
            dc.hour = minutes / 60
            dc.minute = minutes % 60
            end = cal.date(from: dc) ?? date
        }
        return max(0, Int(end.timeIntervalSince(now).rounded()))
    }
}

// MARK: - Skärmtid utan nät som lämnas in i efterhand

// Tiden som spelats utan kontakt sparas också som poster per uppspelning och lämnas in när nätet kommer tillbaka
// (POST /api/screentime/offline, server/screentime.js addOffline), så att den räknas på servern på dagen den spelades.
// Servern räknar varje verklig sekund en gång per profil: en post som skickas igen räknas inte igen, och samma id får
// växa (bara det nya räknas). Filerna och anropet sköter PendingScreenTime i Offline.swift.

/// En uppspelning utan nät. id = "<uppspelning>-<at>" (stabilt: ändras inte när posten växer), play = uppspelningens
/// id, at = när posten började (Unix-sekunder), seconds = tiden som spelats sedan dess, audio = ljudbok eller podd
struct ScreenEntry: Codable, Equatable {
    let id: String
    let play: String
    let at: Int64
    var seconds: Double
    let audio: Bool
}

enum ScreenLog {
    /// En post växer högst så länge (servern tar högst 4 timmar per post); sedan börjar en ny
    static let maxEntry: Double = 3600
    /// Längre uppehåll än så (paus, avbrott) börjar en ny post, så att posten inte täcker tid då inget spelades
    static let maxGap: Double = 120
    /// Fler poster än så sparas inte (de äldsta släpps)
    static let max = 1000
    /// Äldre än så tar servern inte emot (60 dygn)
    static let maxAge: Int64 = 60 * 86400
    /// Högst så många poster per anrop (servern tar 200; resten skickas nästa gång)
    static let batch = 200

    /// Tid som spelats utan kontakt i uppspelningen play (högst ScreenClock.cap sekunder per gång, som ScreenClock).
    /// Samma uppspelning fortsätter på sin senaste post om den hänger ihop med nu; annars börjar en ny post som slutar nu.
    static func record(_ list: [ScreenEntry], play: String, seconds: Double, audio: Bool, now: Date) -> [ScreenEntry] {
        guard !play.isEmpty, seconds.isFinite, seconds > 0 else { return prune(list, now: now) }
        let s = min(ScreenClock.cap, seconds)
        let t = now.timeIntervalSince1970
        var out = list
        if let i = out.lastIndex(where: { $0.play == play }) {
            let e = out[i]
            let end = Double(e.at) + e.seconds + s
            // Klockan har inte gått bakåt, inget långt uppehåll och posten är inte full
            if end <= t + 1, t - end <= maxGap, e.seconds + s <= maxEntry {
                out[i].seconds = e.seconds + s
                return prune(out, now: now)
            }
        }
        let at = Int64((t - s).rounded(.down))
        // En ny post för samma uppspelning får aldrig samma id som en tidigare (servern skulle inte räkna den)
        guard !out.contains(where: { $0.id == id(play: play, at: at) }) else { return prune(out, now: now) }
        out.append(ScreenEntry(id: id(play: play, at: at), play: play, at: at, seconds: s, audio: audio))
        return prune(out, now: now)
    }

    static func id(play: String, at: Int64) -> String { play + "-" + String(at) }

    /// Ordning (äldst först), högst max poster och inga som är för gamla
    static func prune(_ list: [ScreenEntry], now: Date) -> [ScreenEntry] {
        let t = Int64(now.timeIntervalSince1970)
        return Array(list.filter { t - $0.at <= maxAge }.sorted { $0.at < $1.at }.suffix(max))
    }

    /// Posterna som skickas nu (de äldsta först, högst batch)
    static func next(_ list: [ScreenEntry]) -> [ScreenEntry] { Array(list.prefix(batch)) }

    /// Kroppen i POST /api/screentime/offline: { device, entries: [{ id, at, seconds, audio }] }
    static func body(device: String, _ sent: [ScreenEntry]) -> [String: Any] {
        ["device": device,
         "entries": sent.map { ["id": $0.id, "at": $0.at, "seconds": ($0.seconds * 10).rounded() / 10, "audio": $0.audio] as [String: Any] }]
    }

    /// Svaret listar i done postens id för allt som servern är klar med. Bara posten som den skickades tas bort: har
    /// den vuxit under tiden ligger den kvar och skickas igen (servern räknar bara det nya)
    static func ack(_ list: [ScreenEntry], sent: [ScreenEntry], done: [String]) -> [ScreenEntry] {
        let ok = Set(done)
        let gone = sent.filter { ok.contains($0.id) }
        return list.filter { !gone.contains($0) }
    }

    /// Ett svar utan done (403/404 från en server som inte har anropet än, eller en profil som inte får): posterna
    /// kan aldrig lämnas in och släpps. Inget svar, utloggad, för många anrop eller serverfel: försök nästa gång
    static func dropAll(_ status: Int) -> Bool { status == 403 || status == 404 }
}

/// Svaret på POST /api/screentime/offline: done = postens id för allt som servern är klar med, screenTime = statusen
/// (samma form som i framstegssvaret, null för profiler utan skärmtid)
struct ScreenOfflineReply: Decodable {
    let added: Double?
    let done: [String]
    let stop: Bool?
    let screenTime: ScreenStatus?
}
