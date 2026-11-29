import Foundation

// Sammanfattning, intro och eftertexter i spelaren, utan SwiftUI och AVFoundation (bara Foundation – ren logik): vilken
// knapp som visas och om den trycks av sig själv efter en kort nedräkning. Kontots val *Hoppa över intro* m.fl. kommer
// i svaret från /playback: autoSkip = { intro, recap, credits } (server/routes/playback.js). Samma regler som webben
// (skipPlan i web/js/player/autoskip.js), Expo-appen (src/skipcore.ts) och Android-appen (SkipCore.plan):
// - sammanfattningen går före introt om de överlappar
// - eftertexterna bara när det finns ett nästa avsnitt, och bara den första minuten (sedan försvinner knappen)
// - valet på: "Hoppar över intro… 3" med Avbryt i tre sekunder, sedan hoppar spelaren; pausad väntar nedräkningen
// - varje del hoppas över av sig själv högst en gång per uppspelning (done): spolar man tillbaka in i introt efter att
//   det hoppats över eller avbrutits visas bara knappen
// - en nedladdad titel har ingen /playback, och då är valet inte känt: bara knappen
// Anropen: Player.swift (tick, startSkipCountdown, doSkip, cancelSkip). Testas statiskt i test/apple-skip.test.js.

/// autoSkip i svaret från /playback. Ett fält som saknas eller har fel typ räknas som av, i stället för att hela svaret
/// inte går att läsa.
struct AutoSkip: Decodable, Equatable {
    var recap = false
    var intro = false
    var credits = false

    init(recap: Bool = false, intro: Bool = false, credits: Bool = false) {
        self.recap = recap
        self.intro = intro
        self.credits = credits
    }

    private enum CodingKeys: String, CodingKey { case recap, intro, credits }

    init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
        recap = (try? c.decodeIfPresent(Bool.self, forKey: .recap)) == true
        intro = (try? c.decodeIfPresent(Bool.self, forKey: .intro)) == true
        credits = (try? c.decodeIfPresent(Bool.self, forKey: .credits)) == true
    }

    /// Kontot vill att den här delen hoppas över av sig själv
    func wants(_ k: SkipCore.Kind) -> Bool {
        switch k {
        case .recap: return recap
        case .intro: return intro
        case .credits: return credits
        }
    }
}

enum SkipCore {
    /// Sekunder som "Hoppar över intro… Avbryt" visas innan spelaren hoppar (som webben)
    static let delay = 3

    enum Kind: String { case recap, intro, credits }

    /// to = tiden att hoppa till, nil = nästa avsnitt. auto = hoppa av sig själv efter delay sekunder.
    struct Plan: Equatable {
        let kind: Kind
        let to: Double?
        let auto: Bool
    }

    /// Delen som spelas just nu (t sekunder in), eller nil. auto = valet är på och delen har inte redan hoppats över
    /// eller avbrutits (done). Eftertexter vid 0 räknas som okända (som webbens pb.credits &&).
    static func plan(recap: Marker?, intro: Marker?, credits: Double?, auto: AutoSkip?, t: Double, hasNext: Bool, done: Set<Kind> = []) -> Plan? {
        guard t.isFinite else { return nil }
        func mk(_ k: Kind, _ to: Double?) -> Plan { Plan(kind: k, to: to, auto: auto?.wants(k) == true && !done.contains(k)) }
        if let r = recap, t >= r.start, t < r.end - 1 { return mk(.recap, r.end) }
        if let i = intro, t >= i.start, t < i.end - 1 { return mk(.intro, i.end) }
        if let c = credits, c != 0, hasNext, t >= c, t < c + 60 { return mk(.credits, nil) }
        return nil
    }

    /// Nedräkningen före hoppet: left sekunder kvar. tick() varje sekund; true = hoppa nu.
    struct Countdown: Equatable {
        private(set) var left: Int

        init(seconds: Int = SkipCore.delay) { left = max(0, seconds) }

        /// En sekund har gått. paused = filmen står pausad: nedräkningen väntar (som webben)
        mutating func tick(paused: Bool) -> Bool {
            if paused { return false }
            if left > 0 { left -= 1 }
            return left <= 0
        }
    }

    /// Texten under nedräkningen (svenskan är nyckeln i Localizable.strings – visas med L(), följt av sekunderna)
    static func text(_ k: Kind) -> String {
        switch k {
        case .recap: return "Hoppar över sammanfattningen…"
        case .intro: return "Hoppar över intro…"
        case .credits: return "Nästa avsnitt startar…"
        }
    }
}
