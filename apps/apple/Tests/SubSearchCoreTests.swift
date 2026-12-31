import XCTest

// Sök undertext… (Shared/SubSearchCore.swift): avkodningen (fileId som tal eller text, en trasig träff), språkvalet,
// frågan till /subsearch, ordningen, raderna, felen och förvalet på titelsidan efter en nedladdning.
// Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class SubSearchCoreTests: XCTestCase {
    private func hit(_ id: String, downloads: Int? = nil, exact: Bool = false, source: String? = nil) -> SubHit {
        SubHit(fileId: id, downloads: downloads, hashMatch: exact, source: source)
    }

    func testDecode() throws {
        let json = """
        [{"fileId": 123, "name": "Film.2020", "lang": "sv", "downloads": 50, "hi": true, "hashMatch": true, "fps": 23.976, "source": "opensubtitles", "sourceName": "OpenSubtitles.com"},
         {"fileId": "/subtitle/1-2.zip", "lang": "en", "source": "subdl", "sourceName": "Subdl", "forced": true, "fps": null},
         {"name": "utan fileId"},
         "skräp", null,
         {"fileId": "AbC1", "downloads": "många", "source": "podnapisi"}]
        """
        let r = try JSONDecoder().decode(SubHitList.self, from: Data(json.utf8)).hits
        XCTAssertEqual(r.map(\.fileId), ["123", "/subtitle/1-2.zip", "AbC1"], "trasiga träffar hoppas över")
        XCTAssertEqual(r[0].fps, 23.976)
        XCTAssertEqual(r[0].hi, true)
        XCTAssertEqual(r[1].forced, true)
        XCTAssertNil(r[1].fps)
        XCTAssertNil(r[2].downloads, "fel typ blir nil")
        XCTAssertEqual(r[1].id, "subdl:/subtitle/1-2.zip")
        XCTAssertEqual(r[1].downloadBody["source"] as? String, "subdl")
        XCTAssertEqual(r[1].downloadBody["fileId"] as? String, "/subtitle/1-2.zip")
        XCTAssertEqual(hit("9").downloadBody["source"] as? String, "opensubtitles", "källan saknas = OpenSubtitles")
        XCTAssertEqual(hit("9").downloadBody["lang"] as? String, "und")
    }

    func testDefaultLangs() {
        XCTAssertEqual(SubSearchCore.defaultLangs(profile: [], app: "sv"), ["sv", "en"])
        XCTAssertEqual(SubSearchCore.defaultLangs(profile: ["nb"], app: "en-GB"), ["en", "no", "sv"])
        XCTAssertEqual(SubSearchCore.defaultLangs(profile: ["en"], app: "sv"), ["sv", "en"], "svenska först i en svensk app")
        XCTAssertEqual(SubSearchCore.defaultLangs(profile: ["fi", "sv_SE", ""], app: nil), ["fi", "sv", "en"])
        let many = SubSearchCore.defaultLangs(profile: ["de", "fr", "es", "it", "nl", "pl", "pt", "ja", "ko"], app: "sv")
        XCTAssertEqual(many.count, SubSearchCore.maxLangs)
        XCTAssertEqual(SubSearchCore.normalize("pt-BR"), "pt-br")
        XCTAssertEqual(SubSearchCore.normalize("zh-Hans"), "zh-cn")
        XCTAssertNil(SubSearchCore.normalize("svenska"))
        XCTAssertNil(SubSearchCore.normalize(nil))
    }

    func testChoicesAndToggle() {
        XCTAssertEqual(SubSearchCore.choices(selected: ["de", "sv"], showMore: false), ["de", "sv", "en", "no", "da", "fi"])
        XCTAssertTrue(SubSearchCore.choices(selected: [], showMore: true).contains("ja"))
        XCTAssertEqual(SubSearchCore.toggle(["sv", "en"], "en"), ["sv"])
        XCTAssertEqual(SubSearchCore.toggle(["sv"], "sv"), ["sv"], "minst ett språk")
        XCTAssertEqual(SubSearchCore.toggle(["sv"], "fi"), ["sv", "fi"])
        let full = ["sv", "en", "no", "da", "fi", "de", "fr", "es"]
        XCTAssertEqual(SubSearchCore.toggle(full, "it"), full, "högst maxLangs")
        XCTAssertEqual(SubSearchCore.widen(["sv"]), ["sv", "en", "no", "da", "fi"])
        XCTAssertNil(SubSearchCore.widen(["sv", "en", "no", "da", "fi"]), "alla snabbval finns: sök på alla språk")
        XCTAssertEqual(SubSearchCore.widen(full), nil)
    }

    func testQuery() {
        let q = { (langs: [String], all: Bool, text: String) in
            SubSearchCore.query(langs: langs, all: all, text: text, prefilled: "Flykten").map { "\($0.name)=\($0.value ?? "")" }
        }
        XCTAssertEqual(q(["sv", "en"], false, "Flykten"), ["lang=sv,en"], "samma titel som förifylld: vanlig sökning")
        XCTAssertEqual(q(["sv"], false, "  flykten "), ["lang=sv"])
        XCTAssertEqual(q(["sv"], true, "The  Great Escape"), ["lang=all", "q=The Great Escape"])
        XCTAssertEqual(q([], false, ""), ["lang=sv"])
        XCTAssertEqual(SubSearchCore.freeText(String(repeating: "x", count: 300), prefilled: "")?.count, 120)
        XCTAssertEqual(SubSearchCore.prefill(title: "Pilot", showTitle: "Serien", episode: true), "Serien")
        XCTAssertEqual(SubSearchCore.prefill(title: "Pilot", showTitle: nil, episode: true), "Pilot")
        XCTAssertEqual(SubSearchCore.prefill(title: "Filmen", showTitle: "x", episode: false), "Filmen")
    }

    func testSorted() {
        let r = [hit("1", downloads: 10, source: "opensubtitles"), hit("2", downloads: 900, source: "subdl"),
                 hit("3", downloads: 5, exact: true), hit("4", downloads: 900, source: "podnapisi"), hit("5")]
        XCTAssertEqual(SubSearchCore.sorted(r).map(\.fileId), ["3", "2", "4", "1", "5"], "exakt först, sedan nedladdningar, lika = ordningen")
        let mixed = [SubHit(fileId: "en1", lang: "en", downloads: 9000, hashMatch: true), SubHit(fileId: "sv1", lang: "sv", downloads: 3),
                     SubHit(fileId: "xx", lang: nil), SubHit(fileId: "sv2", lang: "sv", downloads: 8)]
        XCTAssertEqual(SubSearchCore.sorted(mixed, langs: ["sv", "en"]).map(\.fileId), ["sv2", "sv1", "en1", "xx"], "valda språk i ordning")
        let many = (0..<40).map { hit("o\($0)", downloads: 100 - $0) } + [hit("s", downloads: 1, source: "subdl")]
        let s = SubSearchCore.sorted(many)
        XCTAssertEqual(s.count, 26, "högst 25 per källa")
        XCTAssertEqual(s.last?.fileId, "s", "den andra källan syns")
    }

    func testDetails() {
        let h = SubHit(fileId: "1", downloads: 1200, hi: true, forced: true, fps: 23.976, sourceName: "Subdl")
        XCTAssertEqual(SubSearchCore.details(h), "Subdl · 1200 nedladdningar · För hörselskadade · Tvingad · 23,976 bilder/s")
        XCTAssertEqual(SubSearchCore.details(SubHit(fileId: "2", fps: 25)), "OpenSubtitles.com · 25 bilder/s")
        XCTAssertEqual(SubSearchCore.fpsText(23.976, decimal: "."), "23.976")
        XCTAssertEqual(SubSearchCore.fpsText(29.97), "29,97")
    }

    func testProblems() {
        XCTAssertEqual(SubSearchCore.problem(status: 400, code: "no_source", message: "x"), .noSource)
        XCTAssertEqual(SubSearchCore.problem(status: 400, code: nil, message: "Ingen undertextkälla är påslagen – lägg in …"), .noSource, "äldre server utan code")
        let os = "You have downloaded your allowed 20 subtitles for 24h.Your quota will be renewed in 03 hours and 12 minutes (2026-12-30 13:03:16 UTC)"
        XCTAssertEqual(SubSearchCore.problem(status: 502, code: "quota", message: os), .quota("3 h 12 min"))
        XCTAssertEqual(SubSearchCore.problem(status: 502, code: nil, message: os), .quota("3 h 12 min"), "äldre server: texten räcker")
        XCTAssertEqual(SubSearchCore.problem(status: 502, code: "quota", message: "renewed in 45 minutes"), .quota("45 min"))
        XCTAssertEqual(SubSearchCore.problem(status: 502, code: "quota", message: "Daily Limit"), .quota(nil))
        XCTAssertEqual(SubSearchCore.problem(status: 502, code: "unavailable", message: "fetch failed"), .unavailable)
        XCTAssertEqual(SubSearchCore.problem(status: 0, code: nil, message: "Servern svarar inte"), .unavailable)
        XCTAssertEqual(SubSearchCore.problem(status: 404, code: nil, message: "Finns inte"), .other("Finns inte"))

        XCTAssertEqual(SubSearchCore.text(.noSource, admin: false), "Ingen undertextkälla är påslagen. Be administratören lägga in en nyckel till OpenSubtitles under Administration.")
        XCTAssertTrue(SubSearchCore.text(.noSource, admin: true).contains("Administration → Inställningar → Undertexter"))
        XCTAssertEqual(SubSearchCore.text(.unavailable, admin: false), "Undertexttjänsterna svarar inte just nu. Försök igen om en stund.")
        XCTAssertEqual(SubSearchCore.text(.quota("3 h"), admin: false), "Dagens gräns för undertexter hos OpenSubtitles är nådd. Gränsen nollställs om 3 h. Försök igen senare, eller välj en träff från en annan källa.")
        XCTAssertFalse(SubSearchCore.canRetry(.noSource))
        XCTAssertTrue(SubSearchCore.canRetry(.unavailable))
        XCTAssertTrue(SubSearchCore.canRetry(nil))
    }

    func testPreselect() {
        let r = SubDownloadReply(file: "sv.123.srt", remaining: 9, syncing: nil, id: "d1")
        XCTAssertEqual(SubSearchCore.preselect(reply: r, ids: ["e2", "d0", "d1"]), "d1")
        let old = SubDownloadReply(file: "sv.123.srt", remaining: nil, syncing: nil, id: nil)
        XCTAssertEqual(SubSearchCore.preselect(reply: old, ids: ["d0", "d1"], keys: ["downloaded:sv.123.srt": "d0"]), "d0", "äldre server: filnamnet")
        XCTAssertNil(SubSearchCore.preselect(reply: old, ids: ["d0"]))
        XCTAssertNil(SubSearchCore.preselect(reply: r, ids: ["e2"]), "id:t finns inte i listan")
    }
}
