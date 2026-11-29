import Foundation

// Spolning i en omkodad ström, utan AVFoundation (bara Foundation – ren logik). Spellistan har 6 s-segment, och servern
// måste koda hela segmentet med målet innan något kan visas (3–4,5 s för en 1080p-film). Spolar man utanför det som är
// buffrat startar spelaren i stället om strömmen vid målet (/playback med start= och prev=<förra strömmens pid>):
// servern ger korta segment där (1 s med processorn, 2 s med grafikkortet, som vid Fortsätt titta) och stoppar den
// gamla strömmen direkt. Samma regler som webbspelaren (seekRestart i web/js/player/hlsconfig.js), Expo-appen
// (apps/expo/src/seekcore.ts) och Android-appen (SeekCore.kt). Spelaren och anropen: Player.swift (seekRestart).
//
// Som i Expo-appen: AVPlayer visar inte serverns svarshuvuden (X-Seg-Ready) och har ingen händelse före en spolning.
// Spolningen märks som ett hopp i positionen (seekJump, mätningarna var 0,25 s och vid varje hopp). Vilka segment
// servern har klara frågar spelaren i förväg med /api/stream/:id/hls/ready (samma svar som X-Seg-Ready, utan
// sidoeffekter) var 4:e sekund medan strömmen spelar, och använder det senaste svaret (readyFor). Saknas ett färskt
// svar (äldre server, inget svar) gissar den ur var körningen startade och spelarens buffert (readyGuess) –
// försiktigt, så hellre en omstart för mycket än en väntan på ett helt 6 s-segment. Frågan kan inte vänta till
// spolningen: då har spelaren redan bett om segmentet vid målet och servern har startat om omkodningen där.

enum SeekCore {
    /// Ett segment i spellistan: start och längd i sekunder
    struct Frag: Equatable {
        let start: Double
        let duration: Double
    }

    /// En mätning av spelaren: position och buffertens slut i sekunder, när (s), om den spelade och hastigheten
    struct Sample: Equatable {
        let pos: Double
        let buf: Double
        let at: Double
        let playing: Bool
        var rate: Double = 1
    }

    /// Fjärrkontrollens steg (Apple TV: klick åt höger/vänster = 10 s) och reglaget som drar spolar många gånger i rad:
    /// omstarten väntar så här länge på nästa hopp, så att fem steg blir en omstart vid det sista målet (som Android)
    static let stepSettle: Double = 0.6

    /// iPhone/iPad: reglaget som drar ger ett hopp per mätning (var 0,25 s). Omstarten väntar bara strax över en
    /// mätning, så att ett drag blir en omstart vid målet utan att varje spolning väntar 0,6 s som på Apple TV.
    static let scrubSettle: Double = 0.3

    /// Hur länge omstarten väntar på nästa steg: fjärrkontrollen (Apple TV) eller reglaget (iPhone/iPad)
    static func settle(remote: Bool) -> Double { remote ? stepSettle : scrubSettle }

    /// Servern tar bort segment som ligger mer än 30 segment bakom det spelaren senast bad om (BEHIND i server/stream.js)
    static let behind = 30

