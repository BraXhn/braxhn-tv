import Foundation

// Nästa avsnitt när avsnittet är slut, utan SwiftUI och AVFoundation (bara Foundation – ren logik). Kontots val
// *Spela nästa avsnitt automatiskt* kommer i svaret från /playback: autoNext = { enabled, countdown }
// (server/routes/playback.js). Samma regler som webben (nextPlan i web/js/player/autoskip.js), Expo-appen
// (nextPlan i apps/expo/src/skipcore.ts) och Android-appen (SkipCore.kt):
// - inget nästa avsnitt: spelaren stängs
// - valet är på och 0 s: nästa avsnitt startar direkt
// - valet är på: kortet "Nästa avsnitt om N s" med Spela nu och Avbryt (Apple TV: fokus på Spela nu, Menu = Avbryt)
// - valet är av: kortet "Nästa avsnitt" utan nedräkning, med Spela nu och Stäng (Apple TV: Menu = Stäng)
// - utan autoNext i svaret från en äldre server gäller 8 s som förut; en nedladdad titel har ingen /playback, och då
//   är valet inte känt: kortet utan nedräkning (en barnprofil med valet av får aldrig nästa avsnitt av sig självt)
// Nästa avsnitt förvärms (/playback?warm=1, Start.warm) när eftertexterna börjar och under nedräkningen, med samma fråga
// som uppspelningen sedan skickar. Anropen: Player.swift. Testas statiskt i test/apple-next.test.js.
// Kortet visar också vad som kommer: bild, S1 · A2 och namnet (nextEpisode i /api/items/:id, som webbens nextCard i
// web/js/player/video.js). Saknas fältet (äldre server, nedladdad titel utan nät) visas bara rubriken. Testas i
// test/apple-skip.test.js.
// *Tittar du fortfarande?* (kontots val autoNext.stillWatching, som webbens stillWatchingDue i web/js/player/autoskip.js
// och Expo-appens i apps/expo/src/skipcore.ts): har nästa avsnitt startat av sig självt så många gånger i rad, eller har
// ingen rört något på länge, visar kortet frågan i stället för nedräkningen. Streak räknar; pauseIsActivity och
// userAction avgör vad som räknas som att någon rört spelaren. Testas i Tests/NextCoreTests.swift (samma fall som
// webben) och test/apple-still-watching.test.js.

/// autoNext i svaret från /playback. countdown, stillWatching och stillWatchingMinutes tas emot som heltal, decimaltal
/// eller text (som webbens parseInt), och ett fält med fel typ ger nil i stället för att hela svaret inte går att läsa.
/// stillWatching = automatiska avsnitt i rad innan frågan (0 = aldrig), stillWatchingMinutes = minuter utan aktivitet
/// (saknas = 150, 0 = bara antalet). En äldre server utan stillWatching frågar aldrig.
struct AutoNext: Decodable, Equatable {
    var enabled: Bool?
    var countdown: Double?
    var stillWatching: Double?
    var stillWatchingMinutes: Double?

    init(enabled: Bool? = nil, countdown: Double? = nil, stillWatching: Double? = nil, stillWatchingMinutes: Double? = nil) {
        self.enabled = enabled
        self.countdown = countdown
        self.stillWatching = stillWatching
        self.stillWatchingMinutes = stillWatchingMinutes
    }

    private enum CodingKeys: String, CodingKey { case enabled, countdown, stillWatching, stillWatchingMinutes }

    init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
        enabled = try? c.decodeIfPresent(Bool.self, forKey: .enabled)
        countdown = Self.numeric(c, .countdown)
        stillWatching = Self.numeric(c, .stillWatching)
        stillWatchingMinutes = Self.numeric(c, .stillWatchingMinutes)
    }

    /// Ett tal som heltal, decimaltal eller text ("12" → 12, "x" → nil); fel typ eller null ger nil
    private static func numeric(_ c: KeyedDecodingContainer<CodingKeys>, _ k: CodingKeys) -> Double? {
        if let i = try? c.decodeIfPresent(Int.self, forKey: k) { return Double(i) }
        if let d = try? c.decodeIfPresent(Double.self, forKey: k) { return d }
        if let s = try? c.decodeIfPresent(String.self, forKey: k) { return NextCore.leadingInt(s).map(Double.init) }
        return nil
    }
}

/// nextEpisode i /api/items/:id: { id, title, season, episode, image } (image = /api/image/<id>/thumb, annars seriens
/// bakgrund eller affisch). Ett fält med fel typ ger nil i stället för att titelns svar inte går att läsa.
struct NextEpisode: Decodable, Equatable {
    var id: Int?
    var title: String?
    var season: Int?
    var episode: Int?
    var image: String?

