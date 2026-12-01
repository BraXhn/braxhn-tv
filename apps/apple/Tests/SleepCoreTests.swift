import XCTest

// Videospelarens sovtimer (Shared/SleepCore.swift) och slutet med sovtimern (NextCore.end med sleep). Alla fall i
// test/fixtures/sleep.json, som test/apple-sleep.test.js räknar om mot webbens sleep.js och Expo-appens sleepcore.ts,
// så att reglerna inte kan glida isär. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class SleepCoreTests: XCTestCase {
    private let now = 1_796_158_800_000.0 // 2026-12-01 21:00 UTC i ms, som i fixturen och test/expo-sleep.test.js
    private let minute = 60_000.0

    // MARK: Fixturen

    /// test/fixtures/sleep.json i repot (tre mappar upp från den här filen)
    private func fixture() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("test/fixtures/sleep.json")
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func cases(_ f: [String: Any], _ k: String) throws -> [[String: Any]] {
        let c = try XCTUnwrap(f[k] as? [[String: Any]], k)
        XCTAssertFalse(c.isEmpty, k)
        return c
    }

    /// Ett tal ur fixturen; null (NSNull) = `missing` (Infinity för left, NaN för pos och dur)
    private func num(_ v: Any?, _ missing: Double) -> Double { (v as? NSNumber)?.doubleValue ?? missing }

    private func state(_ v: Any?) -> SleepCore.State? {
        guard let d = v as? [String: Any] else { return nil }
        return SleepCore.State(until: num(d["until"], 0), end: (d["end"] as? Bool) ?? false)
    }

    private func same(_ a: Double, _ b: Double, _ msg: String) {
        if a.isInfinite || b.isInfinite { XCTAssertEqual(a, b, msg) } else { XCTAssertEqual(a, b, accuracy: 1e-9, msg) }
    }

    private func label(_ v: Any?) -> SleepCore.Label? {
        if let s = v as? String { return s == "end" ? .end : nil }
        if let n = v as? NSNumber { return .minutes(n.intValue) }
        return nil
    }

    func testFixturenSammaKonstanterSomWebben() throws {
        let f = try fixture()
        XCTAssertEqual(num(f["now"], 0), now)
        XCTAssertEqual(num(f["fadeSeconds"], 0), SleepCore.fade)
        XCTAssertEqual(num(f["stopAt"], 0), SleepCore.stopAt)
        XCTAssertEqual(f["minutes"] as? [Int], SleepCore.minutes)
        XCTAssertEqual(SleepCore.minutes, [15, 30, 45, 60])
    }

    func testLeftOchFadeSomWebben() throws {
        let f = try fixture()
        for c in try cases(f, "left") {
            let s = try XCTUnwrap(state(c["s"]))
            let got = SleepCore.left(s, now: now, pos: num(c["pos"], .nan), dur: num(c["dur"], .nan), rate: num(c["rate"], 1))
            same(got, num(c["left"], .infinity), "\(c)")
        }
        for c in try cases(f, "fade") {
            same(SleepCore.fadeLevel(num(c["left"], .infinity)), num(c["fade"], .nan), "\(c)")
        }
    }

    func testSetOchCarrySomExpo() throws {
        let f = try fixture()
        for c in try cases(f, "set") {
            let choice: SleepCore.Choice
            if let v = c["v"] as? String { XCTAssertEqual(v, "end"); choice = .end }
            else { let m = (c["v"] as? NSNumber)?.intValue ?? 0; choice = m == 0 ? .off : .minutes(m) }
            XCTAssertEqual(SleepCore.set(choice, now: now), state(c["s"]), "\(c)")
        }
        for c in try cases(f, "carry") {
            XCTAssertEqual(SleepCore.carry(state(c["s"]), now: now), state(c["out"]), "\(c)")
        }
    }

    func testTickSomExpo() throws {
        let f = try fixture()
        for c in try cases(f, "tick") {
            let s = try XCTUnwrap(state(c["s"]))
            let o = try XCTUnwrap(c["out"] as? [String: Any])
            let k = SleepCore.tick(s, now: num(c["now"], 0), pos: num(c["pos"], .nan), dur: num(c["dur"], .nan),
                                   rate: num(c["rate"], 1), paused: (c["paused"] as? Bool) ?? false)
            same(k.left, num(o["left"], .infinity), "left \(c)")
            same(k.fade, num(o["fade"], .nan), "fade \(c)")
            XCTAssertEqual(k.stop, o["stop"] as? Bool, "stop \(c)")
            XCTAssertEqual(k.countdown, (o["countdown"] as? NSNumber)?.intValue, "countdown \(c)")
            XCTAssertEqual(k.label, label(o["label"]), "label \(c)")
        }
    }

    /// Expo-appens endAction ('sleep', 'back', 'still', 'next', 'card') mot NextCore.end med sovtimern
    func testSlutetSomExpo() throws {
        let f = try fixture()
        for c in try cases(f, "end") {
            let s = state(c["s"])
            let np = c["np"] as? [String: Any]
            let n = np.map { AutoNext(enabled: ($0["auto"] as? Bool) ?? false, countdown: num($0["seconds"], 8)) }
            let got = NextCore.end(n, hasNext: np != nil, still: (c["still"] as? Bool) ?? false, sleep: SleepCore.stopsNext(s))
            let want = c["action"] as? String
            switch got {
            case .sleep: XCTAssertEqual(want, "sleep", "\(c)")
            case .close: XCTAssertEqual(want, "back", "\(c)")
            case .still: XCTAssertEqual(want, "still", "\(c)")
            case .next: XCTAssertEqual(want, "next", "\(c)")
            case .card: XCTAssertEqual(want, "card", "\(c)")
            }
        }
    }

    // MARK: Samma fall som test/expo-sleep.test.js

    func testTick() {
        let s = SleepCore.set(.minutes(15), now: now)
        func at(_ secs: Double, paused: Bool = false) -> SleepCore.Tick {
            SleepCore.tick(s, now: s.until - secs * 1000, pos: 100, dur: 1300, paused: paused)
        }
        XCTAssertEqual(at(15 * 60), SleepCore.Tick(left: 900, fade: 1, stop: false, countdown: nil, label: .minutes(15)))
        XCTAssertEqual(at(14 * 60 + 1).label, SleepCore.Label.minutes(15), "avrundas uppåt")
        XCTAssertNil(at(61).countdown)
        XCTAssertEqual(at(60).countdown, 60, "sista minuten")
        XCTAssertEqual(at(30).label, SleepCore.Label.minutes(1), "minst 1 min på knappen")
        XCTAssertEqual(at(10).fade, 1)
        XCTAssertEqual(at(5).fade, 0.5)
        XCTAssertEqual(at(5, paused: true).fade, 1, "pausad: nedtoningen väntar")
        XCTAssertFalse(at(0.31).stop)
        XCTAssertTrue(at(0.3).stop)
        XCTAssertTrue(at(-20, paused: true).stop, "minuterna gick ut medan den var pausad: timern stängs av")
        XCTAssertEqual(SleepCore.tick(SleepCore.off, now: now, pos: 1, dur: 2, paused: false),
                       SleepCore.Tick(left: .infinity, fade: 1, stop: false, countdown: nil, label: nil))
        let e = SleepCore.set(.end, now: now)
        XCTAssertEqual(SleepCore.tick(e, now: now, pos: 1200, dur: 1320, paused: false).label, SleepCore.Label.end)
        XCTAssertNil(SleepCore.tick(e, now: now, pos: 1200, dur: 1320, paused: false).countdown)
        XCTAssertEqual(SleepCore.tick(e, now: now, pos: 1270, dur: 1320, paused: false).countdown, 50)
        XCTAssertEqual(SleepCore.tick(e, now: now, pos: 1315, dur: 1320, paused: false).fade, 0.5)
        XCTAssertTrue(SleepCore.tick(e, now: now, pos: 1319.7, dur: 1320, paused: false).stop)
        XCTAssertEqual(SleepCore.tick(e, now: now, pos: 50, dur: 0, paused: false),
                       SleepCore.Tick(left: .infinity, fade: 1, stop: false, countdown: nil, label: .end), "längden okänd: väntar")
        XCTAssertEqual(SleepCore.tick(e, now: now, pos: 1300, dur: 1320, rate: 2, paused: false).left, 10, "dubbel hastighet")
    }

    func testCarryOchSlutet() {
        XCTAssertEqual(SleepCore.carry(SleepCore.State(until: now + 5 * minute), now: now), SleepCore.State(until: now + 5 * minute), "minuterna fortsätter räkna")
        XCTAssertEqual(SleepCore.carry(SleepCore.State(until: now - 1), now: now), SleepCore.off, "redan ute: följer inte med")
        XCTAssertEqual(SleepCore.carry(SleepCore.State(end: true), now: now), SleepCore.State(end: true))
        XCTAssertEqual(SleepCore.carry(nil, now: now), SleepCore.off)
        XCTAssertFalse(SleepCore.on(SleepCore.set(.off, now: now)))
        XCTAssertTrue(SleepCore.on(SleepCore.set(.minutes(15), now: now)))
        XCTAssertTrue(SleepCore.stopsNext(SleepCore.set(.end, now: now)))
        XCTAssertFalse(SleepCore.stopsNext(SleepCore.set(.minutes(30), now: now)))
        // När avsnittet tar slut: stopp även när frågan skulle komma, vid 0 s och för en film (inget nästa avsnitt)
        let on = AutoNext(enabled: true, countdown: 8, stillWatching: 3)
        XCTAssertEqual(NextCore.end(on, hasNext: true, still: true, sleep: true), .sleep)
        XCTAssertEqual(NextCore.end(AutoNext(enabled: true, countdown: 0), hasNext: true, sleep: true), .sleep)
        XCTAssertEqual(NextCore.end(nil, hasNext: false, sleep: true), .sleep)
        XCTAssertEqual(NextCore.end(on, hasNext: true, still: true), .still, "utan sovtimer: som förut")
        // Bilden mörknar till 0,75 (som webbens opacity 0,25)
        XCTAssertEqual(SleepCore.dim(1), 0)
        XCTAssertEqual(SleepCore.dim(0.5), 0.38)
        XCTAssertEqual(SleepCore.dim(0), 0.75)
    }
}
