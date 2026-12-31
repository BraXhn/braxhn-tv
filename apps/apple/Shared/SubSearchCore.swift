import Foundation

// Sök undertext… (bara Foundation – ren logik), som i Plex: språkvalet, frågan till GET /api/items/:id/subsearch
// (lang = högst maxLangs språk eller "all", q = fritext-titel som ersätter titelns vanliga sökning; för avsnitt behåller
// servern säsong och avsnitt), träffarnas ordning och rader, felen på vanlig svenska och vilken undertext titelsidan
// förväljer efter en nedladdning (POST /api/items/:id/subdownload svarar { file, id? }). Vyn: SubSearch.swift (delad
// mellan iPhone/iPad och Apple TV), använd i spelaren och på titelsidan. Provas med XCTest i Tests/SubSearchCoreTests.swift
// (målet CoreTests). tr = översättningen (L i appen).

/// En träff i Sök undertext… (GET /api/items/:id/subsearch, via servern). fileId är ett tal hos OpenSubtitles och text
/// hos Subdl och Podnapisi; båda tas emot. Fält med fel typ blir nil i stället för att hela listan går sönder.
struct SubHit: Decodable, Identifiable, Hashable {
    let fileId: String
    let name: String?
    let lang: String?
    let downloads: Int?
    let hi: Bool?
    let hashMatch: Bool?
    let forced: Bool?
    let fps: Double?
    /// Källan (opensubtitles, subdl, podnapisi; saknas = OpenSubtitles) och namnet att visa
    let source: String?
    let sourceName: String?
    var id: String { (source ?? "opensubtitles") + ":" + fileId }

    init(fileId: String, name: String? = nil, lang: String? = nil, downloads: Int? = nil, hi: Bool? = nil, hashMatch: Bool? = nil,
         forced: Bool? = nil, fps: Double? = nil, source: String? = nil, sourceName: String? = nil) {
        self.fileId = fileId; self.name = name; self.lang = lang; self.downloads = downloads; self.hi = hi
        self.hashMatch = hashMatch; self.forced = forced; self.fps = fps; self.source = source; self.sourceName = sourceName
    }

    private enum K: String, CodingKey { case fileId, name, lang, downloads, hi, hashMatch, forced, fps, source, sourceName }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if let n = try? c.decode(Int.self, forKey: .fileId) { fileId = String(n) }
        else if let s = try? c.decode(String.self, forKey: .fileId), !s.isEmpty { fileId = s }
        else { throw DecodingError.dataCorruptedError(forKey: .fileId, in: c, debugDescription: "fileId saknas") }
        name = try? c.decode(String.self, forKey: .name)
        lang = try? c.decode(String.self, forKey: .lang)
        downloads = (try? c.decode(Int.self, forKey: .downloads)) ?? (try? c.decode(Double.self, forKey: .downloads)).map { Int($0) }
        hi = try? c.decode(Bool.self, forKey: .hi)
        hashMatch = try? c.decode(Bool.self, forKey: .hashMatch)
        forced = try? c.decode(Bool.self, forKey: .forced)
        fps = (try? c.decode(Double.self, forKey: .fps)).flatMap { $0 > 0 ? $0 : nil }
        source = try? c.decode(String.self, forKey: .source)
        sourceName = try? c.decode(String.self, forKey: .sourceName)
    }

    /// Kroppen till POST /api/items/:id/subdownload
    var downloadBody: [String: Any] { ["fileId": fileId, "lang": lang ?? "und", "source": source ?? "opensubtitles"] }
}

/// Svaret på subsearch: en lista där en trasig träff hoppas över i stället för att hela svaret går sönder
struct SubHitList: Decodable {
    let hits: [SubHit]
    init(hits: [SubHit]) { self.hits = hits }
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        var out: [SubHit] = []
        while !c.isAtEnd {
            if (try? c.decodeNil()) == true { continue }
            if let h = try? c.decode(SubHit.self) { out.append(h) }
            else if (try? c.decode(SkipValue.self)) == nil { break }
        }
        hits = out
    }
    /// Vilket värde som helst (hoppar över en trasig träff; init läser ingenting, så alla former går)
    private struct SkipValue: Decodable { init(from decoder: Decoder) throws {} }
}

/// Svaret på POST /api/items/:id/subdownload. id (tillägg) = undertextens id i /api/items/:id och /playback.
struct SubDownloadReply: Decodable {
    let file: String?
    let remaining: Int?
    let syncing: Bool?
    let id: String?
}

/// Varför sökningen eller nedladdningen inte gick
enum SubSearchProblem: Equatable {
    /// Ingen undertextkälla är påslagen (400, code no_source)
    case noSource
    /// Dagens gräns eller för många anrop (code quota); text = när gränsen nollställs, om källan sa det ("3 h 12 min")
    case quota(String?)
    /// Källorna svarar inte (502)
    case unavailable
    /// Något annat: serverns egen text
    case other(String)
}

