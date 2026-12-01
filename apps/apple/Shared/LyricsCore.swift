import Foundation

// Låttexten i musikspelaren (LyricsView i Music.swift). Servern tolkar LRC-filen, taggarna och LRCLIB-texten (parseLrc
// i server/listening.js: tider [mm:ss.xx], flera tider per rad, [offset:±ms] och metadata) och svarar på
// GET /api/music/tracks/:tid/lyrics med { synced, lines: [{ t, text }], instrumental?, source? }. Här: svaret görs
// säkert att rita (fel form ger tom text i stället för ett fel), och vilken rad som sjungs just nu – samma regel som
// webben (lineAt i web/js/audio-extras.js, raden markeras 0,2 s före sin tid) och Expo-appen (lyricscore.ts).
// Bara Foundation: provas i CoreTests (Tests/LyricsCoreTests.swift) mot test/fixtures/lyrics.json.

struct LyricLine: Equatable {
    let t: Double?
    let text: String
}

struct Lyrics: Equatable {
    var synced: Bool
    var lines: [LyricLine]
    var instrumental = false
    var source: String?
}

enum LyricsCore {
    /// Raden markeras så här många sekunder före sin tid (ögat hinner), som webben
    static let lead = 0.2
    /// Har man själv rullat i texten följer den inte låten på så här många sekunder, som webben
    static let manualSeconds = 4.0

    enum Shown: Equatable { case text, instrumental, none }

    /// Serverns svar (JSON) som text att visa. Trasig JSON ger ingen text.
    static func from(data: Data) -> Lyrics {
        from(object: try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]))
    }

    /// Synkad text: bara rader med en tid (sekunder, ≥ 0), i tidsordning (samma tid: ordningen från servern). Utan en
    /// enda tid blir texten vanlig text. Vanlig text: alla rader, utan tider.
    static func from(object: Any?) -> Lyrics {
        guard let j = object as? [String: Any], let list = j["lines"] as? [Any] else { return Lyrics(synced: false, lines: []) }
        let raw: [LyricLine] = list.map { item in
            let o = item as? [String: Any] ?? [:]
            return LyricLine(t: number(o["t"]).flatMap { $0 >= 0 ? $0 : nil }, text: o["text"] as? String ?? "")
        }
        let timed: [(offset: Int, element: LyricLine)] = flag(j["synced"]) ? raw.enumerated().filter { $0.element.t != nil } : []
        var out: Lyrics
        if !timed.isEmpty {
            let sorted = timed.sorted { a, b in a.element.t! != b.element.t! ? a.element.t! < b.element.t! : a.offset < b.offset }
            out = Lyrics(synced: true, lines: sorted.map { $0.element })
        } else {
            out = Lyrics(synced: false, lines: raw.map { LyricLine(t: nil, text: $0.text) })
        }
        out.instrumental = flag(j["instrumental"])
        if let s = j["source"] as? String, !s.isEmpty { out.source = s }
        return out
    }

    /// Raden som sjungs vid tiden tm (binärsökning, som webbens lineAt), -1 före första raden
    static func lineAt(_ lines: [LyricLine], _ tm: Double) -> Int {
        var lo = 0, hi = lines.count - 1, i = -1
        while lo <= hi {
            let mid = (lo + hi) / 2
            if let t = lines[mid].t, t <= tm { i = mid; lo = mid + 1 } else { hi = mid - 1 }
        }
        return i
    }

    /// Den markerade raden när låten är vid pos sekunder: -1 för vanlig text, före första raden och okänd tid
    static func active(_ ly: Lyrics?, pos: Double) -> Int {
        guard let ly, ly.synced, pos.isFinite else { return -1 }
        return lineAt(ly.lines, pos + lead)
    }

    /// Ska texten rulla till den markerade raden? Inte förrän manualSeconds efter att man rullat själv.
    static func follow(manualAt: Double, now: Double) -> Bool { now - manualAt > manualSeconds }

    /// Platsen att spola till när man trycker på rad i (bara synkad text) – nil = raden går inte att spola till
    static func seekTarget(_ ly: Lyrics?, _ i: Int) -> Double? {
        guard let ly, ly.synced, ly.lines.indices.contains(i) else { return nil }
        return ly.lines[i].t
    }

    /// Vad vyn visar: texten, att låten är instrumental eller att ingen text finns
    static func shown(_ ly: Lyrics?) -> Shown {
        guard let ly else { return .none }
        if !ly.lines.isEmpty { return .text }
        return ly.instrumental ? .instrumental : .none
    }

    // JSONSerialization ger tal och true/false som NSNumber: skilj dem åt, så att "t": true inte blir 1 s
    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }
    private static func number(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, !isBool(n) else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }
    private static func flag(_ v: Any?) -> Bool {
        guard let n = v as? NSNumber, isBool(n) else { return false }
        return n.boolValue
    }
}
