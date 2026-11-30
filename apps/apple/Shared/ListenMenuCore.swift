import Foundation

// Fortsätt lyssna: Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna för ljudböcker och
// poddavsnitt (vyerna: ListenMenu.swift). Servern har samma kroppar som filmernas /api/items/:id/watched och /continue
// (docs/api.md, "Fortsätt lyssna: färdig, ej påbörjad och ta bort"); Ångra gör samma steg som webbens kortmeny
// (web/js/ui/cardmenu.js). Ren kärna utan SwiftUI: provas i CoreTests (Tests/ListenMenuCoreTests.swift) och
// test/apple-listen-menu.test.js.

enum ListenKind: Equatable {
    case book
    case episode
}

enum ListenChoice: Hashable {
    /// Ljudboken utläst, poddavsnittet lyssnat (watched: true)
    case finished
    /// Positionen nollställs och den är inte färdig (watched: false)
    case notStarted
    /// Döljs i hyllan men positionen finns kvar (continue, hide: true)
    case remove
}

/// Läget före valet (prev i svaret på …/watched): finished för böcker, played för avsnitt
struct ListenPrev: Decodable, Equatable {
    var position: Double?
    var finished: Bool?
    var played: Bool?
    var hidden: Bool?
    var done: Bool { finished == true || played == true }
}

struct ListenWatchedReply: Decodable {
    let prev: ListenPrev?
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

    /// Stegen som ångrar valet. prev = läget före (svaret på …/watched); tom lista = ingen Ångra.
    static func undo(_ choice: ListenChoice, kind: ListenKind, id: Int, prev: ListenPrev?) -> [ListenCall] {
        let p = base(kind, id)
        switch choice {
        // Positionen finns kvar på servern: bara tillbaka i hyllan
        case .remove: return [ListenCall(path: p + "/continue", hide: false)]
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

    /// Valen i menyn. inShelf = kortet ligger i Fortsätt lyssna; annars visas Ta bort bara när den kan ligga där
    /// (servern visar påbörjade, inte färdiga, med position > 30 s).
    static func choices(position: Double, done: Bool, inShelf: Bool) -> [ListenChoice] {
        var out: [ListenChoice] = []
        if !done { out.append(.finished) }
        if done || position > 0 { out.append(.notStarted) }
        if inShelf || (!done && position > 30) { out.append(.remove) }
        return out
    }
}
