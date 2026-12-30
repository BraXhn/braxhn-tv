import XCTest

// CarPlay (Shared/CarPlayCore.swift): flikarna, CarPlays gränser, Fortsätt lyssna med och utan nät, avsnittens ordning
// och texterna på raderna, och knapparna i Spelas nu. Körs i målet CoreTests (macOS, bara de rena kärnorna) av
// .github/workflows/apple.yml.

final class CarPlayCoreTests: XCTestCase {
    private let sv = Locale(identifier: "sv_SE")
    private let stockholm = TimeZone(identifier: "Europe/Stockholm")!

    private func date(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 12) -> Date {
        var c = DateComponents()
        c.year = y; c.month = m; c.day = d; c.hour = h
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = stockholm
        return cal.date(from: c)!
    }

    func testTabs() {
        XCTAssertEqual(CarPlayCore.tabs(kid: false), [.resume, .music, .podcasts, .books])
        XCTAssertEqual(CarPlayCore.tabs(kid: true), [.resume, .music, .books], "barnprofiler har inga poddar")
        XCTAssertEqual(CarPlayCore.tabs(kid: false).map { CarPlayCore.title($0) }, ["Fortsätt lyssna", "Musik", "Poddar", "Ljudböcker"])
        XCTAssertEqual(CarPlayCore.title(.music, tr: { $0 == "Musik" ? "Music" : $0 }), "Music", "texten går genom översättningen")
        for t in CarPlayCore.Tab.allCases { XCTAssertFalse(CarPlayCore.symbol(t).isEmpty) }
    }

    func testLimits() {
        XCTAssertEqual(CarPlayCore.capped(Array(1...30), max: 12), Array(1...12))
        XCTAssertEqual(CarPlayCore.capped([1, 2], max: 12), [1, 2])
        XCTAssertEqual(CarPlayCore.capped(Array(1...30), max: 0).count, 12, "okänd gräns: reserven")
        XCTAssertEqual(CarPlayCore.limit(-3), 12)
        XCTAssertEqual(CarPlayCore.limit(500), 500)
    }

    func testFit() {
        let s: [CarPlayCore.Section<Int>] = [
            .init(title: "A", items: [1, 2, 3]),
            .init(title: "Tom", items: []),
            .init(title: "B", items: [4, 5, 6]),
            .init(title: "C", items: [7])
        ]
        let f = CarPlayCore.fit(s, maxItems: 5, maxSections: 4)
        XCTAssertEqual(f.map(\.title), ["A", "B"], "tomma avsnitt bort, och raderna tar slut efter B")
        XCTAssertEqual(f.map(\.items), [[1, 2, 3], [4, 5]])
        let two = CarPlayCore.fit(s, maxItems: 100, maxSections: 2)
        XCTAssertEqual(two.map(\.title), ["A", "B"], "högst två avsnitt")
        XCTAssertEqual(CarPlayCore.fit([CarPlayCore.Section<Int>](), maxItems: 5, maxSections: 2).count, 0)
    }

    func testOffline() {
        XCTAssertTrue(CarPlayCore.offline(status: nil), "inget svar alls")
        XCTAssertTrue(CarPlayCore.offline(status: 0))
        XCTAssertFalse(CarPlayCore.offline(status: 500), "servern svarade: felet visas, inte det nedladdade")
        XCTAssertFalse(CarPlayCore.offline(status: 403))
        XCTAssertEqual(CarPlayCore.loginTitle(), "Öppna BraXhn TV på telefonen och logga in.")
        XCTAssertEqual(CarPlayCore.emptyText(offline: true), "Inget nedladdat att spela utan nät.")
        XCTAssertEqual(CarPlayCore.emptyText(offline: false), "Inget här ännu.")
    }

    func testResume() {
        let book = CarPlayCore.Resume(kind: .book, id: 1, title: "Boken", subtitle: "Författaren", duration: 3600, position: 1200)
        let ep = CarPlayCore.Resume(kind: .episode, id: 1, title: "Avsnittet", subtitle: "Podden", podcast: 9, duration: 1800, position: 600)
        let music = CarPlayCore.Resume(kind: .music, id: 1, title: "Låten", subtitle: "Artisten")
        XCTAssertEqual([book.key, ep.key, music.key], ["b1", "p1", "m1"], "samma id i olika slag är olika rader")
        XCTAssertEqual(CarPlayCore.resume(current: nil, listening: [book, ep]).map(\.key), ["b1", "p1"])
        XCTAssertEqual(CarPlayCore.resume(current: ep, listening: [book, ep]).map(\.key), ["p1", "b1"], "det som spelas först, en gång")
        XCTAssertEqual(CarPlayCore.resume(current: music, listening: [book]).map(\.key), ["m1", "b1"])
        XCTAssertEqual(CarPlayCore.resumeDetail(book), "Ljudbok · Författaren · 40 min kvar")
        XCTAssertEqual(CarPlayCore.resumeDetail(ep), "Avsnitt · Podden · 20 min kvar")
        XCTAssertEqual(CarPlayCore.resumeDetail(music), "Musik · Artisten")
    }

