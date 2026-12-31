import Foundation

// Knappsatsen för profilens PIN (bara Foundation – ren logik). PIN:en är 4–8 siffror (servern: server/routes/auth.js,
// /^\d{4,8}$/). Bara siffror kan matas in: knappsatsen på skärmen, hårdvarutangentbordets sifferknappar och
// Klistra in går alla genom de här funktionerna. Vyn: PinPad.swift (arket SecretSheet i Home.swift, som både
// Byt profil och Vem tittar? på Apple TV använder). Provas med XCTest i Tests/PinPadCoreTests.swift (målet CoreTests).
// tr = översättningen (L i appen).
enum PinPadCore {
    static let minLength = 4
    static let maxLength = 8

    /// Bara siffrorna 0–9 (inte andra skrifters siffror), högst maxLength
    static func filter(_ s: String) -> String {
        String(s.unicodeScalars.filter { $0.value >= 48 && $0.value <= 57 }.map { Character($0) }.prefix(maxLength))
    }

    /// En siffra till (0–9); full PIN eller ogiltig siffra ändrar inget
    static func append(_ pin: String, digit: Int) -> String {
        guard (0...9).contains(digit), pin.count < maxLength else { return pin }
        return pin + String(digit)
    }

    /// Radera sista siffran
    static func backspace(_ pin: String) -> String { String(pin.dropLast()) }

    /// Inklistrad text läggs till efter det som redan står (bara siffrorna, högst maxLength)
    static func paste(_ pin: String, _ text: String) -> String { filter(pin + filter(text)) }

    /// Byt profil går att trycka på
    static func isValid(_ pin: String) -> Bool { pin.count >= minLength && pin.count <= maxLength && filter(pin) == pin }

    /// Punkterna: true = inmatad siffra. Visar minst minLength platser och en till för varje siffra upp till maxLength.
    static func dots(_ pin: String) -> [Bool] {
        let n = min(pin.count, maxLength)
        return (0..<max(minLength, n)).map { $0 < n }
    }

    /// För VoiceOver: "2 av 8 siffror"
    static func spoken(_ pin: String, tr: (String) -> String = { $0 }) -> String {
        String(format: tr("%d av %d siffror"), min(pin.count, maxLength), maxLength)
    }
}
