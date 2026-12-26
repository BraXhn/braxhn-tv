import XCTest

// Fotobibliotekets regler (Shared/PhotoCore.swift): alla fall i test/fixtures/photos.json, som Expo-appen
// (test/expo-photos.test.js) och Android-appen (PhotoCoreTest.kt) också kör, så att apparna inte glider isär.
// Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class PhotoCoreTests: XCTestCase {
    /// test/fixtures/photos.json i repot (tre mappar upp från den här filen)
    private func fixture() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("test/fixtures/photos.json")
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func list(_ f: [String: Any], _ k: String) throws -> [Any] {
        let c = try XCTUnwrap(f[k] as? [Any], k)
        XCTAssertFalse(c.isEmpty, k)
        return c
    }

    private func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? .nan }

    func testBreddernaSomServern() throws {
        let f = try fixture()
        XCTAssertEqual(f["widths"] as? [Int], PhotoCore.widths)
        for c in try list(f, "width") {
            let a = try XCTUnwrap(c as? [Any])
            XCTAssertEqual(PhotoCore.width(num(a[0])), Int(num(a[1])), "\(a)")
        }
        XCTAssertEqual(PhotoCore.width(.nan), 160)
        XCTAssertEqual(PhotoCore.width(.infinity), 160, "en orimlig bredd ger den minsta")
        XCTAssertEqual(PhotoCore.width(1e300), 2560)
    }

    func testTidslinjensManader() throws {
        for c in try list(try fixture(), "months") {
            let o = try XCTUnwrap(c as? [String: Any])
            // Dagar som inte är [text, tal] blir tomma, som när appen avkodar ett trasigt svar
            let days: [(day: String, count: Int)] = try XCTUnwrap(o["days"] as? [[Any]]).map { e in
                ((e.first as? String) ?? "", e.count > 1 ? Int(num(e[1]).isFinite ? num(e[1]) : 0) : 0)
            }
            let want = try XCTUnwrap(o["months"] as? [[Any]]).map { PhotoCore.Month(ym: $0[0] as! String, count: Int(num($0[1]))) }
            XCTAssertEqual(PhotoCore.months(days), want, "\(o["days"] ?? "")")
        }
    }

    func testAlbumensMappar() throws {
        for c in try list(try fixture(), "crumbs") {
            let o = try XCTUnwrap(c as? [String: Any])
            let want = try XCTUnwrap(o["crumbs"] as? [[String]]).map { PhotoCore.Crumb(name: $0[0], path: $0[1]) }
            XCTAssertEqual(PhotoCore.crumbs(try XCTUnwrap(o["folder"] as? String)), want)
        }
    }

    func testBladdringOchRutnat() throws {
        let f = try fixture()
        for c in try list(f, "step") {
            let a = try XCTUnwrap(c as? [Any])
            let want: Int? = a[3] is NSNull ? nil : Int(num(a[3]))
            XCTAssertEqual(PhotoCore.step(Int(num(a[0])), count: Int(num(a[1])), delta: Int(num(a[2]))), want, "\(a)")
        }
        for c in try list(f, "columns") {
            let a = try XCTUnwrap(c as? [Any])
            XCTAssertEqual(PhotoCore.columns(width: num(a[0]), min: num(a[1]), gap: num(a[2])), Int(num(a[3])), "\(a)")
        }
    }
}