    /// Segmenten i en HLS-medialista (#EXTINF) med start och längd
    static func parseFrags(_ m3u8: String) -> [Frag] {
        var out: [Frag] = []
        var t = 0.0
        for raw in m3u8.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard line.hasPrefix("#EXTINF:") else { continue }
            let num = line.dropFirst(8).prefix(while: { $0.isNumber || $0 == "." })
            guard let d = Double(num), d > 0 else { continue }
            out.append(Frag(start: t, duration: d))
            t += d
        }
        return out
    }

    /// Segmentet som innehåller t, eller -1
    static func fragAt(_ frags: [Frag], _ t: Double) -> Int {
        guard t.isFinite else { return -1 }
        return frags.firstIndex { t >= $0.start - 0.001 && t < $0.start + $0.duration } ?? -1
    }

    /// Medialistan bakom mastern (samma frågesträng, samma segmentgränser i alla kvalitetssteg)
    static func indexURL(_ master: String) -> String {
        master.replacingOccurrences(of: "/hls/master.m3u8", with: "/hls/index.m3u8")
    }

    /// pid i strömmens adress (just den här uppspelningen), eller nil
    static func pidOf(_ url: String?) -> String? {
        guard let u = url, let r = u.range(of: "[?&]pid=[0-9a-f]{8}(&|$)", options: .regularExpression) else { return nil }
        let m = u[r].drop(while: { $0 != "=" }).dropFirst().prefix(8)
        return String(m)
    }

    /// Strömadressen med startpositionen för spellistan (xs → EXT-X-START, så att AVPlayer börjar där och inte på
    /// segment 0). Servern lägger själv till xs när appen skickar nhls=1 (iPhone/iPad); Apple TV skickar inte nhls –
    /// då skulle Dolby Digital i TS bli AAC – så appen lägger till det. xs ingår inte i sessionen på servern. Ett
    /// befintligt xs byts (samma ström, ny position). Under 1 s: ingen startposition.
    static func withStart(_ url: String, at start: Double) -> String {
        guard url.contains("/hls/master.m3u8") else { return url }
        var parts = url.components(separatedBy: "?")
        let path = parts.removeFirst()
        var items = parts.joined(separator: "?").split(separator: "&").map(String.init).filter { !$0.hasPrefix("xs=") }
        if start.isFinite, start >= 1 { items.append("xs=\(Int(start))") }
        return items.isEmpty ? path : path + "?" + items.joined(separator: "&")
    }

    /// Behöver spelaren själv spola till start (player.seek)? Inte när adressen har xs för samma sekund: spellistans
    /// EXT-X-START (PRECISE=YES) börjar då exakt där. En seek med standardtoleransen flyttade i stället starten bakåt
    /// till nyckelbilden före (macOS-jobbet: TS-remux från 14 s började vid 12 s; i en film kan det vara 10 s).
    /// Direktuppspelning, adresser utan xs och ett xs som servern inte gör EXT-X-START av (sista sekunden) spolas.
    static func needsSeek(_ url: String, at start: Double, duration: Double) -> Bool {
        guard start.isFinite, start > 1 else { return false }
        guard url.contains("/hls/master.m3u8"), let r = url.range(of: "[?&]xs=[0-9]+(&|$)", options: .regularExpression) else { return true }
        guard let xs = Int(url[r].drop(while: { $0 != "=" }).dropFirst().prefix(while: { $0.isNumber })) else { return true }
        if duration > 0, Double(xs) >= duration - 1 { return true }
        return xs != Int(start)
    }

    /// Frågan om vad servern har klart för strömmen (samma frågesträng som mastern: pid och mediatoken följer med)
    static func readyURL(_ master: String) -> String {
        master.replacingOccurrences(of: "/hls/master.m3u8", with: "/hls/ready")
    }

    /// Hur ofta spelaren frågar medan strömmen spelar, och hur länge ett svar gäller (sekunder, som Expo-appen)
    static let readyEvery: Double = 4
    static let readyFresh: Double = 8

    /// Svaret från /api/stream/:id/hls/ready (readyInfo i server/stream.js): sekunder, och segmenten som i X-Seg-Ready
    struct ReadyInfo: Decodable, Equatable {
        var mode: String? = nil
        var from: Double? = nil
        var to: Double? = nil
        var encoding: Bool? = nil
        var segs: [Int]? = nil
    }

    /// Serverns senaste svar: segmenten [från, till] i spellistan (nil = inget klart) och när frågan skickades (s)
    struct Known: Equatable {
        let range: ClosedRange<Int>?
        let at: Double
    }

    /// Serverns svar → segmenten [från, till] i spellistan, eller nil (inget klart eller ett svar som inte passar listan)
    static func readyFrom(_ frags: [Frag], _ r: ReadyInfo?) -> ClosedRange<Int>? {
        guard let r, !frags.isEmpty else { return nil }
        let last = frags.count - 1
        if let g = r.segs {
            guard g.count == 2, g[0] >= 0, g[0] <= g[1], g[1] <= last else { return nil }
            return g[0]...g[1]
        }
        if let a0 = r.from, let b0 = r.to, a0.isFinite, b0.isFinite, b0 > a0 {
            let a = fragAt(frags, a0 + 0.05), b = fragAt(frags, b0 - 0.05)
            if a >= 0, b >= a { return a...b }
        }
        return nil
    }

    /**
     * Vad servern har klart: dess senaste svar om det är färskt och frågades före spolningen (before = mätningen före
     * hoppet), annars gissningen ur körningens start och bufferten. En fråga som skickades efter spolningen kan ha
     * kommit fram efter spelarens begäran av segmentet vid målet – då har servern redan börjat koda där och svaret
     * säger "klart".
     */
    static func readyFor(_ frags: [Frag], runSeg: Int, bufferedEnd: Double, known: Known?, now: Double, before: Double? = nil) -> ClosedRange<Int>? {
        if let k = known, k.at <= (before ?? now), now - k.at <= readyFresh { return k.range }
        return readyGuess(frags, runSeg: runSeg, bufferedEnd: bufferedEnd)
    }

    /**
     * Segmenten [från, till] som servern troligen har klara i den pågående omkodningen: från segmentet där körningen
     * startade (runSeg) till segmentet där spelarens buffert slutar – spelaren har hämtat dem, så servern har kodat dem.
     */
    static func readyGuess(_ frags: [Frag], runSeg: Int, bufferedEnd: Double) -> ClosedRange<Int>? {
        guard !frags.isEmpty, runSeg >= 0 else { return nil }
        let last = frags.count - 1
        var hi = fragAt(frags, max(0, bufferedEnd - 0.05))
        if hi < 0 { hi = bufferedEnd >= frags[last].start ? last : runSeg }
        hi = max(hi, runSeg)
        return max(runSeg, hi - behind + 1)...hi
    }

    /**
     * Ska spelaren starta om strömmen vid t i stället för att hämta segmentet? Nej när
     * - ingen bild har visats än i strömmen (spelarens egna hopp vid starten),
     * - t redan är buffrat (buffered = [start, slut] i sekunder),
     * - segmentet redan är kort (början av filen, efter en omstart eller Fortsätt titta),
     * - t är nära slutet (där ger servern inga korta segment),
     * - servern har segmentet klart eller kodar det just nu (ready, segmentet efter "till" kodas).
     */
    static func shouldRestart(buffered: [(Double, Double)], t: Double, frags: [Frag], ready: ClosedRange<Int>?, started: Bool) -> Bool {
        guard started, t.isFinite, let last = frags.last else { return false }
        if buffered.contains(where: { t >= $0.0 - 0.1 && t < $0.1 }) { return false }
        let n = fragAt(frags, t)
        guard n >= 0 else { return false }
        if t > last.start + last.duration - 4 { return false }
        if frags[n].duration <= 2.01 { return false }
        if let r = ready, n >= r.lowerBound, n <= r.upperBound + 1 { return false }
        return true
    }

    /// Har användaren spolat mellan två mätningar? Mer än 2,5 s framåt jämfört med hur långt den hinner spela, eller
    /// mer än 1,5 s bakåt. Ett stopp för buffring flyttar inte positionen, så det räknas inte.
    static func seekJump(_ prev: Sample, _ now: Sample) -> Bool {
        guard prev.pos.isFinite, now.pos.isFinite else { return false }
        let secs = max(0, now.at - prev.at)
        let ran = prev.playing ? secs * (prev.rate > 0 ? prev.rate : 1) : 0
        return now.pos > prev.pos + ran + 2.5 || now.pos < prev.pos - 1.5
    }

    /// Beslutet efter ett hopp från prev (före spolningen) till t. Bufferten före spolningen är prev.pos–prev.buf.
    /// Vad servern har klart: dess senaste svar (known, om färskt) eller gissningen. now = när hoppet mättes.
    static func decide(_ prev: Sample, t: Double, frags: [Frag], runSeg: Int, started: Bool, known: Known? = nil, now: Double? = nil) -> Bool {
        let ready = readyFor(frags, runSeg: runSeg, bufferedEnd: prev.buf, known: known, now: now ?? prev.at, before: prev.at)
        return shouldRestart(buffered: prev.buf > prev.pos ? [(prev.pos, prev.buf)] : [], t: t, frags: frags, ready: ready, started: started)
    }

    /// Spolningen gav ingen omstart: var körningen på servern börjar nu (låg målet utanför det servern hade startar
    /// den om omkodningen vid målet)
    static func runAfterSeek(_ prev: Sample, t: Double, frags: [Frag], runSeg: Int, known: Known? = nil, now: Double? = nil) -> Int {
        let n = fragAt(frags, t)
        guard n >= 0 else { return runSeg }
        if let r = readyFor(frags, runSeg: runSeg, bufferedEnd: prev.buf, known: known, now: now ?? prev.at, before: prev.at), n >= r.lowerBound, n <= r.upperBound + 1 { return runSeg }
        return n
    }

    /**
     * Spolning i en TS-remux med öppen GOP (Playback.gop från servern): AVPlayer börjar inte visa bild på en nyckelbild
     * som inte är IDR. Med AVPlayers egen seek utanför bufferten stod tiden still vid nyckelbilden före målet (macOS-jobbet,
     * 0 → 20 s: i 150 s); inom bufferten kom bilden efter 0,5 s. Startas om (servern kodar om från målet) när målet
     * ligger utanför bufferten före spolningen (prev.pos–prev.buf) och efter filens första GOP (idr = andra nyckelbilden).
     */
    static func gopRestart(_ prev: Sample, t: Double, idr: Double) -> Bool {
        guard t.isFinite else { return false }
        if t < idr - 0.05 { return false }
        if t >= prev.pos - 0.1 && t < prev.buf { return false }
        return true
    }

    /// Vad spelaren ska göra efter en mätning
    enum Action: Equatable {
        /// Inget att göra
        case keep
        /// Starta om vid målet när inget nytt hopp kommit på stepSettle sekunder (ett nytt hopp flyttar målet)
        case restart(Double)
        /// Ett nytt hopp hamnade där spelaren klarar sig själv: den väntande omstarten behövs inte
        case cancel
    }

    /// En omkodad ström som spelas: segmenten, var körningen på servern startade och mätningarna
    struct Watch {
        var frags: [Frag] = []
        var runSeg = -1
        /// Bilden har visats i strömmen (hopp före det är spelarens egna, till startpositionen)
        var started = false
        private(set) var last: Sample?
        /// Mätningen före första hoppet i en serie (fjärrkontrollens steg) – bufferten som gällde före spolningen
        private(set) var before: Sample?
        /// Målet för en omstart som väntar på fler steg
        private(set) var pending: Double?
        /// Serverns senaste svar på /hls/ready, och numret som gör ett svar på väg inaktuellt (ökas när servern kan ha
        /// startat om omkodningen vid ett nytt mål)
        private(set) var known: Known?
        private(set) var seq = 0

        init() {}

        /// Spellistan har hämtats: körningen på servern startade vid segmentet med from
        mutating func setFrags(_ f: [Frag], from: Double) {
            frags = f
            runSeg = max(0, SeekCore.fragAt(f, from))
        }

        /// Bilden visas: hopp räknas från nu
        mutating func markStarted() {
            guard !started else { return }
            started = true
            last = nil
        }

        /// Ska spelaren fråga servern nu? Bara när bilden visas och spellistan är känd
        var wantsReady: Bool { started && !frags.isEmpty }

        /// Serverns svar på frågan som skickades vid sentAt (systemets uptime) med numret seq. Ett svar på en fråga
        /// från före den senaste spolningen (annat seq) gäller inte.
        mutating func setReady(_ r: ReadyInfo, sentAt: Double, seq s: Int) {
            guard s == seq else { return }
            known = Known(range: SeekCore.readyFrom(frags, r), at: sentAt)
        }

        /// En ny mätning: har användaren spolat, och ska strömmen startas om vid målet?
        mutating func observe(_ now: Sample) -> Action {
            guard let prev = last else { last = now; return .keep }
            last = now
            guard started, !frags.isEmpty, SeekCore.seekJump(prev, now) else { return .keep }
            let base = before ?? prev
            if SeekCore.decide(base, t: now.pos, frags: frags, runSeg: runSeg, started: started, known: known, now: now.at) {
                if before == nil { before = prev }
                pending = now.pos
                return .restart(now.pos)
            }
            let wasPending = pending != nil
            runSeg = SeekCore.runAfterSeek(base, t: now.pos, frags: frags, runSeg: runSeg, known: known, now: now.at)
            pending = nil
            before = nil
            // Servern kan ha startat om omkodningen vid målet: svaret (och ett som är på väg) gäller inte längre
            known = nil
            seq += 1
            return wasPending ? .cancel : .keep
        }
    }

    /// Bevakning för strömmen i /playback-svaret: bara en TS-remux med öppen GOP (gop från servern), annars nil
    static func gopWatch(mode: String, gop: String?, idr: Double?) -> GopWatch? {
        guard mode == "remux", gop == "tc" || gop == "ra" else { return nil }
        return GopWatch(idr: idr ?? 0)
    }

    /// En TS-remux med öppen GOP som spelas: mätningarna, och målet för en omstart som väntar på fler steg (som Watch)
    struct GopWatch {
        let idr: Double
        /// Bilden har visats (hopp före det är spelarens egna, till startpositionen)
        private(set) var started = false
        private(set) var last: Sample?
        /// Mätningen före första hoppet i en serie – bufferten som gällde före spolningen
        private(set) var before: Sample?
        private(set) var pending: Double?

        init(idr: Double) { self.idr = idr }

        mutating func markStarted() {
            guard !started else { return }
            started = true
            last = nil
        }

        /// En ny mätning: har användaren spolat utanför bufferten, så att strömmen ska startas om vid målet?
        mutating func observe(_ now: Sample) -> Action {
            guard let prev = last else { last = now; return .keep }
            last = now
            guard started, SeekCore.seekJump(prev, now) else { return .keep }
            let base = before ?? prev
            if SeekCore.gopRestart(base, t: now.pos, idr: idr) {
                if before == nil { before = prev }
                pending = now.pos
                return .restart(now.pos)
            }
            let wasPending = pending != nil
            pending = nil
            before = nil
            return wasPending ? .cancel : .keep
        }
    }
}
