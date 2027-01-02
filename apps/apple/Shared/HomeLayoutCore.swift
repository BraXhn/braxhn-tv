import Foundation

// "Anpassa startsidan" i iPhone/iPad- och Apple TV-appen, utan SwiftUI (bara Foundation – ren logik). Samma inställning
// som webbens dialog (web/js/views/homecustom.js) och samma regler som servern (getLayout/setLayout i
// server/homeshelves.js): GET /api/me/home-layout ger { order, hidden, hero, custom, shelves }, och PUT tar emot en del
// i taget – { order } (alla hyllornas id:n), { hidden }, { hero: "auto" | "on" | "off" } eller { reset: true }.
// Inställningen sparas per användare på servern och följer med till alla enheter.
// - Hyllornas namn kommer från servern (shelves med id och name på profilens språk); appen har inga egna namn.
// - Appen visar inte alla serverns hyllor (t.ex. Fortsätt läsa och Minnen finns bara i webben). Bladet listar bara de
//   hyllor appen visar, och när ordningen sparas står de andra kvar på sina platser (merge).
// - En sparad ordning kompletteras med hyllor som saknas, på sin plats i standardordningen (som serverns fullOrder).
// - Utvalt (den stora bilden överst): appen döljer den bara med "off"; "auto" och "on" visar den. heroKids = false
//   tar bort barntitlar och heroHide titlarna från valda bibliotek; servern räknar ut vilka (heroSkip i /api/home).
// Vyn: HomeCustomize.swift. Startsidan: HomeShelves i Home.swift. Testas i Tests/HomeLayoutCoreTests.swift och
// test/apple-home-layout.test.js (standardordningen är densamma som serverns SHELVES).

/// En hylla och dess namn på profilens språk (shelves i svaret från /api/me/home-layout)
struct HomeShelfName: Decodable, Equatable {
    let id: String
    let name: String
}

/// Svaret från GET och PUT /api/me/home-layout. Alla fält är valfria, så att ett oväntat svar aldrig blir en krasch.
/// Ett bibliotek som kan stå i Utvalt (heroLibs)
struct HeroLibrary: Decodable, Equatable, Identifiable {
    let id: Int
    let name: String
}

struct HomeLayoutReply: Decodable, Equatable {
    var order: [String]?
    var hidden: [String]?
    var hero: String?
    /// false när användaren inte sparat något (standardläget)
    var custom: Bool?
    var shelves: [HomeShelfName]?
    /// Utvalt: visa barntitlar, bibliotek som inte ska synas där och biblioteken att välja bland (saknas hos äldre servrar)
    var heroKids: Bool?
    var heroHide: [Int]?
    var heroLibs: [HeroLibrary]?
}

/// En rad i bladet: hyllans id, namn och om den visas
struct HomeShelfRow: Equatable, Identifiable {
    let id: String
    let name: String
    var shown: Bool
}

enum HomeLayoutCore {
    /// Alla hyllor i serverns standardordning (SHELVES i server/homeshelves.js – id:n är stabila)
    static let defaultOrder = ["foryou", "continue", "listening", "reading", "watchlist", "upcoming", "because", "recommended",
                               "custom", "recent", "short", "toprated", "onthisday", "memories", "genre", "gems", "collections"]

    /// Hyllorna som appen kan visa (HomeShelves i Home.swift). Övriga finns bara i webben.
    static let appShelves: Set<String> = ["foryou", "continue", "listening", "watchlist", "upcoming", "because", "recommended",
                                          "custom", "recent", "short", "toprated", "onthisday", "genre", "gems"]

    static let heroValues = ["auto", "on", "off"]

    /// Sparad ordning utan okända id:n och dubbletter, kompletterad med de hyllor som saknas: var och en direkt efter
    /// närmaste föregående hylla i standardordningen (eller först), som serverns fullOrder.
    static func fullOrder(_ saved: [String]?, known: [String] = defaultOrder) -> [String] {
        let ok = Set(known)
        var order: [String] = []
        for id in saved ?? [] where ok.contains(id) && !order.contains(id) { order.append(id) }
        for (i, id) in known.enumerated() where !order.contains(id) {
            if let prev = known[..<i].reversed().first(where: { order.contains($0) }), let at = order.firstIndex(of: prev) {
                order.insert(id, at: at + 1)
            } else {
                order.insert(id, at: 0)
            }
        }
        return order
    }

