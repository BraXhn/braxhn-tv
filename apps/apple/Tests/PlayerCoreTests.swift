import XCTest

// Spelarens rena regler på iPhone/iPad (Shared/PlayerCore.swift). Körs i målet CoreTests (macOS) av
// .github/workflows/apple.yml.

final class PlayerCoreTests: XCTestCase {
    func testReglagenTonarBortBaraNarFilmenSpelar() {
        XCTAssertTrue(PlayerCore.autoHide(playing: true, scrubbing: false, panel: false, voiceOver: false))
        XCTAssertFalse(PlayerCore.autoHide(playing: false, scrubbing: false, panel: false, voiceOver: false), "pausad")
        XCTAssertFalse(PlayerCore.autoHide(playing: true, scrubbing: true, panel: false, voiceOver: false), "drar i tidslinjen")
        XCTAssertFalse(PlayerCore.autoHide(playing: true, scrubbing: false, panel: true, voiceOver: false), "panel öppen")
        XCTAssertFalse(PlayerCore.autoHide(playing: true, scrubbing: false, panel: false, voiceOver: true), "VoiceOver")
    }

    func testSpolningensMal() {
        XCTAssertEqual(PlayerCore.target(-5, duration: 100), 0)
        XCTAssertEqual(PlayerCore.target(50, duration: 100), 50)
        XCTAssertEqual(PlayerCore.target(120, duration: 100), 99, "en sekund före slutet")
        XCTAssertEqual(PlayerCore.target(120, duration: 0), 120, "okänd längd: ingen gräns")
        XCTAssertEqual(PlayerCore.target(.nan, duration: 100), 0)
    }

    func testAndelOchTid() {
        XCTAssertEqual(PlayerCore.fraction(25, duration: 100), 0.25)
        XCTAssertEqual(PlayerCore.fraction(250, duration: 100), 1)
        XCTAssertEqual(PlayerCore.fraction(10, duration: 0), 0)
        XCTAssertEqual(PlayerCore.time(atFraction: 0.5, duration: 7200), 3600)
        XCTAssertEqual(PlayerCore.time(atFraction: -1, duration: 7200), 0)
        XCTAssertEqual(PlayerCore.time(atFraction: 2, duration: 7200), 7200)
    }

    func testDubbeltryckensZoner() {
        XCTAssertEqual(PlayerCore.zone(x: 10, width: 300), -1)
        XCTAssertEqual(PlayerCore.zone(x: 150, width: 300), 0)
        XCTAssertEqual(PlayerCore.zone(x: 290, width: 300), 1)
        XCTAssertEqual(PlayerCore.zone(x: 10, width: 0), 0)
    }

    func testDubbeltryckRaknasIhop() {
        var t = PlayerCore.TapSeek()
        XCTAssertEqual(t.tap(side: 1, at: 0), 10)
        XCTAssertEqual(t.tap(side: 1, at: 0.5), 20)
        XCTAssertEqual(t.tap(side: 1, at: 1.2), 30, "inom en sekund från förra")
        XCTAssertTrue(t.active(at: 1.5))
        XCTAssertEqual(t.tap(side: -1, at: 1.6), -10, "andra sidan börjar om")
        XCTAssertEqual(t.tap(side: -1, at: 3.0), -10, "för länge sedan: börjar om")
        XCTAssertFalse(t.active(at: 4.5))
    }

    func testTider() {
        XCTAssertEqual(PlayerCore.clock(0), "0:00")
        XCTAssertEqual(PlayerCore.clock(65), "1:05")
        XCTAssertEqual(PlayerCore.clock(3723), "1:02:03")
        XCTAssertEqual(PlayerCore.clock(.infinity), "0:00")
        XCTAssertEqual(PlayerCore.remaining(60, duration: 3600), "-59:00")
        XCTAssertEqual(PlayerCore.remaining(4000, duration: 3600), "-0:00")
        XCTAssertEqual(PlayerCore.remaining(10, duration: 0), "")
    }

    func testKapitelmarkeringar() {
        XCTAssertEqual(PlayerCore.marks([0, 250, 500, 502, 999], duration: 1000), [0.25, 0.5], "inte början, inte nära varandra eller slutet")
        XCTAssertEqual(PlayerCore.marks([10, 20], duration: 0), [])
        XCTAssertEqual(PlayerCore.chapter([0, 100, 200], at: 150), 1)
        XCTAssertEqual(PlayerCore.chapter([0, 100, 200], at: 100), 1)
        XCTAssertEqual(PlayerCore.chapter([50, 100], at: 10), nil)
    }

    func testHastighet() {
        XCTAssertEqual(PlayerCore.speedText(1), "1×")
        XCTAssertEqual(PlayerCore.speedText(1.25), "1,25×")
        XCTAssertEqual(PlayerCore.speedText(0.5, decimal: "."), "0.5×")
        XCTAssertEqual(PlayerCore.speedText(2), "2×")
        XCTAssertTrue(PlayerCore.speeds.contains(1))
    }

