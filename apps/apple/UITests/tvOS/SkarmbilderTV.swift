import XCTest

/// Skärmbilderna för Apple TV: start, en films sida, spelaren och musiken. Fjärrkontrollen styrs med XCUIRemote.
final class SkarmbilderTV: XCTestCase {
    private let demo = Demo()
    private let remote = XCUIRemote.shared

    override func setUp() {
        continueAfterFailure = true
    }

    func testSkarmbilder() throws {
        let app = demo.app()
        app.launch()
        try loggaIn(app)

        // 1. Startsidan: ned till första hyllan (flikraden döljs och affischerna syns)
        let filmer = ["Elephants Dream", "Tears of Steel", "Sintel", "Big Buck Bunny", "Caminandes"]
        XCTAssertTrue(app.buttons.starting(filmer).wait(60), "Startsidan visade inga filmer")
        vila(2)
        let kort = fokusera(app, { app.buttons.matching(Demo.borjar(filmer, fokus: true)).count > 0 }, med: .down, max: 6)
        XCTAssertTrue(kort, "Inget filmkort fick fokus")
        vila(4)
        demo.shot("01-start", in: self)

        // 2. Filmens sida (kortet som har fokus: Fortsätt titta)
        remote.press(.select)
        let spela = app.buttons.starting([demo.t("Spela", "Play"), demo.t("Fortsätt från", "Resume from")])
        XCTAssertTrue(spela.wait(), "Filmens sida visade ingen Spela-knapp")
        vila(4)
        demo.shot("02-film", in: self)

        // 3. Spelaren: Spela har fokus från början; paus visar tidslinjen
        _ = fokusera(app, { spela.hasFocus }, med: .down, max: 3)
        remote.press(.select)
        vila(10)
        remote.press(.playPause)
        vila(2)
        demo.shot("03-spelare", in: self)

        // Tillbaka till startsidan: appen startas om (inloggningen sparas)
        app.terminate()
        app.launch()

        // 4. Musiken: flikraden överst, höger till Musik
        let musik = demo.t("Musik", "Music")
        let fliken = app.tabBars.buttons[musik]
        if fliken.wait(30) {
            _ = fokusera(app, { app.tabBars.buttons.matching(NSPredicate(format: "hasFocus == true")).count > 0 }, med: .up, max: 6)
            if fokusera(app, { fliken.hasFocus }, med: .right, max: 8) {
                vila(1)
                remote.press(.down)
            }
        } else {
            XCTFail("Flikraden syns inte")
        }
        XCTAssertTrue(app.buttons.starting(["Elephants Dream", "Tears of Steel"]).wait(30), "Musiken visade inga album")
        vila(5)
        demo.shot("04-musik", in: self)
    }

    /// Trycker åt ett håll tills villkoret gäller (fokus på rätt element); false om det aldrig hände
    private func fokusera(_ app: XCUIApplication, _ klar: () -> Bool, med knapp: XCUIRemote.Button, max: Int) -> Bool {
        for _ in 0...max {
            if klar() { return true }
            remote.press(knapp)
            vila(0.8)
        }
        return klar()
    }

    /// Skriver i ett textfält på Apple TV: fokus, välj (tangentbordet öppnas), skriv, Menu tillbaka
    private func skriv(_ app: XCUIApplication, _ falt: XCUIElement, _ text: String) {
        _ = fokusera(app, { falt.hasFocus }, med: .down, max: 6)
        remote.press(.select)
        vila(1.5)
        app.typeText(text)
        vila(0.5)
        remote.press(.menu)
        vila(1.5)
    }

    /// Inloggning via appens vanliga skärm, med fjärrkontrollen och tangentbordet på skärmen
    private func loggaIn(_ app: XCUIApplication) throws {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return } // redan inloggad
        if app.tabBars.firstMatch.exists { return }
        skriv(app, adress, demo.url)
        skriv(app, app.textFields.element(boundBy: 1), demo.user)
        skriv(app, app.secureTextFields.firstMatch, demo.password)
        let knapp = app.buttons[demo.t("Logga in", "Sign in")]
        if fokusera(app, { knapp.hasFocus }, med: .down, max: 4) {
            remote.press(.select)
        } else {
            demo.shot("fel-inloggning", in: self)
            XCTFail("Knappen Logga in fick inte fokus")
        }
    }
}
