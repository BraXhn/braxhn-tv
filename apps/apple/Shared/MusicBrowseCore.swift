import Foundation

// Sök, spellistor och låtradio i musiken i iPhone-, iPad- och Apple TV-appen, utan nät och utan SwiftUI: vad som skickas
// till servern och hur kön fylls på. Samma regler som webben (web/js/audio.js startRadio och extendRadio,
// web/js/views/music.js) och Expo-appen (apps/expo/src/music.ts startRadio och moreRadio). Vyerna och anropen finns i
// MusicBrowse.swift, kön i MusicPlayer (Music.swift). Provas med XCTest i apps/apple/Tests/MusicBrowseCoreTests.swift
// (målet CoreTests) och statiskt i test/apple-music-browse.test.js.

/// Sökningen i musiken (GET /api/music/:lib/search?q=)
enum MusicSearchText {
    /// Kortare sökningar görs inte (som appens sökning bland filmer och serier)
    static let minLength = 2
    /// Servern läser bara så många tecken
    static let maxLength = 100

    /// Texten som skickas, nil = ingen sökning (för kort eller bara mellanslag)
    static func query(_ s: String) -> String? {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count >= minLength else { return nil }
        return String(t.prefix(maxLength))
    }
}

/// Egna spellistor (/api/music/playlists): kropparna som skickas
enum PlaylistEdit {
    /// Längsta namn (servern kortar till 100 tecken)
    static let maxName = 100

    /// Namnet på en ny spellista, nil = tomt
    static func name(_ s: String) -> String? {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : String(t.prefix(maxName))
    }

    /// POST /api/music/playlists { name, trackIds } – en ny spellista, med låtarna som ska läggas till (kan vara tom)
    static func create(name: String, trackIds: [Int] = []) -> [String: Any]? {
        guard let n = self.name(name) else { return nil }
        return ["name": n, "trackIds": trackIds.filter { $0 > 0 }]
    }

    /// POST /api/music/playlists/:pid/tracks { trackIds } – låtar sist i listan. nil = inget att lägga till
    static func add(_ ids: [Int]) -> [String: Any]? {
        let ok = ids.filter { $0 > 0 }
        return ok.isEmpty ? nil : ["trackIds": ok]
    }

    /// PUT /api/music/playlists/:pid { trackIds } utan låtarna på platserna offsets (svep eller menyn i listan). Som
    /// webben skickas listan som visas; låtar som inte visas står kvar på servern (music.setPlaylistTracks).
    /// nil = inget att ta bort eller en plats utanför listan.
    static func remove(_ ids: [Int], at offsets: IndexSet) -> [String: Any]? {
        guard !offsets.isEmpty, offsets.allSatisfy({ ids.indices.contains($0) }) else { return nil }
        let left = ids.enumerated().filter { !offsets.contains($0.offset) }.map(\.element)
        return ["trackIds": left]
    }
}

/// Låtradion: startas från en låt, ett album eller en artist (POST /api/music/radio) och fylls på när tre låtar är
/// kvar, med det som spelats (för radions drift) och hela kön (inga upprepningar) – som webben och Expo-appen.
enum MusicRadioFill {
    /// Låtar när radion startar och för varje påfyllning
    static let startCount = 25
    static let moreCount = 20
    /// Påfyllning när så här många låtar återstår (den som spelas medräknad)
    static let refillLeft = 3
    /// Så mycket historik och kö som skickas (servern läser högst 200 i history)
    static let historyMax = 30
    static let excludeMax = 1000

    /// Radions start som fält i kroppen; bara positiva id
    static func seedFields(_ s: MusicRadio.Seed) -> [String: Any] {
        var b: [String: Any] = [:]
        if let v = s.trackId, v > 0 { b["trackId"] = v }
        if let v = s.albumId, v > 0 { b["albumId"] = v }
        if let v = s.artistId, v > 0 { b["artistId"] = v }
        return b
    }

    /// Kroppen när radion startar. nil = ingen start (servern svarar 400)
    static func startBody(_ seed: MusicRadio.Seed) -> [String: Any]? {
        var b = seedFields(seed)
        guard !b.isEmpty else { return nil }
        b["count"] = startCount
        return b
    }

    /// Ska kön fyllas på nu? count = låtar i kön, index = låten som spelas
    static func due(count: Int, index: Int) -> Bool {
        count > 0 && index >= 0 && index < count && count - index <= refillLeft
    }

    /// Kroppen för fler låtar: history = det som spelats till och med låten som spelas (de senaste 30, senaste sist),
    /// exclude = hela kön (de sista 1000). nil = ingen start eller platsen utanför kön.
    static func moreBody(_ seed: MusicRadio.Seed, ids: [Int], index: Int) -> [String: Any]? {
        var b = seedFields(seed)
        guard !b.isEmpty, ids.indices.contains(index) else { return nil }
        b["history"] = Array(ids[...index].suffix(historyMax))
        b["exclude"] = Array(ids.suffix(excludeMax))
        b["count"] = moreCount
        return b
    }

    /// Kön efter påfyllningen: de nya låtarna sist, utan sådana som redan finns i kön (eller två gånger i svaret)
    static func appending<T>(_ queue: [T], _ more: [T], id: (T) -> Int) -> [T] {
        var seen = Set(queue.map(id))
        var out = queue
        for t in more where seen.insert(id(t)).inserted { out.append(t) }
        return out
    }
}
