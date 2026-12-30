import XCTest

// Fel titel? Välj rätt film eller serie (Shared/MatchCore.swift): frågan, kropparna, tolkningen av svaret och texterna.
// Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class MatchCoreTests: XCTestCase {
    private func hit(_ id: Int, _ title: String, year: Int? = nil, original: String? = nil, overview: String? = nil, poster: String? = nil) -> MatchHit {
        MatchHit(id: id, title: title, year: year, original: original, overview: overview, poster: poster)
    }

    func testCanMatch() {
        XCTAssertTrue(MatchCore.canMatch(isAdmin: true, isEpisode: false))
        XCTAssertFalse(MatchCore.canMatch(isAdmin: false, isEpisode: false), "bara administratörer")
        XCTAssertFalse(MatchCore.canMatch(isAdmin: true, isEpisode: true), "inte avsnitt")
    }

    func testQuery() {
        XCTAssertEqual(MatchCore.path(12), "/api/items/12/match")
        XCTAssertTrue(MatchCore.query("Matrix", year: "1999", first: true).isEmpty, "första sökningen: servern väljer sökorden")
        let q = MatchCore.query("  The Matrix ", year: "1999", first: false)
        XCTAssertEqual(q.map { $0.name }, ["q", "year"])
        XCTAssertEqual(q.map { $0.value }, ["The Matrix", "1999"])
        XCTAssertEqual(MatchCore.query("Matrix", year: "", first: false).map { $0.value }, ["Matrix", ""], "inget år = alla år")
        XCTAssertEqual(MatchCore.query("Matrix", year: "abc", first: false).map { $0.value }, ["Matrix", ""])
    }

    func testYear() {
        XCTAssertEqual(MatchCore.parseYear(" 2012 "), 2012)
        XCTAssertNil(MatchCore.parseYear(""))
        XCTAssertNil(MatchCore.parseYear("99"))
        XCTAssertNil(MatchCore.parseYear("12345"))
        XCTAssertNil(MatchCore.parseYear("1066"))
        XCTAssertTrue(MatchCore.canSearch(" x "))
        XCTAssertFalse(MatchCore.canSearch("   "))
    }

    func testBodies() throws {
        XCTAssertEqual(MatchCore.pickBody(603)["tmdbId"] as? Int, 603)
        XCTAssertEqual(MatchCore.unlockBody()["unlock"] as? Bool, true)
        let data = try JSONSerialization.data(withJSONObject: MatchCore.pickBody(603))
        XCTAssertEqual(String(decoding: data, as: UTF8.self), #"{"tmdbId":603}"#)
    }

    func testDecodeAndFields() throws {
        let json = #"{"current":603,"locked":true,"query":{"q":"Matrix","year":1999},"results":[{"id":603,"title":"Matrix","year":1999,"original":"The Matrix","overview":"Neo","poster":"https://image.tmdb.org/t/p/w154/m.jpg","backdrop":"https://image.tmdb.org/t/p/w780/b.jpg"},{"id":604,"title":"Matrix Reloaded","year":null,"original":"Matrix Reloaded","overview":"","poster":null}]}"#
        let r = try JSONDecoder().decode(MatchReply.self, from: Data(json.utf8))
        XCTAssertEqual(r.results?.count, 2)
        XCTAssertTrue(MatchCore.isCurrent(r.results![0], r))
        XCTAssertFalse(MatchCore.isCurrent(r.results![1], r))
        let f = MatchCore.fields(r, title: "Fel titel", year: 2020)
        XCTAssertEqual(f.q, "Matrix")
        XCTAssertEqual(f.year, "1999")
        XCTAssertEqual(MatchCore.lockText(r), "Matchningen är låst och ändras inte vid omskanning.")
        // Utan år från servern: tomt år (inte titelns år, som kanske är fel)
        let noYear = try JSONDecoder().decode(MatchReply.self, from: Data(#"{"current":null,"locked":false,"query":{"q":"Shrek","year":null},"results":[]}"#.utf8))
        XCTAssertEqual(MatchCore.fields(noYear, title: "X", year: 2001).year, "")
        XCTAssertNil(MatchCore.lockText(noYear))
        XCTAssertFalse(MatchCore.isCurrent(hit(1, "A"), noYear), "ingen matchning nu")
        // Äldre server utan query: titelns namn och år
        let old = try JSONDecoder().decode(MatchReply.self, from: Data(#"{"current":1,"locked":false,"results":[]}"#.utf8))
        let g = MatchCore.fields(old, title: "Shrek", year: 2001)
        XCTAssertEqual(g.q, "Shrek")
        XCTAssertEqual(g.year, "2001")
    }

    func testTexts() {
        XCTAssertEqual(MatchCore.title(isShow: false), "Välj rätt film")
        XCTAssertEqual(MatchCore.title(isShow: true), "Välj rätt serie")
        XCTAssertEqual(MatchCore.buttonTitle(), "Fel titel?")
        XCTAssertEqual(MatchCore.detail(hit(1, "Matrix", year: 1999, original: "The Matrix")), "1999 · The Matrix")
        XCTAssertEqual(MatchCore.detail(hit(1, "Matrix", year: 1999, original: "Matrix")), "1999", "samma originaltitel visas inte")
        XCTAssertEqual(MatchCore.detail(hit(1, "Matrix")), "")
        XCTAssertNil(MatchCore.overview(hit(1, "A", overview: "  ")))
        XCTAssertEqual(MatchCore.overview(hit(1, "A", overview: " Neo ")), "Neo")
        XCTAssertEqual(MatchCore.accessibilityLabel(hit(1, "Matrix", year: 1999, original: "The Matrix"), current: true), "Matrix, 1999, The Matrix, vald nu")
        XCTAssertEqual(MatchCore.accessibilityLabel(hit(1, "Matrix"), current: false), "Matrix")
    }

    func testPoster() {
        let p = "https://image.tmdb.org/t/p/w154/m.jpg"
        XCTAssertEqual(MatchCore.posterURL(p)?.absoluteString, p)
        XCTAssertEqual(MatchCore.posterURL(p, large: true)?.absoluteString, "https://image.tmdb.org/t/p/w342/m.jpg")
        XCTAssertNil(MatchCore.posterURL("http://example.com/m.jpg"), "bara TMDB:s https")
        XCTAssertNil(MatchCore.posterURL(nil))
    }
}
