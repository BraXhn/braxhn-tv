import Foundation

// Länkar som öppnar iPhone- och iPad-appen (URL-schemat braxhntv i project.yml). Webbens inbjudningssida
// (web/js/views/login.js, views.invite) bygger dem med sidans egen adress:
//   braxhntv://invite?server=<adress>&token=<64 tecken 0-9 a-f>   → formuläret Skapa ditt konto (Invite.swift)
//   braxhntv://connect?server=<adress>                            → adressen fylls i på inloggningssidan
// Vem som helst kan skicka en sådan länk, så den prövas strikt: bara http och https, inga användaruppgifter, ingen
// sökväg, fråga eller fragment i adressen, och token i samma form som servern godtar (server/invites.js find).
// Inget skickas till servern förrän användaren ser adressen, och kontot skapas först när hen trycker på Skapa konto.
// Ren logik (bara Foundation), provas i Tests/InviteLinkCoreTests.swift.

enum AppLink: Equatable {
    case invite(server: String, token: String)
    case connect(server: String)

    var server: String {
        switch self {
        case .invite(let s, _), .connect(let s): return s
        }
    }
}

/// Svaret från GET /api/invite/:token (server/routes/auth.js)
struct InviteInfo: Decodable, Equatable {
    let valid: Bool
    /// När inbjudan slutar gälla (unix-sekunder)
    let expires: Double?
    /// Inbjudan gäller bara hemnätet, och om anropet kom därifrån
    let homeOnly: Bool?
    let atHome: Bool?
}

enum InviteLinkCore {
    static let scheme = "braxhntv"

    /// Vad som är fel i formuläret Skapa ditt konto (texterna står i Invite.swift)
    enum FormProblem: Equatable { case noName, longName, noPassword, mismatch }

    static func parse(_ url: URL) -> AppLink? { parse(url.absoluteString) }

    /// Länken som en åtgärd, eller nil om den inte är en giltig länk till appen
    static func parse(_ raw: String) -> AppLink? {
        guard raw.count <= 2048, let c = URLComponents(string: raw), c.scheme?.lowercased() == scheme,
              c.user == nil, c.password == nil, c.port == nil, c.fragment == nil,
              c.path.isEmpty || c.path == "/", let kind = c.host?.lowercased() else { return nil }
        let items = c.queryItems ?? []
        /// Värdet för namnet om det finns precis en gång
        func one(_ name: String) -> String? {
            let found = items.filter { $0.name == name }
            return found.count == 1 ? found[0].value : nil
        }
        guard let s = one("server").flatMap(server) else { return nil }
        switch kind {
        case "invite":
            guard let t = one("token"), validToken(t) else { return nil }
            return .invite(server: s, token: t)
        case "connect":
            return items.contains { $0.name == "token" } ? nil : .connect(server: s)
        default:
            return nil
        }
    }

    /// Serveradressen ur länken i formen appen sparar ("https://tv.example.se", "http://192.168.1.10:8420"), eller nil.
    /// http utan port får :80, annars lägger appen till 8420 (AppModel.normalized) och når inte servern bakom en proxy.
    static func server(_ raw: String) -> String? {
        let t = raw.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty, t.count <= 300, !t.contains(where: { $0.isWhitespace || $0 == "\\" || $0 == "@" }),
              let c = URLComponents(string: t), let sc = c.scheme?.lowercased(), sc == "http" || sc == "https",
              t.lowercased().hasPrefix(sc + "://"), c.user == nil, c.password == nil, c.query == nil, c.fragment == nil,
              c.path.isEmpty || c.path == "/", let h = c.percentEncodedHost?.lowercased(), validHost(h) else { return nil }
        if let p = c.port, !(1...65535).contains(p) { return nil }
        let port = c.port.map { ":\($0)" } ?? (sc == "http" ? ":80" : "")
        return "\(sc)://\(h)\(port)"
    }

    /// Ett namn eller en IPv4-adress: bokstäver a-z, siffror, punkt och bindestreck
    static func validHost(_ h: String) -> Bool {
        let ok = Set("abcdefghijklmnopqrstuvwxyz0123456789.-")
        return !h.isEmpty && h.count <= 253 && h.allSatisfy { ok.contains($0) } && !h.hasPrefix(".") && !h.hasPrefix("-")
            && !h.contains("..")
    }

    /// Samma form som servern godtar: 64 tecken 0-9 och a-f
    static func validToken(_ t: String) -> Bool {
        let ok = Set("0123456789abcdef")
        return t.count == 64 && t.allSatisfy { ok.contains($0) }
    }

    /// Är det samma server? Stora och små bokstäver, snedstreck sist och standardporten (80, 443) räknas inte.
    static func sameServer(_ a: String, _ b: String) -> Bool {
        func key(_ s: String) -> String {
            var k = server(s) ?? s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            while k.hasSuffix("/") { k.removeLast() }
            if k.hasPrefix("http://") && k.hasSuffix(":80") { k.removeLast(3) }
            if k.hasPrefix("https://") && k.hasSuffix(":443") { k.removeLast(4) }
            return k
        }
        return key(a) == key(b)
    }

    /// Adressen som den visas för användaren: bara namnet (och porten om den inte är standard)
    static func label(_ server: String) -> String {
        guard let c = URLComponents(string: server), let h = c.host, !h.isEmpty else { return server }
        guard let p = c.port, !(c.scheme == "http" && p == 80), !(c.scheme == "https" && p == 443) else { return h }
        return "\(h):\(p)"
    }

    /// Kontrollen innan formuläret skickas (servern prövar lösenordets styrka och om namnet är ledigt)
    static func formProblem(name: String, password: String, repeated: String) -> FormProblem? {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if n.isEmpty { return .noName }
        if n.count > 64 { return .longName }
        if password.isEmpty { return .noPassword }
        if password != repeated { return .mismatch }
        return nil
    }

    /// Servern säger att inbjudan inte finns (ogiltig, redan använd eller utgången ger samma svar)
    static func gone(status: Int?) -> Bool { status == 404 || status == 410 }
}
