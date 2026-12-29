import XCTest

// Push-notisernas rena regler (Shared/PushCore.swift): token som hex, miljön för bygget, kroppen till
// /api/push/register (samma regler som server/push.js, test/push.test.js) och vad ett tryck på en notis öppnar.
final class PushCoreTests: XCTestCase {
    func testHex() {
        XCTAssertEqual(PushCore.hex(Data([0x00, 0x0f, 0xa0, 0xff])), "000fa0ff")
        let t = PushCore.hex(Data(repeating: 0xab, count: 32))
        XCTAssertEqual(t.count, 64)
        XCTAssertNotNil(t.range(of: "^[0-9a-f]{64,200}$", options: .regularExpression), "servern godtar formen")
    }

    func testEnvironmentAndPlatform() {
        XCTAssertEqual(PushCore.environment(debug: true), "sandbox")
        XCTAssertEqual(PushCore.environment(debug: false), "production")
        XCTAssertEqual(PushCore.platform(isPad: true), "ipados")
        XCTAssertEqual(PushCore.platform(isPad: false), "ios")
    }

    func testRegisterBody() {
        XCTAssertEqual(PushCore.registerBody(token: "ab", env: "production", platform: "ios", appVersion: "1.7.1"),
                       ["token": "ab", "env": "production", "platform": "ios", "appVersion": "1.7.1"])
        // Fel form eller för lång version skickas inte (servern skulle ändå inte spara den)
        XCTAssertNil(PushCore.registerBody(token: "ab", env: "sandbox", platform: "ipados", appVersion: "1.7 beta")["appVersion"])
        XCTAssertNil(PushCore.registerBody(token: "ab", env: "sandbox", platform: "ipados", appVersion: String(repeating: "1", count: 31))["appVersion"])
    }

    func testRegistrationKeyChangesWithLoginServerAndToken() {
        let a = PushCore.registrationKey(server: "https://tv.example.com", auth: "t1", device: "d1")
        XCTAssertEqual(a, PushCore.registrationKey(server: "https://tv.example.com", auth: "t1", device: "d1"))
        XCTAssertNotEqual(a, PushCore.registrationKey(server: "https://tv.example.com", auth: "t2", device: "d1"))
        XCTAssertNotEqual(a, PushCore.registrationKey(server: "http://10.0.0.2:8420", auth: "t1", device: "d1"))
        XCTAssertNotEqual(a, PushCore.registrationKey(server: "https://tv.example.com", auth: "t1", device: "d2"))
    }

    func testTarget() {
        XCTAssertEqual(PushCore.target(["kind": "support", "id": 12]), .supportTicket(12))
        XCTAssertEqual(PushCore.target(["kind": "support", "id": NSNumber(value: 7)]), .supportTicket(7))
        XCTAssertEqual(PushCore.target(["kind": "support", "id": "5"]), .supportTicket(5))
        XCTAssertEqual(PushCore.target(["kind": "support", "id": 0]), .none)
        XCTAssertEqual(PushCore.target(["kind": "support", "id": true]), .none)
        XCTAssertEqual(PushCore.target(["kind": "support"]), .none)
        XCTAssertEqual(PushCore.target(["kind": "test", "id": 3]), .none)
        XCTAssertEqual(PushCore.target(["aps": ["alert": ["title": "x"]]]), .none)
        // Önskningar (servern: kind request, threadId requests): godkänd, nekad, nedladdningen börjar, finns att titta på
        XCTAssertEqual(PushCore.target(["kind": "request", "id": 4]), .request(4))
        XCTAssertEqual(PushCore.target(["kind": "request", "id": "9", "aps": ["thread-id": "requests"]]), .request(9))
        XCTAssertEqual(PushCore.target(["kind": "request", "id": -1]), .none)
        XCTAssertEqual(PushCore.target(["kind": "request"]), .none)
        // Nytt svar på ett omdöme (servern: kind review, id = titeln, review = omdömet): titelsidan
        XCTAssertEqual(PushCore.target(["kind": "review", "id": 12, "review": 3]), .reviewItem(12))
        XCTAssertEqual(PushCore.target(["kind": "review", "id": 0]), .none)
    }
}
