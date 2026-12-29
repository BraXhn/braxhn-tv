import Foundation

// Spelarens rena regler på iPhone/iPad (bara Foundation, utan SwiftUI och AVFoundation): när reglagen tonar bort,
// spolning med ±10 s och dubbeltryck, tidslinjens kapitelmarkeringar, uppspelningshastighet, kvalitet, vad som provas
// när direktuppspelningen inte går, felen på svenska och märkningen av automatiskt hämtade undertexter.
// Vyerna: PlayerControls.swift (reglagen) och Player.swift (PlayerController). Testas i Tests/PlayerCoreTests.swift.

enum PlayerCore {
    // MARK: Reglagen

    /// Sekunder utan tryck innan reglagen tonar bort medan filmen spelar
    static let hideAfter: Double = 3.5

    /// Reglagen tonar bort av sig själva bara när filmen spelar och ingen drar i tidslinjen, har en panel öppen eller
    /// använder VoiceOver (då står de kvar tills man trycker)
    static func autoHide(playing: Bool, scrubbing: Bool, panel: Bool, voiceOver: Bool) -> Bool {
        playing && !scrubbing && !panel && !voiceOver
    }

    // MARK: Spolning

    /// Steget för knapparna och dubbeltrycket
    static let step: Double = 10

    /// Målet för en spolning: aldrig före början och aldrig närmare slutet än en sekund (då tar avsnittet slut direkt)
    static func target(_ t: Double, duration: Double) -> Double {
        var v = t.isFinite ? max(0, t) : 0
        if duration.isFinite, duration > 1 { v = min(v, duration - 1) }
        return v
    }

    /// Andelen av tidslinjen (0–1) för en tid
    static func fraction(_ t: Double, duration: Double) -> Double {
        guard duration.isFinite, duration > 0, t.isFinite else { return 0 }
        return min(1, max(0, t / duration))
    }

    /// Tiden för en andel av tidslinjen
    static func time(atFraction f: Double, duration: Double) -> Double {
        guard duration.isFinite, duration > 0, f.isFinite else { return 0 }
        return min(1, max(0, f)) * duration
    }

    /// Var på skärmen ett dubbeltryck hamnade: -1 = vänstra tredjedelen (bakåt), 1 = högra (framåt), 0 = mitten
    static func zone(x: Double, width: Double) -> Int {
        guard width > 0 else { return 0 }
        if x < width / 3 { return -1 }
        if x > width * 2 / 3 { return 1 }
        return 0
    }

    /// Dubbeltryck i följd på samma sida räknas ihop i beskedet ("30 s" efter tre), som i YouTube och Plex
    struct TapSeek: Equatable {
        /// Sekunder mellan två dubbeltryck för att de ska räknas ihop
        static let window: Double = 1.0
        private(set) var side = 0
        private(set) var count = 0
        private(set) var lastAt: Double = -100

        /// Ett dubbeltryck på sidan (-1 eller 1) vid tiden now (sekunder): sekunderna som beskedet visar, med tecken
        mutating func tap(side s: Int, at now: Double) -> Double {
            if s == side, now - lastAt < Self.window { count += 1 } else { side = s; count = 1 }
            lastAt = now
            return Double(count) * PlayerCore.step * Double(s)
        }

        /// Beskedet syns fortfarande
        func active(at now: Double) -> Bool { count > 0 && now - lastAt < Self.window }
    }

    // MARK: Tider

