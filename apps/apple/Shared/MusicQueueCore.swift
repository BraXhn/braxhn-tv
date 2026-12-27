import Foundation

// Musikens kö i iPhone-, iPad- och Apple TV-appen, utan nät, AVFoundation eller SwiftUI: vilken låt som kommer sedan,
// när den laddas i förväg, vad som händer när en låt inte går att spela och kön som delas med webben och Expo-appen
// (/api/me/queue, server/musicqueue.js). Kön sparas och hämtas som i Expo-appen (apps/expo/src/music.ts saveQueue och
// restoreQueue); nästa låt laddas 30 s före slutet (Expo-appen lägger den i spelarlistan direkt, lockcore.ts). Uppspelningen sköter MusicPlayer i Music.swift (AVQueuePlayer). Provas med XCTest i
// apps/apple/Tests/MusicQueueCoreTests.swift (målet CoreTests) och statiskt i test/apple-music.test.js.

/// Vilken låt som kommer efter den som spelas, och när den laddas i förväg
enum MusicNext {
    /// Så många sekunder före slutet laddas nästa låt (som Expo-appen: sparar mobildata om man byter låt tidigt)
    static let preloadLead: Double = 30

    /// Platsen för nästa låt i en kö med count låtar, nil = kön är slut. repeating = börja om från början efter sista
    /// låten (bara när kön har mer än en låt, som webben och Expo-appen).
    static func after(_ i: Int, count: Int, repeating: Bool = false) -> Int? {
        guard count > 0, i >= 0, i < count else { return nil }
        if i + 1 < count { return i + 1 }
        return repeating && count > 1 ? 0 : nil
    }

    /// Ska nästa låt laddas nu? remaining = sekunder kvar av låten som spelas, nil = okänd längd (då direkt, som
    /// Expo-appen – annars blir det ett glapp efter varje låt vars längd inte är känd).
    static func shouldPreload(remaining: Double?) -> Bool {
        guard let r = remaining, r.isFinite else { return true }
        return r <= preloadLead
    }
}

/// En låt som inte gick att spela (adressen kunde inte hämtas eller AVPlayer gav fel): nästa låt provas, men efter
/// några fel i rad stannar musiken med ett meddelande – utan nät skulle appen annars gå igenom hela kön.
enum MusicFailure {
    /// Så många låtar i rad får misslyckas innan musiken stannar
    static let maxInRow = 3

    enum Step: Equatable {
        case tryNext(Int)
        case stop
    }

    /// inRow = fel i rad, det här medräknat. Stannar när felen nått maxInRow, när kön är slut eller när varje låt i
    /// kön redan har provats (med upprepning).
    static func step(failedAt i: Int, inRow: Int, count: Int, repeating: Bool = false) -> Step {
        guard inRow < maxInRow, inRow < count, let n = MusicNext.after(i, count: count, repeating: repeating) else { return .stop }
        return .tryNext(n)
    }
}

/// Låtradions start i kön (webben startar den; appen sparar den bara vidare så att den inte försvinner)
struct MusicRadio: Codable, Equatable {
    struct Seed: Codable, Equatable {
        var trackId: Int? = nil
        var albumId: Int? = nil
        var artistId: Int? = nil
    }
    let seed: Seed
    var name: String? = nil
}

/// Kön på servern: PUT /api/me/queue { uid, ids, idx, pos, repeat, radio } och platsen när den hämtas med GET
enum MusicQueueSync {
    /// Längsta kö som skickas: ett fönster runt platsen, 200 låtar före (som servern och Expo-appen)
    static let maxTracks = 1000
    static let before = 200
    /// Medan musiken spelar sparas kön så här ofta (sekunder), som Expo-appen
    static let every: Double = 20

    /// Kortar en lång kö till ett fönster runt platsen (samma uträkning som server/musicqueue.js save)
    static func window(_ ids: [Int], idx: Int) -> (ids: [Int], idx: Int) {
        guard ids.count > maxTracks else { return (ids, idx) }
        let from = max(0, min(idx - before, ids.count - maxTracks))
        return (Array(ids[from..<(from + maxTracks)]), idx - from)
    }

    /// Positionen som skickas: sekunder med en decimal, aldrig negativ eller ogiltig
    static func position(_ p: Double) -> Double {
        guard p.isFinite, p > 0 else { return 0 }
        return (p * 10).rounded() / 10
    }

    /// Kroppen i PUT /api/me/queue. uid = profilen kön hör till (servern svarar 409 om en annan profil är inloggad).
    /// nil = inget att spara (tom kö, platsen utanför kön eller ett ogiltigt id).
    static func body(ids: [Int], idx: Int, pos: Double, uid: Int, repeating: Bool = false, radio: MusicRadio? = nil) -> [String: Any]? {
        guard !ids.isEmpty, ids.indices.contains(idx), ids.allSatisfy({ $0 > 0 }) else { return nil }
        let w = window(ids, idx: idx)
        var b: [String: Any] = ["uid": uid, "ids": w.ids, "idx": w.idx, "pos": position(pos), "repeat": repeating]
        if let r = radio {
            var seed: [String: Any] = [:]
            if let v = r.seed.trackId, v > 0 { seed["trackId"] = v }
            if let v = r.seed.albumId, v > 0 { seed["albumId"] = v }
            if let v = r.seed.artistId, v > 0 { seed["artistId"] = v }
            if !seed.isEmpty { b["radio"] = ["seed": seed, "name": r.name ?? ""] }
        }
        return b
    }

