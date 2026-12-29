import XCTest

// Länkar som öppnar appen (Shared/InviteLinkCore.swift): inbjudan och anslut från webbens inbjudningssida
// (web/js/views/login.js). Webbens sida provas i test/apple-invite.test.js. Körs i målet CoreTests (macOS) av
// .github/workflows/apple.yml.

final class InviteLinkCoreTests: XCTestCase {
    private let token = String(repeating: "0123456789abcdef", count: 4)

    private func invite(_ server: String, token t: String? = nil) -> AppLink? {
        let s = server.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? server
        return InviteLinkCore.parse("braxhntv://invite?server=\(s)&token=\(t ?? token)")
    }

    func testInbjudanMedServernsAdress() {
        XCTAssertEqual(invite("https://tv.example.se"), .invite(server: "https://tv.example.se", token: token))
        XCTAssertEqual(invite("http://192.168.1.10:8420"), .invite(server: "http://192.168.1.10:8420", token: token))
        // Som webben bygger den (encodeURIComponent) och utan kodning av adressen
        XCTAssertEqual(InviteLinkCore.parse("braxhntv://invite?server=https%3A%2F%2Ftv.example.se&token=\(token)"),
                       .invite(server: "https://tv.example.se", token: token))
        XCTAssertEqual(InviteLinkCore.parse("braxhntv://invite?server=https://tv.example.se&token=\(token)"),
                       .invite(server: "https://tv.example.se", token: token))
        XCTAssertEqual(InviteLinkCore.parse("braxhntv://invite?token=\(token)&server=https://tv.example.se"),
                       .invite(server: "https://tv.example.se", token: token))
        // Okända namn i länken (en senare version av webben) gör inget
        XCTAssertEqual(InviteLinkCore.parse("braxhntv://invite?server=https://tv.example.se&token=\(token)&v=2"),
                       .invite(server: "https://tv.example.se", token: token))
        XCTAssertEqual(InviteLinkCore.parse(URL(string: "braxhntv://invite?server=https%3A%2F%2Ftv.example.se&token=\(token)")!)?.server,
                       "https://tv.example.se")
    }

    func testAnslutFyllerBaraIServern() {
        XCTAssertEqual(InviteLinkCore.parse("braxhntv://connect?server=http%3A%2F%2Fnas.lan%3A8420"), .connect(server: "http://nas.lan:8420"))
        XCTAssertEqual(InviteLinkCore.parse("BRAXHNTV://CONNECT?server=https://tv.example.se"), .connect(server: "https://tv.example.se"))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://connect?server=https://tv.example.se&token=\(token)"))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://connect"))
    }

    func testAdressenSkrivsISammaFormSomAppenSparar() {
        XCTAssertEqual(InviteLinkCore.server("HTTPS://TV.Example.SE/"), "https://tv.example.se")
        XCTAssertEqual(InviteLinkCore.server(" https://tv.example.se "), "https://tv.example.se")
        // http utan port: 80 skrivs ut, annars lägger appen till 8420 (AppModel.normalized)
        XCTAssertEqual(InviteLinkCore.server("http://nas.lan"), "http://nas.lan:80")
        XCTAssertEqual(InviteLinkCore.server("https://tv.example.se:8443"), "https://tv.example.se:8443")
        XCTAssertEqual(InviteLinkCore.server("http://tower:8420"), "http://tower:8420")
    }

    func testFarligaEllerTrasigaAdresserGodtasInte() {
        for bad in ["javascript:alert(1)", "ftp://tv.example.se", "file:///etc/passwd", "tv.example.se", "http:tv.example.se",
                    "https://", "https://user:pw@tv.example.se", "https://user@tv.example.se", "https://tv.example.se/admin",
                    "https://tv.example.se/?x=1", "https://tv.example.se#x", "https://exa mple.se", "https://ex%61mple.se",
                    "https://[::1]:8420", "https://.example.se", "https://-x.se", "https://a..se", "https://tv.example.se:0",
                    "https://tv.example.se\\@evil.se", "", "   "] {
            XCTAssertNil(InviteLinkCore.server(bad), bad)
            XCTAssertNil(invite(bad), bad)
        }
        XCTAssertNil(InviteLinkCore.server("https://" + String(repeating: "a", count: 300) + ".se"))
    }