    /// 1:02:03 eller 4:05 (felaktiga värden blir 0:00)
    static func clock(_ s: Double) -> String {
        let t = s.isFinite ? Int(max(0, min(s, 1e7))) : 0
        let h = t / 3600, m = (t % 3600) / 60, sec = t % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    /// Tiden kvar, "-12:34" (tom när längden inte är känd)
    static func remaining(_ t: Double, duration: Double) -> String {
        guard duration.isFinite, duration > 0 else { return "" }
        return "-" + clock(max(0, duration - (t.isFinite ? t : 0)))
    }

    // MARK: Kapitel

    /// Kapitelmarkeringarna i tidslinjen som andelar (0–1): inte det första kapitlet (det börjar i början) och inga
    /// markeringar närmare än 1 % från kanterna eller varandra
    static func marks(_ starts: [Double], duration: Double) -> [Double] {
        guard duration.isFinite, duration > 0 else { return [] }
        var out: [Double] = []
        for s in starts.sorted() where s.isFinite {
            let f = s / duration
            guard f > 0.01, f < 0.99 else { continue }
            if let last = out.last, f - last < 0.01 { continue }
            out.append(f)
        }
        return out
    }

    /// Kapitlet som tiden t ligger i (index i starts, som ska vara sorterade), nil före det första
    static func chapter(_ starts: [Double], at t: Double) -> Int? {
        guard t.isFinite else { return nil }
        return starts.lastIndex { $0 <= t + 0.001 }
    }

    // MARK: Hastighet

    static let speeds: [Double] = [0.5, 0.75, 1, 1.25, 1.5, 2]

    /// "1×", "1,25×" (decimaltecknet efter språket)
    static func speedText(_ r: Double, decimal: String = ",") -> String {
        let s = r == r.rounded() ? String(Int(r)) : String(format: "%g", r).replacingOccurrences(of: ".", with: decimal)
        return s + "×"
    }

    // MARK: Kvalitet

    /// Valen i informationspanelen (q till /playback; auto = serverns och kontots val)
    static let qualities = ["auto", "orig", "1080", "720", "480", "360"]

    /// Steget som servern valde ("1080" → "1080p", "orig" eller inget → nil = originalet)
    static func qualityLabel(_ q: String?) -> String? {
        guard let q, !q.isEmpty, q != "orig", q != "auto" else { return nil }
        return Int(q) != nil ? q + "p" : q
    }

    /// Frågan till /playback med spelarens egna val: q (kvaliteten som valts i spelaren, nil = som förut) och force
    /// (hls = inte direktuppspelning, transcode = koda om). Övriga parametrar orörda.
    static func query(_ q: [URLQueryItem], quality: String?, force: String?) -> [URLQueryItem] {
        var out = q
        if let qp = quality {
            out.removeAll { $0.name == "q" }
            if qp != "auto" { out.append(URLQueryItem(name: "q", value: qp)) }
        }
        if let f = force {
            out.removeAll { $0.name == "force" }
            out.append(URLQueryItem(name: "force", value: f))
        }
        return out
    }

    // MARK: När uppspelningen inte går

    /// Läget att be servern om när direktuppspelningen eller remuxen inte gick att spela: direct → hls (servern väljer
    /// remux eller omkodning), remux → transcode. nil = inget mer att prova (redan omkodning).
    static func fallback(mode: String) -> String? {
        switch mode {
        case "direct": return "hls"
        case "remux": return "transcode"
        default: return nil
        }
    }

    enum Problem: Equatable { case offline, timeout, server, unsupported, notFound, denied, other }

    /// Felets slag ur NSError (domän och kod). Okända fel från AVFoundation och CoreMedia är oftast filen eller
    /// strömmen (other), nätfel är nätet.
    static func problem(domain: String, code: Int) -> Problem {
        switch domain {
        case "NSURLErrorDomain":
            switch code {
            case -1009, -1020, -1005, -1018, -1019: return .offline
            case -1001: return .timeout
            case -1003, -1004, -1006, -1011, -1200, -1201, -1202, -1203, -1204, -1205, -1206: return .server
            case -1100: return .notFound
            case -1012, -1013, -1102: return .denied
            // "URL som inte stöds": AVPlayer har valt bort alla varianter i HLS-mastern (t.ex. HDR som enheten inte vill
            // spela just då) eller kan inte öppna adressen – filen går inte att spela så, omkodning hjälper (ärende #6)
            case -1002: return .unsupported
            default: return .other
            }
        case "AVFoundationErrorDomain":
            switch code {
            case -11828, -11829, -11833, -11821, -11822, -11830, -11831, -11832, -11834, -11835, -11836, -11838, -11848, -11849:
                return .unsupported
            case -11850, -11853, -11855: return .server
            default: return .other
            }
        case "CoreMediaErrorDomain":
            switch code {
            case -12938: return .notFound
            case -12660, -12937: return .denied
            case -12888, -12889, -16839: return .timeout
            default: return .other
            }
        default:
            return .other
        }
    }

    /// Felets slag ur ett NSError: AVFoundations "okända fel" (-11800) bär oftast den verkliga orsaken som underliggande
    /// fel (nätet, HTTP 404 från servern)
    static func problem(_ e: NSError?) -> Problem {
        guard let e else { return .other }
        let p = problem(domain: e.domain, code: e.code)
        if p == .other, let u = e.userInfo[NSUnderlyingErrorKey] as? NSError {
            let q = problem(u)
            if q != .other { return q }
        }
        return p
    }

    /// Felet på svenska med vad man ska göra (nyckeln i Localizable.strings)
    static func text(_ p: Problem) -> String {
        switch p {
        case .offline: return "Ingen internetanslutning. Kontrollera wifi eller mobildata och försök igen."
        case .timeout: return "Servern svarade inte i tid. Försök igen om en stund."
        case .server: return "Kontakten med servern bröts. Kontrollera att servern är igång och försök igen."
        case .unsupported: return "Filen gick inte att spela på den här enheten. Tryck på Försök igen."
        case .notFound: return "Filen finns inte längre på servern. Den kan ha flyttats eller tagits bort."
        case .denied: return "Servern nekade uppspelningen. Logga in igen och försök på nytt."
        case .other: return "Något gick fel under uppspelningen. Försök igen."
        }
    }

    /// Hjälper det att be servern koda om (fallback)? Inte för nätfel, en fil som saknas eller en nekad inloggning.
    static func transcodeHelps(_ p: Problem) -> Bool { p == .unsupported || p == .other }

    /// Direktuppspelning provas inte igen med samma adress (filen blir inte spelbar av att vänta) – till skillnad från
    /// en omkodning, där grafikkortet kan behöva några sekunder till första segmentet
    static func retrySame(mode: String, problem p: Problem) -> Bool {
        mode != "direct" && p != .unsupported && p != .notFound && p != .denied
    }

    // MARK: Undertexter

    /// En automatiskt hämtad undertext som inte var en exakt träff och som servern inte kunde synka säkert
    static func maybeUnsynced(exact: Bool?, sync: String?) -> Bool {
        exact != true && (sync == "unsure" || sync == "error")
    }

    /// Servern synkar undertexten just nu
    static func syncing(exact: Bool?, sync: String?) -> Bool {
        exact != true && (sync == "queued" || sync == "running")
    }

    /// Samma språk ("sv" och "sv-SE", "SV")
    static func sameLang(_ a: String?, _ b: String?) -> Bool {
        guard let a, let b, !a.isEmpty, !b.isEmpty else { return false }
        func base(_ s: String) -> String { String(s.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first ?? "") }
        return base(a) == base(b)
    }

    /// Hur ofta spelaren frågar om undertexten som servern hämtar finns: var 3:e sekund första minuten, sedan var
    /// 10:e, och slutar efter tio minuter (nil)
    static func subPollDelay(elapsed: Double) -> Double? {
        if elapsed > 600 { return nil }
        return elapsed < 60 ? 3 : 10
    }

    // MARK: Svep och nyp

    /// Ljusstyrka eller volym (0–1) efter ett lodrätt svep: hela höjden × 0,6 = från 0 till 1, uppåt = mer
    static func adjust(_ start: Double, dy: Double, height: Double) -> Double {
        guard height > 0, dy.isFinite, start.isFinite else { return min(1, max(0, start.isFinite ? start : 0)) }
        return min(1, max(0, start - dy / (height * 0.6)))
    }

    /// Fyll skärmen efter ett nyp: isär (skala över 1,08) fyller, ihop (under 0,92) visar hela bilden, annars som förut
    static func fill(scale: Double, was: Bool) -> Bool {
        if scale > 1.08 { return true }
        if scale < 0.92 { return false }
        return was
    }

    // MARK: Vad enheten spelar (frågan till /playback)

    /// Videoformaten (v=): H.264 och HEVC alltid, AV1 när enheten avkodar det i hårdvara (iPhone 15 Pro och senare,
    /// iPad och Mac med M-chip). Utan AV1 i listan kodade servern om AV1-filer som enheten kunde spela som de är.
    static func videoCodecs(av1: Bool) -> String { av1 ? "h264,hevc,av1" : "h264,hevc" }

    /// Högsta höjd per videoformat (vmax=) för modellen (hw.machine): Apple TV HD (AppleTV5,x) spelar högst 1080p. Med
    /// gränsen kodar servern om 4K till 1080p direkt i stället för att filen först ger fel och prövas igen. Apple TV 4K,
    /// iPhone och iPad har ingen gräns (nil).
    static func vmax(machine: String) -> String? { machine.hasPrefix("AppleTV5,") ? "h264:1080,hevc:1080" : nil }

    // MARK: Undertextens storlek

    /// Storlekarna som går att välja (gånger den vanliga), sparas på enheten
    static let subSizes: [Double] = [0.8, 1, 1.25, 1.5]

    /// Det sparade valet, eller den vanliga storleken (1) när inget giltigt är sparat
    static func subSize(_ stored: Double) -> Double { subSizes.contains(stored) ? stored : 1 }

    /// Namnet i menyn (nyckeln i Localizable.strings)
    static func subSizeName(_ s: Double) -> String {
        switch s {
        case ..<0.9: return "Liten"
        case ..<1.1: return "Normal"
        case ..<1.4: return "Stor"
        default: return "Störst"
        }
    }

    // MARK: Nätet försvann under uppspelningen

    /// Fel där appen väntar på nätet och fortsätter själv där filmen var (som Plex), i stället för att visa felet direkt
    static func reconnects(_ p: Problem) -> Bool { p == .offline || p == .timeout || p == .server }

    /// Under en återanslutning: ett fel från servern där appen fortsätter vänta – inget svar alls (status 0, nätet är
    /// borta) eller att servern inte svarar just nu (502–504, t.ex. via reläet). Andra svar (nekad, finns inte) visas.
    static func keepWaiting(status: Int) -> Bool { status == 0 || (502...504).contains(status) }

    /// Väntan i sekunder före återanslutning nummer n (1, 2, …): 2, 4, 8 och 15 s, sedan var 30:e sekund. nil när fem
    /// minuter gått sammanlagt – då visas felet med Försök igen. Kommer nätet tillbaka försöker spelaren direkt.
    static func reconnectDelay(attempt n: Int) -> Double? {
        guard n >= 1 else { return nil }
        let first: [Double] = [2, 4, 8, 15]
        func delay(_ i: Int) -> Double { i <= first.count ? first[i - 1] : 30 }
        let total = (1...n).reduce(0) { $0 + delay($1) }
        return total <= 300 ? delay(n) : nil
    }
}