    /// Hyllorna som startsidan ritar, i användarens ordning och utan de dolda
    static func visibleOrder(order: [String]?, hidden: [String]?) -> [String] {
        let off = Set(hidden ?? [])
        return fullOrder(order).filter { !off.contains($0) }
    }

    /// Bladets rader: appens hyllor i användarens ordning med namnen från servern. En hylla som servern inte namnger
    /// (äldre server) visas med sitt id hellre än inte alls.
    static func rows(order: [String], hidden: Set<String>, shelves: [HomeShelfName]?) -> [HomeShelfRow] {
        var names: [String: String] = [:]
        for s in shelves ?? [] where names[s.id] == nil { names[s.id] = s.name }
        return fullOrder(order).filter { appShelves.contains($0) }
            .map { HomeShelfRow(id: $0, name: names[$0] ?? $0, shown: !hidden.contains($0)) }
    }

    /// Lägger tillbaka de ordnade raderna (en delmängd av hyllorna) i hela ordningen: hyllor som inte finns i raderna
    /// (de som bara visas i webben) står kvar på sina platser, och raderna fyller platserna som raderna hade.
    static func merge(_ edited: [String], into order: [String]) -> [String] {
        let full = fullOrder(order)
        let set = Set(edited)
        var next = edited.makeIterator()
        var out: [String] = []
        for id in full {
            if set.contains(id) { if let n = next.next() { out.append(n) } } else { out.append(id) }
        }
        // Rader som inte fanns i ordningen (ska inte hända) hamnar sist hellre än att försvinna
        while let n = next.next() { if !out.contains(n) { out.append(n) } }
        return fullOrder(out)
    }

    /// Flyttar raderna på platserna from till före platsen to (som List.onMove)
    static func move<T>(_ list: [T], from: [Int], to: Int) -> [T] {
        let src = Set(from.filter { list.indices.contains($0) })
        guard !src.isEmpty else { return list }
        let moving = list.enumerated().filter { src.contains($0.offset) }.map(\.element)
        var rest = list.enumerated().filter { !src.contains($0.offset) }.map(\.element)
        let dest = max(0, min(rest.count, to - src.filter { $0 < to }.count))
        rest.insert(contentsOf: moving, at: dest)
        return rest
    }

    /// Flyttar raden på platsen i ett steg upp (-1) eller ned (1) – Apple TV:s pilknappar
    static func step<T>(_ list: [T], at i: Int, by d: Int) -> [T] {
        let j = i + d
        guard list.indices.contains(i), list.indices.contains(j) else { return list }
        var out = list
        out.swapAt(i, j)
        return out
    }

    /// De dolda hyllorna efter att en hylla slagits på eller av (behåller ordningen, inga dubbletter)
    static func hidden(_ hidden: [String], id: String, shown: Bool) -> [String] {
        var out = hidden.filter { $0 != id }
        if !shown { out.append(id) }
        return out
    }

    /// Serverns värde för Utvalt, eller "auto" när det saknas eller är okänt
    static func hero(_ v: String?) -> String {
        if let v = v, heroValues.contains(v) { return v }
        return "auto"
    }

    /// Visas Utvalt överst i appen?
    static func showsHero(_ v: String?) -> Bool { hero(v) != "off" }

    /// Nytt värde när reglaget Utvalt ändras: av = "off", på = det förra påslagna värdet ("on" eller "auto")
    static func heroValue(show: Bool, previous: String?) -> String {
        guard show else { return "off" }
        let p = hero(previous)
        return p == "off" ? "auto" : p
    }

    /// Kroppen i PUT för en ny ordning: hela ordningen, med webbens hyllor kvar på sina platser
    static func orderBody(_ edited: [String], into order: [String]) -> [String: Any] { ["order": merge(edited, into: order)] }
    static func hiddenBody(_ hidden: [String]) -> [String: Any] { ["hidden": hidden] }
    static func heroBody(_ hero: String) -> [String: Any] { ["hero": Self.hero(hero)] }
    static func heroKidsBody(_ on: Bool) -> [String: Any] { ["heroKids": on] }
    static func heroHideBody(_ ids: [Int]) -> [String: Any] { ["heroHide": ids] }
    /// Biblioteken som inte visas i Utvalt efter att ett slagits på eller av
    static func heroHide(_ ids: [Int], id: Int, shown: Bool) -> [Int] {
        let rest = ids.filter { $0 != id }
        return shown ? rest : rest + [id]
    }
    static var resetBody: [String: Any] { ["reset": true] }
}
