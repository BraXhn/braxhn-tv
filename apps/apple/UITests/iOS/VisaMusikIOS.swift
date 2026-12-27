import XCTest

/// Granskningsbilder av musiken och ljudböckerna (inte App Store): musikens start, albumsidan, Nu spelas (stående och
/// liggande), kön, albumsidan med stor text, ljudbokens sida och bokens spelare. Sparas i <SHOT_DIR>/../../../granskning/
/// <språk>/<enhetstyp>/ (utanför App Store-bilderna; artefakten granskning-musik). Klassen heter så att
/// den körs efter App Store-bilderna (SkarmbilderIOS), och spelaren stängs efteråt så att ingen kö ligger kvar.
final class VisaMusikIOS: XCTestCase {
    private let demo = Demo()

    override func setUp() {
        continueAfterFailure = true
        XCUIDevice.shared.orientation = demo.env["DEMO_LANDSCAPE"] == "1" ? .landscapeLeft : .portrait
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
    }

    func testMusikOchLjudbok() throws {
        let app = demo.app()
        app.launch()
        loggaIn(app)
        XCTAssertTrue(app.tabBars.firstMatch.wait(60) || app.buttons[demo.t("Musik", "Music")].wait(5), "Appen visade inga flikar")

        // Musikens start
        flik(app, demo.t("Musik", "Music"))
        guard let album = synlig(app, ["Elephants Dream"]) else { XCTFail("Musiken visade inga album"); return }
        vila(3)
        bild("m1-musik")

        // Albumsidan före uppspelningen
        album.tap()
        let spela = app.buttons.starting([demo.t("Spela", "Play")])
        XCTAssertTrue(spela.wait(), "Albumsidan visade ingen Spela-knapp")
        vila(3)
        bild("m2-album")

        // Nu spelas (stående och liggande) och kön
        tryck(spela)
        let mini = app.buttons["minispelare"]
        if mini.wait(20) {
            vila(3)
            bild("m3-album-spelas")
            mini.tap()
            vila(4)
            bild("m4-nu-spelas")
            if demo.env["DEMO_LANDSCAPE"] != "1" {
                XCUIDevice.shared.orientation = .landscapeLeft
                vila(3)
                bild("m5-nu-spelas-liggande")
                XCUIDevice.shared.orientation = .portrait
                vila(2)
            }
            let ko = app.buttons["nu-spelas-ko"]
            if ko.wait(5) {
                ko.tap()
                vila(2)
                bild("m6-ko")
                let klar = app.buttons[demo.t("Klar", "Done")]
                if klar.wait(5) { klar.tap() } else { app.swipeDown() }
                vila(1)
            }
            stangSpelaren(app)
        } else {
            XCTFail("Minispelaren syns inte efter Spela")
        }

        // Ljudboken: Lyssna, bokens sida och bokens spelare
        flik(app, demo.t("Lyssna", "Listen"))
        // Bokens titel kommer från filernas album-tagg (Elephants Dream), annars mappens namn
        if let bok = synlig(app, ["Elephants Dream", demo.t("Elefanternas dröm", "Dream of the Elephants")]) {
            vila(2)
            bild("m7-lyssna")
            // Med koordinat: på iPad liggande har kortet ingen giltig träffpunkt för XCTest (kraschade med tap())
            tryck(bok)
            let lyssna = app.buttons["bok-lyssna"]
            if lyssna.wait() {
                vila(3)
                bild("m8-ljudbok")
                tryck(lyssna)
                let tal = app.buttons["minispelare-tal"]
                if tal.wait(20) {
                    vila(2)
                    tal.tap()
                    vila(4)
                    bild("m9-ljudbok-spelas")
                    stangSpelaren(app)
                }
            } else {
                XCTFail("Bokens sida visade ingen Lyssna-knapp")
            }
        } else {
            XCTFail("Lyssna visade ingen ljudbok")
        }
        app.terminate()

        // Albumsidan med mycket stor text (texterna får inte brytas mitt i ord)
        let stor = demo.app()
        stor.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        stor.launch()
        flik(stor, demo.t("Musik", "Music"))
        if let album2 = synlig(stor, ["Elephants Dream"]) {
            album2.tap()
            vila(4)
            bild("m10-album-stor-text")
        }
        stor.terminate()
    }

    // MARK: Hjälp

    /// Sparar bilden i granskningsmappen (bredvid App Store-mapparna) och som bilaga i testresultatet
    private func bild(_ name: String) {
        let s = XCUIScreen.main.screenshot()
        let a = XCTAttachment(screenshot: s)
        a.name = name
        a.lifetime = .keepAlways
        add(a)
        if let dir = demo.env["SHOT_DIR"], !dir.isEmpty {
            let shots = URL(fileURLWithPath: dir)
            // <SHOT_DIR> = <temp>/skarmbilder/<språk>/<enhetstyp> → <temp>/granskning/<språk>/<enhetstyp>
            let out = shots.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("granskning").appendingPathComponent(shots.deletingLastPathComponent().lastPathComponent)
                .appendingPathComponent(shots.lastPathComponent)
            try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
            try? s.pngRepresentation.write(to: out.appendingPathComponent(name + ".png"))
        }
        print("Skärmbild: \(name)")
    }

    /// Nu spelas: menyn → Stäng spelaren (kön tas bort, så att App Store-bilderna inte får en minispelare)
    private func stangSpelaren(_ app: XCUIApplication) {
        let meny = app.buttons["nu-spelas-meny"]
        if meny.wait(5) {
            meny.tap()
            let stang = app.buttons[demo.t("Stäng spelaren", "Close player")]
            if stang.wait(5) { stang.tap(); vila(1); return }
        }
        let ner = app.buttons["nu-spelas-stang"]
        if ner.exists { ner.tap() }
    }

    /// Första knappen som börjar med texten och syns på skärmen (samma album kan finnas längre ner, utanför skärmen)
    private func synlig(_ app: XCUIApplication, _ texts: [String], sekunder: TimeInterval = 30) -> XCUIElement? {
        let q = app.buttons.matching(Demo.borjar(texts))
        let slut = Date().addingTimeInterval(sekunder)
        repeat {
            for i in 0..<q.count {
                let e = q.element(boundBy: i)
                // Mitten av knappen på skärmen (isHittable kan kasta för element utanför skärmen)
                let f = e.frame, skarm = app.frame
                if e.exists, !f.isEmpty, skarm.contains(CGPoint(x: f.midX, y: f.midY)) { return e }
            }
            vila(1)
        } while Date() < slut
        return nil
    }

    private func tryck(_ e: XCUIElement) {
        if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    }

    /// Byter flik: flikraden (iPhone), Mer-listan (iPhone med många flikar) eller knappen överst (iPad)
    private func flik(_ app: XCUIApplication, _ namn: String) {
        let iRaden = app.tabBars.buttons[namn]
        if iRaden.wait(5) { iRaden.tap(); return }
        let mer = app.tabBars.buttons[demo.t("Mer", "More")]
        if mer.exists {
            mer.tap()
            let rad = app.staticTexts[namn]
            if rad.wait(5) { rad.tap(); return }
        }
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
        guard adress.wait(15) else { return } // redan inloggad
        if app.tabBars.firstMatch.exists { return }
        vila(2)
        skriv(adress, demo.url)
        skriv(app.textFields.element(boundBy: 1), demo.user)
        skriv(app.secureTextFields.firstMatch, demo.password)
        app.buttons[demo.t("Logga in", "Sign in")].tap()
        stangFragor(app, sekunder: 12)
    }
}