enum SubSearchCore {
    /// Högst så många språk i en sökning (som servern, server/subsources.js MAX_LANGS)
    static let maxLangs = 8
    /// Snabbvalen överst
    static let quick = ["sv", "en", "no", "da", "fi"]
    /// Fler språk (listan under Fler språk)
    static let more = ["de", "fr", "es", "it", "nl", "pl", "pt", "pt-br", "is", "et", "lv", "lt", "ru", "uk", "cs", "sk", "hu", "ro",
                       "bg", "hr", "sr", "sl", "el", "tr", "ar", "he", "fa", "hi", "th", "vi", "id", "ms", "zh-cn", "zh-tw", "ja", "ko"]

    /// En språkkod som servern tar ("sv", "pt-br"); "sv-SE" och "sv_SE" blir "sv", "pt-BR" och "zh-Hans" behålls bara där
    /// källorna har egna koder. nil = inget språk.
    static func normalize(_ code: String?) -> String? {
        guard let raw = code?.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "_", with: "-"), !raw.isEmpty else { return nil }
        if raw == "pt-br" { return "pt-br" }
        if raw == "zh-hans" || raw == "zh-cn" { return "zh-cn" }
        if raw == "zh-hant" || raw == "zh-tw" { return "zh-tw" }
        if raw == "nb" || raw == "nn" || raw.hasPrefix("nb-") || raw.hasPrefix("nn-") { return "no" }
        let base = String(raw.split(separator: "-").first ?? "")
        guard base.count == 2, base.allSatisfy({ $0 >= "a" && $0 <= "z" }) else { return nil }
        return base
    }

    /// Förvalda språk: appens språk (svenska överst i en svensk app), profilens undertextspråk, sedan svenska och engelska – utan dubbletter och högst maxLangs
    static func defaultLangs(profile: [String], app: String?) -> [String] {
        var out: [String] = []
        for c in [app ?? ""] + profile + ["sv", "en"] {
            if let l = normalize(c), !out.contains(l), out.count < maxLangs { out.append(l) }
        }
        return out
    }

    /// Rutorna att visa: de valda först, sedan snabbvalen (och med fler språk, hela listan)
    static func choices(selected: [String], showMore: Bool) -> [String] {
        var out = selected
        for l in quick + (showMore ? more : []) where !out.contains(l) { out.append(l) }
        return out
    }

    /// Slå på eller av ett språk. Fler än maxLangs går inte (valet står kvar), och minst ett språk är alltid valt.
    static func toggle(_ langs: [String], _ l: String) -> [String] {
        if let i = langs.firstIndex(of: l) { return langs.count > 1 ? langs.enumerated().filter { $0.offset != i }.map(\.element) : langs }
        return langs.count < maxLangs ? langs + [l] : langs
    }

    /// Sök på fler språk: snabbvalen som saknas läggs till (högst maxLangs). nil = alla snabbval finns redan – sök då på
    /// alla språk.
    static func widen(_ langs: [String]) -> [String]? {
        var out = langs
        for l in quick where !out.contains(l) && out.count < maxLangs { out.append(l) }
        return out == langs ? nil : out
    }

    /// Fritexten som ska skickas som q: nil när den är tom eller samma som den förifyllda titeln (då söker servern som
    /// vanligt, på tmdb-id och år)
    static func freeText(_ text: String, prefilled: String) -> String? {
        let squash = { (s: String) in s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") }
        let t = squash(text)
        guard !t.isEmpty, t.caseInsensitiveCompare(squash(prefilled)) != .orderedSame else { return nil }
        return String(t.prefix(120))
    }

    /// Den förifyllda titeln: filmens titel, för avsnitt seriens (servern behåller säsong och avsnitt)
    static func prefill(title: String, showTitle: String?, episode: Bool) -> String {
        episode ? (showTitle.flatMap { $0.isEmpty ? nil : $0 } ?? title) : title
    }

    /// Frågan till subsearch: lang (eller all) och q
    static func query(langs: [String], all: Bool, text: String, prefilled: String) -> [URLQueryItem] {
        let ls = langs.compactMap { normalize($0) }.prefix(maxLangs)
        var q = [URLQueryItem(name: "lang", value: all ? "all" : (ls.isEmpty ? "sv" : ls.joined(separator: ",")))]
        if let t = freeText(text, prefilled: prefilled) { q.append(URLQueryItem(name: "q", value: t)) }
        return q
    }

    /// Språkets plats bland de valda (okänt språk sist)
    static func langRank(_ code: String?, _ langs: [String]) -> Int {
        let c = normalize(code) ?? ""
        return langs.firstIndex(of: c) ?? langs.firstIndex(of: String(c.prefix(2))) ?? langs.count
    }

    /// Träffarna: de valda språken i ordning (annars hamnar svenska sist – engelska har alltid fler nedladdningar), sedan
    /// exakt filmatchning (✓) och flest nedladdningar; lika = källornas ordning (OpenSubtitles först). langs tom = ingen språkordning.
    /// Högst limit träffar, men högst perSource från varje källa så att alla källor får synas.
    static func sorted(_ hits: [SubHit], langs: [String] = [], limit: Int = 60, perSource: Int = 25) -> [SubHit] {
        let s = hits.enumerated().sorted { a, b in
            let x = a.element, y = b.element
            let rx = langRank(x.lang, langs), ry = langRank(y.lang, langs)
            if rx != ry { return rx < ry }
            if (x.hashMatch == true) != (y.hashMatch == true) { return x.hashMatch == true }
            if (x.downloads ?? 0) != (y.downloads ?? 0) { return (x.downloads ?? 0) > (y.downloads ?? 0) }
            return a.offset < b.offset
        }.map(\.element)
        var per: [String: Int] = [:], out: [SubHit] = []
        for h in s where out.count < limit {
            let k = h.source ?? "opensubtitles"
            per[k, default: 0] += 1
            if per[k]! <= perSource { out.append(h) }
        }
        return out
    }

    /// Bildfrekvensen som text: "23,976" eller "25"
    static func fpsText(_ fps: Double, decimal: String = ",") -> String {
        let r = (fps * 1000).rounded() / 1000
        if r == r.rounded() { return String(Int(r)) }
        var s = String(format: "%.3f", r)
        while s.hasSuffix("0") { s.removeLast() }
        return s.replacingOccurrences(of: ".", with: decimal)
    }

    /// Raden under träffens namn: källan, nedladdningar, För hörselskadade, Tvingad och bildfrekvensen
    static func details(_ h: SubHit, decimal: String = ",", tr: (String) -> String = { $0 }) -> String {
        var p = [h.sourceName.flatMap { $0.isEmpty ? nil : $0 } ?? "OpenSubtitles.com"]
        if let d = h.downloads, d > 0 { p.append(String(format: tr("%d nedladdningar"), d)) }
        if h.hi == true { p.append(tr("För hörselskadade")) }
        if h.forced == true { p.append(tr("Tvingad")) }
        if let f = h.fps { p.append(String(format: tr("%@ bilder/s"), fpsText(f, decimal: decimal))) }
        return p.joined(separator: " · ")
    }

    /// Felet från servern (HTTP-status, serverns code och text)
    static func problem(status: Int, code: String?, message: String) -> SubSearchProblem {
        if code == "no_source" || (status == 400 && message.range(of: "källa är påslagen", options: .caseInsensitive) != nil) { return .noSource }
        if code == "quota" || status == 429 || message.range(of: "quota|allowed \\d+ subtitles|daily limit", options: [.regularExpression, .caseInsensitive]) != nil {
            return .quota(renewal(message))
        }
        if status >= 500 || status == 0 { return .unavailable }
        return .other(message)
    }

    /// När dagens gräns hos OpenSubtitles nollställs, ur källans text ("… renewed in 03 hours and 12 minutes …") → "3 h 12 min"
    static func renewal(_ message: String) -> String? {
        let ns = message as NSString
        guard let re = try? NSRegularExpression(pattern: "renewed in (?:(\\d+) hours?)?(?: and )?(?:(\\d+) minutes?)?", options: .caseInsensitive),
              let m = re.firstMatch(in: message, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let num = { (i: Int) -> Int? in m.range(at: i).location == NSNotFound ? nil : Int(ns.substring(with: m.range(at: i))) }
        let h = num(1) ?? 0, min = num(2) ?? 0
        if h == 0 && min == 0 { return nil }
        if h == 0 { return "\(min) min" }
        return min == 0 ? "\(h) h" : "\(h) h \(min) min"
    }

    /// Felet på vanlig svenska. admin = administratören (får veta var nyckeln läggs in).
    static func text(_ p: SubSearchProblem, admin: Bool, tr: (String) -> String = { $0 }) -> String {
        switch p {
        case .noSource:
            return admin
                ? tr("Ingen undertextkälla är påslagen. Lägg in en nyckel till OpenSubtitles under Administration → Inställningar → Undertexter (på webben).")
                : tr("Ingen undertextkälla är påslagen. Be administratören lägga in en nyckel till OpenSubtitles under Administration.")
        case .quota(let left):
            let base = tr("Dagens gräns för undertexter hos OpenSubtitles är nådd.")
            let when = left.map { " " + String(format: tr("Gränsen nollställs om %@."), $0) } ?? ""
            return base + when + " " + tr("Försök igen senare, eller välj en träff från en annan källa.")
        case .unavailable:
            return tr("Undertexttjänsterna svarar inte just nu. Försök igen om en stund.")
        case .other(let m):
            return m.isEmpty ? tr("Något gick fel. Försök igen.") : m
        }
    }

    /// Sökningen kan göras om på fler språk eller med en annan titel (inte när ingen källa är påslagen)
    static func canRetry(_ p: SubSearchProblem?) -> Bool { p != .noSource }

    /// Undertexten som titelsidan förväljer efter en nedladdning: svarets id om det finns i listan, annars den med samma
    /// filnamn (key "downloaded:<fil>" från /subfetch), annars ingen
    static func preselect(reply: SubDownloadReply?, ids: [String], keys: [String: String] = [:]) -> String? {
        if let id = reply?.id, ids.contains(id) { return id }
        if let f = reply?.file, let id = keys["downloaded:" + f], ids.contains(id) { return id }
        return nil
    }
}
