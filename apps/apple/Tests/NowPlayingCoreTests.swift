import XCTest

/// Nu spelas: bakgrundsfärgen, tiderna, kapitlen och hastigheterna (Shared/NowPlayingCore.swift)
final class NowPlayingCoreTests: XCTestCase {
    func testTintIsDarkAndKeepsHue() {
        // Ljust gult omslag: samma kulör, men mörkt nog för vit text
        let y = NowPlayingCore.tint(r: 1, g: 0.9, b: 0.3)
        XCTAssertLessThanOrEqual(max(y.r, y.g, y.b), 0.42 + 1e-9)
        XCTAssertGreaterThan(y.r, y.b, "fortfarande gult")
        XCTAssertGreaterThan(y.g, y.b)
        // Svart omslag: inte helt svart
        let k = NowPlayingCore.tint(r: 0, g: 0, b: 0)
        XCTAssertEqual(max(k.r, k.g, k.b), 0.22, accuracy: 1e-9)
        // Grått: förblir grått (ingen påhittad kulör)
        let g = NowPlayingCore.tint(r: 0.5, g: 0.5, b: 0.5)
        XCTAssertEqual(g.r, g.g, accuracy: 1e-9)
        XCTAssertEqual(g.g, g.b, accuracy: 1e-9)
        // Ogiltiga värden kraschar inte
        let n = NowPlayingCore.tint(r: .nan, g: 2, b: -1)
        XCTAssertTrue(n.r.isFinite && n.g.isFinite && n.b.isFinite)
    }

    func testTimes() {
        XCTAssertEqual(NowPlayingCore.elapsed(65), "1:05")
        XCTAssertEqual(NowPlayingCore.elapsed(3723), "1:02:03")
        XCTAssertEqual(NowPlayingCore.elapsed(.nan), "0:00")
        XCTAssertEqual(NowPlayingCore.remaining(60, duration: 190), "\u{2212}2:10")
        XCTAssertEqual(NowPlayingCore.remaining(200, duration: 190), "\u{2212}0:00")
        XCTAssertEqual(NowPlayingCore.remaining(10, duration: 0), "", "okänd längd")
    }

    func testSeekAndFraction() {
        XCTAssertEqual(NowPlayingCore.seekTarget(-5, duration: 100), 0)
        XCTAssertEqual(NowPlayingCore.seekTarget(150, duration: 100), 99.5)
        XCTAssertEqual(NowPlayingCore.seekTarget(40, duration: 0), 40, "okänd längd")
        XCTAssertEqual(NowPlayingCore.seekTarget(.infinity, duration: 100), 0)
        XCTAssertEqual(NowPlayingCore.fraction(25, duration: 100), 0.25)
        XCTAssertEqual(NowPlayingCore.fraction(250, duration: 100), 1)
        XCTAssertEqual(NowPlayingCore.fraction(5, duration: 0), 0)
    }

    func testSections() {
        let parts = [NowPlayingCore.Part(start: 0, end: 100), .init(start: 100, end: 250), .init(start: 250, end: 0)]
        let a = NowPlayingCore.section(parts, pos: 120, duration: 400)
        XCTAssertEqual(a.start, 100); XCTAssertEqual(a.end, 250); XCTAssertEqual(a.index, 1)
        let last = NowPlayingCore.section(parts, pos: 300, duration: 400)
        XCTAssertEqual(last.end, 400, "kapitel utan slut: boken slutar där")
        let none = NowPlayingCore.section([.init(start: 0, end: 400)], pos: 50, duration: 400)
        XCTAssertNil(none.index, "ett kapitel: hela boken")
        XCTAssertEqual(none.end, 400)
        XCTAssertEqual(NowPlayingCore.previousPart(parts, pos: 150), 100, "början av kapitlet")
        XCTAssertEqual(NowPlayingCore.previousPart(parts, pos: 101), 0, "precis börjat: förra kapitlet")
        XCTAssertEqual(NowPlayingCore.previousPart(parts, pos: 1), 0)
        XCTAssertEqual(NowPlayingCore.nextPart(parts, pos: 120), 250)
        XCTAssertNil(NowPlayingCore.nextPart(parts, pos: 260), "sista kapitlet")
    }

    func testSpeeds() {
        XCTAssertTrue(NowPlayingCore.speeds.contains(1))
        XCTAssertEqual(NowPlayingCore.speeds, NowPlayingCore.speeds.sorted())
        XCTAssertEqual(NowPlayingCore.timeLeft(duration: 3600, pos: 1800, speed: 2), 900)
        XCTAssertEqual(NowPlayingCore.timeLeft(duration: 100, pos: 200, speed: 1), 0)
    }
}
