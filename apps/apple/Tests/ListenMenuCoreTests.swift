import XCTest

// Fortsätt lyssna (Shared/ListenMenuCore.swift): anropen för Markera som färdig, Markera som ej påbörjad och Ta bort,
// stegen för Ångra och vilka val menyn visar. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml; samma
// Ångra-steg provas mot en riktig server i test/apple-listen-menu.test.js.

final class ListenMenuCoreTests: XCTestCase {
    func testPathsAndBodies() {
        let f = ListenMenuCore.call(.finished, kind: .book, id: 7)
        XCTAssertEqual(f.path, "/api/audiobooks/book/7/watched")
        XCTAssertEqual(f.body as NSDictionary, ["watched": true] as NSDictionary)
        let n = ListenMenuCore.call(.notStarted, kind: .episode, id: 3)
        XCTAssertEqual(n.path, "/api/podcasts/episodes/3/watched")
        XCTAssertEqual(n.body as NSDictionary, ["watched": false] as NSDictionary)
        let r = ListenMenuCore.call(.remove, kind: .episode, id: 3)
        XCTAssertEqual(r.path, "/api/podcasts/episodes/3/continue")
        XCTAssertEqual(r.body as NSDictionary, ["hide": true] as NSDictionary)
    }

    func testUndoRemoveOnlyShowsAgain() {
        XCTAssertEqual(ListenMenuCore.undo(.remove, kind: .book, id: 7, prev: nil), [ListenCall(path: "/api/audiobooks/book/7/continue", hide: false)])
    }

    func testUndoFinishedGivesBackThePosition() {
        let prev = ListenPrev(position: 1000, finished: false, played: nil, hidden: false)
        let steps = ListenMenuCore.undo(.finished, kind: .book, id: 7, prev: prev)
        XCTAssertEqual(steps, [ListenCall(path: "/api/audiobooks/book/7/watched", watched: false),
                               ListenCall(path: "/api/audiobooks/book/7/continue", hide: false, position: 1000)])
        XCTAssertEqual(steps[1].body as NSDictionary, ["hide": false, "position": 1000.0] as NSDictionary)
    }

    func testUndoNotStartedOnAFinishedBookOrPlayedEpisode() {
        XCTAssertEqual(ListenMenuCore.undo(.notStarted, kind: .book, id: 7, prev: ListenPrev(position: 0, finished: true, played: nil, hidden: false)),
                       [ListenCall(path: "/api/audiobooks/book/7/watched", watched: true)])
        XCTAssertEqual(ListenMenuCore.undo(.notStarted, kind: .episode, id: 2, prev: ListenPrev(position: 0, finished: nil, played: true, hidden: false)),
                       [ListenCall(path: "/api/podcasts/episodes/2/watched", watched: true)])
    }

    func testUndoKeepsAHiddenBookHidden() {
        let steps = ListenMenuCore.undo(.finished, kind: .book, id: 7, prev: ListenPrev(position: 50, finished: false, played: nil, hidden: true))
        XCTAssertEqual(steps.map(\.path), ["/api/audiobooks/book/7/watched", "/api/audiobooks/book/7/continue", "/api/audiobooks/book/7/continue"])
        XCTAssertEqual(steps.last?.hide, true)
    }

    func testNoUndoWithoutPrev() {
        XCTAssertEqual(ListenMenuCore.undo(.finished, kind: .book, id: 7, prev: nil), [])
    }

    func testPrevFromTheServer() throws {
        let book = try JSONDecoder().decode(ListenWatchedReply.self, from: Data(#"{"ok":true,"prev":{"position":12.5,"finished":false,"hidden":true}}"#.utf8))
        XCTAssertEqual(book.prev, ListenPrev(position: 12.5, finished: false, played: nil, hidden: true))
        let ep = try JSONDecoder().decode(ListenWatchedReply.self, from: Data(#"{"ok":true,"prev":{"position":0,"played":true,"hidden":false}}"#.utf8))
        XCTAssertEqual(ep.prev?.done, true)
    }

    func testChoices() {
        XCTAssertEqual(ListenMenuCore.choices(position: 600, done: false, inShelf: true), [.finished, .notStarted, .remove])
        XCTAssertEqual(ListenMenuCore.choices(position: 0, done: false, inShelf: false), [.finished], "inte påbörjad: bara färdig")
        XCTAssertEqual(ListenMenuCore.choices(position: 20, done: false, inShelf: false), [.finished, .notStarted], "under 30 s ligger den inte i hyllan")
        XCTAssertEqual(ListenMenuCore.choices(position: 0, done: true, inShelf: false), [.notStarted])
        XCTAssertEqual(ListenMenuCore.choices(position: 31, done: false, inShelf: false), [.finished, .notStarted, .remove])
    }
}
