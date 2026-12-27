import Foundation

// Nu spelas (musik, ljudböcker och poddar) i iPhone-, iPad- och Apple TV-appen, utan SwiftUI och AVFoundation:
// bakgrundsfärgen ur omslaget, tiderna under spolningslisten, kapitlet som spelas och hastigheterna. Vyerna står i
// Music.swift (NowPlayingView) och Listen.swift (SpokenNowPlayingView). Provas i Tests/NowPlayingCoreTests.swift.

enum NowPlayingCore {
    /// Bakgrundsfärgen i Nu spelas ur omslagets medelfärg (r, g, b i 0…1): samma kulör, men mörk nog för vit text och
    /// inte gråaktig. Ett nästan grått omslag ger en neutral mörk färg (ingen påhittad kulör).
    static func tint(r: Double, g: Double, b: Double) -> (r: Double, g: Double, b: Double) {
        let (h, s, v) = hsv(clamp(r), clamp(g), clamp(b))
        let sat = s < 0.08 ? s : min(0.85, max(0.35, s * 1.15))
        let val = min(0.42, max(0.22, v * 0.7))
        return rgb(h, sat, val)
    }

    /// Spelad tid under listan ("1:05", "1:02:03")
    static func elapsed(_ pos: Double) -> String { clock(pos) }

    /// Tid kvar under listan med minustecken ("−2:10"); okänd längd: tom text
    static func remaining(_ pos: Double, duration: Double) -> String {
        guard duration.isFinite, duration > 0 else { return "" }
        return "\u{2212}" + clock(max(0, duration - pos))
    }

    /// Spolning: aldrig före början eller förbi slutet (en halv sekund före, så att låten inte tar slut av spolningen)
    static func seekTarget(_ t: Double, duration: Double) -> Double {
        guard t.isFinite else { return 0 }
        guard duration.isFinite, duration > 0 else { return max(0, t) }
        return min(max(0, t), max(0, duration - 0.5))
    }

    /// Andelen spelad (0…1) för listan och minispelarens tunna linje
    static func fraction(_ pos: Double, duration: Double) -> Double {
        guard duration.isFinite, duration > 0, pos.isFinite else { return 0 }
        return min(1, max(0, pos / duration))
    }

    /// Ett kapitel i en ljudbok (start och slut i sekunder i hela boken)
    struct Part: Equatable {
        let start: Double
        let end: Double
    }

    /// Delen av boken som spelas: kapitlet med index när boken har fler än ett kapitel, annars hela boken. Listan
    /// och tiderna i Nu spelas gäller den delen (som Plex och Apple Böcker).
    static func section(_ parts: [Part], pos: Double, duration: Double) -> (start: Double, end: Double, index: Int?) {
        guard parts.count > 1, let i = parts.lastIndex(where: { $0.start <= pos }) else { return (0, duration, nil) }
        let end = parts[i].end > parts[i].start ? parts[i].end : (i + 1 < parts.count ? parts[i + 1].start : duration)
        return (parts[i].start, end, i)
    }

    /// Föregående kapitel: början av kapitlet som spelas, eller förra kapitlet om mindre än 3 s spelats av det
    static func previousPart(_ parts: [Part], pos: Double) -> Double? {
        guard let i = parts.lastIndex(where: { $0.start <= pos }) else { return parts.isEmpty ? nil : 0 }
        if pos - parts[i].start < 3, i > 0 { return parts[i - 1].start }
        return parts[i].start
    }

    /// Nästa kapitel (nil = sista kapitlet)
    static func nextPart(_ parts: [Part], pos: Double) -> Double? {
        parts.first { $0.start > pos + 0.5 }?.start
    }

    /// Hastigheterna för ljudböcker och poddar
    static let speeds: [Float] = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]

    /// Sekunder i verklig tid kvar av en bok eller ett avsnitt vid en hastighet
    static func timeLeft(duration: Double, pos: Double, speed: Float) -> Double {
        guard duration.isFinite, duration > pos else { return 0 }
        return (duration - pos) / Double(max(speed, 0.1))
    }

    // MARK: Hjälp

    private static func clamp(_ x: Double) -> Double { x.isFinite ? min(1, max(0, x)) : 0 }

    private static func clock(_ s: Double) -> String {
        let t = s.isFinite ? Int(max(0, min(s, 1e7))) : 0
        let h = t / 3600, m = (t % 3600) / 60, sec = t % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    static func hsv(_ r: Double, _ g: Double, _ b: Double) -> (h: Double, s: Double, v: Double) {
        let mx = max(r, g, b), mn = min(r, g, b), d = mx - mn
        var h = 0.0
        if d > 0 {
            if mx == r { h = ((g - b) / d).truncatingRemainder(dividingBy: 6) }
            else if mx == g { h = (b - r) / d + 2 }
            else { h = (r - g) / d + 4 }
            h /= 6
            if h < 0 { h += 1 }
        }
        return (h, mx == 0 ? 0 : d / mx, mx)
    }

    static func rgb(_ h: Double, _ s: Double, _ v: Double) -> (r: Double, g: Double, b: Double) {
        let i = Int(h * 6) % 6, f = h * 6 - Double(Int(h * 6))
        let p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
        switch i {
        case 0: return (v, t, p)
        case 1: return (q, v, p)
        case 2: return (p, v, t)
        case 3: return (p, q, v)
        case 4: return (t, p, v)
        default: return (v, p, q)
        }
    }
}
