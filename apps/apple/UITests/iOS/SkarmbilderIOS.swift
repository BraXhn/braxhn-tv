import XCTest

/// Skärmbilderna för iPhone och iPad: start, en films sida, spelaren, biblioteket och musiken.
final class SkarmbilderIOS: XCTestCase {
    private let demo = Demo()

    override func setUp() {
        continueAfterFailure = true
        // iPad liggande (DEMO_LANDSCAPE=1 från flödet), iPhone stående
        if demo.env["DEMO_LANDSCAPE"] == "1" { XCUIDevice.shared.orientation = .landscapeLeft }
    }

    func testSkarmbilder() throws {
        let app = demo.app()
        app.launch()
        loggaIn(app)

        // 1. Startsidan med Fortsätt titta och de nya filmerna
        let film = app.buttons.starting(["Tears of Steel"])
        XCTAssertTrue(film.wait(60), "Startsidan visade inga filmer")
        vila(4)
        stangFragor(app)
        bild(app, "01-start")

        // 2. Filmens sida (korten ligger under startsidans hjälte: rulla fram dem)
        _ = synlig(app, film)
        tryck(film)
        let spela = app.buttons.starting([demo.t("Spela", "Play")])
        XCTAssertTrue(spela.wait(), "Filmens sida visade ingen Spela-knapp")
        vila(3)
        stangFragor(app)
        bild(app, "02-film")

        // 3. Spelaren: Fortsätt titta (Elephants Dream mitt i filmen); kontrollerna visas med ett tryck på bilden
        app.navigationBars.buttons.firstMatch.tap()
        let fortsatt = app.buttons.starting(["Elephants Dream"])
        if fortsatt.wait() && synlig(app, fortsatt) {
            tryck(fortsatt)
            // Fortsätt från först: minispelarens knapp heter också Spela (musiken från förra körningen kan ligga kvar)
            let fran = app.buttons.starting([demo.t("Fortsätt från", "Resume from")])
            let knapp = fran.wait() ? fran : app.buttons.starting([demo.t("Spela", "Play")])
            if knapp.wait() { tryck(knapp) } else { XCTFail("Ingen Fortsätt-knapp") }
            vila(8)
            stangFragor(app)
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            vila(1.5)
            bild(app, "03-spelare")
        } else {
            XCTFail("Fortsätt titta syns inte")
        }

        // Tillbaka till startsidan: appen startas om (inloggningen sparas)
        app.terminate()
        app.launch()

        // 4. Filmbiblioteket
        let bibliotek = app.buttons.starting([demo.t("Filmer", "Movies")])
        if bibliotek.wait(30) {
            stangFragor(app)
            tryck(bibliotek)
            XCTAssertTrue(app.buttons.starting(["Sintel"]).wait(), "Biblioteket visade inga filmer")
            vila(4)
            bild(app, "04-bibliotek")
        } else {
            XCTFail("Knappen för filmbiblioteket syns inte på startsidan")
        }

        // 5. Musiken
        flik(app, demo.t("Musik", "Music"))
        let album = app.buttons.starting(["Elephants Dream"])
        XCTAssertTrue(album.wait(30), "Musiken visade inga album")
        vila(4)
        bild(app, "05-musik")

        // 6. Ett album som spelas (minispelaren syns nederst)
        tryck(album)
        let spelaAlbum = app.buttons.starting([demo.t("Spela", "Play")])
        // Öppnades inte albumet blir det ingen bild (annars samma bild som musiken två gånger)
        if spelaAlbum.wait() {
            tryck(spelaAlbum)
            vila(5)
            bild(app, "06-album")
        } else {
            XCTFail("Albumet öppnades inte")
        }
    }

    /// Skärmbilden, efter att systemets frågor stängts (frågan om lösenordet kan komma långt efter inloggningen)
    private func bild(_ app: XCUIApplication, _ namn: String) {
        if stangFragor(app) { vila(1.5) }
        demo.shot(namn, in: self)
    }

    /// Rullar tills elementet syns (först nedåt, sedan uppåt)
    private func synlig(_ app: XCUIApplication, _ e: XCUIElement) -> Bool {
        if e.isHittable { return true }
        for _ in 0..<4 { app.swipeUp(); vila(0.8); if e.exists && e.isHittable { return true } }
        for _ in 0..<8 { app.swipeDown(); vila(0.8); if e.exists && e.isHittable { return true } }
        return e.exists
    }

    /// Tryck på elementet; ligger det delvis utanför skärmen trycks mitten av det som syns
    private func tryck(_ e: XCUIElement) {
        if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    }

    /// Byter flik: flikraden längst ned (iPhone) eller överst (iPad, iPadOS 18)
    private func flik(_ app: XCUIApplication, _ namn: String) {
        let iRaden = app.tabBars.buttons[namn]
        if iRaden.wait(5) { iRaden.tap(); return }
        let knapp = app.buttons.matching(NSPredicate(format: "label == %@", namn)).firstMatch
        if knapp.wait(5) { knapp.tap() } else { XCTFail("Fliken \(namn) syns inte") }
    }

    /// Systemets fråga om att spara lösenordet (lösenordshanteringen) stängs med Inte nu
    @discardableResult private func stangFragor(_ app: XCUIApplication, sekunder: Int = 0) -> Bool {
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for i in 0...sekunder {
            for q in [app.buttons, sb.buttons] {
                let inteNu = q.starting(["Not Now", "Inte nu"])
                if inteNu.exists { inteNu.tap(); vila(1); return true }
            }
            if i < sekunder { vila(1) }
        }
        return false
    }

    /// Skriver i ett fält: tryck tills fältet har tangentbordets fokus (första trycket kan komma för tidigt)
    private func skriv(_ falt: XCUIElement, _ text: String) {
        for _ in 0..<4 {
            falt.tap()
            vila(1)
            if (falt.value(forKey: "hasKeyboardFocus") as? Bool) == true { break }
        }
        falt.typeText(text)
    }

    /// Inloggning via appens vanliga skärm: serveradress, användarnamn och lösenord
    private func loggaIn(_ app: XCUIApplication) {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return } // redan inloggad
        if app.tabBars.firstMatch.exists { return }
        vila(2)
        skriv(adress, demo.url)
        skriv(app.textFields.element(boundBy: 1), demo.user)
        skriv(app.secureTextFields.firstMatch, demo.password)
        app.buttons[demo.t("Logga in", "Sign in")].tap()
        stangFragor(app, sekunder: 12)
    }
}
