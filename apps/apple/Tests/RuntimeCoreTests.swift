import XCTest

// Speltid före start (Shared/RuntimeCore.swift): filmens längd, tid kvar och sluttid, seriens omfång och avsnittsraden.
// Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class RuntimeCoreTests: XCTestCase {
    private let sv = Locale(identifier: "sv_SE")
    private let us = Locale(identifier: "en_US")
    private let stockholm = TimeZone(identifier: "Europe/Stockholm")!
    /// 2026-11-30 21:09:00 i Stockholm (UTC+1)
    private var evening: Date {
        var c = DateComponents()
        c.year = 2026; c.month = 11; c.day = 30; c.hour = 20; c.minute = 9
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        return cal.date(from: c)!
    }

    func testAmount() {
        XCTAssertEqual(RuntimeCore.amount(6720), "1 h 52 min")
        XCTAssertEqual(RuntimeCore.amount(2700), "45 min")
        XCTAssertEqual(RuntimeCore.amount(7200), "2 h", "jämna timmar utan 0 min")
        XCTAssertEqual(RuntimeCore.amount(3599), "1 h", "avrundas till hela minuter")
        XCTAssertEqual(RuntimeCore.amount(20), "1 min", "minst en minut")
        XCTAssertNil(RuntimeCore.amount(nil), "okänd längd: ingenting")
        XCTAssertNil(RuntimeCore.amount(0))
        XCTAssertNil(RuntimeCore.amount(-5))
        XCTAssertNil(RuntimeCore.amount(.nan))
        XCTAssertNil(RuntimeCore.amount(.infinity))
        XCTAssertNil(RuntimeCore.amount(1e9), "orimligt tal ger inget fel")
    }

    func testRemaining() {
        XCTAssertEqual(RuntimeCore.remaining(runtime: 6720, position: 4440, watched: false), 2280)
        XCTAssertEqual(RuntimeCore.remaining(runtime: 6720, position: 4440, watched: nil), 2280)
        XCTAssertNil(RuntimeCore.remaining(runtime: 6720, position: 0, watched: false), "inte påbörjad")
        XCTAssertNil(RuntimeCore.remaining(runtime: 6720, position: nil, watched: false))
        XCTAssertNil(RuntimeCore.remaining(runtime: 6720, position: 4440, watched: true), "sedd: ingen tid kvar")
        XCTAssertNil(RuntimeCore.remaining(runtime: 6720, position: 7000, watched: false), "positionen efter slutet")
        XCTAssertNil(RuntimeCore.remaining(runtime: nil, position: 4440, watched: false), "okänd längd")
    }

    func testMovieNotStarted() {
        let m = RuntimeCore.movie(runtime: 6720, position: 0, watched: false, now: evening, locale: sv, timeZone: stockholm)
        XCTAssertEqual(m, RuntimeCore.Movie(length: "1 h 52 min", left: nil, ends: nil))
        XCTAssertNil(RuntimeCore.progressLine(m))
    }

    func testMovieStartedShowsLeftAndEnd() {
        // 1 h 52 min, sett 1 h 14 min: 38 min kvar, klockan 21:09 → slutar 21:47
        let m = RuntimeCore.movie(runtime: 6720, position: 4440, watched: false, now: evening, locale: sv, timeZone: stockholm)
        XCTAssertEqual(m.length, "1 h 52 min")
        XCTAssertEqual(m.left, "38 min kvar")
        XCTAssertEqual(m.ends, "slutar 21:47")
        XCTAssertEqual(RuntimeCore.progressLine(m), "38 min kvar · slutar 21:47")
    }

    func testMovieWatchedOrUnknown() {
        let watched = RuntimeCore.movie(runtime: 6720, position: 4440, watched: true, now: evening, locale: sv, timeZone: stockholm)
        XCTAssertEqual(watched, RuntimeCore.Movie(length: "1 h 52 min", left: nil, ends: nil))
        let unknown = RuntimeCore.movie(runtime: nil, position: 4440, watched: false, now: evening, locale: sv, timeZone: stockholm)
        XCTAssertEqual(unknown, RuntimeCore.Movie(length: nil, left: nil, ends: nil))
    }

    func testEndTimeFollowsLocaleAndTimeZone() {
        XCTAssertEqual(RuntimeCore.clock(evening.addingTimeInterval(2280), locale: sv, timeZone: stockholm), "21:47")
        // 12-timmarsklocka: "9:47 PM" (mellanslaget före PM kan vara ett smalt mellanslag)
        let us12 = RuntimeCore.clock(evening.addingTimeInterval(2280), locale: us, timeZone: stockholm)
        XCTAssertTrue(us12.hasPrefix("9:47"), us12)
        XCTAssertTrue(us12.hasSuffix("PM"), us12)
        // Över midnatt: bara klockslaget
        XCTAssertEqual(RuntimeCore.clock(evening.addingTimeInterval(3 * 3600), locale: sv, timeZone: stockholm), "00:09")
        // Översättningen kommer från tr
        let en = RuntimeCore.movie(runtime: 6720, position: 4440, watched: false, now: evening, locale: us, timeZone: stockholm,
                                   tr: { ["%@ kvar": "%@ left", "slutar %@": "ends at %@"][$0] ?? $0 })
        XCTAssertEqual(en.left, "38 min left")
        XCTAssertTrue(en.ends?.hasPrefix("ends at 9:47") == true, en.ends ?? "nil")
    }

    func testShowLine() {
        XCTAssertEqual(RuntimeCore.show(seasons: 3, episodes: 24, episodeRuntime: 2700), "3 säsonger · 24 avsnitt · ca 45 min per avsnitt")
        XCTAssertEqual(RuntimeCore.show(seasons: 1, episodes: 1, episodeRuntime: 3000), "1 säsong · 1 avsnitt · ca 50 min per avsnitt")
        XCTAssertEqual(RuntimeCore.show(seasons: 2, episodes: 16, episodeRuntime: nil), "2 säsonger · 16 avsnitt", "okänd avsnittslängd")
        XCTAssertEqual(RuntimeCore.show(seasons: nil, episodes: nil, episodeRuntime: 1320), "ca 22 min per avsnitt")
        XCTAssertNil(RuntimeCore.show(seasons: 0, episodes: 0, episodeRuntime: nil), "tom serie: ingenting")
        let en = RuntimeCore.show(seasons: 3, episodes: 24, episodeRuntime: 2700,
                                  tr: { ["%d säsonger": "%d seasons", "%d avsnitt": "%d episodes", "ca %@ per avsnitt": "about %@ per episode"][$0] ?? $0 })
        XCTAssertEqual(en, "3 seasons · 24 episodes · about 45 min per episode")
    }

    func testCountsSkipSpecialsWhenThereAreRegularSeasons() {
        let c = RuntimeCore.counts(seasonsOf: [0, 0, 1, 1, 1, 2, 2, 3])
        XCTAssertEqual(c?.seasons, 3)
        XCTAssertEqual(c?.episodes, 6, "specialavsnitten räknas inte")
        let onlySpecials = RuntimeCore.counts(seasonsOf: [0, 0])
        XCTAssertEqual(onlySpecials?.seasons, 1)
        XCTAssertEqual(onlySpecials?.episodes, 2, "bara specialavsnitt: de räknas")
        let unknownSeason = RuntimeCore.counts(seasonsOf: [nil, 1])
        XCTAssertEqual(unknownSeason?.episodes, 1, "avsnitt utan säsong räknas som special")
        XCTAssertNil(RuntimeCore.counts(seasonsOf: []))
    }

    func testEpisodeLine() {
        XCTAssertEqual(RuntimeCore.episode(runtime: 2700, position: nil, watched: false), "45 min")
        XCTAssertEqual(RuntimeCore.episode(runtime: 2700, position: 1980, watched: false), "45 min · 12 min kvar")
        XCTAssertEqual(RuntimeCore.episode(runtime: 2700, position: 1980, watched: true), "45 min · Sedd", "sedd: ingen tid kvar")
        XCTAssertEqual(RuntimeCore.episode(runtime: nil, position: 1980, watched: true), "Sedd")
        XCTAssertEqual(RuntimeCore.episode(runtime: nil, position: nil, watched: nil), "")
        XCTAssertEqual(RuntimeCore.episode(runtime: 2700, position: 1980, watched: false, tr: { $0 == "%@ kvar" ? "%@ left" : $0 }), "45 min · 12 min left")
    }
}
