import Foundation

/// Rena regler för push-notiser (APNs via BraXhn Relay): bara Foundation, så att de provas med XCTest på macOS
/// (målet CoreTests). Appens del står i Push.swift och servern i server/push.js.
///
/// - Enhetens token från Apple skickas som hex till servern (POST /api/push/register), som ber reläet skicka.
/// - Miljön: appar som byggts i Debug från Xcode får token för Apples sandbox; TestFlight och App Store (Release,
///   signerade för distribution) får token för production. Fel miljö gör att Apple nekar token (BadDeviceToken).
/// - Ett tryck på en notis med `kind: "support"` och `id` öppnar ärendet (servern skickar aldrig ärendets text).
enum PushCore {
    /// Enhetens token (32 byte eller fler) som hex med gemener, som servern och reläet väntar sig
    static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    /// APNs-miljön för bygget: "sandbox" för Debug (Xcode), annars "production" (TestFlight och App Store)
    static func environment(debug: Bool) -> String { debug ? "sandbox" : "production" }

    /// Plattformen som servern sparar ("ipados" på iPad, annars "ios")
    static func platform(isPad: Bool) -> String { isPad ? "ipados" : "ios" }

    /// Kroppen till POST /api/push/register
    static func registerBody(token: String, env: String, platform: String, appVersion: String) -> [String: String] {
        var b = ["token": token, "env": env, "platform": platform]
        // Samma form som servern godtar (annars sparas ingen version)
        if appVersion.range(of: "^[A-Za-z0-9_.+-]{1,30}$", options: .regularExpression) != nil { b["appVersion"] = appVersion }
        return b
    }

    /// Det som redan skickats till servern: en ny inloggning (profilbyte), en annan server eller en ny token från
    /// Apple ger en ny registrering. Finns bara i minnet – vid varje start registreras enheten igen.
    static func registrationKey(server: String, auth: String, device: String) -> String {
        "\(server)|\(auth)|\(device)"
    }

    /// Vad ett tryck på en notis ska öppna
    enum Target: Equatable {
        case supportTicket(Int)
        /// En egen önskan (kind: request): godkänd, nekad, nedladdningen har börjat eller den finns att titta på –
        /// Önskningar öppnas med raden markerad (RequestsWatch i Requests.swift)
        case request(Int)
        /// Nytt svar på ett omdöme (kind: review, id = titeln): titelsidan öppnas, omdömena står längst ned (ReviewsWatch)
        case reviewItem(Int)
        case none
    }

    /// Notisens data (userInfo från APNs eller en lokal notis) → vad som ska öppnas. id kan komma som tal eller text.
    static func target(_ info: [AnyHashable: Any]) -> Target {
        let kind = info["kind"] as? String
        guard kind == "support" || kind == "request" || kind == "review" else { return .none }
        let raw = info["id"]
        let id: Int?
        if let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() { id = n.intValue }
        else if let s = raw as? String { id = Int(s) }
        else { id = nil }
        guard let i = id, i > 0 else { return .none }
        return kind == "request" ? .request(i) : kind == "review" ? .reviewItem(i) : .supportTicket(i)
    }
}
