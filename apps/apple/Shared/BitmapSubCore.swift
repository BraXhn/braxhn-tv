import Foundation

// Bildundertexter från Blu-ray (PGS) som appen ritar själv ovanpå bilden, som Plex och webbspelaren
// (web/js/player/subs.js). Utan dem måste servern bränna in texten i bilden: en 4K HDR-film kodas då om och
// tonmappas, och starten tar lång tid. Appen skickar bsub=1 till /playback; servern låter då en vald PGS-undertext
// vara och remuxar filmen som utan undertext (stream.js decide). Servern tolkar spåret till bilder med tider
// (server/pgs.js): /playback ger imageSubs med adressen till tidslistan, och bild n hämtas på samma adress med /n.png.
// Bara Foundation (ren logik): tolkningen av listan, tidsuppslaget och var bilden ska ritas. Spelaren (Player.swift)
// hämtar listan och bilderna och ritar dem. Testas i Tests/BitmapSubCoreTests.swift och statiskt i
// test/apple-bitmapsub.test.js.

enum BitmapSubCore {
    /// Ett bildundertextspår i /playback (imageSubs, saknas hos äldre servrar). url = tidslistan, med strömmens token.
    struct Track: Decodable, Hashable {
        let id: String
        let url: String
        let label: String?
        let lang: String?
        let forced: Bool?
    }

    /// En bild i en visning: läge och storlek i undertextens yta (Index.w × Index.h) och bildens nummer
    struct Piece: Equatable, Hashable {
        var x: Double, y: Double, w: Double, h: Double, n: Int
    }

    /// En visning: från start till end (saknas end visas den i 5 s, som webbspelaren)
    struct Cue: Equatable {
        var start: Double, end: Double?, pieces: [Piece]
        var stop: Double { end ?? start + 5 }
    }

    /// Tidslistan. done = servern har läst hela spåret (annars frågar spelaren igen), error = det gick inte att läsa.
    struct Index: Equatable {
        var w: Double, h: Double, done: Bool, error: String?, cues: [Cue]
    }

    /// En rektangel i punkter på skärmen (x, y = övre vänstra hörnet)
    struct Rect: Equatable {
        var x: Double, y: Double, w: Double, h: Double
    }

    /// Sekunder mellan frågorna medan servern fortfarande läser spåret, och efter ett fel
    static let pollSeconds = 3.0
    static let retrySeconds = 10.0

    /// Ett tal ur svaret, nil om fältet inte är ett rimligt tal (text, sant/falskt, null)
    private static func num(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite && abs(d) < 1e9 ? d : nil
    }

