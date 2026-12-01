import XCTest

// Blanda en serie (Shared/ShuffleCore.swift). Körs i målet CoreTests (macOS, bara de rena kärnorna) av
// .github/workflows/apple.yml. Samma fall som Expo-appen (test/expo-shuffle.test.js) och Android-appen
// (ShuffleCoreTest.kt); serverns svar och adresserna provas mot en riktig server i test/api-contract.test.js.

final class ShuffleCoreTests: XCTestCase {
    private func start(_ json: String) throws -> ShuffleStart {
        try JSONDecoder().decode(ShuffleStart.self, from: Data(json.utf8))
    }

    func testKnapparnaSomWebben() {
        typealias B = ShuffleCore.Buttons
        XCTAssertEqual(ShuffleCore.buttons(seasons: [1, 1, 2], season: 1), B(show: true, season: true))
        XCTAssertEqual(ShuffleCore.buttons(seasons: [1, 1, 2], season: 2), B(show: true, season: false), "säsongen har ett avsnitt")
        XCTAssertEqual(ShuffleCore.buttons(seasons: [1, 1, 1], season: 1), B(show: true, season: false), "en säsong: Blanda räcker")
        XCTAssertEqual(ShuffleCore.buttons(seasons: [1], season: 1), B(show: false, season: false), "ett avsnitt")
        XCTAssertEqual(ShuffleCore.buttons(seasons: [], season: nil), B(show: false, season: false))
        XCTAssertEqual(ShuffleCore.buttons(seasons: [0, 0, 1, 1], season: 0), B(show: true, season: true), "specialavsnitten för sig")
        XCTAssertEqual(ShuffleCore.buttons(seasons: [nil, nil, 1], season: 0), B(show: true, season: true), "saknad säsong = 0")
    }

    func testAdresserna() {
        XCTAssertEqual(ShuffleCore.startPath(show: 7), "/api/items/7/shuffle")
        XCTAssertEqual(ShuffleCore.startQuery(season: nil), [])
        XCTAssertEqual(ShuffleCore.startQuery(season: 2), [URLQueryItem(name: "season", value: "2")])
        XCTAssertEqual(ShuffleCore.startQuery(season: 0), [URLQueryItem(name: "season", value: "0")], "specialavsnitten")
        XCTAssertEqual(ShuffleCore.startQuery(season: -1), [])
        XCTAssertEqual(ShuffleCore.itemQuery(nil), [])
        XCTAssertEqual(ShuffleCore.itemQuery(""), [])
        XCTAssertEqual(ShuffleCore.itemQuery("123456789.2"), [URLQueryItem(name: "shuffle", value: "123456789.2")])
        XCTAssertEqual(ShuffleCore.itemQuery(String(repeating: "x", count: 65)), [], "orimligt lång nyckel skickas inte")
    }

    func testStarten() throws {
        let r = try start(#"{"item":{"id":1},"play":{"id":12,"season":1,"episode":2,"title":"Andra"},"shuffle":"42"}"#)
        XCTAssertEqual(r, ShuffleStart(play: ShufflePlay(id: 12, season: 1, episode: 2), shuffle: "42"))
        XCTAssertEqual(ShuffleCore.start(r)?.id, 12)
        XCTAssertEqual(ShuffleCore.start(r)?.key, "42")
        XCTAssertNil(ShuffleCore.start(nil))
        XCTAssertNil(ShuffleCore.start(try start(#"{"play":{"id":12},"shuffle":""}"#)), "tom nyckel")
        XCTAssertThrowsError(try start(#"{"play":{"id":12}}"#), "utan nyckel startar inget")
        XCTAssertThrowsError(try start(#"{"play":{"id":12},"shuffle":42}"#), "nyckeln är en sträng")
    }

    func testBaraNarServernFoljdeNyckeln() {
        XCTAssertTrue(ShuffleCore.active(kind: "episode", shuffle: "42.1"))
        XCTAssertFalse(ShuffleCore.active(kind: "episode", shuffle: nil), "äldre server eller ogiltig nyckel: vanlig ordning")
        XCTAssertFalse(ShuffleCore.active(kind: "episode", shuffle: ""))
        XCTAssertFalse(ShuffleCore.active(kind: "movie", shuffle: "42"), "bara avsnitt")
        XCTAssertFalse(ShuffleCore.active(kind: nil, shuffle: "42"))
    }

    func testFramsteget() {
        var on: [String: Any] = ["position": 4.5, "duration": 12.0]
        ShuffleCore.mark(&on, shuffled: true)
        XCTAssertEqual(on["shuffle"] as? Bool, true)
        var off: [String: Any] = ["position": 4.5, "duration": 12.0]
        ShuffleCore.mark(&off, shuffled: false)
        XCTAssertNil(off["shuffle"], "inget shuffle-fält alls utan blandning")
        XCTAssertEqual(off.count, 2)
    }
}
