import XCTest

// Bläddrandet (Shared/BrowseCore.swift): bildstorlek, hjältens titlar, bibliotekets fråga, bokstavsregistret,
// senaste sökningar och etiketterna för bild och ljud. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class BrowseCoreTests: XCTestCase {
    func testImageVariant() {
        XCTAssertEqual(BrowseCore.imageVariant(forPixels: 100), 160)
        XCTAssertEqual(BrowseCore.imageVariant(forPixels: 345), 320, "lite marginal: 345 px ryms i 320")
        XCTAssertEqual(BrowseCore.imageVariant(forPixels: 360), 480)
        XCTAssertEqual(BrowseCore.imageVariant(forPixels: 4000), 1280, "aldrig större än serverns största")
    }

    func testHeroPicksTurvisUtanDubbletter() {
        struct T { let id: Int; let ok: Bool }
        let movies = [T(id: 1, ok: true), T(id: 2, ok: true), T(id: 3, ok: true)]
        let shows = [T(id: 10, ok: false), T(id: 11, ok: true)]
        let rec = [T(id: 2, ok: true), T(id: 20, ok: true)]
        let p = BrowseCore.heroPicks([movies, shows, rec], id: { $0.id }, ok: { $0.ok }, max: 5)
        XCTAssertEqual(p.map(\.id), [1, 2, 11, 20, 3])
        XCTAssertEqual(BrowseCore.heroPicks([movies], id: { $0.id }, ok: { $0.ok }, max: 2).map(\.id), [1, 2])
        XCTAssertTrue(BrowseCore.heroPicks([[T]](), id: { $0.id }, ok: { $0.ok }, max: 3).isEmpty)
    }

    func testLibraryQuery() {
        var f = BrowseCore.LibraryFilter()
        let q0 = BrowseCore.libraryQuery(f, limit: 120, offset: 0)
        XCTAssertEqual(q0.map { "\($0.name)=\($0.value ?? "")" }, ["sort=title", "order=asc", "limit=120", "offset=0"])
        XCTAssertFalse(f.active)
        f.sort = "added"; f.order = BrowseCore.defaultOrder("added"); f.genre = "Drama"; f.decade = 1990; f.unwatched = true
        let q = Dictionary(uniqueKeysWithValues: BrowseCore.libraryQuery(f, limit: 60, offset: 120).map { ($0.name, $0.value ?? "") })
        XCTAssertEqual(q, ["sort": "added", "order": "desc", "genre": "Drama", "yearMin": "1990", "yearMax": "1999",
                           "filter": "unwatched", "limit": "60", "offset": "120"])
        XCTAssertEqual(f.activeCount, 3)
        f.inProgress = true
        XCTAssertEqual(BrowseCore.libraryQuery(f, limit: 1, offset: 0).first { $0.name == "filter" }?.value, "inprogress")
        XCTAssertNil(BrowseCore.libraryQuery(f, limit: 1, offset: 0).first { $0.name == "collections" })
        XCTAssertEqual(BrowseCore.libraryQuery(BrowseCore.LibraryFilter(), limit: 120, offset: 0, collections: true).map { "\($0.name)=\($0.value ?? "")" },
                       ["sort=title", "order=asc", "collections=1", "limit=120", "offset=0"])
    }

    func testSamlingar() {
        XCTAssertTrue(BrowseCore.groupsCollections(libraryType: "movie", setting: true))
        XCTAssertFalse(BrowseCore.groupsCollections(libraryType: "movie", setting: false), "avstängt i biblioteket")
        XCTAssertFalse(BrowseCore.groupsCollections(libraryType: "show", setting: true), "bara filmer har samlingar")
        XCTAssertNotEqual(BrowseCore.collectionsKey(1), BrowseCore.collectionsKey(2), "ett val per bibliotek")
        XCTAssertEqual(BrowseCore.yearSpan([2010, 2024]), "2010–2024")
        XCTAssertEqual(BrowseCore.yearSpan([2017, 2017]), "2017")
        XCTAssertEqual(BrowseCore.yearSpan([]), "")
        XCTAssertEqual(BrowseCore.yearSpan(nil), "")
    }

    func testDecades() {
        XCTAssertEqual(BrowseCore.decades(min: 1987, max: 2024), [2020, 2010, 2000, 1990, 1980])
        XCTAssertEqual(BrowseCore.decades(min: 2010, max: 2010), [2010])
        XCTAssertEqual(BrowseCore.decades(min: nil, max: 2020), [])
        XCTAssertEqual(BrowseCore.decades(min: 2020, max: 1990), [])
    }

    func testLetter() {
        XCTAssertEqual(BrowseCore.letter("Sintel"), "S")
        XCTAssertEqual(BrowseCore.letter("the Matrix"), "M")
        XCTAssertEqual(BrowseCore.letter("Älska mig"), "Ä")
        XCTAssertEqual(BrowseCore.letter("Östermalm"), "Ö")
        XCTAssertEqual(BrowseCore.letter("Émilie"), "E")
        XCTAssertEqual(BrowseCore.letter("2001: A Space Odyssey"), "#")
        XCTAssertEqual(BrowseCore.letter("A"), "A", "en titel som bara är en artikel")
        XCTAssertEqual(BrowseCore.letter(""), "#")
        XCTAssertEqual(BrowseCore.letter("Ett päron"), "P")
        XCTAssertEqual(BrowseCore.letter("Den lilla sjöjungfrun"), "L", "som serverns sort_title")
        XCTAssertEqual(BrowseCore.letter("Det sjunde inseglet"), "S")
        XCTAssertEqual(BrowseCore.letter("Dumma mej 2"), "D")
    }

    func testRegistretVisasOchValbaraBokstaver() {
        XCTAssertTrue(BrowseCore.showsLetters(sort: "title", order: "asc", count: 31))
        XCTAssertFalse(BrowseCore.showsLetters(sort: "title", order: "asc", count: 30), "kort lista")
        XCTAssertFalse(BrowseCore.showsLetters(sort: "title", order: "desc", count: 200), "Ö–A")
        XCTAssertFalse(BrowseCore.showsLetters(sort: "added", order: "desc", count: 200))
        let idx = BrowseCore.letterIndex(["Bamse", "Dumma mej (samling)", "Frost", "Ört"])
        XCTAssertEqual(BrowseCore.selectableLetters(idx, complete: true), ["B", "D", "F", "Ö"])
        XCTAssertEqual(BrowseCore.selectableLetters(idx, complete: false).count, BrowseCore.letters.count,
                       "resten av listan hämtas när man väljer")
        XCTAssertEqual(BrowseCore.letters.suffix(3), ["Å", "Ä", "Ö"])
        XCTAssertEqual(BrowseCore.letters.first, "#")
    }

    func testLetterIndexAndNearest() {
        let idx = BrowseCore.letterIndex(["10 Things", "Alien", "Avatar", "Cars", "Ö-filmen"])
        XCTAssertEqual(idx, ["#": 0, "A": 1, "C": 3, "Ö": 4])
        XCTAssertEqual(BrowseCore.nearestLetter("B", in: idx), "C")
        XCTAssertEqual(BrowseCore.nearestLetter("A", in: idx), "A")
        XCTAssertEqual(BrowseCore.nearestLetter("Ä", in: idx), "Ö")
        XCTAssertEqual(BrowseCore.nearestLetter("Ö", in: ["A": 0]), "A", "inget efter: närmaste före")
        XCTAssertNil(BrowseCore.nearestLetter("A", in: [:]))
    }

    func testRecentSearches() {
        var l: [String] = []
        l = BrowseCore.recentSearches(adding: "sintel", to: l)
        l = BrowseCore.recentSearches(adding: " Tears ", to: l)
        l = BrowseCore.recentSearches(adding: "Sintel", to: l)
        XCTAssertEqual(l, ["Sintel", "Tears"])
        XCTAssertEqual(BrowseCore.recentSearches(adding: "x", to: l), l, "för kort")
        let many = (0..<15).map { "sök \($0)" }
        XCTAssertEqual(BrowseCore.recentSearches(adding: "ny", to: many, limit: 10).count, 10)
    }

    func testTechLabels() {
        XCTAssertEqual(BrowseCore.resolution(width: 3840, height: 1600), "4K")
        XCTAssertEqual(BrowseCore.resolution(width: 1920, height: 800), "1080p")
        XCTAssertEqual(BrowseCore.resolution(width: nil, height: 720), "720p")
        XCTAssertEqual(BrowseCore.resolution(width: 640, height: 360), "SD")
        XCTAssertNil(BrowseCore.resolution(width: nil, height: nil))
        XCTAssertEqual(BrowseCore.hdrLabel("dovi"), "Dolby Vision")
        XCTAssertEqual(BrowseCore.hdrLabel("hdr10"), "HDR10")
        XCTAssertEqual(BrowseCore.hdrLabel("hlg"), "HLG")
        XCTAssertNil(BrowseCore.hdrLabel("sdr"))
        XCTAssertNil(BrowseCore.hdrLabel(nil))
        XCTAssertEqual(BrowseCore.audioLabel(channels: [2, 6], names: []), "5.1")
        XCTAssertEqual(BrowseCore.audioLabel(channels: [8], names: ["TrueHD Atmos 7.1"]), "Atmos")
        XCTAssertEqual(BrowseCore.audioLabel(channels: [2], names: []), "Stereo")
        XCTAssertNil(BrowseCore.audioLabel(channels: [], names: []))
    }
}
