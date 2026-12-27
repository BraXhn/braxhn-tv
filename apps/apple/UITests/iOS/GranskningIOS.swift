import XCTest

/// Granskning av bläddrandet (inte till App Store): startsidan, titelsidan, biblioteket med menyn, sökningen och Min
/// lista – i olika storlekar, ljust läge och stor text (.github/workflows/ios-granskning.yml väljer enhet och läge).
final class GranskningIOS: XCTestCase {
    private let demo = Demo()

    override func setUp() {
        continueAfterFailure = true
        if demo.env["DEMO_LANDSCAPE"] == "1" { XCUIDevice.shared.orientation = .landscapeLeft }
    }

    func testBladdra() throws {
        let app = demo.app()
        app.launch()
        loggaIn(app)

        // Startsidan: hjälten och hyllorna
        XCTAssertTrue(app.buttons.starting([demo.t("Mer info", "More info")]).wait(60), "Startsidan visade ingen hjälte")
        vila(5)
        stangFragor(app)
        demo.shot("g01-start", in: self)
        app.swipeUp()
        vila(2)
        demo.shot("g02-start-hyllor", in: self)
        app.swipeUp()
        vila(2)
        demo.shot("g03-start-slut", in: self)

        // Titelsidan via hjältens Mer info
        app.swipeDown(); app.swipeDown(); app.swipeDown()
        vila(1)
        // Hjälten är en karusell: sidorna bredvid finns också, utanför skärmen. Tryck på den som syns
        let mer = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", demo.t("Mer info", "More info")))
        if let syns = mer.allElementsBoundByIndex.first(where: { $0.isHittable }) { syns.tap() } else { tryck(mer.firstMatch) }
        XCTAssertTrue(app.navigationBars.buttons.firstMatch.wait(10), "Mer info öppnade inte titelsidan")
        XCTAssertTrue(app.buttons.starting([demo.t("Spela", "Play"), demo.t("Fortsätt från", "Resume from")]).wait(), "Titelsidan visade ingen Spela-knapp")
        vila(4)
        demo.shot("g04-titel", in: self)
        app.swipeUp()
        vila(2)
        demo.shot("g05-titel-rullad", in: self)
        app.swipeUp()
        vila(2)
        demo.shot("g06-titel-slut", in: self)
        app.navigationBars.buttons.firstMatch.tap()
        vila(2)

        // Biblioteket via fliken Filmer, och menyn Sortera och filtrera
        let filmer = app.buttons.starting([demo.t("Filmer", "Movies")])
        if synlig(app, filmer) {
            tryck(filmer)
            XCTAssertTrue(app.buttons.starting(["Sintel"]).wait(), "Biblioteket visade inga filmer")
            vila(4)
            demo.shot("g07-bibliotek", in: self)
            let meny = app.buttons[demo.t("Sortera och filtrera", "Sort and filter")]
            if meny.wait(5) {
                meny.tap()
                vila(2)
                demo.shot("g08-bibliotek-meny", in: self)
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.15)).tap()
                vila(1)
            }
            app.navigationBars.buttons.firstMatch.tap()
            vila(1)
        } else {
            XCTFail("Fliken Filmer syns inte på startsidan")
        }

        // Min lista
        let lista = app.buttons.starting([demo.t("Min lista", "My List")])
        if synlig(app, lista) {
            tryck(lista)
            vila(3)
            demo.shot("g09-min-lista", in: self)
            app.navigationBars.buttons.firstMatch.tap()
        }

        // Sök: tomt (senaste sökningar) och träffar
        flik(app, demo.t("Sök", "Search"))
        vila(2)
        let falt = app.searchFields.firstMatch
        if falt.wait(10) {
            falt.tap()
            falt.typeText("el")
            vila(4)
            demo.shot("g10-sok", in: self)
        } else {
            XCTFail("Sökfältet syns inte")
        }
    }

    /// Rullar tills elementet syns (först nedåt, sedan uppåt)
    private func synlig(_ app: XCUIApplication, _ e: XCUIElement) -> Bool {
        if e.wait(5) && e.isHittable { return true }
        for _ in 0..<4 { app.swipeUp(); vila(0.8); if e.exists && e.isHittable { return true } }
        for _ in 0..<8 { app.swipeDown(); vila(0.8); if e.exists && e.isHittable { return true } }
        return e.exists
    }

    private func tryck(_ e: XCUIElement) {
        if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    }

    private func flik(_ app: XCUIApplication, _ namn: String) {
        let iRaden = app.tabBars.buttons[namn]
        if iRaden.wait(5) { iRaden.tap(); return }
        let knapp = app.buttons.matching(NSPredicate(format: "label == %@", namn)).firstMatch
        if knapp.wait(5) { knapp.tap() } else { XCTFail("Fliken \(namn) syns inte") }
    }

    private func stangFragor(_ app: XCUIApplication, sekunder: Int = 0) {
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for i in 0...sekunder {
            for q in [app.buttons, sb.buttons] {
                let inteNu = q.starting(["Not Now", "Inte nu"])
                if inteNu.exists { inteNu.tap(); vila(1); return }
            }
            if i < sekunder { vila(1) }
        }
    }

    private func skriv(_ falt: XCUIElement, _ text: String) {
        for _ in 0..<4 {
            falt.tap()
            vila(1)
            if (falt.value(forKey: "hasKeyboardFocus") as? Bool) == true { break }
        }
        falt.typeText(text)
    }

    private func loggaIn(_ app: XCUIApplication) {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return }
        if app.tabBars.firstMatch.exists { return }
        vila(2)
        skriv(adress, demo.url)
        skriv(app.textFields.element(boundBy: 1), demo.user)
        skriv(app.secureTextFields.firstMatch, demo.password)
        // Liten skärm och stor text: knappen kan ligga under tangentbordet
        let knapp = app.buttons[demo.t("Logga in", "Sign in")]
        for _ in 0..<3 where !knapp.isHittable { app.swipeUp(); vila(0.8) }
        tryck(knapp)
        stangFragor(app, sekunder: 12)
    }
}
