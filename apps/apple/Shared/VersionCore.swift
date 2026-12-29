import Foundation

// Val av version på titelsidan (bara Foundation – ren logik). En film kan finnas i flera filer: 4K och 1080p, eller en
// hel fil och samma film i två delar (cd1/cd2, som servern spelar i följd). /api/items/:id ger versions (filerna),
// version (den som visas och spelas) och versionPick (profilens sparade val, nil = automatiskt; docs/api.md
// "Versioner och filmer i flera delar"). Valet sparas med PUT /api/items/:id/version och gäller profilen på alla
// enheter – /playback använder det när appen inte frågar efter en version, så Fortsätt titta fortsätter i samma fil.
// Längden: RuntimeCore.amount. Anropen: DetailView.swift (versionRow). Provas med XCTest i Tests/VersionCoreTests.swift (målet CoreTests) och
// statiskt i test/apple-versions.test.js. tr = översättningen (L i appen).

/// En version i /api/items/:id versions[] (server/versions.js versionList)
struct VersionInfo: Decodable, Hashable, Identifiable {
    let id: Int
    let label: String
    let width: Int?
    let height: Int?
    let size: Int?
    /// Längden i sekunder
    let duration: Double?
    /// Filnamnet och mappen
    let file: String?
    let folder: String?
    /// Antal delar när filmen är delad i flera filer
    let parts: Int?
    /// Filen är bara en del av filmen (t.ex. del 1)
    let part: Int?
    /// false = troligen inte hela filmen
    let complete: Bool?
}

/// Det titelsidan läser om versionerna (samma svar som MediaItem, en egen avkodning så att Models.swift inte ändras)
struct VersionsReply: Decodable {
    let versions: [VersionInfo]?
    let version: Int?
    let versionPick: Int?
}

enum VersionCore {
    /// Adressen för att spara valet
    static func path(_ id: Int) -> String { "/api/items/\(id)/version" }

    /// Kroppen till PUT: versionens id, eller NSNull (automatiskt igen)
    static func body(_ pick: Int?) -> [String: Any] { ["version": pick.map { $0 as Any } ?? NSNull()] }

    /// Bara när det finns minst två versioner
    static func choices(_ r: VersionsReply?) -> [VersionInfo] {
        let v = r?.versions ?? []
        return v.count > 1 ? v : []
    }

    /// "1080p · 1 h 32 min · 2 delar" eller "720p · 46 min · bara del 1"
    static func text(_ v: VersionInfo, tr: (String) -> String = { $0 }) -> String {
        var bits = [v.label]
        if let l = RuntimeCore.amount(v.duration, tr: tr) { bits.append(l) }
        if let n = v.parts, n > 1 { bits.append(String(format: tr("%d delar"), n)) }
        else if let p = v.part { bits.append(String(format: tr("bara del %d"), p)) }
        else if v.complete == false { bits.append(tr("kortare än filmen")) }
        return bits.joined(separator: " · ")
    }

    /// Var filen ligger: "Shrek 1-4 / Shrek 3.mkv" (nil när servern inte skickar filnamnet)
    static func place(_ v: VersionInfo) -> String? {
        let parts = [v.folder, v.file].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " / ")
    }

    /// Versionen som visas: den servern säger, annars den första
    static func current(_ r: VersionsReply?) -> VersionInfo? {
        let v = choices(r)
        return v.first { $0.id == r?.version } ?? v.first
    }

    /// Knappens text: "Version: 1080p · 1 h 32 min" (nil = ingen knapp)
    static func button(_ r: VersionsReply?, tr: (String) -> String = { $0 }) -> String? {
        guard let c = current(r) else { return nil }
        return String(format: tr("Version: %@"), text(c, tr: tr))
    }

    /// Är versionen profilens sparade val? nil-raden (Automatiskt) är vald när profilen inte valt
    static func isPicked(_ id: Int?, _ r: VersionsReply?) -> Bool { id == r?.versionPick }
}
