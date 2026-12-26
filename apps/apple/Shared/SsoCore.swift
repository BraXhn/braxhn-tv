import Foundation

// Enkel inloggning (OIDC, t.ex. Authentik eller Authelia) i appen, utan SwiftUI och AuthenticationServices (bara
// Foundation – ren logik). Samma regler som Expo-appen (apps/expo/src/ssocore.ts) och Android-appen (SsoCore.kt).
// Testas i Tests/SsoCoreTests.swift (målet CoreTests); webbläsarfliken och inloggningssidan: Sso.swift och Views.swift.
//
// Flödet (server/routes/sso.js):
//   1. POST /api/sso/app/begin { provider, redirect: SsoCore.redirect } → { url, state, secret }. secret stannar i appen.
//   2. url öppnas i systemets inloggningsflik (ASWebAuthenticationSession, bara iOS). Efter inloggningen hos
//      leverantören skickar servern fliken till net.braxhn.tv://sso?code=…&state=… (eller ?error=…&state=…).
//   3. Appen kontrollerar att state är dess egen (result) och löser in koden: POST /api/sso/app/redeem
//      { code, secret } → { token, user }. Ingen token står någonsin i en adress.

/// GET /api/sso/providers (utan inloggning). app = servern kan logga in appar; äldre servrar saknar fältet.
struct SsoProviders: Decodable {
    var providers: [SsoProvider] = []
    var app: Bool? = nil
}
struct SsoProvider: Decodable, Hashable, Identifiable {
    let id: Int
    let name: String
    let kind: String
}
/// POST /api/sso/app/begin
struct SsoBegin: Decodable, Equatable {
    let url: String
    let state: String
    let secret: String
}

enum SsoCore {
    /// Fliken avslutas när den går till den här adressen (callbackURLScheme); servern godtar bara adresser den känner till
    static let scheme = "net.braxhn.tv"
    static let redirect = "net.braxhn.tv://sso"

    /// Felkoderna från servern som har en egen text (övriga visas som "state": försök igen)
    static let errors = ["state", "denied", "token", "provider", "groups", "email", "noaccount", "linked", "remote", "2fa", "disabled", "blocked"]

    enum Result: Equatable {
        case code(String)
        case failed(String)
    }

    private static func matches(_ s: String, _ pattern: String) -> Bool {
        s.range(of: pattern, options: .regularExpression) != nil
    }

    /// Knapparna på inloggningssidan: bara OIDC-leverantörer och bara när servern kan logga in appar
    static func buttons(_ r: SsoProviders?) -> [SsoProvider] {
        guard let r, r.app == true else { return [] }
        return r.providers.filter { $0.kind == "oidc" && $0.id > 0 && !$0.name.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    /// Ser svaret från begin ut som serverns? Annars öppnas ingenting.
    static func beginOk(_ b: SsoBegin?) -> Bool {
        guard let b else { return false }
        return matches(b.url, "^(?i)https?://\\S+$") && matches(b.state, "^[A-Za-z0-9_-]{32}$") && matches(b.secret, "^[a-f0-9]{64}$")
    }

    /// Adressen som fliken slutade på: koden eller felkoden, men bara för den inloggning appen själv startade (state).
    /// Allt annat (en annan adress, fel eller saknat state, en kod i fel form) ger nil och ignoreras.
    static func result(_ url: String?, state: String?) -> Result? {
        guard let url, let state, !state.isEmpty, url.lowercased().hasPrefix(redirect + "?") else { return nil }
        var q: [String: String] = [:]
        let query = url.dropFirst(redirect.count + 1).split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        for part in query.split(separator: "&") {
            guard let i = part.firstIndex(of: "="), i != part.startIndex else { continue }
            guard let k = String(part[..<i]).removingPercentEncoding,
                  let v = String(part[part.index(after: i)...]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding else { return nil }
            q[k] = v
        }
        guard q["state"] == state else { return nil }
        if let c = q["code"], matches(c, "^[a-f0-9]{64}$") { return .code(c) }
        if let e = q["error"], matches(e, "^[A-Za-z0-9_-]{1,40}$") { return .failed(e) }
        return nil
    }

    /// Felkoden som har en text i appen
    static func errorCode(_ e: String) -> String { errors.contains(e) ? e : "state" }
}