    init(id: Int? = nil, title: String? = nil, season: Int? = nil, episode: Int? = nil, image: String? = nil) {
        self.id = id
        self.title = title
        self.season = season
        self.episode = episode
        self.image = image
    }

    private enum CodingKeys: String, CodingKey { case id, title, season, episode, image }

    init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
        id = try? c.decodeIfPresent(Int.self, forKey: .id)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        season = try? c.decodeIfPresent(Int.self, forKey: .season)
        episode = try? c.decodeIfPresent(Int.self, forKey: .episode)
        image = try? c.decodeIfPresent(String.self, forKey: .image)
    }
}

enum NextCore {
    /// Nedräkningen när servern inte skickar autoNext (äldre server, nedladdad titel)
    static let fallback = 8
    /// Längsta nedräkningen (som webben)
    static let longest = 60

    /// auto = nästa avsnitt startar av sig självt efter seconds sekunder (0 = direkt)
    struct Plan: Equatable {
        let auto: Bool
        let seconds: Int
    }

    /// Som webbens nextPlan: nil = inget nästa avsnitt. Nedräkningen är 0–60 hela sekunder (decimaler kapas, som parseInt).
    static func plan(_ n: AutoNext?, hasNext: Bool) -> Plan? {
        guard hasNext else { return nil }
        guard let n else { return Plan(auto: true, seconds: fallback) }
        var s = fallback
        if let c = n.countdown, c.isFinite { s = Int(min(Double(longest), max(0, c))) }
        return Plan(auto: n.enabled == true, seconds: s)
    }

    /// Vad spelaren gör när avsnittet är slut
    enum End: Equatable {
        /// Inget nästa avsnitt: spelaren stängs
        case close
        /// Valet är på och 0 s: nästa avsnitt direkt
        case next
        /// Kortet: auto = "Nästa avsnitt om N s" med Spela nu och Avbryt; annars "Nästa avsnitt" utan nedräkning med
        /// Spela nu och Stäng (seconds = 0)
        case card(seconds: Int, auto: Bool)
        /// Nästa avsnitt skulle ha startat av sig självt, men kortet frågar "Tittar du fortfarande?" med Fortsätt titta
        /// och Stäng (stillWatchingDue)
        case still
        /// Sovtimern "när avsnittet/filmen tar slut" (SleepCore.stopsNext): spelaren stannar i slutet, inget kort, ingen
        /// fråga och inget nästa avsnitt – även en film stannar i stället för att spelaren stängs
        case sleep
    }

    /// Som webbens onEnded och Android-appens SkipCore.atEnd. known = false: valet är inte känt (nedladdad titel utan
    /// /playback). still = stillWatchingDue: frågan i stället för nedräkningen eller starten direkt. sleep =
    /// SleepCore.stopsNext: sovtimern går först (som Expo-appens endAction).
    static func end(_ n: AutoNext?, hasNext: Bool, known: Bool = true, still: Bool = false, sleep: Bool = false) -> End {
        if sleep { return .sleep }
        guard let p = plan(n, hasNext: hasNext) else { return .close }
        guard known, p.auto else { return .card(seconds: 0, auto: false) }
        if still { return .still }
        return p.seconds == 0 ? .next : .card(seconds: p.seconds, auto: true)
    }

    // MARK: Tittar du fortfarande?

    /// Minuter utan aktivitet innan frågan när servern inte skickar stillWatchingMinutes (som webbens STILL_MINUTES)
    static let stillMinutes = 150
    /// Sekunder efter appens egen spolning eller paus (startpositionen, hoppa över intro, omstart vid spolning) då ett
    /// hopp eller en paus inte räknas som användarens (som Expo-appens SELF_SEEK_MS)
    static let selfQuiet = 3.0

    /// Automatiska starter av nästa avsnitt (nedräkningen i slutet, starten direkt, eftertexternas hopp) sedan någon
    /// senast rörde skärmen, reglagen eller fjärrkontrollen, pausade eller spolade, och när det var. En ny spelare
    /// (startad med ett tryck) börjar om.
    struct Streak: Equatable {
        private(set) var count = 0
        private(set) var since: Date

        init(now: Date = Date()) { since = now }

        /// Nästa avsnitt startade av sig självt
        mutating func auto() { count += 1 }

        /// Någon rörde spelaren: räkningen börjar om
        mutating func activity(now: Date = Date()) {
            count = 0
            since = now
        }
    }

