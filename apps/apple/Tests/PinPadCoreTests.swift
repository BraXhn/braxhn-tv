import XCTest

// Knappsatsen för profilens PIN (Shared/PinPadCore.swift): bara siffror, högst 8, radera, klistra in, giltig längd,
// punkterna och VoiceOver-texten. Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class PinPadCoreTests: XCTestCase {
    func testAppendMax() {
        var p = ""
        for d in [1, 2, 3, 4, 5, 6, 7, 8, 9] { p = PinPadCore.append(p, digit: d) }
        XCTAssertEqual(p, "12345678", "högst 8 siffror")
        XCTAssertEqual(PinPadCore.append("12", digit: 0), "120")
        XCTAssertEqual(PinPadCore.append("12", digit: 10), "12", "bara 0–9")
        XCTAssertEqual(PinPadCore.append("12", digit: -1), "12")
    }

    func testBackspace() {
        XCTAssertEqual(PinPadCore.backspace("123"), "12")
        XCTAssertEqual(PinPadCore.backspace(""), "", "tomt förblir tomt")
    }

    func testFilter() {
        XCTAssertEqual(PinPadCore.filter("12a3 4"), "1234")
        XCTAssertEqual(PinPadCore.filter(" 1234-5678-90 "), "12345678")
        XCTAssertEqual(PinPadCore.filter("١٢٣٤"), "", "bara 0–9, inte andra skrifters siffror")
        XCTAssertEqual(PinPadCore.filter("１２３４"), "", "inte heller breda siffror")
        XCTAssertEqual(PinPadCore.filter("abc"), "")
    }

    func testPaste() {
        XCTAssertEqual(PinPadCore.paste("12", "34 56"), "123456")
        XCTAssertEqual(PinPadCore.paste("1234567", "890"), "12345678")
        XCTAssertEqual(PinPadCore.paste("12", "hej"), "12")
    }

    func testValid() {
        XCTAssertFalse(PinPadCore.isValid(""))
        XCTAssertFalse(PinPadCore.isValid("123"), "minst 4")
        XCTAssertTrue(PinPadCore.isValid("1234"))
        XCTAssertTrue(PinPadCore.isValid("12345678"))
        XCTAssertFalse(PinPadCore.isValid("123456789"), "högst 8")
        XCTAssertFalse(PinPadCore.isValid("12a4"), "bara siffror")
    }

    func testDots() {
        XCTAssertEqual(PinPadCore.dots(""), [false, false, false, false], "minst fyra platser")
        XCTAssertEqual(PinPadCore.dots("12"), [true, true, false, false])
        XCTAssertEqual(PinPadCore.dots("12345"), [true, true, true, true, true])
        XCTAssertEqual(PinPadCore.dots("123456789").count, 8)
    }

    func testSpoken() {
        XCTAssertEqual(PinPadCore.spoken("12"), "2 av 8 siffror")
        XCTAssertEqual(PinPadCore.spoken(""), "0 av 8 siffror")
        XCTAssertEqual(PinPadCore.spoken("12", tr: { _ in "%d of %d digits" }), "2 of 8 digits")
    }
}