    /// Tidslistan (/api/stream/:id/pgs/:sid) som JSON: { w, h, done, error, cues: [{ s, e, i: [[x, y, w, h, n]] }] }.
    /// Visningar och bilder som inte går att använda hoppas över; nil om svaret inte är en lista alls.
    static func parse(_ data: Data) -> Index? {
        parse(object: try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]))
    }

    static func parse(object: Any?) -> Index? {
        guard let o = object as? [String: Any] else { return nil }
        var cues: [Cue] = []
        for raw in o["cues"] as? [Any] ?? [] {
            guard let c = raw as? [String: Any], let s = num(c["s"]) else { continue }
            let pieces: [Piece] = (c["i"] as? [Any] ?? []).compactMap { p in
                guard let a = p as? [Any], a.count >= 5, let x = num(a[0]), let y = num(a[1]), let w = num(a[2]), let h = num(a[3]),
                      let n = num(a[4]), w > 0, h > 0, n >= 0 else { return nil }
                return Piece(x: x, y: y, w: w, h: h, n: Int(n))
            }
            guard !pieces.isEmpty else { continue }
            let e = num(c["e"]).flatMap { $0 > s ? $0 : nil }
            cues.append(Cue(start: s, end: e, pieces: pieces))
        }
        cues.sort { $0.start < $1.start }
        let err = (o["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return Index(w: num(o["w"]) ?? 0, h: num(o["h"]) ?? 0, done: o["done"] as? Bool ?? false, error: err, cues: cues)
    }

    /// Visningen som syns vid tiden t (sekunder i filmen, undertextens förskjutning redan dragen), nil = ingen
    static func find(_ cues: [Cue], at t: Double) -> Int? {
        guard t.isFinite, !cues.isEmpty else { return nil }
        var lo = 0, hi = cues.count - 1
        guard cues[0].start <= t else { return nil }
        while lo < hi {
            let m = (lo + hi + 1) / 2
            if cues[m].start <= t { lo = m } else { hi = m - 1 }
        }
        return t < cues[lo].stop ? lo : nil
    }

    /// Bildernas nummer i de närmaste visningarna efter k (hämtas i förväg, som webbspelaren)
    static func upcoming(_ cues: [Cue], after k: Int?, count: Int = 2) -> [Int] {
        let from = (k ?? -1) + 1
        guard from < cues.count else { return [] }
        return cues[from..<min(cues.count, from + count)].flatMap { $0.pieces.map(\.n) }
    }

    /// Adressen till tidslistan med var tittaren är (servern läser spåret där först)
    static func indexURL(_ url: String, pos: Double) -> String {
        url + (url.contains("?") ? "&" : "?") + "pos=\(Int(max(0, pos.isFinite ? pos : 0)))"
    }

    /// Adressen till bild n: samma adress med /n.png före frågan (token och version följer med)
    static func imageURL(_ url: String, n: Int) -> String {
        guard let q = url.firstIndex(of: "?") else { return url + "/\(n).png" }
        return String(url[..<q]) + "/\(n).png" + String(url[q...])
    }

    /// Spåret i imageSubs för undertexten som valts: samma id, annars (en annan version av filmen) samma namn
    static func track(_ tracks: [Track], id: String, label: String?) -> Track? {
        tracks.first { $0.id == id } ?? label.flatMap { l in tracks.first { $0.label == l } }
    }

    /// Ritar appen undertexten själv? Bara när servern listar den i imageSubs och inte redan bränt in den (en äldre
    /// server utan bsub bränner in och listar den ändå – då skulle texten synas två gånger)
    static func drawsItself(_ tracks: [Track], id: String, label: String?, burn: String?) -> Bool {
        guard let t = track(tracks, id: id, label: label) else { return false }
        return burn == nil || (burn != id && burn != t.id)
    }

    /// Var bilden syns på skärmen (container = vyn, video = bildens storlek, fill = bilden fyller vyn). Samma regler
    /// som webbspelaren: undertextens yta skalas likformigt och centreras på bilden (en beskuren film 1920×800 med
    /// undertext för 1920×1080 får texten i den svarta kanten, som på en TV). Bilder i nedre halvan skalas med vald
    /// textstorlek runt sin nederkant och mitt (aldrig bredare än 96 % av vyn) och lyfts så att de har minst
    /// minBottom kvar till vyns nederkant (reglagen). Bilder utanför vyn flyttas in.
    static func place(_ p: Piece, area: (w: Double, h: Double), container: (w: Double, h: Double), video: (w: Double, h: Double),
                      fill: Bool = false, scale: Double = 1, minBottom: Double = 0) -> Rect? {
        let (CW, CH) = container
        guard CW > 0, CH > 0 else { return nil }
        let W = area.w > 0 ? area.w : video.w, H = area.h > 0 ? area.h : video.h
        guard W > 0, H > 0 else { return nil }
        let ar = video.w > 0 && video.h > 0 ? video.w / video.h : W / H
        // Bildens yta i vyn: hel med svarta kanter, eller fyller vyn (beskärs)
        var dw = CW, dh = CW / ar
        if (fill ? dh < CH : dh > CH) { dh = CH; dw = CH * ar }
        let sc = W / H <= ar + 0.01 ? dw / W : dh / H
        let ox = (CW - W * sc) / 2, oy = (CH - H * sc) / 2
        var r = Rect(x: ox + p.x * sc, y: oy + p.y * sc, w: p.w * sc, h: p.h * sc)
        if r.y + r.h / 2 > CH / 2 {
            let cx = r.x + r.w / 2, bottom = r.y + r.h
            let f = min(max(scale, 0.1), max(1, CW * 0.96 / r.w))
            r.w *= f; r.h *= f
            r.x = cx - r.w / 2
            r.y = min(bottom, CH - minBottom) - r.h
        }
        r.x = min(max(r.x, 0), max(0, CW - r.w))
        r.y = min(max(r.y, 0), max(0, CH - r.h))
        return r
    }
}
