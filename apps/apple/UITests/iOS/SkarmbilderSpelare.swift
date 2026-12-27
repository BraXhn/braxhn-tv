import XCTest

/// Skärmbilder av spelaren på iPhone/iPad för att granska reglagen (inte till App Store): liggande med reglagen synliga,
/// panelen Ljud och undertexter, informationen och stående läge. Sparas i <SHOT_DIR>/spelare/, som metadata.mjs inte
/// läser (bara bilderna direkt i mappen laddas upp).
final class SkarmbilderSpelare: XCTestCase {
    private let demo = Demo()

    override func setUp() {
        continueAfterFailure = true
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
    }

    func testSpelaren() throws {
        let app = demo.app()
        app.launch()
        loggaIn(app)

        // Fortsätt titta: Elephants Dream mitt i filmen
        let fortsatt = app.buttons.starting(["Elephants Dream"])
        guard fortsatt.wait(60) else { XCTFail("Fortsätt titta syns inte"); return }
        tryck(fortsatt)
        // Bara Fortsätt från: minispelarens knapp heter också Spela (musiken från skärmbildstestet ligger kvar)
        let knapp = app.buttons.starting([demo.t("Fortsätt från", "Resume from")])
        guard knapp.wait() else { XCTFail("Ingen Fortsätt-knapp"); return }
        tryck(knapp)
        // iPhone vrids till liggande av appen; iPad vrids här
        XCUIDevice.shared.orientation = .landscapeLeft
        vila(8)

        // Reglagen: fram med ett tryck om de tonat bort, och pausa så att de står kvar
        let ljud = app.buttons[demo.t("Ljud och undertexter", "Audio and subtitles")]
        if !ljud.exists { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); vila(1) }
        let paus = app.buttons[demo.t("Pausa", "Pause")].firstMatch
        // Med koordinat: knappen tonar in, och XCTest kan inte "rulla fram" den. Ram utan mått (reglagen har just
        // tonat bort, iPad) kraschade testet: visa reglagen igen först
        if paus.wait(5) {
            if !synligRam(paus) { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); vila(1) }
            if synligRam(paus) { paus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
        }
        vila(1.5)
        shot("01-reglage")

        // Ljud och undertexter
        if ljud.wait(5) && synligRam(ljud) {
            ljud.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            vila(1.5)
            shot("02-ljud-undertext")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5)).tap()
            vila(1)
        } else {
            XCTFail("Knappen Ljud och undertexter syns inte")
        }

        // Informationen
        let info = app.buttons[demo.t("Information", "Information")]
        if info.wait(5) && synligRam(info) {
            info.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            vila(1.5)
            shot("03-information")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5)).tap()
            vila(1)
        }

        // Stående
        XCUIDevice.shared.orientation = .portrait
        vila(2)
        if !ljud.exists { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)).tap(); vila(1) }
        shot("04-staende")
    }

    /// Sparar bilden som <SHOT_DIR>/spelare/<namn>.png och som bilaga i testresultatet
    private func shot(_ name: String) {
        let s = XCUIScreen.main.screenshot()
        let a = XCTAttachment(screenshot: s)
        a.name = "spelare-" + name
        a.lifetime = .keepAlways
        add(a)
        if let dir = demo.env["SHOT_DIR"], !dir.isEmpty {
            let d = URL(fileURLWithPath: dir).appendingPathComponent("spelare")
            try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
            try? s.pngRepresentation.write(to: d.appendingPathComponent(name + ".png"))
        }
        print("Skärmbild: spelare/\(name)")
    }

    /// Elementet har en ram med mått på skärmen (annars kraschar ett tryck med koordinat)
    private func synligRam(_ e: XCUIElement) -> Bool {
        let f = e.frame
        return e.exists && f.minX.isFinite && f.minY.isFinite && !f.isEmpty
    }

    private func tryck(_ e: XCUIElement) {
        if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    }

    /// Inloggningen om testet körs ensamt (annars har skärmbildstestet redan loggat in)
    private func loggaIn(_ app: XCUIApplication) {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(15), !app.tabBars.firstMatch.exists else { return }
        for (falt, text) in [(adress, demo.url), (app.textFields.element(boundBy: 1), demo.user)] {
            falt.tap(); vila(1); falt.typeText(text)
        }
        let pw = app.secureTextFields.firstMatch
        pw.tap(); vila(1); pw.typeText(demo.password)
        app.buttons[demo.t("Logga in", "Sign in")].tap()
        vila(8)
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for q in [app.buttons, sb.buttons] {
            let inteNu = q.starting(["Not Now", "Inte nu"])
            if inteNu.exists { inteNu.tap(); vila(1) }
        }
    }
}
