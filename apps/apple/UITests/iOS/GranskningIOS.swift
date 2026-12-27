import XCTest

/// Granskning av appen (inte till App Store): startsidan, titelsidan, biblioteket med menyn, serien med säsongerna,
/// Min lista, sökningen, spelaren med panelerna, musiken och Om BraXhn TV – i olika storlekar, ljust läge och stor
/// text (.github/workflows/ios-granskning.yml väljer enhet och läge). Varje del börjar från startsidan och fortsätter
/// även om en tidigare del misslyckats, så att så många bilder som möjligt kommer med.
final class GranskningIOS: XCTestCase {
    private let demo = Demo()
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = true
        if liggande { XCUIDevice.shared.orientation = .landscapeLeft }
    }

    private var liggande: Bool { demo.env["DEMO_LANDSCAPE"] == "1" }

    func testGranska() throws {
        // Bara i granskningsflödet, inte bland App Store-bilderna (apple-screenshots.yml kör alla UI-test)
        try XCTSkipUnless(demo.env["GRANSKNING"] == "1", "Körs bara av ios-granskning.yml")
        app = demo.app()
        app.launch()
        loggaIn()

        // Startsidan: hjälten och hyllorna
        XCTAssertTrue(app.buttons.starting([demo.t("Mer info", "More info")]).wait(60), "Startsidan visade ingen hjälte")
        stangFragor(sekunder: 2)
        bilderKlara()
        demo.shot("g01-start", in: self)
        app.swipeUp()
        bilderKlara()
        demo.shot("g02-start-hyllor", in: self)
        app.swipeUp()
        bilderKlara()
        demo.shot("g03-start-slut", in: self)

        titelsidan()
        biblioteket()
        serien()
        minLista()
        sok()
        spelaren()
        musiken()
        om()
    }

    // MARK: - Delarna

    /// Titelsidan via hjältens Mer info: överst, rullad förbi bakgrundsbilden (navigeringsraden) och längst ned
    private func titelsidan() {
        tillStart()
        // Hjälten är en karusell: sidorna bredvid finns också, utanför skärmen. Tryck på den som syns
        let mer = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", demo.t("Mer info", "More info")))
        guard mer.firstMatch.wait(20) else { return XCTFail("Hjälten visade ingen Mer info") }
        if let syns = mer.allElementsBoundByIndex.first(where: { $0.isHittable }) { tryck(syns) } else { tryck(mer.firstMatch) }
        let spela = app.buttons.starting([demo.t("Spela", "Play"), demo.t("Fortsätt från", "Resume from")])
        guard spela.wait() else { return XCTFail("Titelsidan visade ingen Spela-knapp") }
        bilderKlara()
        demo.shot("g04-titel", in: self)
        // Rulla så att Spela hamnar högst upp, under navigeringsraden (där knapparna kunde hamna ovanpå)
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
        start.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)))
        bilderKlara(1)
        demo.shot("g05-titel-rullad", in: self)
        app.swipeUp()
        app.swipeUp()
        bilderKlara(1)
        demo.shot("g06-titel-slut", in: self)
    }

    /// Biblioteket via fliken Filmer, och menyn Sortera och filtrera
    private func biblioteket() {
        tillStart()
        let filmer = app.buttons.starting([demo.t("Filmer", "Movies")])
        guard synlig(filmer) else { return XCTFail("Fliken Filmer syns inte på startsidan") }
        tryck(filmer)
        XCTAssertTrue(app.buttons.starting(["Sintel"]).wait(), "Biblioteket visade inga filmer")
        bilderKlara()
        demo.shot("g07-bibliotek", in: self)
        let meny = app.buttons[demo.t("Sortera och filtrera", "Sort and filter")]
        guard meny.wait(10) else { return XCTFail("Knappen Sortera och filtrera syns inte") }
        tryck(meny)
        let sortera = app.buttons[demo.t("Senast tillagda", "Recently added")]
        XCTAssertTrue(sortera.wait(5), "Menyn Sortera och filtrera öppnades inte")
        bilderKlara(0.8)
        demo.shot("g08-bibliotek-meny", in: self)
        stangMeny()
    }

    /// Serien: titelsidan med avsnitten, säsongsväljaren och säsong 2
    private func serien() {
        tillStart()
        let serier = app.buttons.starting([demo.t("Serier", "TV Shows")])
        guard synlig(serier) else { return XCTFail("Fliken Serier syns inte på startsidan (demoservern utan --serier?)") }
        tryck(serier)
        let serie = app.buttons.starting([demo.t("Öppna filmer", "Open Movies")])
        guard serie.wait() else { return XCTFail("Seriebiblioteket visade ingen serie") }
        tryck(serie)
        let valjare = app.buttons.starting([demo.t("Säsong 1", "Season 1")])
        guard valjare.wait() else { return XCTFail("Serien visade ingen säsongsväljare") }
        bilderKlara()
        demo.shot("g09-serie", in: self)
        guard synlig(valjare) else { return XCTFail("Säsongsväljaren går inte att nå") }
        bilderKlara(0.5)
        demo.shot("g10-serie-avsnitt", in: self)
        let s2 = app.buttons[demo.t("Säsong 2", "Season 2")]
        // Väljaren kan ligga under flikraden (liten skärm, liggande): rulla en bit och försök igen
        for _ in 0..<3 {
            if underFlikraden(valjare) { lyft() }
            if valjare.exists { tryck(valjare) }
            if s2.wait(3) { break }
            lyft()
        }
        guard s2.exists else { return XCTFail("Säsongsväljaren visade inte säsong 2") }
        bilderKlara(0.8)
        demo.shot("g11-serie-sasonger", in: self)
        tryck(s2)
        XCTAssertTrue(app.buttons.starting([demo.t("Säsong 2", "Season 2")]).wait(5), "Säsong 2 valdes inte")
        bilderKlara()
        demo.shot("g12-serie-sasong2", in: self)
    }

    private func minLista() {
        tillStart()
        let lista = app.buttons.starting([demo.t("Min lista", "My List")])
        guard synlig(lista) else { return XCTFail("Min lista syns inte på startsidan") }
        tryck(lista)
        XCTAssertTrue(app.navigationBars[demo.t("Min lista", "My List")].wait(10), "Min lista öppnades inte")
        bilderKlara()
        demo.shot("g13-min-lista", in: self)
    }

    /// Sök: träffar för "el"
    private func sok() {
        flik(demo.t("Sök", "Search"))
        let falt = app.searchFields.firstMatch
        guard falt.wait(10) else { return XCTFail("Sökfältet syns inte") }
        tryck(falt)
        falt.typeText("el")
        XCTAssertTrue(app.buttons.starting(["Elephants Dream"]).wait(15), "Sökningen gav inga träffar")
        bilderKlara()
        demo.shot("g14-sok", in: self)
        // Tangentbordet bort (Avbryt) så att nästa del börjar rent
        let avbryt = app.buttons[demo.t("Avbryt", "Cancel")]
        if avbryt.exists { tryck(avbryt) }
    }

    /// Spelaren: Fortsätt titta (Elephants Dream), reglagen, panelen Ljud och undertexter och informationen
    private func spelaren() {
        tillStart()
        let fortsatt = app.buttons.starting(["Elephants Dream"])
        guard synlig(fortsatt) else { return XCTFail("Fortsätt titta syns inte") }
        // Bara Fortsätt från: minispelarens knapp heter också Spela
        let knapp = app.buttons.starting([demo.t("Fortsätt från", "Resume from")])
        // Kortet kan ligga under flikraden (liten skärm): rulla en bit och försök igen
        for _ in 0..<3 {
            if underFlikraden(fortsatt) { lyft() }
            if fortsatt.exists { tryck(fortsatt) }
            if knapp.wait(8) { break }
            lyft()
        }
        guard knapp.wait(5) else { return XCTFail("Ingen Fortsätt-knapp") }
        tryck(knapp)
        // iPhone vrids till liggande av appen; iPad står som den står
        let stang = app.buttons[demo.t("Stäng", "Close")].firstMatch
        let paus = app.buttons[demo.t("Pausa", "Pause")].firstMatch
        let ljud = app.buttons[demo.t("Ljud och undertexter", "Audio and subtitles")].firstMatch
        guard stang.wait(30) else { return XCTFail("Spelaren öppnades inte") }
        // Reglagen tonar bort efter en stund: fram med ett tryck på bilden, och pausa så att de står kvar
        if paus.wait(20) {
            fram(paus)
            tryck(paus)
        } else {
            XCTFail("Spelaren startade inte (ingen Pausa)")
        }
        fram(ljud)
        bilderKlara(1)
        demo.shot("g15-spelare", in: self)
        kontrolleraSpelaren(stang: stang, ljud: ljud)
        if !liggande && UIDevice.current.userInterfaceIdiom == .phone {
            // Stående (iPhone med Dynamic Island): appen vrider spelaren till liggande, men den ska fungera stående
            XCUIDevice.shared.orientation = .portrait
            vila(1.5)
            fram(ljud)
            bilderKlara(0.8)
            demo.shot("g15b-spelare-staende", in: self)
            kontrolleraSpelaren(stang: stang, ljud: ljud)
            XCUIDevice.shared.orientation = .landscapeLeft
            vila(1.5)
        }

        fram(ljud)
        if ljud.exists {
            tryck(ljud)
            XCTAssertTrue(app.buttons[demo.t("Inga", "None")].firstMatch.wait(5), "Panelen Ljud och undertexter öppnades inte")
            bilderKlara(0.8)
            demo.shot("g16-spelare-ljud", in: self)
            stangPanel()
        } else {
            XCTFail("Knappen Ljud och undertexter syns inte")
        }

        let info = app.buttons[demo.t("Information", "Information")].firstMatch
        fram(info)
        if info.exists {
            tryck(info)
            bilderKlara(1)
            demo.shot("g17-spelare-info", in: self)
            stangPanel()
        } else {
            XCTFail("Knappen Information syns inte")
        }

        fram(stang)
        if stang.exists { tryck(stang) }
        if liggande { XCUIDevice.shared.orientation = .landscapeLeft } else { XCUIDevice.shared.orientation = .portrait }
        XCTAssertTrue(stang.waitForNonExistence(timeout: 10), "Spelaren stängdes inte")
    }

    /// Musiken: översikten och ett album
    private func musiken() {
        flik(demo.t("Musik", "Music"))
        let album = app.buttons.starting(["Elephants Dream"])
        guard album.wait(30) else { return XCTFail("Musiken visade inga album") }
        bilderKlara()
        demo.shot("g18-musik", in: self)
        // Albumkortet som syns (artisten och låtar kan också heta Elephants Dream)
        let alla = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Elephants Dream")).allElementsBoundByIndex
        tryck(alla.first(where: { $0.isHittable }) ?? album)
        XCTAssertTrue(app.buttons.starting([demo.t("Spela", "Play")]).wait(), "Albumet öppnades inte")
        bilderKlara()
        demo.shot("g19-album", in: self)
    }

    /// Inställningar och Om BraXhn TV
    private func om() {
        flik(demo.t("Inställningar", "Settings"))
        let rad = app.buttons[demo.t("Om BraXhn TV", "About BraXhn TV")]
        let cell = app.cells.containing(.staticText, identifier: demo.t("Om BraXhn TV", "About BraXhn TV")).firstMatch
        XCTAssertTrue(app.navigationBars[demo.t("Inställningar", "Settings")].wait(10), "Inställningarna öppnades inte")
        bilderKlara(0.5)
        demo.shot("g20-installningar", in: self)
        let mal = rad.exists ? rad : cell
        guard synlig(mal) else { return XCTFail("Raden Om BraXhn TV syns inte") }
        tryck(mal)
        XCTAssertTrue(app.navigationBars[demo.t("Om BraXhn TV", "About BraXhn TV")].wait(10) || app.staticTexts[demo.t("Fri mediaserver utan prenumeration.", "A free media server without a subscription.")].wait(3), "Om BraXhn TV öppnades inte")
        bilderKlara(0.5)
        demo.shot("g21-om", in: self)
    }

    // MARK: - Hjälp

    /// Tillbaka till startsidans topp: fliken Hem, och ett tryck till på fliken tar fram första sidan
    private func tillStart() {
        flik(demo.t("Hem", "Home"))
        let tillbaka = app.navigationBars.buttons.element(boundBy: 0)
        for _ in 0..<4 where app.navigationBars.count > 0 && tillbaka.exists && tillbaka.isHittable && !app.buttons.starting([demo.t("Mer info", "More info")]).isHittable {
            tryck(tillbaka)
            _ = app.buttons.starting([demo.t("Mer info", "More info")]).wait(2)
        }
        _ = app.buttons.starting([demo.t("Mer info", "More info")]).wait(10)
    }

    /// Väntar tills bilderna laddats och animationerna stannat: inga laddningssnurror, sedan en kort stund
    private func bilderKlara(_ efter: Double = 1.5) {
        let snurra = app.activityIndicators.firstMatch
        if snurra.exists { _ = snurra.waitForNonExistence(timeout: 10) }
        vila(efter)
    }

    /// Spelarens reglage fram om de tonat bort (ett tryck på bilden visar dem)
    private func fram(_ e: XCUIElement) {
        if e.exists && e.isHittable { return }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        _ = e.wait(3)
    }

    /// Stänger en panel i spelaren: knappen Stäng i panelen, annars ett tryck utanför
    private func stangPanel() {
        let knappar = app.buttons.matching(NSPredicate(format: "label == %@", demo.t("Stäng", "Close")))
        if knappar.count > 1, let k = knappar.allElementsBoundByIndex.last(where: { $0.isHittable }) { tryck(k) }
        else { app.coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.5)).tap() }
        vila(0.8)
    }

    /// Spelarens reglage: inget överlappar, allt innanför säkra marginaler, titeln en gång, inga tekniska ord och
    /// inget systemreglage (volym, AirPlay-meny) ovanpå
    private func kontrolleraSpelaren(stang: XCUIElement, ljud: XCUIElement) {
        let skarm = app.windows.firstMatch.frame
        let knappar = app.buttons.allElementsBoundByIndex.filter { $0.exists && $0.isHittable && !$0.frame.isEmpty && $0.frame.width < skarm.width * 0.5 }
        let marg: CGFloat = 12
        for k in knappar {
            let f = k.frame
            XCTAssertTrue(f.minX >= marg - 1 && f.maxX <= skarm.maxX - marg + 1 && f.minY >= marg - 1 && f.maxY <= skarm.maxY - 8,
                          "Knappen \(k.label) ligger utanför säkra marginaler: \(f)")
        }
        for (i, a) in knappar.enumerated() {
            for b in knappar[(i + 1)...] where a.frame.intersection(b.frame).width > 4 && a.frame.intersection(b.frame).height > 4 {
                XCTFail("Knapparna \(a.label) och \(b.label) överlappar")
            }
        }
        // Dynamic Island / statusraden: Stäng ska ligga under den när spelaren står
        if skarm.height > skarm.width { XCTAssertGreaterThanOrEqual(stang.frame.minY, 50, "Stäng ligger under Dynamic Island") }
        // Bara text som syns (startsidan under spelaren finns kvar i träffträdet)
        let texter = app.staticTexts.allElementsBoundByIndex.filter { $0.isHittable }.map(\.label)
        for ord in ["Remux", "Direkt", "Omkodning", "utanför hemmet", "Direct", "Transcod", "away from home"] {
            XCTAssertFalse(texter.contains { $0.localizedCaseInsensitiveContains(ord) }, "Tekniskt ord på bilden: \(ord)")
        }
        XCTAssertLessThanOrEqual(texter.filter { $0.contains("Elephants Dream") }.count, 1, "Titeln står mer än en gång")
        let volym = app.sliders.matching(NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "Volym", "Volume")).firstMatch
        XCTAssertFalse(volym.exists && volym.isHittable && volym.frame.width > 20, "Systemets volymreglage syns")
    }

    /// Elementet ligger (delvis) under flikraden eller nedanför skärmen
    private func underFlikraden(_ e: XCUIElement) -> Bool {
        guard e.exists else { return false }
        let bar = app.tabBars.firstMatch
        let botten = bar.exists ? bar.frame.minY : app.windows.firstMatch.frame.maxY
        return e.frame.maxY > botten - 4
    }

    /// Rullar sidan en bit uppåt (det som låg under flikraden hamnar mitt på skärmen)
    private func lyft() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)))
        vila(0.8)
    }

    /// Stänger en öppen meny (Menu) med ett tryck utanför den
    private func stangMeny() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.95)).tap()
        vila(0.8)
    }

    /// Rullar tills elementet syns (först nedåt, sedan uppåt)
    private func synlig(_ e: XCUIElement) -> Bool {
        if e.wait(8) && e.isHittable { return true }
        for _ in 0..<5 { app.swipeUp(); if e.wait(0.8) && e.isHittable { return true } }
        for _ in 0..<10 { app.swipeDown(); if e.wait(0.8) && e.isHittable { return true } }
        return e.exists
    }

    private func tryck(_ e: XCUIElement) {
        // Alltid med koordinat: XCTest försöker annars "rulla fram" elementet och avbryter testet när det inte går
        // (flikraden, knappar i navigeringsraden, reglage som tonar in)
        guard e.exists else { return XCTFail("Kan inte trycka på \(e)") }
        let f = e.frame
        guard f.minX.isFinite, f.minY.isFinite, !f.isEmpty else { return XCTFail("Kan inte trycka på \(e)") }
        e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// Byter flik: flikraden (nederst på iPhone, överst på iPad) eller under Mer när flikarna inte ryms
    private func flik(_ namn: String) {
        let iRaden = app.tabBars.buttons[namn]
        // Ett tryck till på fliken går tillbaka till flikens första sida
        if iRaden.wait(5) { tryck(iRaden); vila(0.5); tryck(iRaden); return }
        let knapp = app.buttons.matching(NSPredicate(format: "label == %@", namn)).firstMatch
        if knapp.exists && knapp.isHittable { tryck(knapp); return }
        // iPhone: Live-TV, Nedladdat och Inställningar ligger under appens egen flik Mer
        // iPad: flikraden överst är inte alltid en tabBar för XCTest
        let merRaden = app.tabBars.buttons[demo.t("Mer", "More")]
        let mer = merRaden.exists ? merRaden : app.buttons.matching(NSPredicate(format: "label == %@", demo.t("Mer", "More"))).firstMatch
        if mer.exists {
            tryck(mer); vila(0.5); tryck(mer)
            let rad = app.buttons.matching(NSPredicate(format: "label == %@", namn)).firstMatch
            let cell = app.cells.staticTexts[namn]
            if rad.wait(5) { tryck(rad); return }
            if cell.exists { tryck(cell); return }
        }
        XCTFail("Fliken \(namn) syns inte")
    }

    private func stangFragor(sekunder: Int = 0) {
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for i in 0...sekunder {
            for q in [app.buttons, sb.buttons] {
                let inteNu = q.starting(["Not Now", "Inte nu"])
                if inteNu.exists { tryck(inteNu); vila(1); return }
            }
            if i < sekunder { vila(1) }
        }
    }

    private func skriv(_ falt: XCUIElement, _ text: String) {
        for _ in 0..<4 {
            tryck(falt)
            if (falt.value(forKey: "hasKeyboardFocus") as? Bool) == true { break }
            vila(0.5)
        }
        falt.typeText(text)
    }

    private func loggaIn() {
        let adress = app.textFields.element(boundBy: 0)
        guard adress.wait(30) else { return }
        if app.tabBars.firstMatch.exists { return }
        XCTAssertFalse(demo.user.isEmpty, "Inget demokonto (TEST_RUNNER_DEMO_USER)")
        // Som en användare med tangentbordet: Nästa flyttar till nästa fält och Gå loggar in (fälten kan ligga under
        // tangentbordet på liten skärm och med stor text, så de trycks inte på)
        skriv(adress, demo.url + "\n")
        app.typeText(demo.user + "\n")
        app.typeText(demo.password)
        demo.shot("g00-inloggning", in: self)
        app.typeText("\n")
        if !app.tabBars.firstMatch.wait(20) {
            // Reserv: knappen Logga in
            let knapp = app.buttons[demo.t("Logga in", "Sign in")]
            if knapp.exists { tryck(knapp) }
        }
        XCTAssertTrue(app.tabBars.firstMatch.wait(30) || app.buttons.starting([demo.t("Mer info", "More info")]).wait(10), "Inloggningen gick inte igenom")
        stangFragor(sekunder: 4)
    }
}