    /// Ska spelaren fråga "Tittar du fortfarande?" i stället för att starta nästa avsnitt av sig självt? Samma regel som
    /// webbens stillWatchingDue: stillWatching = automatiska avsnitt i rad (0 = aldrig), stillWatchingMinutes = minuter
    /// utan aktivitet. count = automatiska starter sedan senaste aktiviteten, since = när den var (nil = okänt).
    /// Decimaler kapas som parseInt. En äldre server utan fältet, och en nedladdad titel (inget autoNext), frågar aldrig.
    static func stillWatchingDue(_ n: AutoNext?, count: Int, since: Date?, now: Date = Date()) -> Bool {
        guard let s = n?.stillWatching, s.isFinite else { return false }
        let k = s.rounded(.towardZero)
        guard k > 0 else { return false }
        if Double(count) >= k { return true }
        var m = Double(stillMinutes)
        if let x = n?.stillWatchingMinutes, x.isFinite { m = x.rounded(.towardZero) }
        guard m > 0, let since else { return false }
        return now.timeIntervalSince(since) >= m * 60
    }

    /// Som ovan med räkningen
    static func stillWatchingDue(_ n: AutoNext?, _ s: Streak, now: Date = Date()) -> Bool {
        stillWatchingDue(n, count: s.count, since: s.since, now: now)
    }

    /// Är en paus något användaren gjort (som Expo-appens pauseIsActivity)? Inte när avsnittet tagit slut eller är i
    /// sista sekunderna (spelaren pausar själv i slutet), och inte medan spelaren laddar, buffrar eller startar om
    /// (ready = false). Okänd längd: bara ended avgör.
    static func pauseIsActivity(ready: Bool, ended: Bool, pos: Double, duration: Double) -> Bool {
        if !ready || ended { return false }
        guard duration > 0, pos.isFinite else { return true }
        return !(pos >= duration - 1.5)
    }

    /// Hände något (hopp i tiden, paus) så långt efter appens egen spolning eller paus (selfAt, sekunder i systemets
    /// uptime) att det är användarens?
    static func userAction(at now: Double, selfAt: Double) -> Bool { now - selfAt > selfQuiet }

    /// Eftertexterna: hoppet till nästa avsnitt av sig självt bara när frågan inte är på tur – annars spelar avsnittet
    /// klart och frågan kommer i slutet (som webben)
    static func autoSkips(auto: Bool, toNext: Bool, still: Bool) -> Bool { auto && !(toNext && still) }

    /// Nedräkningen i kortet: left sekunder kvar. tick() varje sekund; true = starta nästa avsnitt nu.
    struct Countdown: Equatable {
        private(set) var left: Int

        init(seconds: Int) { left = max(0, seconds) }

        mutating func tick() -> Bool {
            if left > 0 { left -= 1 }
            return left <= 0
        }
    }

    /// Eftertexterna går och det finns ett nästa avsnitt: förvärm det (Start.warm frågar högst var 15:e sekund, och
    /// servern håller den förvärmda strömmen i 20 s – så den hålls varm så länge eftertexterna går)
    static func warmsNext(skip: String?, nextKind: String) -> Bool { skip == nextKind }

    /// Heltalet först i texten, som JavaScripts parseInt ("12.7" → 12, " 5 s" → 5, "x" → nil)
    static func leadingInt(_ s: String) -> Int? {
        var t = s.drop(while: { $0 == " " || $0 == "\t" || $0 == "\n" })
        var sign = 1
        if let f = t.first, f == "+" || f == "-" { sign = f == "-" ? -1 : 1; t = t.dropFirst() }
        let digits = t.prefix(while: { $0.isASCII && $0.isNumber })
        guard !digits.isEmpty else { return nil }
        // Ett för stort tal blir inte ett fel: det kapas ändå till 0–60
        return sign * (Int(digits) ?? Int.max)
    }

    /// Numret på kortet som webben: "S1 · A2", för säsong 0 "Specialavsnitt · 3"; nil utan säsong och avsnitt
    static func number(_ e: NextEpisode?, tr: (String) -> String = { $0 }) -> String? {
        guard let e, let s = e.season, let n = e.episode else { return nil }
        if s == 0 { return "\(tr("Specialavsnitt")) · \(n)" }
        return String(format: tr("S%d · A%d"), s, n)
    }

    /// Bildens adress på servern (bildtoken läggs till av vyn), bara serverns egna bildadresser
    static func imagePath(_ e: NextEpisode?) -> String? {
        guard let p = e?.image, p.hasPrefix("/api/image/") else { return nil }
        return p
    }
}
