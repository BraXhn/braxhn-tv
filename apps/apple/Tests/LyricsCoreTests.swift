import XCTest

// Låttexten (Shared/LyricsCore.swift). Körs i målet CoreTests (macOS) av .github/workflows/apple.yml. Fallen står i
// test/fixtures/lyrics.json i repot, som test/expo-lyrics.test.js kontrollerar mot servern (parseLrc) och webben
// (lineAt med 0,2 s förhand) och som Expo-appen provas mot – så att apparna markerar samma rad som webben.

final class LyricsCoreTests: XCTestCase {
    /// test/fixtures/lyrics.json, från den här filens plats (apps/apple/Tests)
    private func fixture() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../test/fixtures/lyrics.json").standardizedFileURL
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
    private func cases() throws -> [[String: Any]] { try XCTUnwrap(try fixture()["cases"] as? [[String: Any]]) }

    func testSameConstantsAsWeb() throws {
        let f = try fixture()
        XCTAssertEqual(LyricsCore.lead, try XCTUnwrap(f["lead"] as? Double))
        XCTAssertEqual(LyricsCore.manualSeconds * 1000, try XCTUnwrap(f["manualMs"] as? Double))
    }

    /// Serverns svar läses oförändrat: tider (offset redan inräknad av servern), ordning och text
    func testServerAnswersUnchanged() throws {
        let list = try cases()
        XCTAssertGreaterThanOrEqual(list.count, 12)
        for c in list {
            let name = c["namn"] as? String ?? "?"
            let svar = try XCTUnwrap(c["svar"] as? [String: Any])
            let ly = LyricsCore.from(object: svar)
            let lines = try XCTUnwrap(svar["lines"] as? [[String: Any]])
            XCTAssertEqual(ly.synced, svar["synced"] as? Bool, name)
            XCTAssertEqual(ly.lines.count, lines.count, name)
            for (a, b) in zip(ly.lines, lines) {
                XCTAssertEqual(a.text, b["text"] as? String, name)
                XCTAssertEqual(a.t, b["t"] as? Double, name)
            }
        }
    }

    /// Samma markerade rad som webben vid varje position i fixturen
    func testActiveLineSameAsWeb() throws {
        var n = 0
        for c in try cases() {
            let name = c["namn"] as? String ?? "?"
            let ly = LyricsCore.from(object: c["svar"])
            for pair in try XCTUnwrap(c["rad"] as? [[Double]]) {
                XCTAssertEqual(LyricsCore.active(ly, pos: pair[0]), Int(pair[1]), "\(name) vid \(pair[0])")
                n += 1
            }
        }
        XCTAssertGreaterThanOrEqual(n, 40)
        let first = LyricsCore.from(object: try cases()[0]["svar"])
        XCTAssertEqual(LyricsCore.active(first, pos: .nan), -1, "okänd tid")
        XCTAssertEqual(LyricsCore.active(nil, pos: 5), -1)
        XCTAssertEqual(LyricsCore.lineAt([], 5), -1)
    }

    /// Svar i fel form (äldre eller trasig server): samma resultat som Expo-appen, inget fel
    func testBrokenAnswers() throws {
        let list = try XCTUnwrap(try fixture()["trasiga"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(list.count, 8)
        for c in list {
            let name = c["namn"] as? String ?? "?"
            let ut = try XCTUnwrap(c["ut"] as? [String: Any])
            let ly = LyricsCore.from(object: c["in"])
            XCTAssertEqual(ly.synced, ut["synced"] as? Bool, name)
            XCTAssertEqual(ly.instrumental, ut["instrumental"] as? Bool ?? false, name)
            XCTAssertEqual(ly.source, ut["source"] as? String, name)
            let want = try XCTUnwrap(ut["lines"] as? [[String: Any]])
            XCTAssertEqual(ly.lines, want.map { LyricLine(t: $0["t"] as? Double, text: $0["text"] as? String ?? "") }, name)
        }
        XCTAssertEqual(LyricsCore.from(data: Data("inte json".utf8)), Lyrics(synced: false, lines: []))
        XCTAssertEqual(LyricsCore.from(data: Data(#"{"synced":true,"lines":[{"t":true,"text":"a"}]}"#.utf8)).synced, false, "true är ingen tid")
        XCTAssertEqual(LyricsCore.from(data: Data(#"{"synced":1,"lines":[{"t":1,"text":"a"}]}"#.utf8)).synced, false, "1 är inte true")
    }

    func testSeekFollowAndShown() throws {
        let synced = LyricsCore.from(object: try cases()[0]["svar"])
        XCTAssertEqual(LyricsCore.seekTarget(synced, 1), 3.5, "tryck på en rad spolar dit (som webben)")
        XCTAssertNil(LyricsCore.seekTarget(synced, 9))
        let plain = LyricsCore.from(object: ["synced": false, "lines": [["t": NSNull(), "text": "a"] as [String: Any]]] as [String: Any])
        XCTAssertNil(LyricsCore.seekTarget(plain, 0), "vanlig text går inte att spola med")
        XCTAssertTrue(LyricsCore.follow(manualAt: 0, now: 10))
        XCTAssertFalse(LyricsCore.follow(manualAt: 10, now: 13.9), "nyss rullat själv")
        XCTAssertTrue(LyricsCore.follow(manualAt: 10, now: 14.1))
        XCTAssertEqual(LyricsCore.shown(synced), .text)
        XCTAssertEqual(LyricsCore.shown(LyricsCore.from(object: ["synced": false, "instrumental": true, "lines": [Any]()] as [String: Any])), .instrumental)
        XCTAssertEqual(LyricsCore.shown(LyricsCore.from(object: ["lines": [Any]()] as [String: Any])), .none)
        XCTAssertEqual(LyricsCore.shown(nil), .none)
    }
}