    /// Ska kön sparas nu medan musiken spelar? last/now = Unix-sekunder
    static func due(last: Double, now: Double) -> Bool { now - last >= every }

    /// Platsen i en hämtad kö (servern har redan hoppat över låtar som saknas): nil = ingen kö att visa
    static func restoreIndex(_ idx: Int?, count: Int) -> Int? {
        guard count > 0 else { return nil }
        return min(max(0, idx ?? 0), count - 1)
    }

    /// Var låten börjar i en hämtad kö: den sparade positionen, men från början om mindre än en sekund är kvar
    static func restorePos(_ pos: Double?, duration: Double?) -> Double {
        let p = position(pos ?? 0)
        if let d = duration, d > 0, p > d - 1 { return 0 }
        return p
    }
}

/// Upprepning i Nu spelas: av, hela kön eller samma låt. Servern sparar bara av/på för hela kön (repeat i
/// /api/me/queue), så "samma låt" gäller i appen tills den startas om.
enum MusicRepeat: Equatable {
    case off, all, one

    /// Nästa läge när knappen trycks: av → hela kön → samma låt → av (som Apple Musik och Plexamp)
    var next: MusicRepeat {
        switch self {
        case .off: return .all
        case .all: return .one
        case .one: return .off
        }
    }

    /// Värdet som sparas på servern (repeat: true = hela kön)
    var server: Bool { self == .all }

    /// Platsen efter att låten på i spelat klart: samma låt med "samma låt", annars som MusicNext.after
    func afterEnd(_ i: Int, count: Int) -> Int? {
        if self == .one, i >= 0, i < count { return i }
        return MusicNext.after(i, count: count, repeating: self == .all)
    }
}

/// Kön när man blandar, ordnar om eller lägger till låtar. Allt räknas på platser, så att låten som spelas fortsätter
/// spela och index pekar på den efteråt.
enum MusicQueueEdit {
    /// Blandar kön: låten som spelas hamnar först och resten i slumpad ordning. Ger den nya kön (index blir 0).
    static func shuffled<T, R: RandomNumberGenerator>(_ q: [T], current i: Int, using rng: inout R) -> [T] {
        guard q.indices.contains(i) else { return q.shuffled(using: &rng) }
        var rest = q
        let cur = rest.remove(at: i)
        rest.shuffle(using: &rng)
        return [cur] + rest
    }

    /// Slutar blanda: den ursprungliga ordningen, och platsen för låten som spelas i den (id). Finns låten inte kvar i
    /// den ursprungliga kön blir platsen 0.
    static func unshuffled<T>(original: [T], currentId: Int, id: (T) -> Int) -> (queue: [T], index: Int) {
        (original, original.firstIndex { id($0) == currentId } ?? 0)
    }

    /// Flyttar låtarna på platserna from till före platsen to (som List.onMove). Ger den nya kön och var låten som
    /// spelades (current) ligger nu.
    static func move<T>(_ q: [T], current: Int, from: [Int], to: Int) -> (queue: [T], current: Int) {
        let src = Set(from.filter { q.indices.contains($0) })
        guard !src.isEmpty else { return (q, current) }
        let tagged = Array(q.enumerated())
        let moving = tagged.filter { src.contains($0.offset) }
        var rest = tagged.filter { !src.contains($0.offset) }
        let dest = max(0, min(rest.count, to - src.filter { $0 < to }.count))
        rest.insert(contentsOf: moving, at: dest)
        return (rest.map(\.element), rest.firstIndex { $0.offset == current } ?? current)
    }

    /// Tar bort låtarna på platserna at. Låten som spelas tas inte bort. Ger den nya kön och platsen för låten som spelas.
    static func remove<T>(_ q: [T], current: Int, at: [Int]) -> (queue: [T], current: Int) {
        let drop = Set(at.filter { q.indices.contains($0) && $0 != current })
        let kept = Array(q.enumerated()).filter { !drop.contains($0.offset) }
        return (kept.map(\.element), kept.firstIndex { $0.offset == current } ?? 0)
    }

    /// Spela härnäst: låtarna läggs direkt efter den som spelas (tom kö: de blir kön)
    static func playNext<T>(_ q: [T], current: Int, items: [T]) -> [T] {
        guard !q.isEmpty else { return items }
        var out = q
        out.insert(contentsOf: items, at: min(q.count, max(0, current + 1)))
        return out
    }

    /// Platserna i hela kön för raderna i listan "Nästa" (låtarna efter den som spelas): rad r = plats current + 1 + r
    static func upcoming(_ rows: [Int], current: Int) -> [Int] { rows.map { current + 1 + $0 } }
}
