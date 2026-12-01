import XCTest

// Sök, spellistor och låtradio i musiken (Shared/MusicBrowseCore.swift). Körs i målet CoreTests (macOS, bara de rena
// kärnorna) av .github/workflows/apple.yml.

final class MusicBrowseCoreTests: XCTestCase {
    func testSearchText() {
        XCTAssertNil(MusicSearchText.query(""))
        XCTAssertNil(MusicSearchText.query("  a  "), "en bokstav: ingen sökning")
        XCTAssertEqual(MusicSearchText.query("  abba \n"), "abba")
        XCTAssertEqual(MusicSearchText.query("U2"), "U2")
        XCTAssertEqual(MusicSearchText.query(String(repeating: "x", count: 150))?.count, 100, "servern läser 100 tecken")
    }

    func testPlaylistName() {
        XCTAssertNil(PlaylistEdit.name("   "))
        XCTAssertEqual(PlaylistEdit.name("  Bilen "), "Bilen")
        XCTAssertEqual(PlaylistEdit.name(String(repeating: "å", count: 120))?.count, 100)
    }

    func testCreateBody() throws {
        XCTAssertNil(PlaylistEdit.create(name: " ", trackIds: [1]), "namn krävs (servern svarar 400)")
        let b = try XCTUnwrap(PlaylistEdit.create(name: " Resan ", trackIds: [5, 0, -1, 7]))
        XCTAssertEqual(b["name"] as? String, "Resan")
        XCTAssertEqual(b["trackIds"] as? [Int], [5, 7])
        XCTAssertEqual(PlaylistEdit.create(name: "Tom")?["trackIds"] as? [Int], [], "en ny tom spellista")
    }

    func testAddBody() {
        XCTAssertEqual(PlaylistEdit.add([3, 4])?["trackIds"] as? [Int], [3, 4])
        XCTAssertNil(PlaylistEdit.add([]))
        XCTAssertNil(PlaylistEdit.add([0]))
    }

    func testRemoveFromPlaylist() {
        XCTAssertEqual(PlaylistEdit.remove([10, 20, 30], at: IndexSet(integer: 1))?["trackIds"] as? [Int], [10, 30])
        XCTAssertEqual(PlaylistEdit.remove([10, 20, 30], at: IndexSet([0, 2]))?["trackIds"] as? [Int], [20])
        XCTAssertEqual(PlaylistEdit.remove([10], at: IndexSet(integer: 0))?["trackIds"] as? [Int], [], "sista låten: tom lista")
        // Samma låt två gånger: bara platsen tas bort, inte alla med samma id
        XCTAssertEqual(PlaylistEdit.remove([10, 20, 10], at: IndexSet(integer: 2))?["trackIds"] as? [Int], [10, 20])
        XCTAssertNil(PlaylistEdit.remove([10, 20], at: IndexSet(integer: 2)), "utanför listan")
        XCTAssertNil(PlaylistEdit.remove([10, 20], at: IndexSet()))
    }

    func testRadioStartBody() throws {
        let b = try XCTUnwrap(MusicRadioFill.startBody(.init(trackId: 42)))
        XCTAssertEqual(b["trackId"] as? Int, 42)
        XCTAssertEqual(b["count"] as? Int, 25)
        XCTAssertNil(b["albumId"])
        XCTAssertEqual(MusicRadioFill.startBody(.init(albumId: 7))?["albumId"] as? Int, 7)
        XCTAssertEqual(MusicRadioFill.startBody(.init(artistId: 3))?["artistId"] as? Int, 3)
        XCTAssertNil(MusicRadioFill.startBody(.init()), "ingen start")
        XCTAssertNil(MusicRadioFill.startBody(.init(trackId: 0)))
    }

    func testRadioRefillWhenThreeLeft() {
        XCTAssertFalse(MusicRadioFill.due(count: 25, index: 0))
        XCTAssertFalse(MusicRadioFill.due(count: 25, index: 21), "fyra kvar")
        XCTAssertTrue(MusicRadioFill.due(count: 25, index: 22), "tre kvar (som webben: queue.length - i <= 3)")
        XCTAssertTrue(MusicRadioFill.due(count: 25, index: 24), "sista låten")
        XCTAssertTrue(MusicRadioFill.due(count: 1, index: 0))
        XCTAssertFalse(MusicRadioFill.due(count: 0, index: 0))
        XCTAssertFalse(MusicRadioFill.due(count: 5, index: 5))
        XCTAssertFalse(MusicRadioFill.due(count: 5, index: -1))
    }

    func testRadioMoreBody() throws {
        let ids = Array(1...50)
        let b = try XCTUnwrap(MusicRadioFill.moreBody(.init(albumId: 9), ids: ids, index: 47))
        XCTAssertEqual(b["albumId"] as? Int, 9)
        XCTAssertEqual(b["count"] as? Int, 20)
        XCTAssertEqual(b["history"] as? [Int], Array(19...48), "de senaste 30 som spelats, låten som spelas sist")
        XCTAssertEqual(b["exclude"] as? [Int], ids, "hela kön")
        XCTAssertEqual(MusicRadioFill.moreBody(.init(trackId: 1), ids: [5, 6], index: 0)?["history"] as? [Int], [5])
        let long = Array(1...1500)
        XCTAssertEqual((MusicRadioFill.moreBody(.init(trackId: 1), ids: long, index: 1499)?["exclude"] as? [Int])?.first, 501, "de sista 1000")
        XCTAssertNil(MusicRadioFill.moreBody(.init(), ids: ids, index: 0))
        XCTAssertNil(MusicRadioFill.moreBody(.init(trackId: 1), ids: ids, index: 50))
        XCTAssertNil(MusicRadioFill.moreBody(.init(trackId: 1), ids: [], index: 0))
    }

    func testRadioAppendSkipsDuplicates() {
        XCTAssertEqual(MusicRadioFill.appending([1, 2, 3], [3, 4, 4, 5, 1], id: { $0 }), [1, 2, 3, 4, 5])
        XCTAssertEqual(MusicRadioFill.appending([Int](), [7, 7], id: { $0 }), [7])
        XCTAssertEqual(MusicRadioFill.appending([1], [], id: { $0 }), [1])
    }
}
