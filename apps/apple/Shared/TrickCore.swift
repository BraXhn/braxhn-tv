import Foundation

// Förhandsbilder vid spolning (trickplay), utan SwiftUI och AVFoundation (bara Foundation – ren logik). Servern gör en
// bild var 10:e sekund och lägger dem i ark med cols × rows bilder (server/trickplay.js); /api/items/:id/trickplay
// beskriver arken och /api/items/:id/trickplay/:n är ark n. Samma regler som webbspelaren (web/js/player/video.js),
// Windows-appen (Logik/Spelarrad.cs TrickTile), Android (TrickCore.kt) och Expo-appen (apps/expo/src/trickcore.ts).
// AVPlayerViewController har ingen plats för egna förhandsbilder i tidslinjen: spelaren (Player.swift) visar bilden för
// positionen en stund efter en spolning och medan strömmen startas om vid målet. Testas i Tests/TrickCoreTests.swift
// mot test/fixtures/trickplay.json och statiskt i test/expo-trickplay.test.js.

enum TrickCore {
    /// Sekunder som bilden står kvar efter en spolning (positionen hoppade)
    static let showSeconds = 1.5

    struct Info: Equatable {
        var interval: Int, w: Int, h: Int, cols: Int, rows: Int, count: Int, first: Int
    }

    /// Arket (numret i adressen) och var i arket bilden ligger, i bildpunkter
    struct Tile: Equatable {
        var sheet: Int, x: Int, y: Int, w: Int, h: Int
    }

    /// Ett heltal ur svaret (decimaler stryks), nil om fältet inte är ett rimligt tal (text, sant/falskt, null)
    private static func num(_ v: Any?) -> Int? {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        guard d.isFinite, abs(d) < 1e9 else { return nil }
        return Int(d.rounded(.towardZero))
    }

    /// Serverns beskrivning (/api/items/:id/trickplay) som JSON, nil om den inte går att använda
    static func parse(_ data: Data) -> Info? {
        parse(object: try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]))
    }

    /// Samma sak för ett redan tolkat svar (JSONSerialization)
    static func parse(object: Any?) -> Info? {
        guard let o = object as? [String: Any] else { return nil }
        func i(_ k: String) -> Int { num(o[k]) ?? 0 }
        let t = Info(interval: i("interval"), w: i("w"), h: i("h"), cols: i("cols"), rows: i("rows"), count: i("count"), first: num(o["first"]) ?? 1)
        return t.interval > 0 && t.w > 0 && t.h > 0 && t.cols > 0 && t.rows > 0 && t.count > 0 ? t : nil
    }

    /// Bilden för sekund sec: före början den första, efter slutet den sista
    static func tile(_ t: Info, at sec: Double) -> Tile {
        let s = sec.isFinite ? max(0, sec) : 0
        let i = Int(min(Double(t.count - 1), (s / Double(t.interval)).rounded(.down)))
        let per = t.cols * t.rows, k = i % per
        return Tile(sheet: i / per + t.first, x: k % t.cols * t.w, y: k / t.cols * t.h, w: t.w, h: t.h)
    }

    /// Arkets adress (utan server och bildtoken)
    static func path(item: Int, sheet: Int) -> String { "/api/items/\(item)/trickplay/\(sheet)" }

    /// Tiden vars bild ska visas just nu, eller nil. hold = en tid som visas så länge den finns (målet medan strömmen
    /// startas om vid en spolning); jumpPos/jumpAt = positionen efter användarens senaste spolning och när den märktes
    /// (ms), som visas i showSeconds.
    static func show(hold: Double?, jumpPos: Double?, jumpAt: Double?, now: Double) -> Double? {
        if let h = hold, h.isFinite { return max(0, h) }
        if let p = jumpPos, let at = jumpAt, p.isFinite, now >= at, now - at < showSeconds * 1000 { return max(0, p) }
        return nil
    }
}
