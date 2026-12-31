import XCTest

// Radera mitt konto (Shared/AccountDeleteCore.swift): vem som ser knappen, hur kontot bekräftas och vad serverns fel
// betyder – samma regler som webben (web/js/views/privacy.js) och servern (server/routes/privacy.js). Statiska
// kontroller mot servern och kontraktet: test/apple-account-delete.test.js. Körs i målet CoreTests (macOS) av
// .github/workflows/apple.yml.

final class AccountDeleteCoreTests: XCTestCase {
    private let normal = PrivacyInfo(canDeleteSelf: true, hasPassword: true)
    private let sso = PrivacyInfo(canDeleteSelf: true, hasPassword: false)
    private let notSelf = PrivacyInfo(canDeleteSelf: false, hasPassword: true)

    func testVanligtHuvudkontoSerKnappen() {
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: normal), .allowed)
        XCTAssertEqual(AccountDeleteCore.access(kid: nil, isAdmin: false, privacy: sso), .allowed)
    }

    func testBarnprofilSerIngenting() {
        XCTAssertEqual(AccountDeleteCore.access(kid: true, isAdmin: false, privacy: normal), .hidden)
        XCTAssertEqual(AccountDeleteCore.access(kid: true, isAdmin: false, privacy: notSelf), .hidden)
        XCTAssertEqual(AccountDeleteCore.access(kid: true, isAdmin: false, privacy: nil, status: 404), .hidden)
        XCTAssertEqual(AccountDeleteCore.access(kid: true, isAdmin: false, privacy: nil, status: 0), .hidden)
    }

    func testAdministratorOchProfilFarForklaringen() {
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: true, privacy: notSelf), .admin)
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: notSelf), .profile)
        // Administratören får förklaringen även utan svar och från en äldre server
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: true, privacy: nil, status: 0), .admin)
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: true, privacy: nil, status: 404), .admin)
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: true, privacy: PrivacyInfo()), .admin)
    }

    func testAldreServerOchInget() {
        // Servern saknar /api/privacy, eller svaret saknar canDeleteSelf
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: nil, status: 404), .serverTooOld)
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: PrivacyInfo()), .serverTooOld)
        // Inget nät eller ett annat fel: knappen visas och sidan frågar igen
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: nil, status: 0), .unknown)
        XCTAssertEqual(AccountDeleteCore.access(kid: false, isAdmin: false, privacy: nil, status: 503), .unknown)
    }

    func testBekraftelseMedLosenordEllerNamn() {
        XCTAssertEqual(AccountDeleteCore.confirm(normal), .password)
        XCTAssertEqual(AccountDeleteCore.confirm(sso), .name)
        // Äldre svar utan hasPassword: lösenordet
        XCTAssertEqual(AccountDeleteCore.confirm(PrivacyInfo(canDeleteSelf: true)), .password)
        XCTAssertEqual(AccountDeleteCore.confirm(nil), .password)
        XCTAssertEqual(AccountDeleteCore.body(.password, " hemligt "), ["password": " hemligt "], "lösenordet skickas som det skrevs")
        XCTAssertEqual(AccountDeleteCore.body(.name, "  Anna \n"), ["confirm": "Anna"])
        XCTAssertFalse(AccountDeleteCore.canSubmit(.password, ""))
        XCTAssertTrue(AccountDeleteCore.canSubmit(.password, " "))
        XCTAssertFalse(AccountDeleteCore.canSubmit(.name, "   "))
        XCTAssertTrue(AccountDeleteCore.canSubmit(.name, "Anna"))
    }

    func testServernsFelkoder() {
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: "wrong_password", message: "Lösenordet stämmer inte"), .wrongPassword)
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: "wrong_name", message: nil), .wrongName)
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: "admin", message: nil), .admin)
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: "profile", message: nil), .profile)
        XCTAssertEqual(AccountDeleteCore.failure(status: 429, code: nil, message: "För många försök – vänta en stund"), .tooMany)
        XCTAssertEqual(AccountDeleteCore.failure(status: 0, code: nil, message: "Ingen anslutning"), .noConnection)
        // Servrar utan vägen
        XCTAssertEqual(AccountDeleteCore.failure(status: 404, code: nil, message: "Okänd endpoint"), .serverTooOld)
        XCTAssertEqual(AccountDeleteCore.failure(status: 405, code: nil, message: nil), .serverTooOld)
        // Äldre servrar med vägen men utan code: serverns egen text
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: nil, message: "Lösenordet stämmer inte"), .other("Lösenordet stämmer inte"))
        XCTAssertEqual(AccountDeleteCore.failure(status: 500, code: nil, message: ""), .other(nil))
        // Okänd code från en senare server: serverns text
        XCTAssertEqual(AccountDeleteCore.failure(status: 400, code: "nytt", message: "Något nytt"), .other("Något nytt"))
    }

    func testFaltetTomsBaraVidFelLosenordEllerNamn() {
        XCTAssertTrue(AccountDeleteCore.clearsField(.wrongPassword))
        XCTAssertTrue(AccountDeleteCore.clearsField(.wrongName))
        XCTAssertFalse(AccountDeleteCore.clearsField(.noConnection))
        XCTAssertFalse(AccountDeleteCore.clearsField(.tooMany))
    }

    func testSvaretAvkodas() throws {
        let p = try JSONDecoder().decode(PrivacyInfo.self, from: Data(#"{"contact":null,"canDeleteSelf":true,"hasPassword":false,"services":{}}"#.utf8))
        XCTAssertEqual(p, sso)
        XCTAssertEqual(try JSONDecoder().decode(PrivacyInfo.self, from: Data("{}".utf8)), PrivacyInfo())
    }
}