    func testKvalitet() {
        XCTAssertEqual(PlayerCore.qualityLabel("1080"), "1080p")
        XCTAssertNil(PlayerCore.qualityLabel("orig"))
        XCTAssertNil(PlayerCore.qualityLabel(nil))
        let base = [URLQueryItem(name: "c", value: "mp4"), URLQueryItem(name: "q", value: "720")]
        XCTAssertEqual(PlayerCore.query(base, quality: nil, force: nil), base, "inget eget val: orört")
        XCTAssertEqual(PlayerCore.query(base, quality: "auto", force: nil), [URLQueryItem(name: "c", value: "mp4")], "auto: serverns val")
        XCTAssertEqual(PlayerCore.query(base, quality: "480", force: "hls"),
                       [URLQueryItem(name: "c", value: "mp4"), URLQueryItem(name: "q", value: "480"), URLQueryItem(name: "force", value: "hls")])
    }

    func testNarDirektuppspelningenInteGar() {
        XCTAssertEqual(PlayerCore.fallback(mode: "direct"), "hls")
        XCTAssertEqual(PlayerCore.fallback(mode: "remux"), "transcode")
        XCTAssertNil(PlayerCore.fallback(mode: "transcode"))
        XCTAssertFalse(PlayerCore.retrySame(mode: "direct", problem: .other), "direktuppspelning provas inte igen")
        XCTAssertTrue(PlayerCore.retrySame(mode: "transcode", problem: .other), "omkodning: grafikkortet kan behöva tid")
        XCTAssertFalse(PlayerCore.retrySame(mode: "transcode", problem: .notFound))
    }

    /// Ärende #6: HEVC HDR-remux gav "URL som inte stöds" (NSURLErrorDomain -1002) – spelaren byter till omkodning
    func testUrlSomInteStodsGerOmkodning() {
        XCTAssertEqual(PlayerCore.problem(domain: "NSURLErrorDomain", code: -1002), .unsupported)
        let inne = NSError(domain: "NSURLErrorDomain", code: -1002)
        let p = PlayerCore.problem(NSError(domain: "AVFoundationErrorDomain", code: -11800, userInfo: [NSUnderlyingErrorKey: inne]))
        XCTAssertEqual(p, .unsupported, "AVFoundations okända fel med -1002 under")
        XCTAssertTrue(PlayerCore.transcodeHelps(p))
        XCTAssertEqual(PlayerCore.fallback(mode: "remux"), "transcode")
        XCTAssertFalse(PlayerCore.retrySame(mode: "remux", problem: p), "samma adress blir inte spelbar av att vänta")
    }

    func testFelenPaSvenska() {
        XCTAssertEqual(PlayerCore.problem(domain: "NSURLErrorDomain", code: -1009), .offline)
        XCTAssertEqual(PlayerCore.problem(domain: "NSURLErrorDomain", code: -1001), .timeout)
        XCTAssertEqual(PlayerCore.problem(domain: "NSURLErrorDomain", code: -1004), .server)
        XCTAssertEqual(PlayerCore.problem(domain: "AVFoundationErrorDomain", code: -11828), .unsupported)
        XCTAssertEqual(PlayerCore.problem(domain: "CoreMediaErrorDomain", code: -12938), .notFound)
        XCTAssertEqual(PlayerCore.problem(domain: "CoreMediaErrorDomain", code: -12660), .denied)
        XCTAssertEqual(PlayerCore.problem(domain: "Annat", code: 1), .other)
        let inne = NSError(domain: "NSURLErrorDomain", code: -1009)
        XCTAssertEqual(PlayerCore.problem(NSError(domain: "AVFoundationErrorDomain", code: -11800, userInfo: [NSUnderlyingErrorKey: inne])), .offline,
                       "det underliggande felet säger mer")
        XCTAssertEqual(PlayerCore.problem(nil), .other)
        XCTAssertTrue(PlayerCore.transcodeHelps(.unsupported))
        XCTAssertTrue(PlayerCore.transcodeHelps(.other))
        XCTAssertFalse(PlayerCore.transcodeHelps(.offline))
        XCTAssertFalse(PlayerCore.transcodeHelps(.notFound))
        for p in [PlayerCore.Problem.offline, .timeout, .server, .unsupported, .notFound, .denied, .other] {
            XCTAssertFalse(PlayerCore.text(p).isEmpty)
            XCTAssertTrue(PlayerCore.text(p).hasSuffix("."), "en hel mening")
        }
    }

