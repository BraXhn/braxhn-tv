import Foundation

// Fortsätt lyssna: Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna för ljudböcker och
// poddavsnitt. Fortsätt titta: Markera som sedd, Markera som osedd/ej påbörjad och Ta bort från Fortsätt titta för
// filmer och avsnitt (kind .item, /api/items/:id; ett avsnitt gäller bara avsnittet, som i webben). Vyerna:
// ListenMenu.swift. Böckerna och poddarna har samma kroppar som filmernas /api/items/:id/watched och /continue
// (docs/api.md, "Fortsätt lyssna: färdig, ej påbörjad och ta bort"); Ångra gör samma steg som webbens kortmeny
// (web/js/ui/cardmenu.js). Ren kärna utan SwiftUI: provas i CoreTests (Tests/ListenMenuCoreTests.swift) och
// test/apple-listen-menu.test.js.

enum ListenKind: Equatable {
    case book
    case episode
    /// Film eller avsnitt (Fortsätt titta och titelsidan)
    case item
}

enum ListenChoice: Hashable {
    /// Ljudboken utläst, poddavsnittet lyssnat, filmen sedd (watched: true)
    case finished
    /// Positionen nollställs och den är inte färdig eller sedd (watched: false)
    case notStarted
    /// Döljs i hyllan (continue, hide: true). Böcker och poddavsnitt behåller positionen, filmer och avsnitt nollställs
    /// (ett avsnitts serie döljs tills man tittar igen)
    case remove
}

/// Läget före valet (prev i svaret på …/watched): finished för böcker, played för avsnitt
struct ListenPrev: Decodable, Equatable {
    var position: Double?
    var finished: Bool?
    var played: Bool?
    var hidden: Bool?
    var done: Bool { finished == true || played == true }

    /// Filmer och avsnitt: servern skickar inget prev (…/watched svarar { ok: true }), så läget före tas från titeln
    /// som appen redan har – som webbens kortmeny (setWatched). Sedd läggs i finished.
    static func item(position: Double, watched: Bool) -> ListenPrev {
        ListenPrev(position: position, finished: watched, played: nil, hidden: nil)
    }
}

struct ListenWatchedReply: Decodable {
    let prev: ListenPrev?
}

/// Svaret på …/continue med hide: true. Filmerna nollställer positionen och skickar den gamla (för Ångra); böckerna
/// och poddavsnitten behåller den (kept: true) och skickar samma position.
struct ListenHideReply: Decodable {
    let position: Double?
}

/// Ett anrop: POST path med de fält som är satta
struct ListenCall: Equatable {
    let path: String
    var watched: Bool? = nil
    var hide: Bool? = nil
    var position: Double? = nil

    var body: [String: Any] {
        var d: [String: Any] = [:]
        if let w = watched { d["watched"] = w }
        if let h = hide { d["hide"] = h }
        if let p = position, p > 0 { d["position"] = p }
        return d
    }
}

enum ListenMenuCore {
    static func base(_ kind: ListenKind, _ id: Int) -> String {
        switch kind {
        case .book: return "/api/audiobooks/book/\(id)"
        case .episode: return "/api/podcasts/episodes/\(id)"
        case .item: return "/api/items/\(id)"
        }
    }

    /// Anropet för valet
    static func call(_ choice: ListenChoice, kind: ListenKind, id: Int) -> ListenCall {
        let p = base(kind, id)
        switch choice {
        case .finished: return ListenCall(path: p + "/watched", watched: true)
        case .notStarted: return ListenCall(path: p + "/watched", watched: false)
        case .remove: return ListenCall(path: p + "/continue", hide: true)
        }
    }

    /// Stegen som ångrar valet. prev = läget före (svaret på …/watched, för filmer ListenPrev.item); removedAt =
    /// position i svaret på …/continue med hide: true. Tom lista = ingen Ångra.
    static func undo(_ choice: ListenChoice, kind: ListenKind, id: Int, prev: ListenPrev?, removedAt: Double? = nil) -> [ListenCall] {
        let p = base(kind, id)
        switch choice {
        // Tillbaka i hyllan. Filmerna nollställde positionen: den skickas med och sätts tillbaka (servern gör det bara
        // när den är 0, så för böckerna, som behöll den, ändras inget)
        case .remove: return [ListenCall(path: p + "/continue", hide: false, position: removedAt)]
        case .finished, .notStarted:
            guard let prev = prev else { return [] }
            var steps = [ListenCall(path: p + "/watched", watched: prev.done)]
            // watched nollställer positionen; continue med position ger tillbaka den (servern gör det bara när den är 0)
            if let pos = prev.position, pos > 0 { steps.append(ListenCall(path: p + "/continue", hide: false, position: pos)) }
            // watched visar den i hyllan igen; var den borttagen förut ska den vara det igen
            if prev.hidden == true { steps.append(ListenCall(path: p + "/continue", hide: true)) }
            return steps
        }
    }

    /// Valen i menyn. inShelf = kortet ligger i Fortsätt lyssna/titta; annars visas Ta bort bara när den kan ligga där
    /// (servern visar påbörjade böcker och avsnitt, inte färdiga, med position > 30 s; för filmer och avsnitt är
    /// position 0 under gränsen för påbörjad i server/resume.js, så varje position > 0 räknas).
    static func choices(position: Double, done: Bool, inShelf: Bool, kind: ListenKind = .book) -> [ListenChoice] {
        let shelfFrom: Double = kind == .item ? 0 : 30
        var out: [ListenChoice] = []
        if !done { out.append(.finished) }
        if done || position > 0 { out.append(.notStarted) }
        if inShelf || (!done && position > shelfFrom) { out.append(.remove) }
        return out
    }
}
