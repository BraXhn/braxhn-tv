import XCTest

/// Granskning av Apple TV-appen (inte till App Store): startsidan med hjälten, hyllorna, titelsidan med ikonknapparna
/// och rullad, serien med säsongerna, spelaren, musiken och inställningarna – med fjärrkontrollen (XCUIRemote), som en
/// användare. Körs av .github/workflows/ios-granskning.yml mot demoservern med --serier.
final class GranskningTV: XCTestCase {
    private let demo = Demo()
    private let remote = XCUIRemote.shared
    private var app: XCUIApplication!
    private let filmer = ["Elephants Dream", "Tears of Steel", "Sintel", "Big Buck Bunny", "Caminandes"]

    override func setUp() {
        continueAfterFailure = true
    }

    func testGranska() throws {
        // Bara i granskningsflödet, inte bland App Store-bilderna (apple-screenshots.yml kör alla UI-test)
        try XCTSkipUnless(demo.env["GRANSKNING"] == "1", "Körs bara av ios-granskning.yml")
        app = demo.app()
        app.launch()
        loggaIn()

        // Startsidan: hjälten överst (Spela har fokus) och hyllorna
        XCTAssertTrue(app.buttons.starting([demo.t("Mer info", "More info")]).wait(60), "Startsidan visade ingen hjälte")
        vila(3)
        demo.shot("t01-start", in: self)
        XCTAssertTrue(fokusera({ fokus(filmer) }, med: .down, max: 6), "Inget filmkort fick fokus")
        vila(2)
        demo.shot("t02-start-hyllor", in: self)

        titelsidan()
        serien()
        spelaren()
        musiken()
        installningar()
    }

    // MARK: - Delarna

    /// Titelsidan för kortet som har fokus (Fortsätt titta: Elephants Dream), ikonknapparna och längre ned
    private func titelsidan() {
        remote.press(.select)
        let spela = app.buttons.starting([demo.t("Spela", "Play"), demo.t("Fortsätt från", "Resume from")])
        guard spela.wait() else { return XCTFail("Titelsidan visade ingen Spela-knapp") }
        vila(3)
        demo.shot("t03-titel", in: self)
        // Ned till ikonknapparna (Markera som sedd …): texten ska synas hel, med och utan fokus
        let ikon = [demo.t("Markera", "Mark"), demo.t("Min lista", "My List")]
        if fokusera({ fokus(ikon) }, med: .down, max: 3) {
            vila(1.5)
            demo.shot("t04-titel-knappar", in: self)
        } else {
            XCTFail("Ikonknapparna fick inte fokus")
        }
        _ = fokusera({ fokus(["Sintel", "Big Buck Bunny", "Tears of Steel", "Caminandes"]) }, med: .down, max: 4)
        vila(2)
        demo.shot("t05-titel-rullad", in: self)
        tillbakaTillStart()
    }

    /// Serien: biblioteket Serier via startsidans flikar, seriens sida och säsong 2
    private func serien() {
        let flikar = [demo.t("Filmer", "Movies"), demo.t("Serier", "TV Shows"), demo.t("Min lista", "My List")]
        // Flikarna ligger under hjälten (tillbakaTillStart lämnar fokus på hjältens Spela)
        guard fokusera({ fokus(flikar) }, med: .down, max: 3) else { return XCTFail("Startsidans flikar fick inte fokus") }
        guard fokusera({ fokus([demo.t("Serier", "TV Shows")]) }, med: .right, max: 3) else {
            return XCTFail("Fliken Serier fick inte fokus (demoservern utan --serier?)")
        }
        remote.press(.select)
        let serie = demo.t("Öppna filmer", "Open Movies")
        guard app.buttons.starting([serie]).wait() else { return XCTFail("Seriebiblioteket visade ingen serie") }
        _ = fokusera({ fokus([serie]) }, med: .down, max: 3)
        remote.press(.select)
        let s2 = demo.t("Säsong 2", "Season 2")
        guard app.buttons.starting([s2]).wait() else { return XCTFail("Serien visade ingen säsong 2") }
        vila(3)
        demo.shot("t06-serie", in: self)
        // Ned till säsongsknapparna, sedan höger till säsong 2
        let sasonger = [demo.t("Säsong", "Season")]
        _ = fokusera({ fokus(sasonger) }, med: .down, max: 5)
        if fokusera({ fokus([s2]) }, med: .right, max: 2) {
            remote.press(.select)
            vila(1)
            remote.press(.down)
            vila(2)
            demo.shot("t07-serie-sasong2", in: self)
        } else {
            XCTFail("Säsong 2 fick inte fokus")
        }
        tillbakaTillStart()
    }