    func testTokenSomServernGodtar() {
        XCTAssertTrue(InviteLinkCore.validToken(token))
        XCTAssertNil(invite("https://tv.example.se", token: String(token.dropLast())))
        XCTAssertNil(invite("https://tv.example.se", token: token + "0"))
        XCTAssertNil(invite("https://tv.example.se", token: token.uppercased()))
        XCTAssertNil(invite("https://tv.example.se", token: String(repeating: "g", count: 64)))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite?server=https://tv.example.se"))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite?server=https://tv.example.se&token="))
    }

    func testBaraAppensEgnaLankar() {
        let q = "?server=https://tv.example.se&token=\(token)"
        XCTAssertNil(InviteLinkCore.parse("https://invite" + q))
        XCTAssertNil(InviteLinkCore.parse("net.braxhn.tv://invite" + q))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://other" + q))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite/extra" + q))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://user@invite" + q))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite:80" + q))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite" + q + "#x"))
        // Samma namn två gånger: vilken gäller? Ingen.
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite" + q + "&server=https://evil.se"))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite" + q + "&token=\(token)"))
        XCTAssertNil(InviteLinkCore.parse("braxhntv://invite" + q + String(repeating: "&x=1", count: 600)))
    }

    func testSammaServer() {
        XCTAssertTrue(InviteLinkCore.sameServer("http://192.168.1.10:8420", "HTTP://192.168.1.10:8420/"))
        XCTAssertTrue(InviteLinkCore.sameServer("http://nas.lan", "http://nas.lan:80"))
        XCTAssertTrue(InviteLinkCore.sameServer("https://tv.example.se:443", "https://tv.example.se"))
        XCTAssertFalse(InviteLinkCore.sameServer("https://tv.example.se", "https://tv.example.com"))
        XCTAssertFalse(InviteLinkCore.sameServer("http://192.168.1.10:8420", "http://192.168.1.10:8421"))
        XCTAssertFalse(InviteLinkCore.sameServer("http://tv.example.se", "https://tv.example.se"))
    }

    func testAdressenSomDenVisas() {
        XCTAssertEqual(InviteLinkCore.label("https://tv.example.se"), "tv.example.se")
        XCTAssertEqual(InviteLinkCore.label("http://nas.lan:80"), "nas.lan")
        XCTAssertEqual(InviteLinkCore.label("http://192.168.1.10:8420"), "192.168.1.10:8420")
        XCTAssertEqual(InviteLinkCore.label("inte en adress"), "inte en adress")
    }

    func testFormularet() {
        XCTAssertEqual(InviteLinkCore.formProblem(name: "  ", password: "x", repeated: "x"), .noName)
        XCTAssertEqual(InviteLinkCore.formProblem(name: String(repeating: "a", count: 65), password: "x", repeated: "x"), .longName)
        XCTAssertEqual(InviteLinkCore.formProblem(name: "Mormor", password: "", repeated: ""), .noPassword)
        XCTAssertEqual(InviteLinkCore.formProblem(name: "Mormor", password: "Hemligt-2026!", repeated: "Hemligt-2026"), .mismatch)
        XCTAssertNil(InviteLinkCore.formProblem(name: " Mormor ", password: "Hemligt-2026!", repeated: "Hemligt-2026!"))
    }

    func testServernsSvar() throws {
        let json = #"{"valid":true,"expires":1767225600,"name":"BraXhn TV","homeOnly":true,"atHome":false}"#
        let i = try JSONDecoder().decode(InviteInfo.self, from: Data(json.utf8))
        XCTAssertEqual(i, InviteInfo(valid: true, expires: 1767225600, homeOnly: true, atHome: false))
        // Äldre server utan homeOnly och atHome
        XCTAssertEqual(try JSONDecoder().decode(InviteInfo.self, from: Data(#"{"valid":true}"#.utf8)).homeOnly, nil)
        XCTAssertTrue(InviteLinkCore.gone(status: 404))
        XCTAssertTrue(InviteLinkCore.gone(status: 410))
        XCTAssertFalse(InviteLinkCore.gone(status: 403))
        XCTAssertFalse(InviteLinkCore.gone(status: 0))
    }
}
