import XCTest

// Musikens kö (Shared/MusicQueueCore.swift): nästa låt, förladdningen, fel och kön på servern. Körs i målet CoreTests
// (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class MusicQueueCoreTests: XCTestCase {
    func testNextInQueue() {
        XCTAssertEqual(MusicNext.after(0, count: 3), 1)
        XCTAssertEqual(MusicNext.after(1, count: 3), 2)
        XCTAssertNil(MusicNext.after(2, count: 3), "sista låten: kön är slut")
        XCTAssertEqual(MusicNext.after(2, count: 3, repeating: true), 0, "upprepning: från början")
        XCTAssertNil(MusicNext.after(0, count: 1, repeating: true), "en ensam låt upprepas inte (som webben)")
        XCTAssertNil(MusicNext.after(0, count: 0))
        XCTAssertNil(MusicNext.after(-1, count: 3))
        XCTAssertNil(MusicNext.after(3, count: 3))
    }

    func testPreloadThirtySecondsBeforeTheEnd() {
        XCTAssertFalse(MusicNext.shouldPreload(remaining: 120))
        XCTAssertFalse(MusicNext.shouldPreload(remaining: 30.5))
        XCTAssertTrue(MusicNext.shouldPreload(remaining: 30))
        XCTAssertTrue(MusicNext.shouldPreload(remaining: 2))
        XCTAssertTrue(MusicNext.shouldPreload(remaining: 0))
        XCTAssertTrue(MusicNext.shouldPreload(remaining: nil), "okänd längd: direkt, annars blir det ett glapp")
        XCTAssertTrue(MusicNext.shouldPreload(remaining: .nan))
    }

    func testFailureTriesNextThenStops() {
        XCTAssertEqual(MusicFailure.step(failedAt: 0, inRow: 1, count: 10), .tryNext(1))
        XCTAssertEqual(MusicFailure.step(failedAt: 1, inRow: 2, count: 10), .tryNext(2))
        XCTAssertEqual(MusicFailure.step(failedAt: 2, inRow: 3, count: 10), .stop, "tre fel i rad: musiken stannar")
        XCTAssertEqual(MusicFailure.step(failedAt: 9, inRow: 1, count: 10), .stop, "sista låten: inget mer att prova")
        XCTAssertEqual(MusicFailure.step(failedAt: 9, inRow: 1, count: 10, repeating: true), .tryNext(0))
        XCTAssertEqual(MusicFailure.step(failedAt: 1, inRow: 2, count: 2, repeating: true), .stop, "varje låt har provats")
        XCTAssertEqual(MusicFailure.step(failedAt: 0, inRow: 1, count: 1), .stop)
    }

    func testBodyForPut() throws {
        let b = try XCTUnwrap(MusicQueueSync.body(ids: [5, 7, 9], idx: 1, pos: 12.345, uid: 3))
        XCTAssertEqual(b["uid"] as? Int, 3)
        XCTAssertEqual(b["ids"] as? [Int], [5, 7, 9])
        XCTAssertEqual(b["idx"] as? Int, 1)
        XCTAssertEqual(b["pos"] as? Double, 12.3)
        XCTAssertEqual(b["repeat"] as? Bool, false)
        XCTAssertNil(b["radio"])
        // Går att skicka som JSON (AppModel.put använder JSONSerialization)
        XCTAssertTrue(JSONSerialization.isValidJSONObject(b))
    }

    func testBodyRejectsWhatServerRejects() {
        XCTAssertNil(MusicQueueSync.body(ids: [], idx: 0, pos: 0, uid: 1), "tom kö")
        XCTAssertNil(MusicQueueSync.body(ids: [1, 2], idx: 2, pos: 0, uid: 1), "platsen utanför kön")
        XCTAssertNil(MusicQueueSync.body(ids: [1, 0], idx: 0, pos: 0, uid: 1), "id 0")
        XCTAssertEqual(MusicQueueSync.body(ids: [1], idx: 0, pos: -4, uid: 1)?["pos"] as? Double, 0)
        XCTAssertEqual(MusicQueueSync.body(ids: [1], idx: 0, pos: .infinity, uid: 1)?["pos"] as? Double, 0)
    }

    func testRadioIsKept() throws {
        let r = MusicRadio(seed: .init(trackId: 42), name: "Låtradio")
        let b = try XCTUnwrap(MusicQueueSync.body(ids: [1, 2], idx: 0, pos: 0, uid: 1, repeating: true, radio: r))
        XCTAssertEqual(b["repeat"] as? Bool, true)
        let radio = try XCTUnwrap(b["radio"] as? [String: Any])
        XCTAssertEqual((radio["seed"] as? [String: Any])?["trackId"] as? Int, 42)
        XCTAssertEqual(radio["name"] as? String, "Låtradio")
        XCTAssertNil(MusicQueueSync.body(ids: [1], idx: 0, pos: 0, uid: 1, radio: MusicRadio(seed: .init()))?["radio"], "radio utan start skickas inte")
        // Servern skickar radion som { seed: { trackId }, name }
        let decoded = try JSONDecoder().decode(MusicRadio.self, from: Data(#"{"seed":{"albumId":7},"name":"Album"}"#.utf8))
        XCTAssertEqual(decoded, MusicRadio(seed: .init(albumId: 7), name: "Album"))
    }

    func testLongQueueWindowLikeServer() {
        // Som server/musicqueue.js: from = max(0, min(idx - 200, antal - 1000))
        let long = Array(1...3000)
        let w = MusicQueueSync.window(long, idx: 800)
        XCTAssertEqual(w.ids.count, 1000)
        XCTAssertEqual(w.ids.first, 601, "200 låtar före platsen")
        XCTAssertEqual(w.ids[w.idx], 801, "platsen pekar på samma låt")
        let ids = Array(1...1500)
        let near = MusicQueueSync.window(ids, idx: 800)
        XCTAssertEqual(near.ids.first, 501, "nära slutet: fönstret slutar med kön, fler än 200 före")
        XCTAssertEqual(near.ids[near.idx], 801)
        let end = MusicQueueSync.window(ids, idx: 1499)
        XCTAssertEqual(end.ids.first, 501)
        XCTAssertEqual(end.ids[end.idx], 1500)
        let start = MusicQueueSync.window(ids, idx: 10)
        XCTAssertEqual(start.ids.first, 1)
        XCTAssertEqual(start.idx, 10)
        XCTAssertEqual(MusicQueueSync.window([1, 2, 3], idx: 2).ids, [1, 2, 3])
    }

    func testSaveEveryTwentySeconds() {
        XCTAssertFalse(MusicQueueSync.due(last: 100, now: 119))
        XCTAssertTrue(MusicQueueSync.due(last: 100, now: 120))
        XCTAssertTrue(MusicQueueSync.due(last: 0, now: 1_700_000_000))
    }

    func testRestore() {
        XCTAssertNil(MusicQueueSync.restoreIndex(-1, count: 0), "ingen kö")
        XCTAssertNil(MusicQueueSync.restoreIndex(0, count: 0))
        XCTAssertEqual(MusicQueueSync.restoreIndex(2, count: 5), 2)
        XCTAssertEqual(MusicQueueSync.restoreIndex(9, count: 5), 4)
        XCTAssertEqual(MusicQueueSync.restoreIndex(nil, count: 5), 0)
        XCTAssertEqual(MusicQueueSync.restorePos(61.27, duration: 200), 61.3)
        XCTAssertEqual(MusicQueueSync.restorePos(199.5, duration: 200), 0, "nästan slut: från början")
        XCTAssertEqual(MusicQueueSync.restorePos(50, duration: nil), 50)
        XCTAssertEqual(MusicQueueSync.restorePos(nil, duration: 200), 0)
    }
}
