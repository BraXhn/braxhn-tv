import XCTest

// Nästa avsnitt och "Tittar du fortfarande?" (Shared/NextCore.swift). Körs i målet CoreTests (macOS, bara de rena
// kärnorna) av .github/workflows/apple.yml. Tabellen webCases är webbens svar (stillWatchingDue i
// web/js/player/autoskip.js) för samma fall; test/apple-still-watching.test.js räknar om den mot webbens modul, så att
// den inte kan glida isär från webben.

final class NextCoreTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_796_076_000) // 2026-11-30 22:00 UTC
    private func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }

    private func auto(_ json: String) throws -> AutoNext? {
        if json == "null" { return nil }
        return try JSONDecoder().decode(AutoNext.self, from: Data(json.utf8))
    }

    private func pb(_ n: Double?, _ m: Double? = nil) -> AutoNext {
        AutoNext(enabled: true, countdown: 8, stillWatching: n, stillWatchingMinutes: m)
    }

    /// autoNext i svaret från /playback och webbens svar för count 0–4 × för så många minuter sedan
    /// [okänt, 0, 29, 30, 149, 150, 151, 600] (1 = fråga)
    static let counts = [0, 1, 2, 3, 4]
    static let agos: [Double?] = [nil, 0, 29, 30, 149, 150, 151, 600]
    static let webCases: [(String, String)] = [
        (#"null"#, "0000000000000000000000000000000000000000"),
        (#"{}"#, "0000000000000000000000000000000000000000"),
        (#"{"enabled":true,"countdown":8,"stillWatching":3,"stillWatchingMinutes":150}"#, "0000011100000111000001111111111111111111"),
        (#"{"stillWatching":1,"stillWatchingMinutes":150}"#, "0000011111111111111111111111111111111111"),
        (#"{"stillWatching":0,"stillWatchingMinutes":150}"#, "0000000000000000000000000000000000000000"),
        (#"{"stillWatching":3}"#, "0000011100000111000001111111111111111111"),
        (#"{"stillWatching":3,"stillWatchingMinutes":0}"#, "0000000000000000000000001111111111111111"),
        (#"{"stillWatching":"x","stillWatchingMinutes":"y"}"#, "0000000000000000000000000000000000000000"),
        (#"{"stillWatching":-1,"stillWatchingMinutes":5}"#, "0000000000000000000000000000000000000000"),
        (#"{"stillWatching":"2","stillWatchingMinutes":"30"}"#, "0001111100011111111111111111111111111111"),
        (#"{"stillWatching":2.7,"stillWatchingMinutes":29.9}"#, "0011111100111111111111111111111111111111"),
        (#"{"stillWatching":3,"stillWatchingMinutes":null}"#, "0000011100000111000001111111111111111111"),
        (#"{"stillWatching":true,"stillWatchingMinutes":30}"#, "0000000000000000000000000000000000000000"),
    ]

    func testStillWatchingSameAsWeb() throws {
        for (json, bits) in Self.webCases {
            let n = try auto(json)
            var got = ""
            for c in Self.counts {
                for a in Self.agos {
                    got += NextCore.stillWatchingDue(n, count: c, since: a.map(ago), now: now) ? "1" : "0"
                }
            }
            XCTAssertEqual(got, bits, json)
        }
    }

    func testStillWatchingDue() {
        // Samma fall som Expo-appens test (test/expo-still-watching.test.js)
        XCTAssertFalse(NextCore.stillWatchingDue(pb(3, 150), count: 2, since: ago(10), now: now), "två automatiska: inte än")
        XCTAssertTrue(NextCore.stillWatchingDue(pb(3, 150), count: 3, since: ago(10), now: now), "tre automatiska: fråga")
        XCTAssertTrue(NextCore.stillWatchingDue(pb(3, 150), count: 1, since: ago(150), now: now), "två och en halv timme utan aktivitet")
        XCTAssertFalse(NextCore.stillWatchingDue(pb(3, 150), count: 1, since: ago(149), now: now))
        XCTAssertFalse(NextCore.stillWatchingDue(pb(0, 0), count: 9, since: ago(999), now: now), "aldrig")
        XCTAssertTrue(NextCore.stillWatchingDue(pb(3), count: 0, since: ago(150), now: now), "utan stillWatchingMinutes: 150 min")
        XCTAssertFalse(NextCore.stillWatchingDue(pb(3, 0), count: 0, since: ago(999), now: now), "minuter 0: bara antalet")
        XCTAssertFalse(NextCore.stillWatchingDue(pb(3, 150), count: 0, since: nil, now: now), "okänd tid")
        XCTAssertFalse(NextCore.stillWatchingDue(AutoNext(enabled: true, countdown: 8), count: 99, since: ago(999), now: now), "äldre server")
        XCTAssertFalse(NextCore.stillWatchingDue(nil, count: 99, since: ago(999), now: now), "nedladdat utan nät")
        XCTAssertEqual(NextCore.stillMinutes, 150)
    }

    func testDecodesStillWatching() throws {
        let a = try XCTUnwrap(auto(#"{"enabled":true,"countdown":8,"stillWatching":3,"stillWatchingMinutes":150}"#))
        XCTAssertEqual(a, AutoNext(enabled: true, countdown: 8, stillWatching: 3, stillWatchingMinutes: 150))
        let s = try XCTUnwrap(auto(#"{"stillWatching":"2","stillWatchingMinutes":"30"}"#))
        XCTAssertEqual(s.stillWatching, 2, "tal som text")
        XCTAssertEqual(s.stillWatchingMinutes, 30)
        let bad = try XCTUnwrap(auto(#"{"enabled":true,"countdown":5,"stillWatching":[1],"stillWatchingMinutes":{}}"#))
        XCTAssertNil(bad.stillWatching, "fel typ ger nil")
        XCTAssertEqual(bad.countdown, 5, "resten av svaret läses ändå")
        let old = try XCTUnwrap(auto(#"{"enabled":true,"countdown":8}"#))
        XCTAssertNil(old.stillWatching, "äldre server")
    }

    func testStreak() {
        let t0 = ago(200)
        var s = NextCore.Streak(now: t0)
        XCTAssertEqual(s.count, 0)
        XCTAssertEqual(s.since, t0)
        s.auto(); s.auto()
        XCTAssertEqual(s.count, 2)
        XCTAssertTrue(NextCore.stillWatchingDue(pb(3, 150), s, now: now), "200 minuter utan aktivitet")
        s.activity(now: now)
        XCTAssertEqual(s.count, 0, "ett tryck börjar om")
        XCTAssertFalse(NextCore.stillWatchingDue(pb(3, 150), s, now: now))
        s.auto(); s.auto(); s.auto()
        XCTAssertTrue(NextCore.stillWatchingDue(pb(3, 150), s, now: now), "tre automatiska i rad")
    }

    func testEnd() {
        let on = AutoNext(enabled: true, countdown: 10, stillWatching: 3)
        XCTAssertEqual(NextCore.end(on, hasNext: true), .card(seconds: 10, auto: true))
        XCTAssertEqual(NextCore.end(on, hasNext: true, still: true), .still, "frågan i stället för nedräkningen")
        XCTAssertEqual(NextCore.end(AutoNext(enabled: true, countdown: 0), hasNext: true, still: true), .still, "och i stället för starten direkt")
        XCTAssertEqual(NextCore.end(AutoNext(enabled: true, countdown: 0), hasNext: true), .next)
        XCTAssertEqual(NextCore.end(AutoNext(enabled: false, countdown: 10), hasNext: true, still: true), .card(seconds: 0, auto: false), "valet av: inget startar ändå")
        XCTAssertEqual(NextCore.end(on, hasNext: false, still: true), .close, "inget nästa avsnitt")
        XCTAssertEqual(NextCore.end(nil, hasNext: true, known: false, still: true), .card(seconds: 0, auto: false), "nedladdat: valet inte känt")
    }

    func testAutoSkips() {
        XCTAssertTrue(NextCore.autoSkips(auto: true, toNext: true, still: false), "eftertexterna: nästa avsnitt av sig självt")
        XCTAssertFalse(NextCore.autoSkips(auto: true, toNext: true, still: true), "frågan på tur: avsnittet spelar klart")
        XCTAssertTrue(NextCore.autoSkips(auto: true, toNext: false, still: true), "introt hoppas över ändå")
        XCTAssertFalse(NextCore.autoSkips(auto: false, toNext: true, still: false))
    }

    func testPauseIsActivity() {
        XCTAssertTrue(NextCore.pauseIsActivity(ready: true, ended: false, pos: 600, duration: 1300), "paus mitt i")
        XCTAssertFalse(NextCore.pauseIsActivity(ready: true, ended: true, pos: 600, duration: 1300), "avsnittet tog slut")
        XCTAssertFalse(NextCore.pauseIsActivity(ready: true, ended: false, pos: 1299, duration: 1300), "sista sekunden: spelaren pausar själv")
        XCTAssertTrue(NextCore.pauseIsActivity(ready: true, ended: false, pos: 1298, duration: 1300))
        XCTAssertFalse(NextCore.pauseIsActivity(ready: false, ended: false, pos: 600, duration: 1300), "laddar, buffrar eller startar om")
        XCTAssertTrue(NextCore.pauseIsActivity(ready: true, ended: false, pos: 600, duration: 0), "okänd längd")
        XCTAssertTrue(NextCore.pauseIsActivity(ready: true, ended: false, pos: 600, duration: .nan))
    }

    func testUserAction() {
        XCTAssertFalse(NextCore.userAction(at: 102, selfAt: 100), "strax efter appens egen spolning")
        XCTAssertFalse(NextCore.userAction(at: 103, selfAt: 100))
        XCTAssertTrue(NextCore.userAction(at: 103.5, selfAt: 100))
        XCTAssertTrue(NextCore.userAction(at: 5, selfAt: 0), "appen har inte spolat själv")
    }
}
