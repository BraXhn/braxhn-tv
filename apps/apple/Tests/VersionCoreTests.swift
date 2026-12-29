import XCTest

// Val av version på titelsidan (Shared/VersionCore.swift): texterna, knappen och kroppen till PUT /api/items/:id/version.
// Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class VersionCoreTests: XCTestCase {
    private func v(_ id: Int, _ label: String, duration: Double? = nil, parts: Int? = nil, part: Int? = nil, complete: Bool? = nil,
                   file: String? = nil, folder: String? = nil) -> VersionInfo {
        VersionInfo(id: id, label: label, width: nil, height: nil, size: nil, duration: duration, file: file, folder: folder,
                    parts: parts, part: part, complete: complete)
    }

    func testText() {
        XCTAssertEqual(VersionCore.text(v(1, "1080p", duration: 5520)), "1080p · 1 h 32 min")
        XCTAssertEqual(VersionCore.text(v(2, "576p", duration: 5500, parts: 2)), "576p · 1 h 32 min · 2 delar")
        XCTAssertEqual(VersionCore.text(v(3, "576p", duration: 2760, part: 1, complete: false)), "576p · 46 min · bara del 1")
        XCTAssertEqual(VersionCore.text(v(4, "4K", duration: 1800, complete: false)), "4K · 30 min · kortare än filmen")
        XCTAssertEqual(VersionCore.text(v(5, "720p")), "720p", "okänd längd")
        XCTAssertEqual(VersionCore.text(v(6, "720p", parts: 1)), "720p", "en del är ingen delad film")
    }

    func testPlace() {
        XCTAssertEqual(VersionCore.place(v(1, "x", file: "Shrek 3.mkv", folder: "Shrek 1-4")), "Shrek 1-4 / Shrek 3.mkv")
        XCTAssertEqual(VersionCore.place(v(1, "x", file: "Shrek 3.mkv")), "Shrek 3.mkv")
        XCTAssertNil(VersionCore.place(v(1, "x")))
    }

    func testButton() {
        let two = VersionsReply(versions: [v(1, "576p", duration: 2760, part: 1), v(2, "1080p", duration: 5520)], version: 2, versionPick: nil)
        XCTAssertEqual(VersionCore.button(two), "Version: 1080p · 1 h 32 min")
        XCTAssertEqual(VersionCore.current(two)?.id, 2)
        XCTAssertTrue(VersionCore.isPicked(nil, two), "Automatiskt är valt när profilen inte valt")
        XCTAssertFalse(VersionCore.isPicked(2, two))
        let picked = VersionsReply(versions: two.versions, version: 1, versionPick: 1)
        XCTAssertTrue(VersionCore.isPicked(1, picked))
        XCTAssertEqual(VersionCore.current(picked)?.id, 1)
        // Okänt id från servern: den första
        XCTAssertEqual(VersionCore.current(VersionsReply(versions: two.versions, version: 99, versionPick: nil))?.id, 1)
        // En version eller ingen: ingen knapp
        XCTAssertNil(VersionCore.button(VersionsReply(versions: [v(1, "1080p")], version: 1, versionPick: nil)))
        XCTAssertNil(VersionCore.button(VersionsReply(versions: nil, version: nil, versionPick: nil)))
        XCTAssertNil(VersionCore.button(nil))
    }

    func testDecode() throws {
        let json = #"{"id":7,"title":"Shrek 3","versions":[{"id":7,"label":"576p","width":720,"height":576,"size":1400000000,"duration":5500,"file":"Shrek.3.CD01.avi","folder":"Shrek.3","parts":2,"complete":true},{"id":9,"label":"1080p","duration":5520,"complete":true}],"version":9,"versionPick":null}"#
        let r = try JSONDecoder().decode(VersionsReply.self, from: Data(json.utf8))
        XCTAssertEqual(r.versions?.count, 2)
        XCTAssertEqual(r.versions?.first?.parts, 2)
        XCTAssertEqual(r.version, 9)
        XCTAssertNil(r.versionPick)
        // Äldre server: bara id, label och storlek
        let old = try JSONDecoder().decode(VersionsReply.self, from: Data(#"{"versions":[{"id":1,"label":"4K"},{"id":2,"label":"1080p","size":5}],"version":1}"#.utf8))
        XCTAssertEqual(VersionCore.button(old), "Version: 4K")
    }

    func testBody() throws {
        XCTAssertEqual(VersionCore.path(12), "/api/items/12/version")
        XCTAssertEqual(VersionCore.body(9)["version"] as? Int, 9)
        XCTAssertTrue(VersionCore.body(nil)["version"] is NSNull)
        let data = try JSONSerialization.data(withJSONObject: VersionCore.body(nil))
        XCTAssertEqual(String(data: data, encoding: .utf8), #"{"version":null}"#)
    }
}