    func testOfflineResume() {
        let a = CarPlayCore.Resume(kind: .book, id: 1, title: "A", duration: 3600, position: 100, at: 10)
        let b = CarPlayCore.Resume(kind: .book, id: 2, title: "B", duration: 3600, position: 200, at: 20)
        let fresh = CarPlayCore.Resume(kind: .episode, id: 3, title: "C", duration: 1800, position: nil)
        let done = CarPlayCore.Resume(kind: .episode, id: 4, title: "D", duration: 1800, position: 1790, at: 30)
        XCTAssertEqual(CarPlayCore.offlineResume([a, fresh, b, done]).map(\.id), [2, 1, 3, 4],
                       "påbörjade (senast först), sedan resten; nästan slut räknas inte som påbörjad")
        let unknown = CarPlayCore.Resume(kind: .book, id: 5, title: "E", duration: nil, position: 50)
        XCTAssertEqual(CarPlayCore.offlineResume([fresh, unknown]).map(\.id), [5, 3], "okänd längd men påbörjad")
    }

    func testEpisodesNewestFirst() {
        let e = [
            CarPlayCore.Episode(id: 1, title: "Gammal", published: 1_700_000_000, duration: 60, position: 0, played: true),
            CarPlayCore.Episode(id: 2, title: "Utan datum", published: nil, duration: 60, position: 0, played: false),
            CarPlayCore.Episode(id: 3, title: "Ny", published: 1_800_000_000, duration: 60, position: 0, played: false),
            CarPlayCore.Episode(id: 4, title: "Samma dag", published: 1_800_000_000, duration: 60, position: 0, played: false)
        ]
        XCTAssertEqual(CarPlayCore.newestFirst(e).map(\.id), [4, 3, 1, 2])
    }

    func testEpisodeDetail() {
        let now = date(2026, 12, 30)
        let pub = date(2026, 12, 12).timeIntervalSince1970
        func d(_ e: CarPlayCore.Episode) -> String { CarPlayCore.episodeDetail(e, now: now, locale: sv, timeZone: stockholm) }
        XCTAssertEqual(d(.init(id: 1, title: "", published: pub, duration: 2700, position: 0, played: false)), "Ny · 12 dec · 45 min")
        XCTAssertEqual(d(.init(id: 1, title: "", published: pub, duration: 2700, position: 1500, played: false)), "12 dec · 20 min kvar")
        XCTAssertEqual(d(.init(id: 1, title: "", published: pub, duration: 2700, position: 1500, played: true)), "Spelad · 12 dec · 45 min")
        XCTAssertEqual(d(.init(id: 1, title: "", published: pub * 1000, duration: nil, position: 0, played: false)), "Ny · 12 dec",
                       "millisekunder och okänd längd")
        let lastYear = date(2025, 3, 29).timeIntervalSince1970
        XCTAssertEqual(d(.init(id: 1, title: "", published: lastYear, duration: 60, position: 0, played: true)), "Spelad · 29 mars 2025 · 1 min")
        XCTAssertNil(CarPlayCore.day(nil))
        XCTAssertNil(CarPlayCore.day(-1))
        // Nyårsafton sent på kvällen i Stockholm är fortfarande i år (inte UTC)
        XCTAssertEqual(CarPlayCore.day(date(2026, 12, 31, 23).timeIntervalSince1970, now: now, locale: sv, timeZone: stockholm), "31 dec")
    }

    func testRowTexts() {
        XCTAssertEqual(CarPlayCore.podcastDetail(author: "Radio", unplayed: 3), "Radio · 3 nya")
        XCTAssertEqual(CarPlayCore.podcastDetail(author: "Radio", unplayed: 0), "Radio")
        XCTAssertEqual(CarPlayCore.podcastDetail(author: nil, unplayed: nil), "")
        XCTAssertEqual(CarPlayCore.bookDetail(author: "Lindgren", duration: 12000, position: 0, finished: false), "Lindgren · 3 h 20 min")
        XCTAssertEqual(CarPlayCore.bookDetail(author: "Lindgren", duration: 12000, position: 6000, finished: false), "Lindgren · 1 h 40 min kvar")
        XCTAssertEqual(CarPlayCore.bookDetail(author: "Lindgren", duration: 12000, position: 12000, finished: true), "Lindgren · Lyssnad")
        XCTAssertEqual(CarPlayCore.bookDetail(author: nil, duration: nil, position: 0, finished: false), "")
        XCTAssertEqual(CarPlayCore.trackDetail(artist: "Artist", album: "Skiva"), "Artist · Skiva")
        XCTAssertEqual(CarPlayCore.trackDetail(artist: " ", album: "Skiva"), "Skiva", "tomma delar hoppas över")
        XCTAssertEqual(CarPlayCore.albumDetail(artist: "Artist", year: 2021), "Artist · 2021")
        XCTAssertEqual(CarPlayCore.tracksText(12), "12 låtar")
        XCTAssertNil(CarPlayCore.tracksText(0))
        XCTAssertEqual(CarPlayCore.left(duration: 600, position: 590), "1 min kvar")
        XCTAssertNil(CarPlayCore.left(duration: 600, position: 0), "inte påbörjad")
    }

    func testNowPlaying() {
        XCTAssertEqual(CarPlayCore.nextSpeed(1), 1.25)
        XCTAssertEqual(CarPlayCore.nextSpeed(3), 0.75, "runt till början")
        XCTAssertEqual(CarPlayCore.nextSpeed(1.1), 1.25, "mellan två steg: nästa steg uppåt")
        XCTAssertEqual(CarPlayCore.nextSpeed(9), 0.75)
        XCTAssertEqual(CarPlayCore.controls(spoken: true), [.rate], "tal: hastighet")
        XCTAssertEqual(CarPlayCore.controls(spoken: false), [.shuffle, .repeating], "musik: blanda och upprepa")
    }
}
