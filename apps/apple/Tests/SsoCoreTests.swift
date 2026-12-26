import XCTest

// Enkel inloggning (Shared/SsoCore.swift): samma fall som Expo-appens test/expo-sso.test.js och Android-appens
// SsoCoreTest.kt. Serverns sida provas i test/sso-app.test.js. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class SsoCoreTests: XCTestCase {
    private let state = "abcdefghijklmnopqrstuvwxyz012-_9"
    private let code = String(repeating: "a", count: 64)

    func testKnapparBaraForOidcNarServernKanLoggaInAppar() {
        let list = [SsoProvider(id: 1, name: "Authentik", kind: "oidc"), SsoProvider(id: 2, name: "Katalog", kind: "ldap"),
                    SsoProvider(id: 0, name: "x", kind: "oidc"), SsoProvider(id: 3, name: "", kind: "oidc")]
        XCTAssertEqual(SsoCore.buttons(SsoProviders(providers: list, app: true)), [SsoProvider(id: 1, name: "Authentik", kind: "oidc")])
        XCTAssertEqual(SsoCore.buttons(SsoProviders(providers: list, app: nil)), [])
        XCTAssertEqual(SsoCore.buttons(nil), [])
    }

    func testSvaretFranBeginKontrolleras() {
        let ok = SsoBegin(url: "https://tv.example.com/api/sso/oidc/1/start?app=\(state)", state: state, secret: String(repeating: "b", count: 64))
        XCTAssertTrue(SsoCore.beginOk(ok))
        XCTAssertFalse(SsoCore.beginOk(SsoBegin(url: "javascript:alert(1)", state: state, secret: ok.secret)))
        XCTAssertFalse(SsoCore.beginOk(SsoBegin(url: "net.braxhn.tv://sso", state: state, secret: ok.secret)))
        XCTAssertFalse(SsoCore.beginOk(SsoBegin(url: ok.url, state: "kort", secret: ok.secret)))
        XCTAssertFalse(SsoCore.beginOk(SsoBegin(url: ok.url, state: state, secret: "x")))
        XCTAssertFalse(SsoCore.beginOk(nil))
    }

    func testKodenEllerFeletBaraForAppensEgenInloggning() {
        XCTAssertEqual(SsoCore.result("net.braxhn.tv://sso?code=\(code)&state=\(state)", state: state), .code(code))
        XCTAssertEqual(SsoCore.result("net.braxhn.tv://sso?state=\(state)&code=\(code)", state: state), .code(code))
        XCTAssertEqual(SsoCore.result("net.braxhn.tv://sso?error=denied&state=\(state)", state: state), .failed("denied"))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=\(code)&state=\(String(repeating: "x", count: 32))", state: state))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=\(code)", state: state))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=\(code)&state=", state: ""))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=\(code)&state=\(state)", state: nil))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://annat?code=\(code)&state=\(state)", state: state))
        XCTAssertNil(SsoCore.result("https://evil.example/sso?code=\(code)&state=\(state)", state: state))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=XYZ&state=\(state)", state: state))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?error=%3Cb%3E&state=\(state)", state: state))
        XCTAssertNil(SsoCore.result("net.braxhn.tv://sso?code=%E0%A4%A&state=\(state)", state: state))
        XCTAssertNil(SsoCore.result(nil, state: state))
    }

    func testOkandaFelkoderBlirForsokIgen() {
        for e in SsoCore.errors { XCTAssertEqual(SsoCore.errorCode(e), e) }
        XCTAssertEqual(SsoCore.errorCode("nytt-fel"), "state")
    }
}
