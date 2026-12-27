import XCTest

/// Det gemensamma för skärmbilderna till App Store (.github/workflows/apple-screenshots.yml).
/// Servern, kontot och språket kommer från flödet via miljön (xcodebuild skickar TEST_RUNNER_<namn> som <namn>):
/// DEMO_URL, DEMO_USER, DEMO_PASSWORD, DEMO_LANG (sv/en) och SHOT_DIR (mappen bilderna sparas i).
/// Appen får inget särskilt läge: testet loggar in via den vanliga inloggningsskärmen som en användare.
struct Demo {
    let env = ProcessInfo.processInfo.environment
    var url: String { env["DEMO_URL"] ?? "http://127.0.0.1:8420" }
    var user: String { env["DEMO_USER"].flatMap { $0.isEmpty ? nil : $0 } ?? "familjen" }
    var password: String { env["DEMO_PASSWORD"] ?? "" }
    var lang: String { env["DEMO_LANG"] ?? "sv" }
    var sv: Bool { lang == "sv" }

    /// Appen på rätt språk (samma som simulatorns språkinställning)
    func app() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(\(lang))", "-AppleLocale", sv ? "sv_SE" : "en_US"]
        return app
    }

    /// Texten på appens språk (Localizable.strings: svenska är källan, engelska översättningen)
    func t(_ svensk: String, _ engelsk: String) -> String { sv ? svensk : engelsk }

    /// Sparar skärmbilden som <SHOT_DIR>/<namn>.png och som bilaga i testresultatet
    func shot(_ name: String, in test: XCTestCase) {
        let s = XCUIScreen.main.screenshot()
        let a = XCTAttachment(screenshot: s)
        a.name = name
        a.lifetime = .keepAlways
        test.add(a)
        if let dir = env["SHOT_DIR"], !dir.isEmpty {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? s.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
        }
        print("Skärmbild: \(name)")
    }
}

extension Demo {
    /// Etiketten börjar med någon av texterna (och, med fokus, elementet har fokus – Apple TV)
    static func borjar(_ texts: [String], fokus: Bool = false) -> NSPredicate {
        let p = NSCompoundPredicate(orPredicateWithSubpredicates: texts.map { NSPredicate(format: "label BEGINSWITH %@", $0) })
        return fokus ? NSCompoundPredicate(andPredicateWithSubpredicates: [p, NSPredicate(format: "hasFocus == true")]) : p
    }
}

extension XCUIElementQuery {
    /// Första elementet vars etikett börjar med någon av texterna
    func starting(_ texts: [String]) -> XCUIElement { matching(Demo.borjar(texts)).firstMatch }
}

extension XCUIElement {
    /// Väntar tills elementet finns (true) eller tiden gått ut (false)
    @discardableResult func wait(_ s: TimeInterval = 20) -> Bool { waitForExistence(timeout: s) }
}

/// Väntar en stund så att bilder hunnit laddas och animationer stannat
func vila(_ s: Double) { Thread.sleep(forTimeInterval: s) }
