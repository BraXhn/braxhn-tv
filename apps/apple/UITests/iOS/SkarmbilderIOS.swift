import XCTest

/// Skärmbilderna för iPhone och iPad: start, en films sida, spelaren, biblioteket och musiken.
final class SkarmbilderIOS: XCTestCase {
    private let demo = Demo()

    override func setUp() {
        continueAfterFailure = true
    }

    func testSkarmbilder() throws {
        let app = demo.app()
        app.launch()
        try loggaIn(app)

        // 1. Startsidan med Fortsätt titta och de nya filmerna
        let film = app.buttons.starting(["Tears of Steel"])
        XCTAssertTrue(film.wait(60), "Startsidan visade inga filmer")
        vila(4)
        demo.shot("01-start", in: self)

        // 2. Filmens sida
        film.tap()
        let spela = app.buttons.starting([demo.t("Spela", "Play"), demo.t("Fortsätt från", "Resume from")])
        XCTAssertTrue(spela.wait(), "Filmens sida visade ingen Spela-knapp")
        vila(3)
        demo.shot("02-film", in: self)

        // 3. Spelaren (kontrollerna visas med ett tryck mitt på bilden)
        spela.tap()
        vila(8)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        vila(1.5)
        demo.shot("03-spelare", in: self)

        // Tillbaka till startsidan: appen startas om (inloggningen sparas)
        app.terminate()
        app.launch()

        // 4. Filmbiblioteket
        let bibliotek = app.buttons.starting([demo.t("Filmer", "Movies")])
        if bibliotek.wait(30) {
            bibliotek.tap()
            XCTAssertTrue(app.buttons.starting(["Sintel"]).wait(), "Biblioteket visade inga filmer")
            vila(4)
            demo.shot("04-bibliotek", in: self)
        } else {
            XCTFail("Knappen för filmbiblioteket syns inte på startsidan")
        }

        // 5. Musiken
        flik(app, demo.t("Musik", "Music"))
        let album = app.buttons.starting(["Elephants Dream"])
        XCTAssertTrue(album.wait(30), "Musiken visade inga album")
        vila(4)
        demo.shot("05-musik", in: self)

        // 6. Ett album som spelas (minispelaren syns nederst)
        album.tap()
        let spelaAlbum = app.buttons.starting([demo.t("Spela", "Play")])
        if spelaAlbum.wait() { spelaAlbum.tap() }
        vila(5)
        demo.shot("06-album", in: self)
    }

    /// Byter flik: flikraden längst ned (iPhone) eller överst (iPad, iPadOS 18)
    private func flik(_ app: XCUIApplication, _ namn: String) {
        let iRaden = app.tabBars.buttons[namn]
        if iRaden.wait(5) { iRaden.tap(); return }
        let knapp = app.buttons[namn]
        if knapp.wait(5) { knapp.tap() } else { XCTFail("Fliken \(namn) syns inte") }
    }

    /// Inloggning via appens vanliga skärm: serveradress, användarnamn och lösenord
    private func loggaIn(_ app: XCUIApplication) throws {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return } // redan inloggad
        if app.tabBars.firstMatch.exists { return }
        adress.tap()
        adress.typeText(demo.url)
        let namn = app.textFields.element(boundBy: 1)
        namn.tap()
        namn.typeText(demo.user)
        let losen = app.secureTextFields.firstMatch
        losen.tap()
        losen.typeText(demo.password)
        app.buttons[demo.t("Logga in", "Sign in")].tap()
        // Frågan om att spara lösenordet (systemets lösenordshantering) stängs
        for _ in 0..<3 {
            vila(2)
            let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
            for q in [app.buttons, sb.buttons] {
                let inteNu = q.starting(["Not Now", "Inte nu"])
                if inteNu.exists { inteNu.tap() }
            }
        }
    }
}
