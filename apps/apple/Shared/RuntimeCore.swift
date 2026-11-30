import Foundation

// Speltid före start: hur lång en film, ett avsnitt eller en serie är, utan SwiftUI (bara Foundation – ren logik).
// Serverns fält (docs/api.md "Speltid före start"): runtime (filmer och avsnitt) och episodeRuntime (serier, medianen
// av de vanliga avsnitten), hela sekunder, saknas när längden är okänd. En äldre server utan runtime ger duration
// (filens längd) som förut. Tid kvar = runtime − position, bara när position > 0 och titeln inte är sedd; slutar =
// klockan nu + tid kvar. Anropen: DetailView.swift. Provas med XCTest i Tests/RuntimeCoreTests.swift (målet CoreTests)
// och statiskt i test/apple-runtime.test.js. tr = översättningen (L i appen).

enum RuntimeCore {
    /// Hela minuter (avrundat, minst 1). nil = okänd eller orimlig längd (då visas ingenting)
    static func minutes(_ seconds: Double?) -> Int? {
        guard let s = seconds, s.isFinite, s > 0, s < 1e7 else { return nil }
        return max(1, Int((s / 60).rounded()))
    }

    /// "1 h 52 min", "2 h" eller "45 min"
    static func amount(_ seconds: Double?, tr: (String) -> String = { $0 }) -> String? {
        guard let m = minutes(seconds) else { return nil }
        if m < 60 { return String(format: tr("%d min"), m) }
        if m % 60 == 0 { return String(format: tr("%d h"), m / 60) }
        return String(format: tr("%d h %d min"), m / 60, m % 60)
    }

    /// Sekunder kvar: bara när titeln är påbörjad (position > 0), inte sedd och positionen är före slutet
    static func remaining(runtime: Double?, position: Double?, watched: Bool?) -> Double? {
        guard watched != true, let r = runtime, r.isFinite, r > 0, let p = position, p.isFinite, p > 0, p < r else { return nil }
        return r - p
    }

    /// Klockslaget efter enhetens inställning (12 eller 24 timmar) och tidszon, t.ex. "21:47" eller "9:47 PM"
    static func clock(_ date: Date, locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent) -> String {
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = timeZone
        f.dateStyle = .none
        f.timeStyle = .short
        return f.string(from: date)
    }

    /// Titelsidan för en film eller ett avsnitt: längden, och tid kvar och sluttid när den är påbörjad (nil = visas inte)
    struct Movie: Equatable {
        let length: String?
        let left: String?
        let ends: String?
    }

    static func movie(runtime: Double?, position: Double?, watched: Bool?, now: Date = Date(),
                      locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent,
                      tr: (String) -> String = { $0 }) -> Movie {
        let length = amount(runtime, tr: tr)
        guard let rest = remaining(runtime: runtime, position: position, watched: watched), let a = amount(rest, tr: tr) else {
            return Movie(length: length, left: nil, ends: nil)
        }
        return Movie(length: length, left: String(format: tr("%@ kvar"), a),
                     ends: String(format: tr("slutar %@"), clock(now.addingTimeInterval(rest), locale: locale, timeZone: timeZone)))
    }

    /// Tid kvar och sluttid på en rad: "38 min kvar · slutar 21:47" (nil när titeln inte är påbörjad)
    static func progressLine(_ m: Movie) -> String? {
        let parts = [m.left, m.ends].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Säsonger och avsnitt ur seriens avsnitt (säsongsnumren), som webben: specialavsnitt (säsong 0) räknas inte när
    /// serien har vanliga säsonger. nil = inga avsnitt
    static func counts(seasonsOf episodes: [Int?]) -> (seasons: Int, episodes: Int)? {
        let all = episodes.map { $0 ?? 0 }
        guard !all.isEmpty else { return nil }
        let regular = all.filter { $0 > 0 }
        let used = regular.isEmpty ? all : regular
        return (Set(used).count, used.count)
    }

    /// "3 säsonger · 24 avsnitt · ca 45 min per avsnitt" – delar som är okända eller 0 hoppas över (nil = inget alls)
    static func show(seasons: Int?, episodes: Int?, episodeRuntime: Double?, tr: (String) -> String = { $0 }) -> String? {
        var parts: [String] = []
        if let s = seasons, s > 0 { parts.append(s == 1 ? tr("1 säsong") : String(format: tr("%d säsonger"), s)) }
        if let e = episodes, e > 0 { parts.append(e == 1 ? tr("1 avsnitt") : String(format: tr("%d avsnitt"), e)) }
        if let a = amount(episodeRuntime, tr: tr) { parts.append(String(format: tr("ca %@ per avsnitt"), a)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Avsnittsraden: "45 min · 12 min kvar" eller "45 min · Sedd" (tom när inget är känt)
    static func episode(runtime: Double?, position: Double?, watched: Bool?, tr: (String) -> String = { $0 }) -> String {
        var parts: [String] = []
        if let a = amount(runtime, tr: tr) { parts.append(a) }
        if let rest = remaining(runtime: runtime, position: position, watched: watched), let a = amount(rest, tr: tr) {
            parts.append(String(format: tr("%@ kvar"), a))
        }
        if watched == true { parts.append(tr("Sedd")) }
        return parts.joined(separator: " · ")
    }
}
