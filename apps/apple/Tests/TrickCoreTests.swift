import XCTest

// Förhandsbilderna vid spolning (Shared/TrickCore.swift). Alla fall i test/fixtures/trickplay.json, som
// test/expo-trickplay.test.js räknar fram med Expo-appens trickcore.ts och kontrollerar mot webbens regel och
// Windows-appen. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class TrickCoreTests: XCTestCase {
    private let tp = TrickCore.Info(interval: 10, w: 240, h: 136, cols: 10, rows: 10, count: 253, first: 1)

    /// test/fixtures/trickplay.json i repot (tre mappar upp från den här filen)
    private func fixture() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("test/fixtures/trickplay.json")
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func info(_ v: Any?) throws -> TrickCore.Info {
        let o = try XCTUnwrap(v as? [String: Any])
        func i(_ k: String) throws -> Int { try XCTUnwrap(o[k] as? NSNumber, k).intValue }
        return TrickCore.Info(interval: try i("interval"), w: try i("w"), h: try i("h"), cols: try i("cols"), rows: try i("rows"),
                              count: try i("count"), first: try i("first"))
    }

    /// Ett tal ur fixturen; null (NSNull) eller saknas = nil
    private func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }

    func testBildenUrArken() {
        XCTAssertEqual(TrickCore.tile(tp, at: 0), TrickCore.Tile(sheet: 1, x: 0, y: 0, w: 240, h: 136))
        XCTAssertEqual(TrickCore.tile(tp, at: 195), TrickCore.Tile(sheet: 1, x: 2160, y: 136, w: 240, h: 136), "bild 19: rad 1, kolumn 9")
        XCTAssertEqual(TrickCore.tile(tp, at: 1000), TrickCore.Tile(sheet: 2, x: 0, y: 0, w: 240, h: 136), "bild 100: nästa ark")
        XCTAssertEqual(TrickCore.tile(tp, at: 99999), TrickCore.Tile(sheet: 3, x: 480, y: 680, w: 240, h: 136), "efter slutet: sista bilden")
        XCTAssertEqual(TrickCore.tile(tp, at: .nan).sheet, 1)
        XCTAssertEqual(TrickCore.path(item: 7, sheet: 2), "/api/items/7/trickplay/2")
        XCTAssertNil(TrickCore.parse(Data("x".utf8)))
        XCTAssertEqual(TrickCore.parse(Data(#"{"interval":10,"w":240,"h":100,"cols":10,"rows":10,"count":4}"#.utf8))?.first, 1)
    }

    func testFallenIFixturen() throws {
        let f = try fixture()
        XCTAssertEqual(num(f["showSeconds"]), TrickCore.showSeconds)
        let tiles = try XCTUnwrap(f["tile"] as? [[String: Any]])
        XCTAssertFalse(tiles.isEmpty)
        for c in tiles {
            let t = TrickCore.tile(try info(c["info"]), at: num(c["t"]) ?? .nan)
            XCTAssertEqual([t.sheet, t.x, t.y], [c["sheet"], c["x"], c["y"]].map { ($0 as? NSNumber)?.intValue ?? -1 }, "\(c)")
        }
        let parse = try XCTUnwrap(f["parse"] as? [[String: Any]])
        for c in parse {
            let got = TrickCore.parse(object: c["json"])
            if c["out"] is NSNull { XCTAssertNil(got, "\(c)") } else { XCTAssertEqual(got, try info(c["out"]), "\(c)") }
        }
        let show = try XCTUnwrap(f["show"] as? [[String: Any]])
        for c in show {
            let o = try XCTUnwrap(c["o"] as? [String: Any])
            let jump = o["jump"] as? [String: Any]
            let got = TrickCore.show(hold: num(o["hold"]), jumpPos: num(jump?["pos"]), jumpAt: num(jump?["at"]), now: num(c["now"]) ?? 0)
            XCTAssertEqual(got, num(c["out"]), "\(c)")
        }
    }
}
