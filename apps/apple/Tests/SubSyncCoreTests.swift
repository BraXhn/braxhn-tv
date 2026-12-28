import XCTest

// Synka undertext mot ljudet (Shared/SubSyncCore.swift): när spelaren synkar av sig själv, vad som görs efter serverns
// status, förloppet, beskrivningen (samma text som webbens describe), Spara och felen, och att svaren avkodas tolerant.
// Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class SubSyncCoreTests: XCTestCase {
    private func status(_ json: String) throws -> SubSyncCore.Status {
        try JSONDecoder().decode(SubSyncCore.Status.self, from: Data(json.utf8))
    }

    // MARK: Automatiskt

    func testSynkarAvSigSjalvBaraNedladdadUtanSynkNarValetArPa() {
        func want(source: String? = "downloaded", syncable: Bool? = true, synced: Bool = false, autoOn: Bool? = true, kid: Bool = false, tried: Bool = false) -> Bool {
            SubSyncCore.wantsAuto(source: source, syncable: syncable, synced: synced, autoOn: autoOn, kid: kid, tried: tried)
        }
        XCTAssertTrue(want())
        XCTAssertFalse(want(source: "external"), "egen fil bredvid filmen")
        XCTAssertFalse(want(source: "embedded"))
        XCTAssertFalse(want(syncable: false))
        XCTAssertFalse(want(syncable: nil), "äldre server")
        XCTAssertFalse(want(synced: true), "redan synkad")
        XCTAssertFalse(want(autoOn: false))
        XCTAssertFalse(want(autoOn: nil), "äldre server: av")
        XCTAssertFalse(want(kid: true), "barnprofil får 403")
        XCTAssertFalse(want(tried: true), "en gång per spår och uppspelning")
    }

    func testPagaendeSynkFoljsIStalletForAttStartasOm() {
        let running = SubSyncCore.Status(job: SubSyncCore.Job(state: "running", progress: 0.4))
        XCTAssertEqual(SubSyncCore.next(running, wantAuto: true), .follow)
        XCTAssertEqual(SubSyncCore.next(running, wantAuto: false), .follow, "startad vid nedladdningen")
        XCTAssertEqual(SubSyncCore.next(SubSyncCore.Status(job: SubSyncCore.Job(state: "queued")), wantAuto: false), .follow)
        XCTAssertEqual(SubSyncCore.next(SubSyncCore.Status(), wantAuto: true), .start)
        XCTAssertEqual(SubSyncCore.next(SubSyncCore.Status(), wantAuto: false), .nothing)
        XCTAssertEqual(SubSyncCore.next(SubSyncCore.Status(hasAuto: true), wantAuto: true), .nothing, "servern har redan ett resultat")
        XCTAssertEqual(SubSyncCore.next(SubSyncCore.Status(job: SubSyncCore.Job(state: "done")), wantAuto: true), .start, "ett gammalt jobb pågår inte")
        XCTAssertEqual(SubSyncCore.next(nil, wantAuto: true), .nothing, "servern svarade inte")
    }

    // MARK: Förloppet och utfallet

    func testForloppet() {
        XCTAssertEqual(SubSyncCore.progressText(.init(state: "queued")), "Väntar på tur …")
        XCTAssertEqual(SubSyncCore.progressText(.init(state: "running", progress: 0.423)), "Synkar mot ljudet … 42 %")
        XCTAssertEqual(SubSyncCore.progressText(.init(state: "running", progress: 3)), "Synkar mot ljudet … 100 %")
        XCTAssertEqual(SubSyncCore.progressText(.init(state: "running", progress: .nan)), "Synkar mot ljudet … 0 %")
    }

    func testUtfallet() {
        let r = SubSyncCore.Result(offset: 1.8, ratio: 1)
        XCTAssertEqual(SubSyncCore.outcome(SubSyncCore.Job(state: "done", result: r, previous: .init(offset: 0.5, ratio: 1))), .done(r, undo: .init(offset: 0.5, ratio: 1)))
        XCTAssertEqual(SubSyncCore.outcome(SubSyncCore.Job(state: "done", result: r)), .done(r, undo: .zero), "utan previous: Ångra nollställer")
        XCTAssertEqual(SubSyncCore.outcome(SubSyncCore.Job(state: "unsure")), .unsure)
        XCTAssertEqual(SubSyncCore.outcome(SubSyncCore.Job(state: "error", error: "Undertexten har för få repliker för att kunna synkas")), .failed("Undertexten har för få repliker för att kunna synkas"))
        XCTAssertEqual(SubSyncCore.outcome(nil), .nothing)
        XCTAssertEqual(SubSyncCore.outcomeText(.done(r, undo: .zero)), "Klar – flyttad +1,8 s")
        XCTAssertEqual(SubSyncCore.outcomeText(.unsure), "Hittade ingen säker förskjutning – justera med − och +")
        XCTAssertEqual(SubSyncCore.outcomeText(.failed("")), "Synkningen misslyckades. Försök igen, eller justera med − och +.")
        XCTAssertEqual(SubSyncCore.outcomeText(.failed("Ljudspåret är för kort för att kunna synkas")), "Ljudspåret är för kort för att kunna synkas")
        XCTAssertNil(SubSyncCore.outcomeText(.nothing))
    }

    // MARK: Beskrivningen (samma som webbens describe)

    func testBeskrivning() {
        XCTAssertEqual(SubSyncCore.describe(offset: 1.8, ratio: 1), "flyttad +1,8 s")
        XCTAssertEqual(SubSyncCore.describe(offset: -0.46, ratio: 1), "flyttad −0,5 s")
        XCTAssertEqual(SubSyncCore.describe(offset: 0, ratio: 1), "flyttad +0,0 s")
        XCTAssertEqual(SubSyncCore.describe(offset: -0.01, ratio: 1), "flyttad +0,0 s", "inget minustecken för noll")
        XCTAssertEqual(SubSyncCore.describe(offset: 2, ratio: 25 / (24000.0 / 1001)), "flyttad +2,0 s · takt 25 → 23,976 bilder/s", "takten känns igen ur kvoten")
        XCTAssertEqual(SubSyncCore.describe(offset: 0, ratio: 1.0427, fps: .init(from: 24, to: 23.976)), "flyttad +0,0 s · takt 24 → 23,976 bilder/s", "serverns fps går först")
        XCTAssertEqual(SubSyncCore.describe(offset: 0, ratio: 1.01), "flyttad +0,0 s · takt × 1,01")
        XCTAssertEqual(SubSyncCore.describe(offset: 1.25, ratio: 1, sep: "."), "flyttad +1.3 s", "engelskt decimaltecken")
        XCTAssertEqual(SubSyncCore.syncedText(.init(offset: 1.8, ratio: 1)), "Synkad: flyttad +1,8 s")
        XCTAssertNil(SubSyncCore.syncedText(.zero))
        XCTAssertNil(SubSyncCore.syncedText(nil))
    }

    func testOversattningenAnvands() {
        let en = ["flyttad %@": "moved %@", "Synkad: %@": "Synced: %@"]
        XCTAssertEqual(SubSyncCore.syncedText(.init(offset: -1, ratio: 1), sep: ".", tr: { en[$0] ?? $0 }), "Synced: moved −1.0 s")
    }

    func testTalUtanNollorPaSlutet() {
        XCTAssertEqual(SubSyncCore.num(25), "25")
        XCTAssertEqual(SubSyncCore.num(24000.0 / 1001), "23,976")
        XCTAssertEqual(SubSyncCore.num(1.5), "1,5")
        XCTAssertEqual(SubSyncCore.fpsOf(24 / 25.0), SubSyncCore.Fps(from: 24, to: 25))
        XCTAssertNil(SubSyncCore.fpsOf(1))
    }

    // MARK: Spara och fel

    func testSparaLaggerTillSpelarensJustering() {
        XCTAssertEqual(SubSyncCore.saveBody(saved: nil, extra: 1.5), .init(offset: 1.5, ratio: 1))
        XCTAssertEqual(SubSyncCore.saveBody(saved: .init(offset: 1.8, ratio: 1.042), extra: -0.5), .init(offset: 1.3, ratio: 1.042))
        XCTAssertEqual(SubSyncCore.saveBody(saved: .init(offset: 0.1234, ratio: 1), extra: 0.5), .init(offset: 0.623, ratio: 1), "millisekunder")
        XCTAssertTrue(SubSyncCore.canSave(extra: 0.5))
        XCTAssertTrue(SubSyncCore.canSave(extra: -0.5))
        XCTAssertFalse(SubSyncCore.canSave(extra: 0))
        XCTAssertFalse(SubSyncCore.canSave(extra: .nan))
    }

    func testFelenSagerVadManSkaGora() {
        XCTAssertEqual(SubSyncCore.failText(status: 403, message: "Barnprofiler kan inte ändra undertextsynken"), "Barnprofiler kan inte ändra undertextsynken. Be en vuxen att synka den.")
        XCTAssertEqual(SubSyncCore.failText(status: 400, message: "Bara undertextfiler (externa eller nedladdade) kan synkas"), "Bara undertextfiler (externa eller nedladdade) kan synkas")
        XCTAssertEqual(SubSyncCore.failText(status: 0, message: nil), "Synkningen gick inte att starta. Försök igen om en stund.")
    }

    func testNyVersionAvAdressen() {
        XCTAssertEqual(SubSyncCore.versioned("/api/stream/1/subs/x0.vtt?t=abc", 5), "/api/stream/1/subs/x0.vtt?t=abc&sv=5")
        XCTAssertEqual(SubSyncCore.versioned("/api/stream/1/subs/x0.vtt", 5), "/api/stream/1/subs/x0.vtt?sv=5")
        XCTAssertEqual(SubSyncCore.versioned("/api/stream/1/subs/x0.vtt", 0), "/api/stream/1/subs/x0.vtt", "ingen ny synk")
    }

    // MARK: Avkodningen

    func testServernsStatusAvkodas() throws {
        let st = try status(#"{"syncable":true,"offset":1.8,"ratio":1,"auto":{"offset":1.8,"ratio":1,"score":0.6},"job":{"state":"done","progress":1,"error":null,"result":{"offset":1.8,"ratio":1,"fps":null,"score":0.6,"confident":true},"previous":{"offset":0,"ratio":1}}}"#)
        XCTAssertTrue(st.syncable)
        XCTAssertEqual(st.adjust, .init(offset: 1.8, ratio: 1))
        XCTAssertEqual(st.sync, .init(offset: 1.8, ratio: 1))
        XCTAssertTrue(st.hasAuto)
        XCTAssertEqual(st.job?.state, "done")
        XCTAssertEqual(st.job?.result?.offset, 1.8)
        XCTAssertEqual(st.job?.previous, SubSyncCore.Adjust.zero)
        let fps = try status(#"{"job":{"state":"done","result":{"offset":0,"ratio":1.0427,"fps":{"from":25,"to":23.976}}}}"#)
        XCTAssertEqual(fps.job?.result?.fps, .init(from: 25, to: 23.976))
    }

    func testUtanSynkOchJobb() throws {
        let st = try status(#"{"syncable":true,"offset":0,"ratio":1,"auto":null,"job":null}"#)
        XCTAssertNil(st.sync)
        XCTAssertFalse(st.hasAuto)
        XCTAssertNil(st.job)
    }

    func testFelFormGerStandardvardenInteEttFel() throws {
        let st = try status(#"{"syncable":"ja","offset":"1,8","ratio":0,"auto":5,"job":{"state":7,"progress":"x","result":"?"}}"#)
        XCTAssertTrue(st.syncable)
        XCTAssertEqual(st.adjust, .zero, "fel typ: ingen justering, takt 0 blir 1")
        XCTAssertEqual(st.job?.state, "")
        XCTAssertEqual(st.job?.active, false)
        XCTAssertNil(st.job?.result)
        XCTAssertNoThrow(try status("[]"))
        XCTAssertNoThrow(try JSONDecoder().decode(SubSyncCore.Adjust.self, from: Data("true".utf8)))
    }
}