    func testUndertexter() {
        XCTAssertTrue(PlayerCore.maybeUnsynced(exact: false, sync: "unsure"))
        XCTAssertTrue(PlayerCore.maybeUnsynced(exact: nil, sync: "error"))
        XCTAssertFalse(PlayerCore.maybeUnsynced(exact: true, sync: "unsure"), "exakt träff")
        XCTAssertFalse(PlayerCore.maybeUnsynced(exact: false, sync: "done"))
        XCTAssertTrue(PlayerCore.syncing(exact: false, sync: "running"))
        XCTAssertFalse(PlayerCore.syncing(exact: false, sync: nil))
        XCTAssertTrue(PlayerCore.sameLang("sv", "SV-se"))
        XCTAssertFalse(PlayerCore.sameLang("sv", "en"))
        XCTAssertFalse(PlayerCore.sameLang(nil, "en"))
        XCTAssertEqual(PlayerCore.subPollDelay(elapsed: 5), 3)
        XCTAssertEqual(PlayerCore.subPollDelay(elapsed: 120), 10)
        XCTAssertNil(PlayerCore.subPollDelay(elapsed: 601))
    }

    func testSvepOchNyp() {
        XCTAssertEqual(PlayerCore.adjust(0.5, dy: -60, height: 100), 1, "uppåt ger mer, högst 1")
        XCTAssertEqual(PlayerCore.adjust(0.5, dy: 30, height: 100), 0, accuracy: 0.0001)
        XCTAssertEqual(PlayerCore.adjust(0.5, dy: 0, height: 0), 0.5)
        XCTAssertTrue(PlayerCore.fill(scale: 1.2, was: false))
        XCTAssertFalse(PlayerCore.fill(scale: 0.8, was: true))
        XCTAssertTrue(PlayerCore.fill(scale: 1.0, was: true), "litet nyp: som förut")
    }

    func testVadEnhetenSpelar() {
        XCTAssertEqual(PlayerCore.videoCodecs(av1: false), "h264,hevc")
        XCTAssertEqual(PlayerCore.videoCodecs(av1: true), "h264,hevc,av1", "AV1 i hårdvara spelas direkt")
        XCTAssertEqual(PlayerCore.vmax(machine: "AppleTV5,3"), "h264:1080,hevc:1080", "Apple TV HD: högst 1080p")
        XCTAssertNil(PlayerCore.vmax(machine: "AppleTV6,2"), "Apple TV 4K")
        XCTAssertNil(PlayerCore.vmax(machine: "AppleTV14,1"))
        XCTAssertNil(PlayerCore.vmax(machine: "iPhone15,2"))
        XCTAssertNil(PlayerCore.vmax(machine: "arm64"), "simulatorn")
    }

    func testAteranslutningNarNatetForsvann() {
        XCTAssertTrue(PlayerCore.reconnects(.offline))
        XCTAssertTrue(PlayerCore.reconnects(.timeout))
        XCTAssertTrue(PlayerCore.reconnects(.server))
        for p: PlayerCore.Problem in [.unsupported, .notFound, .denied, .other] { XCTAssertFalse(PlayerCore.reconnects(p), "\(p)") }
        XCTAssertEqual(PlayerCore.reconnectDelay(attempt: 1), 2)
        XCTAssertEqual(PlayerCore.reconnectDelay(attempt: 2), 4)
        XCTAssertEqual(PlayerCore.reconnectDelay(attempt: 4), 15)
        XCTAssertEqual(PlayerCore.reconnectDelay(attempt: 5), 30)
        XCTAssertNil(PlayerCore.reconnectDelay(attempt: 0))
        // Sammanlagt högst fem minuter: 2 + 4 + 8 + 15 + 9 × 30 = 299 s
        XCTAssertEqual(PlayerCore.reconnectDelay(attempt: 13), 30)
        XCTAssertNil(PlayerCore.reconnectDelay(attempt: 14))
        let total = (1...13).compactMap { PlayerCore.reconnectDelay(attempt: $0) }.reduce(0, +)
        XCTAssertLessThanOrEqual(total, 300)
        XCTAssertTrue(PlayerCore.keepWaiting(status: 0), "inget svar: nätet är borta")
        XCTAssertTrue(PlayerCore.keepWaiting(status: 502))
        XCTAssertTrue(PlayerCore.keepWaiting(status: 504))
        XCTAssertFalse(PlayerCore.keepWaiting(status: 404))
        XCTAssertFalse(PlayerCore.keepWaiting(status: 403))
        XCTAssertFalse(PlayerCore.keepWaiting(status: 500))
    }

    func testUndertextensStorlek() {
        XCTAssertEqual(PlayerCore.subSize(0), 1, "inget sparat: vanlig storlek")
        XCTAssertEqual(PlayerCore.subSize(1.25), 1.25)
        XCTAssertEqual(PlayerCore.subSize(3), 1, "ogiltigt värde")
        XCTAssertEqual(PlayerCore.subSizes.map(PlayerCore.subSizeName), ["Liten", "Normal", "Stor", "Störst"])
    }
}
