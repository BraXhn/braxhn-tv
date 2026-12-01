import Foundation

// Sovtimern i videospelaren, utan SwiftUI och AVFoundation (bara Foundation – ren logik). Samma regler som webbspelaren
// (web/js/player/sleep.js) och Expo-appen (apps/expo/src/sleepcore.ts):
// - valen: 15, 30, 45 eller 60 minuter, när avsnittet/filmen tar slut, eller av
// - de sista tio sekunderna tonas ljudet ner och bilden mörknar; sista minuten syns en nedräkning
// - spelaren pausas 0,3 s före slutet (positionen sparas, Fortsätt titta börjar där)
// - pausad av användaren: nedtoningen väntar, men minuttimern går ändå och stänger av sig utan att något pausas
// - timern följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med)
// - "när avsnittet tar slut" stoppar i stället för att nästa avsnitt startar, före "Tittar du fortfarande?"
//   (NextCore.end med sleep: true ger .sleep)
// Tiderna är millisekunder sedan 1970 som i webben (Date.now()), så att svaren blir exakt desamma. Testas i
// Tests/SleepCoreTests.swift mot test/fixtures/sleep.json, som test/apple-sleep.test.js räknar om mot webbens och
// Expo-appens moduler. Spelaren: Player.swift. Musikens och talets sovtimer (SleepTimer i Listening.swift) är en egen.

enum SleepCore {
    /// Sekunder nedtoning före pausen (som webben)
    static let fade = 10.0
    static let minutes = [15, 30, 45, 60]
    /// Sekunder kvar då spelaren pausar (lite före slutet, så att avsnittet inte hinner ta slut och nästa starta)
    static let stopAt = 0.3
    /// Sekunder före pausen då nedräkningen syns
    static let countdownFrom = 60.0

    /// until: klockslag (ms sedan 1970) för pausen, 0 = ingen minuttimer. end: pausa när filmen/avsnittet tar slut.
    struct State: Equatable {
        var until: Double = 0
        var end = false
    }

    static let off = State()

    /// Valet i spelaren
    enum Choice: Equatable {
        case off
        case minutes(Int)
        case end
    }

    /// Nu i millisekunder sedan 1970 (som webbens Date.now())
    static func now(_ d: Date = Date()) -> Double { d.timeIntervalSince1970 * 1000 }

    static func on(_ s: State?) -> Bool { guard let s else { return false }; return s.until != 0 || s.end }

    /// Valet → timerns läge. now i ms.
    static func set(_ c: Choice, now: Double) -> State {
        switch c {
        case .end: return State(until: 0, end: true)
        case .minutes(let m) where m > 0: return State(until: now + Double(m) * 60_000, end: false)
        default: return off
        }
    }

    /// Timern som följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med)
    static func carry(_ s: State?, now: Double) -> State {
        guard let s else { return off }
        if s.end { return State(until: 0, end: true) }
        return s.until > now ? State(until: s.until, end: false) : off
    }

    /// Sekunder kvar till pausen. pos/dur = sekunder i filmen, rate = uppspelningshastighet. .infinity = okänt (ingen
    /// timer, eller filmens längd är inte känd än). Som webbens sleepLeft.
    static func left(_ s: State, now: Double, pos: Double, dur: Double, rate: Double = 1) -> Double {
        if s.end { return dur > 0 && pos.isFinite ? max(0, (dur - pos) / (rate > 0 ? rate : 1)) : .infinity }
        return s.until != 0 ? (s.until - now) / 1000 : .infinity
    }

    /// Nedtoningens styrka 1 (full volym) → 0 (tyst) de sista `fade` sekunderna. Som webbens sleepFade.
    static func fadeLevel(_ left: Double) -> Double { left < fade ? max(0, left / fade) : 1 }

    /// Texten på knappen
    enum Label: Equatable {
        /// Minuter kvar (minst 1)
        case minutes(Int)
        /// När avsnittet/filmen tar slut
        case end
    }

    /// Ett steg i spelarens mätning (var 0,25 s)
    struct Tick: Equatable {
        /// Sekunder kvar (.infinity = okänt eller ingen timer)
        var left: Double
        /// Volym och ljusstyrka 1 → 0; 1 när spelaren är pausad (nedtoningen väntar)
        var fade: Double
        /// Pausa nu och stäng av timern
        var stop: Bool
        /// Sekunder i nedräkningen som syns sista minuten, annars nil
        var countdown: Int?
        /// nil = timern är av
        var label: Label?
    }

    /// paused = spelaren står still (användaren pausade, eller avsnittet är slut): nedtoningen väntar, men minuttimern
    /// går ändå och stänger av sig (stop) utan att något pausas. Som Expo-appens sleepTick.
    static func tick(_ s: State, now: Double, pos: Double, dur: Double, rate: Double = 1, paused: Bool) -> Tick {
        guard on(s) else { return Tick(left: .infinity, fade: 1, stop: false, countdown: nil, label: nil) }
        let l = left(s, now: now, pos: pos, dur: dur, rate: rate)
        let known = l.isFinite
        return Tick(
            left: l,
            fade: paused ? 1 : fadeLevel(l),
            stop: l <= stopAt,
            countdown: known && l <= countdownFrom ? Int(max(0, l.rounded(.up))) : nil,
            label: s.end ? .end : .minutes(max(1, Int(((known ? l : 0) / 60).rounded(.up))))
        )
    }

    /// Ska nästa avsnitt hållas tillbaka (eftertexternas nedräkning, förvärmningen, kortet i slutet)? Ja när timern
    /// väntar på slutet.
    static func stopsNext(_ s: State?) -> Bool { s?.end == true }

    /// Hur mörk bilden är under nedtoningen: 0 (vanlig) → 0,75 (som webbens opacity 0,25), avrundat till hundradelar så
    /// att vyn inte ritas om i onödan
    static func dim(_ fade: Double) -> Double { ((1 - fade) * 75).rounded() / 100 }
}
