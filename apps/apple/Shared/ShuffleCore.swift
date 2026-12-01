import Foundation

// Blanda en serie eller en säsong: avsnitten i slumpad ordning, alla en gång (som webben och Expo-appen,
// apps/expo/src/shufflecore.ts). Servern slumpar och ger en blandnyckel (GET /api/items/:id/shuffle[?season=N] →
// { item, play, shuffle }); spelaren hämtar varje avsnitt med ?shuffle=<nyckel> och får då nextId och nextEpisode i den
// blandade ordningen (nextId saknas efter det sista, och då stängs spelaren). Framsteget skickas med shuffle: true, så att
// ett slumpat avsnitt inte hamnar i Fortsätt titta (docs/api.md "Blanda en serie", server/serieshuffle.js).
// Bara Foundation: testas med XCTest i Tests/ShuffleCoreTests.swift (målet CoreTests). Används i DetailView.swift och
// Player.swift (PlayerController.shuffle), framsteget i AppModel.reportProgress och PendingPositions.post.

/// Första avsnittet i svaret från /api/items/:id/shuffle (appen läser bara det den behöver)
struct ShufflePlay: Decodable, Equatable {
    let id: Int
    let season: Int?
    let episode: Int?
}

/// Svaret från /api/items/:id/shuffle: första avsnittet och blandnyckeln (en ogenomskinlig sträng)
struct ShuffleStart: Decodable, Equatable {
    let play: ShufflePlay
    let shuffle: String
}

enum ShuffleCore {
    /// Längsta nyckel som skickas vidare (servern ger t.ex. "123456789" eller "123456789.2")
    static let maxKey = 64

    /// Vilka knappar seriesidan visar
    struct Buttons: Equatable {
        let show: Bool
        let season: Bool
    }

    /// Som webben: Blanda när serien har mer än ett avsnitt, Blanda säsongen när säsongen har mer än ett avsnitt och
    /// serien mer än en säsong (annars gör den samma sak som Blanda). seasons = avsnittens säsong (nil räknas som 0).
    static func buttons(seasons: [Int?], season: Int?) -> Buttons {
        let all = seasons.map { $0 ?? 0 }
        let inSeason = season.map { s in all.filter { $0 == s }.count } ?? 0
        return Buttons(show: all.count > 1, season: inSeason > 1 && Set(all).count > 1)
    }

    /// Adressen som startar en blandning
    static func startPath(show: Int) -> String { "/api/items/\(show)/shuffle" }

    /// Frågan till /shuffle: bara säsongen (0 = specialavsnitten), annars hela serien
    static func startQuery(season: Int?) -> [URLQueryItem] {
        guard let s = season, s >= 0 else { return [] }
        return [URLQueryItem(name: "season", value: String(s))]
    }

    /// En nyckel som går att skicka vidare
    static func isKey(_ key: String?) -> Bool {
        guard let k = key else { return false }
        return !k.isEmpty && k.count <= maxKey
    }

    /// Frågan när titeln hämtas: ?shuffle=<nyckel> när spelaren blandar (servern ger då nästa i den blandade ordningen)
    static func itemQuery(_ key: String?) -> [URLQueryItem] {
        guard isKey(key), let k = key else { return [] }
        return [URLQueryItem(name: "shuffle", value: k)]
    }

    /// Spelas avsnittet i en blandning? Bara när servern skickade tillbaka nyckeln: en äldre server eller en ogiltig nyckel
    /// ger vanlig ordning, och då ett vanligt framsteg (som webben).
    static func active(kind: String?, shuffle: String?) -> Bool {
        kind == "episode" && isKey(shuffle)
    }

    /// Framsteget i spelaren: har servern svarat på titeln gäller active. Utan svar (nedladdat avsnitt utan nät, titeln
    /// kunde inte hämtas) gäller nyckeln spelaren startades med – annars skickas positionen senare utan flaggan och ett
    /// slumpat avsnitt rubbar Fortsätt titta. Som Expo-appens queuedShuffle.
    static func playing(kind: String?, shuffle: String?, key: String?) -> Bool {
        kind != nil ? active(kind: kind, shuffle: shuffle) : isKey(key)
    }

    /// Framstegets kropp: shuffle: true bara i en blandning (servern räknar det då inte i Fortsätt titta)
    static func mark(_ body: inout [String: Any], shuffled: Bool) {
        if shuffled { body["shuffle"] = true }
    }

    /// Första avsnittet och nyckeln ur svaret, eller nil (inget startar)
    static func start(_ r: ShuffleStart?) -> (id: Int, key: String)? {
        guard let r, r.play.id > 0, isKey(r.shuffle) else { return nil }
        return (r.play.id, r.shuffle)
    }
}
