import XCTest

// Bildundertexter som appen ritar själv (Shared/BitmapSubCore.swift): tidslistan från servern (server/pgs.js),
// tidsuppslaget, adresserna och var bilden ritas (samma regler som webbspelaren, web/js/player/subs.js).
// Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class BitmapSubCoreTests: XCTestCase {
    private let list = #"""
    {"w":1920,"h":1080,"done":false,"error":null,"upto":20,
     "cues":[{"s":12,"e":14,"i":[[510,950,900,70,2]]},{"s":1,"e":3,"i":[[100,900,8,2,0],[100,100,8,2,1]]},
             {"s":20,"e":null,"i":[[0,0,10,10,3]]},{"s":30,"e":31,"i":[]},{"s":"x","i":[[0,0,1,1,4]]},{"s":40,"i":[[0,0,0,5,5],[1,2,3]]}]}
    """#

    func testTidslistan() throws {
        let ix = try XCTUnwrap(BitmapSubCore.parse(Data(list.utf8)))
        XCTAssertEqual(ix.w, 1920); XCTAssertEqual(ix.h, 1080)
        XCTAssertFalse(ix.done); XCTAssertNil(ix.error)
        XCTAssertEqual(ix.cues.map(\.start), [1, 12, 20], "sorterad; tomma och trasiga visningar hoppas över")
        XCTAssertEqual(ix.cues[0].pieces, [BitmapSubCore.Piece(x: 100, y: 900, w: 8, h: 2, n: 0), BitmapSubCore.Piece(x: 100, y: 100, w: 8, h: 2, n: 1)])
        XCTAssertNil(ix.cues[2].end)
        XCTAssertEqual(ix.cues[2].stop, 25, "utan slut: 5 s")
        XCTAssertNil(BitmapSubCore.parse(Data("[]".utf8)))
        XCTAssertNil(BitmapSubCore.parse(Data("inte json".utf8)))
        let err = try XCTUnwrap(BitmapSubCore.parse(Data(#"{"done":true,"error":"Kunde inte läsa undertexten","cues":[]}"#.utf8)))
        XCTAssertTrue(err.done); XCTAssertEqual(err.error, "Kunde inte läsa undertexten"); XCTAssertEqual(err.w, 0)
    }

    func testTidsuppslag() throws {
        let cues = try XCTUnwrap(BitmapSubCore.parse(Data(list.utf8))).cues
        XCTAssertNil(BitmapSubCore.find(cues, at: 0.5))
        XCTAssertEqual(BitmapSubCore.find(cues, at: 1), 0)
        XCTAssertEqual(BitmapSubCore.find(cues, at: 2.99), 0)
        XCTAssertNil(BitmapSubCore.find(cues, at: 3), "slutet är inte med")
        XCTAssertNil(BitmapSubCore.find(cues, at: 11))
        XCTAssertEqual(BitmapSubCore.find(cues, at: 13), 1)
        XCTAssertEqual(BitmapSubCore.find(cues, at: 24.9), 2)
        XCTAssertNil(BitmapSubCore.find(cues, at: 26))
        XCTAssertNil(BitmapSubCore.find(cues, at: .nan))
        XCTAssertNil(BitmapSubCore.find([], at: 5))
        XCTAssertEqual(BitmapSubCore.upcoming(cues, after: 0), [2, 3])
        XCTAssertEqual(BitmapSubCore.upcoming(cues, after: nil, count: 1), [0, 1])
        XCTAssertEqual(BitmapSubCore.upcoming(cues, after: 2), [])
    }

    func testAdresser() {
        let u = "/api/stream/7/pgs/e3?v=123&t=abc"
        XCTAssertEqual(BitmapSubCore.imageURL(u, n: 5), "/api/stream/7/pgs/e3/5.png?v=123&t=abc")
        XCTAssertEqual(BitmapSubCore.imageURL("/api/stream/7/pgs/e3", n: 0), "/api/stream/7/pgs/e3/0.png")
        XCTAssertEqual(BitmapSubCore.indexURL(u, pos: 61.7), u + "&pos=61")
        XCTAssertEqual(BitmapSubCore.indexURL("/a", pos: -3), "/a?pos=0")
    }

    func testValetAvSpar() throws {
        let tracks = try JSONDecoder().decode([BitmapSubCore.Track].self, from: Data(#"""
        [{"id":"e3","url":"/api/stream/7/pgs/e3?t=a","label":"Svenska (bild)","lang":"swe","forced":false},{"id":"e4","url":"/api/stream/7/pgs/e4"}]
        """#.utf8))
        XCTAssertEqual(BitmapSubCore.track(tracks, id: "e4", label: nil)?.url, "/api/stream/7/pgs/e4")
        XCTAssertEqual(BitmapSubCore.track(tracks, id: "e9", label: "Svenska (bild)")?.id, "e3", "annan version: samma namn")
        XCTAssertNil(BitmapSubCore.track(tracks, id: "e9", label: "Engelska"))
        XCTAssertTrue(BitmapSubCore.drawsItself(tracks, id: "e3", label: nil, burn: nil))
        XCTAssertFalse(BitmapSubCore.drawsItself(tracks, id: "e3", label: nil, burn: "e3"), "äldre server brände in den")
        XCTAssertFalse(BitmapSubCore.drawsItself(tracks, id: "e5", label: nil, burn: nil), "DVD-undertext: bränns in av servern")
    }

    private func assertRect(_ r: BitmapSubCore.Rect?, _ x: Double, _ y: Double, _ w: Double, _ h: Double, _ msg: String = "", line: UInt = #line) {
        guard let r else { return XCTFail("ingen rektangel " + msg, line: line) }
        XCTAssertEqual(r.x, x, accuracy: 0.01, msg, line: line); XCTAssertEqual(r.y, y, accuracy: 0.01, msg, line: line)
        XCTAssertEqual(r.w, w, accuracy: 0.01, msg, line: line); XCTAssertEqual(r.h, h, accuracy: 0.01, msg, line: line)
    }

    func testPlacering() {
        let p = BitmapSubCore.Piece(x: 510, y: 950, w: 900, h: 70, n: 0)
        let area = (w: 1920.0, h: 1080.0)
        // 16:9-film i en bredare vy: svarta kanter till vänster och höger
        let c = (w: 1000.0, h: 500.0), v = (w: 3840.0, h: 2160.0)
        assertRect(BitmapSubCore.place(p, area: area, container: c, video: v), 291.67, 439.81, 416.67, 32.41)
        assertRect(BitmapSubCore.place(p, area: area, container: c, video: v, minBottom: 100), 291.67, 367.59, 416.67, 32.41, "lyfts över reglagen")
        assertRect(BitmapSubCore.place(p, area: area, container: c, video: v, scale: 2), 83.33, 407.41, 833.33, 64.81, "större text runt nederkanten")
        // Bilder högt upp skalas och lyfts inte
        let top = BitmapSubCore.Piece(x: 510, y: 50, w: 900, h: 70, n: 1)
        assertRect(BitmapSubCore.place(top, area: area, container: c, video: v, scale: 2, minBottom: 100), 291.67, 23.15, 416.67, 32.41)
        // Beskuren film (1920×800) med undertext för 1920×1080: texten i den svarta kanten, inte ihoptryckt
        assertRect(BitmapSubCore.place(p, area: area, container: (w: 1920, h: 1080), video: (w: 1920, h: 800)), 510, 950, 900, 70)
        // Fyller vyn (iPhone, nyp): bilden beskärs i sidled och undertexten följer bilden, men stannar i vyn
        assertRect(BitmapSubCore.place(p, area: area, container: (w: 2000, h: 900), video: v, fill: true), 531.25, 827.08, 937.5, 72.92)
        XCTAssertNil(BitmapSubCore.place(p, area: area, container: (w: 0, h: 0), video: v))
        XCTAssertNil(BitmapSubCore.place(p, area: (w: 0, h: 0), container: c, video: (w: 0, h: 0)))
    }
}
