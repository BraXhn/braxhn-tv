import XCTest

// Omdömen (Shared/ReviewsCore.swift): stjärnorna i halva steg, raden med snittet, svaren som syns och avkodningen av
// serverns svar (server/reviews.js listFor). Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class ReviewsCoreTests: XCTestCase {
    private let sv = Locale(identifier: "sv_SE")
    private let us = Locale(identifier: "en_US")

    func testFills() {
        XCTAssertEqual(ReviewsCore.fills(3.5), [.full, .full, .full, .half, .empty])
        XCTAssertEqual(ReviewsCore.fills(5), [.full, .full, .full, .full, .full])
        XCTAssertEqual(ReviewsCore.fills(0), [.empty, .empty, .empty, .empty, .empty])
        XCTAssertEqual(ReviewsCore.fills(1), [.full, .empty, .empty, .empty, .empty])
    }

    func testValid() {
        for v: Double in [1, 1.5, 3, 4.5, 5] { XCTAssertTrue(ReviewsCore.valid(v), "\(v)") }
        for v in [0, 0.5, 4.3, 5.5, 6, Double.nan, Double.infinity] { XCTAssertFalse(ReviewsCore.valid(v), "\(v)") }
    }

    func testTapGivesHalfSteps() {
        XCTAssertEqual(ReviewsCore.tap(4, current: 0), 4, "ny stjärna: hel")
        XCTAssertEqual(ReviewsCore.tap(4, current: 4), 3.5, "samma igen: halv")
        XCTAssertEqual(ReviewsCore.tap(4, current: 3.5), 4, "den halva igen: hel")
        XCTAssertEqual(ReviewsCore.tap(2, current: 4), 2)
        XCTAssertEqual(ReviewsCore.tap(1, current: 1), 1, "minst en stjärna")
        XCTAssertEqual(ReviewsCore.tap(9, current: 0), 5)
    }

    func testStep() {
        XCTAssertEqual(ReviewsCore.step(0, up: true), 1)
        XCTAssertEqual(ReviewsCore.step(1, up: true), 1.5)
        XCTAssertEqual(ReviewsCore.step(5, up: true), 5)
        XCTAssertEqual(ReviewsCore.step(1, up: false), 1)
        XCTAssertEqual(ReviewsCore.step(3, up: false), 2.5)
    }

    func testTexts() {
        XCTAssertEqual(ReviewsCore.starsText(4.5, locale: sv), "4,5")
        XCTAssertEqual(ReviewsCore.starsText(4.5, locale: us), "4.5")
        XCTAssertEqual(ReviewsCore.starsText(4, locale: sv), "4")
        XCTAssertEqual(ReviewsCore.summary(count: 3, average: 4.3, locale: sv), "4,3 av 5 · 3 omdömen")
        XCTAssertEqual(ReviewsCore.summary(count: 1, average: 5, locale: sv), "5 av 5 · 1 omdöme")
        XCTAssertEqual(ReviewsCore.summary(count: 0, average: nil, locale: sv), "Inga omdömen än")
        XCTAssertEqual(ReviewsCore.starsLabel(3.5, locale: sv), "3,5 av 5 stjärnor")
        XCTAssertEqual(ReviewsCore.initial("  åsa"), "Å")
        XCTAssertEqual(ReviewsCore.initial(""), "?")
    }

    func testBodyAndSend() {
        let b = ReviewsCore.putBody(stars: 3.5, text: "  Bra!\n ")
        XCTAssertEqual(b?["stars"] as? Double, 3.5)
        XCTAssertEqual(b?["text"] as? String, "Bra!")
        XCTAssertNil(ReviewsCore.putBody(stars: 0, text: "x"), "inga stjärnor")
        XCTAssertEqual((ReviewsCore.putBody(stars: 2, text: String(repeating: "a", count: 1200))?["text"] as? String)?.count, ReviewsCore.maxText)
        XCTAssertTrue(ReviewsCore.canSend(" hej "))
        XCTAssertFalse(ReviewsCore.canSend("  \n "))
        XCTAssertFalse(ReviewsCore.canSend(String(repeating: "a", count: 501)))
    }

    func testVisibleReplies() {
        let r = (1...5).map { ReviewReply(id: $0, text: "\($0)", created: $0, by: ReviewAuthor(id: 1, name: "A")) }
        let closed = ReviewsCore.visibleReplies(r, expanded: false)
        XCTAssertEqual(closed.shown.map(\.id), [3, 4, 5], "de senaste")
        XCTAssertEqual(closed.hidden, 2)
        XCTAssertEqual(ReviewsCore.visibleReplies(r, expanded: true).shown.count, 5)
        XCTAssertEqual(ReviewsCore.visibleReplies(Array(r.prefix(3)), expanded: false).hidden, 0)
    }

    func testWhen() {
        let stockholm = TimeZone(identifier: "Europe/Stockholm")!
        let t = 1_798_545_900 // 2026-12-29 13:05 i Stockholm
        XCTAssertFalse(ReviewsCore.when(created: t, locale: sv, timeZone: stockholm).contains("ändrat"))
        XCTAssertTrue(ReviewsCore.when(created: t, locale: sv, timeZone: stockholm).contains("13:05"))
        XCTAssertTrue(ReviewsCore.when(created: t, updated: t + 3600, locale: sv, timeZone: stockholm).hasSuffix("· ändrat"))
        XCTAssertFalse(ReviewsCore.when(created: t, updated: t + 30, locale: sv, timeZone: stockholm).contains("ändrat"), "rättat direkt räknas inte")
    }

    func testDecodesServerReply() throws {
        let json = """
        { "itemId": 7, "count": 2, "average": 4.3, "canWrite": true, "maxText": 1000, "maxReply": 500, "reviews": [
          { "id": 2, "stars": 4.5, "text": "Bra", "created": 1798545900, "updated": 1798545900, "by": { "id": 3, "name": "Maja" },
            "mine": true, "canDelete": true, "replies": [ { "id": 9, "text": "Ja!", "created": 1798546000, "by": { "id": 4, "name": "Erik" }, "mine": false, "canDelete": false } ] },
          { "id": 1, "stars": 4, "text": "", "created": 1798545000, "updated": 1798545000, "by": { "id": 4, "name": "Erik" }, "mine": false, "canDelete": false, "replies": [] }
        ] }
        """
        let d = try JSONDecoder().decode(ReviewList.self, from: Data(json.utf8))
        XCTAssertEqual(d.count, 2)
        XCTAssertEqual(ReviewsCore.mine(d)?.id, 2)
        XCTAssertEqual(d.reviews[0].replies?.first?.by.name, "Erik")
        // Utan omdömen: average är null och fälten som kan saknas saknas
        let empty = try JSONDecoder().decode(ReviewList.self, from: Data(#"{ "count": 0, "average": null, "canWrite": false, "reviews": [] }"#.utf8))
        XCTAssertNil(empty.average)
        XCTAssertNil(ReviewsCore.mine(empty))
    }
}
