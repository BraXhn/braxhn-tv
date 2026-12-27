import XCTest

// Notisen när ett eget feedbackärende har uppdaterats (Shared/SupportNotifyCore.swift): vilka uppdateringar som är nya,
// att varje uppdatering bara ger en notis, nyckeln per server och profil, och notisens rubrik och text.
// Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class SupportNotifyCoreTests: XCTestCase {
    private func news(_ id: Int, _ status: String, _ text: String = "", ts: Int, version: String? = nil, subject: String = "Menyn hoppar") -> SupportNews {
        SupportNews(id: id, status: status, text: text, ts: ts, version: version, subject: subject)
    }

    // MARK: Nya uppdateringar

    func testAllaOlastaArNyaForstaGangen() {
        let n = [news(1, "working", ts: 100), news(2, "fixed", ts: 200)]
        XCTAssertEqual(SupportNotifyCore.fresh(n, shown: .init()).map(\.id), [2, 1], "nyast först")
    }

    func testSammaUppdateringGerBaraEnNotis() {
        let n = [news(1, "working", "Vi tittar på det.", ts: 100)]
        let shown = SupportNotifyCore.remember(n, in: .init())
        XCTAssertEqual(SupportNotifyCore.fresh(n, shown: shown), [])
        // Sparat och läst igen (UserDefaults): fortfarande visad
        let again = SupportNotifyCore.decode(SupportNotifyCore.encode(shown))
        XCTAssertEqual(again, shown)
        XCTAssertEqual(SupportNotifyCore.fresh(n, shown: again), [])
    }

    func testNyUppdateringISammaArende() {
        let shown = SupportNotifyCore.remember([news(1, "working", ts: 100)], in: .init())
        let later = [news(1, "needinfo", "Vilken vy?", ts: 160)]
        XCTAssertEqual(SupportNotifyCore.fresh(later, shown: shown).map(\.ts), [160])
        // En äldre tid (t.ex. klockan på servern) ger ingen notis för något som redan visats
        XCTAssertEqual(SupportNotifyCore.fresh([news(1, "working", ts: 90)], shown: shown), [])
    }

    func testLastaArendenGloms() {
        let shown = SupportNotifyCore.remember([news(1, "working", ts: 100), news(2, "fixed", ts: 120)], in: .init())
        let next = SupportNotifyCore.remember([news(2, "fixed", ts: 120)], in: shown)
        XCTAssertEqual(next.tickets, ["2": 120])
    }

    func testHogstNagraNotiserPaEnGang() {
        let many = (1...10).map { news($0, "working", ts: 100 + $0) }
        let f = SupportNotifyCore.fresh(many, shown: .init())
        XCTAssertEqual(f.count, SupportNotifyCore.maxAtOnce)
        XCTAssertEqual(f.first?.id, 10)
        // Alla räknas som visade, så att resten inte kommer som notiser senare
        XCTAssertEqual(SupportNotifyCore.fresh(many, shown: SupportNotifyCore.remember(many, in: .init())), [])
    }

    func testTrasigtSparatGerTomt() {
        XCTAssertEqual(SupportNotifyCore.decode(nil), .init())
        XCTAssertEqual(SupportNotifyCore.decode(Data("inte json".utf8)), .init())
    }

    func testListanBaraNarNagotArOlast() {
        XCTAssertFalse(SupportNotifyCore.needsList(updates: nil), "äldre server utan updates")
        XCTAssertFalse(SupportNotifyCore.needsList(updates: 0))
        XCTAssertTrue(SupportNotifyCore.needsList(updates: 2))
    }

    func testNyckelnPerServerOchProfil() {
        let a = SupportNotifyCore.storeKey(server: "https://TV.example.org/", profile: 3)
        XCTAssertEqual(a, SupportNotifyCore.storeKey(server: "https://tv.example.org", profile: 3))
        XCTAssertNotEqual(a, SupportNotifyCore.storeKey(server: "https://tv.example.org", profile: 4))
        XCTAssertNotEqual(a, SupportNotifyCore.storeKey(server: "http://192.168.1.2:8420", profile: 3))
    }

    // MARK: Texten

    func testRubriken() {
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "fixed", "Rättat.", ts: 1, version: "1.7.1")), .fixed("1.7.1"))
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "fixed", ts: 1)), .fixed(nil))
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "fixed", ts: 1, version: " ")), .fixed(nil))
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "needinfo", "Vilken vy?", ts: 1)), .needInfo)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "working", "Vi tittar på det.", ts: 1)), .answered)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "approved", "Ja, varje dag.", ts: 1)), .answered)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "working", ts: 1)), .working)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "working", " \n ", ts: 1)), .working, "bara mellanslag är inget svar")
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "approved", ts: 1)), .approved)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "rejected", "Finns redan.", ts: 1)), .rejected)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "reopened", ts: 1)), .reopened)
        XCTAssertEqual(SupportNotifyCore.headline(news(1, "okänd", ts: 1)), .updated)
    }

    func testTextenArSvaretAnnarsRubriken() {
        XCTAssertEqual(SupportNotifyCore.body(news(1, "working", "Vi har\nhittat  felet.", ts: 1)), "Vi har hittat felet.")
        XCTAssertEqual(SupportNotifyCore.body(news(1, "working", ts: 1, subject: "Menyn\nhoppar i Musik")), "Menyn hoppar i Musik")
    }

    func testUtdraget() {
        XCTAssertEqual(SupportNotifyCore.excerpt("kort"), "kort")
        XCTAssertEqual(SupportNotifyCore.excerpt(""), "")
        let long = String(repeating: "ord ", count: 100)
        let e = SupportNotifyCore.excerpt(long)
        XCTAssertLessThanOrEqual(e.count, SupportNotifyCore.maxText)
        XCTAssertTrue(e.hasSuffix("…"))
        XCTAssertFalse(e.contains("  "))
        // Ett enda långt ord kapas mitt i
        let word = String(repeating: "x", count: 300)
        XCTAssertEqual(SupportNotifyCore.excerpt(word, max: 10), "xxxxxxxxx…")
    }

    func testNotisensId() {
        let k = SupportNotifyCore.storeKey(server: "https://tv.example.org", profile: 3)
        XCTAssertNotEqual(SupportNotifyCore.notificationId(storeKey: k, news(1, "working", ts: 1)),
                          SupportNotifyCore.notificationId(storeKey: k, news(1, "working", ts: 2)))
    }
}