    /// Spelaren: Fortsätt titta, paus visar tidslinjen
    private func spelaren() {
        guard fokusera({ fokus(["Elephants Dream"]) }, med: .down, max: 6) else { return XCTFail("Fortsätt titta fick inte fokus") }
        remote.press(.select)
        let fortsatt = app.buttons.starting([demo.t("Fortsätt från", "Resume from")])
        guard fortsatt.wait() else { return XCTFail("Ingen Fortsätt-knapp") }
        _ = fokusera({ fortsatt.hasFocus }, med: .down, max: 3)
        remote.press(.select)
        vila(10)
        remote.press(.playPause)
        vila(2)
        demo.shot("t08-spelare", in: self)
        remote.press(.menu)
        vila(2)
        tillbakaTillStart()
    }

    private func musiken() {
        guard flik(demo.t("Musik", "Music")) else { return }
        XCTAssertTrue(app.buttons.starting(["Elephants Dream", "Tears of Steel"]).wait(30), "Musiken visade inga album")
        vila(4)
        demo.shot("t09-musik", in: self)
    }

    private func installningar() {
        guard flik(demo.t("Inställningar", "Settings")) else { return }
        vila(2)
        demo.shot("t10-installningar", in: self)
        if fokusera({ fokus([demo.t("Om BraXhn TV", "About BraXhn TV")]) }, med: .down, max: 40) {
            remote.press(.select)
            XCTAssertTrue(app.staticTexts[demo.t("Fri mediaserver utan prenumeration.", "A free media server without a subscription.")].wait(10), "Om BraXhn TV öppnades inte")
            vila(1)
            demo.shot("t11-om", in: self)
        } else {
            XCTFail("Raden Om BraXhn TV fick inte fokus")
        }
    }

    // MARK: - Hjälp

    /// Något element vars etikett börjar med någon av texterna har fokus
    private func fokus(_ texts: [String]) -> Bool {
        app.buttons.matching(Demo.borjar(texts, fokus: true)).count > 0 || app.cells.matching(Demo.borjar(texts, fokus: true)).count > 0
    }

    /// Menu tills startsidans hjälte syns igen
    private func tillbakaTillStart() {
        let mer = app.buttons.starting([demo.t("Mer info", "More info")])
        for _ in 0..<4 {
            if mer.exists && mer.isHittable { break }
            remote.press(.menu)
            _ = mer.wait(2)
        }
        _ = fokusera({ app.buttons.matching(Demo.borjar([demo.t("Spela", "Play"), demo.t("Fortsätt", "Resume")], fokus: true)).count > 0 }, med: .up, max: 8)
    }

    /// Flikraden överst: upp tills raden har fokus, höger/vänster till fliken och ned in på sidan
    @discardableResult private func flik(_ namn: String) -> Bool {
        let fliken = app.tabBars.buttons[namn]
        for _ in 0..<4 where !app.tabBars.firstMatch.exists { remote.press(.menu); vila(1) }
        _ = fokusera({ app.tabBars.buttons.matching(NSPredicate(format: "hasFocus == true")).count > 0 }, med: .up, max: 10)
        guard fliken.wait(5) else { XCTFail("Fliken \(namn) syns inte"); return false }
        if fokusera({ fliken.hasFocus }, med: .right, max: 8) || fokusera({ fliken.hasFocus }, med: .left, max: 8) {
            vila(1)
            remote.press(.down)
            vila(1)
            return true
        }
        XCTFail("Fliken \(namn) fick inte fokus")
        return false
    }

    /// Trycker åt ett håll tills villkoret gäller (fokus på rätt element); false om det aldrig hände
    private func fokusera(_ klar: () -> Bool, med knapp: XCUIRemote.Button, max: Int) -> Bool {
        for _ in 0...max {
            if klar() { return true }
            remote.press(knapp)
            vila(0.7)
        }
        return klar()
    }

    /// Skriver i ett textfält: fokus, välj (tangentbordet öppnas), skriv, Menu tillbaka
    private func skriv(_ falt: XCUIElement, _ text: String) {
        _ = fokusera({ falt.hasFocus }, med: .down, max: 6)
        remote.press(.select)
        vila(1.5)
        app.typeText(text)
        vila(0.5)
        remote.press(.menu)
        vila(1.5)
    }

    private func loggaIn() {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return }
        if app.tabBars.firstMatch.exists { return }
        XCTAssertFalse(demo.user.isEmpty, "Inget demokonto (TEST_RUNNER_DEMO_USER)")
        skriv(adress, demo.url)
        skriv(app.textFields.element(boundBy: 1), demo.user)
        skriv(app.secureTextFields.firstMatch, demo.password)
        let knapp = app.buttons[demo.t("Logga in", "Sign in")]
        if fokusera({ knapp.hasFocus }, med: .down, max: 4) {
            remote.press(.select)
        } else {
            demo.shot("t00-fel-inloggning", in: self)
            XCTFail("Knappen Logga in fick inte fokus")
        }
    }
}
