import XCTest

/// Upprepning, blandning och ändringar i kön (MusicRepeat och MusicQueueEdit i MusicQueueCore.swift)
final class MusicQueueEditTests: XCTestCase {
    /// Förutsägbar slump för testerna
    struct Seeded: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; return state }
    }

    func testRepeatCycleAndServer() {
        XCTAssertEqual(MusicRepeat.off.next, .all)
        XCTAssertEqual(MusicRepeat.all.next, .one)
        XCTAssertEqual(MusicRepeat.one.next, .off)
        XCTAssertTrue(MusicRepeat.all.server)
        XCTAssertFalse(MusicRepeat.one.server, "samma låt sparas inte på servern")
        XCTAssertFalse(MusicRepeat.off.server)
    }

    func testRepeatAfterEnd() {
        XCTAssertEqual(MusicRepeat.off.afterEnd(1, count: 3), 2)
        XCTAssertNil(MusicRepeat.off.afterEnd(2, count: 3), "kön slut")
        XCTAssertEqual(MusicRepeat.all.afterEnd(2, count: 3), 0, "börjar om")
        XCTAssertEqual(MusicRepeat.one.afterEnd(2, count: 3), 2, "samma låt igen")
        XCTAssertEqual(MusicRepeat.one.afterEnd(0, count: 1), 0, "även en ensam låt")
        XCTAssertNil(MusicRepeat.one.afterEnd(5, count: 3), "utanför kön")
    }

    func testShuffleKeepsCurrentFirst() {
        var rng = Seeded(state: 42)
        let q = Array(1...20)
        let s = MusicQueueEdit.shuffled(q, current: 7, using: &rng)
        XCTAssertEqual(s.first, 8, "låten som spelas först")
        XCTAssertEqual(s.sorted(), q, "samma låtar")
        XCTAssertNotEqual(s, [8] + q.filter { $0 != 8 }, "resten blandad")
        let back = MusicQueueEdit.unshuffled(original: q, currentId: 13) { $0 }
        XCTAssertEqual(back.queue, q)
        XCTAssertEqual(back.index, 12)
        XCTAssertEqual(MusicQueueEdit.unshuffled(original: q, currentId: 99) { $0 }.index, 0)
    }

    func testMoveFollowsCurrent() {
        let q = ["a", "b", "c", "d", "e"]
        // d före b, c spelas
        var r = MusicQueueEdit.move(q, current: 2, from: [3], to: 1)
        XCTAssertEqual(r.queue, ["a", "d", "b", "c", "e"])
        XCTAssertEqual(r.current, 3)
        // b sist (to = count), c spelas
        r = MusicQueueEdit.move(q, current: 2, from: [1], to: 5)
        XCTAssertEqual(r.queue, ["a", "c", "d", "e", "b"])
        XCTAssertEqual(r.current, 1)
        // låten som spelas flyttas själv
        r = MusicQueueEdit.move(q, current: 0, from: [0], to: 3)
        XCTAssertEqual(r.queue, ["b", "c", "a", "d", "e"])
        XCTAssertEqual(r.current, 2)
        // ogiltigt: ingen ändring
        r = MusicQueueEdit.move(q, current: 1, from: [9], to: 0)
        XCTAssertEqual(r.queue, q)
        XCTAssertEqual(r.current, 1)
    }

    func testMoveInUpcomingList() {
        // Listan Nästa visar låtarna efter den som spelas (plats 1): rad 2 (e) flyttas före rad 0 (c)
        let q = ["a", "b", "c", "d", "e"]
        let from = MusicQueueEdit.upcoming([2], current: 1)
        let to = MusicQueueEdit.upcoming([0], current: 1)[0]
        let r = MusicQueueEdit.move(q, current: 1, from: from, to: to)
        XCTAssertEqual(r.queue, ["a", "b", "e", "c", "d"])
        XCTAssertEqual(r.current, 1)
    }

    func testRemoveKeepsCurrent() {
        let q = [10, 20, 30, 40]
        var r = MusicQueueEdit.remove(q, current: 2, at: [0, 3])
        XCTAssertEqual(r.queue, [20, 30])
        XCTAssertEqual(r.current, 1)
        r = MusicQueueEdit.remove(q, current: 2, at: [2])
        XCTAssertEqual(r.queue, q, "låten som spelas tas inte bort")
        XCTAssertEqual(r.current, 2)
    }

    func testPlayNext() {
        XCTAssertEqual(MusicQueueEdit.playNext([1, 2, 3], current: 0, items: [9]), [1, 9, 2, 3])
        XCTAssertEqual(MusicQueueEdit.playNext([1, 2, 3], current: 2, items: [8, 9]), [1, 2, 3, 8, 9])
        XCTAssertEqual(MusicQueueEdit.playNext([Int](), current: 0, items: [5]), [5])
    }
}
