import Foundation

// Fotobiblioteket: reglerna för tidslinjen, albumens mappar, bildernas storlek och bläddringen i helskärm, utan
// SwiftUI (bara Foundation – ren logik). Samma regler som Expo-appen (apps/expo/src/photocore.ts) och Android-appen
// (PhotoCore.kt); fallen står i test/fixtures/photos.json och provas med XCTest i Tests/PhotoCoreTests.swift (målet
// CoreTests) och statiskt i test/expo-photos.test.js. Vyerna: Photos.swift.

enum PhotoCore {
    /// Bredderna servern gör bilder i (PHOTO_SIZES i server/imgsize.js)
    static let widths = [160, 240, 320, 480, 720, 1280, 1920, 2560]

    /// Bredden att be om för en bild som ritas px bildpunkter bred: närmaste större som servern har, högst den största
    static func width(_ px: Double) -> Int {
        guard px.isFinite, px > 0 else { return widths[0] }
        let n = Int(Swift.min(px, 1e6).rounded(.up)) // stora tal: den största bredden (ingen överspillning)
        return widths.first { $0 >= n } ?? widths[widths.count - 1]
    }

    struct Month: Equatable {
        let ym: String
        var count: Int
    }

    /// Tidslinjens månader ("YYYY-MM") med antal, i serverns ordning (nyast först). days = dag och antal ur
    /// /timeline; dagar som inte går att läsa hoppas över.
    static func months(_ days: [(day: String, count: Int)]) -> [Month] {
        var out: [Month] = []
        for e in days where isDay(e.day) && e.count > 0 {
            let ym = String(e.day.prefix(7))
            if let last = out.indices.last, out[last].ym == ym { out[last].count += e.count } else { out.append(Month(ym: ym, count: e.count)) }
        }
        return out
    }

    /// "YYYY-MM-DD"
    private static func isDay(_ s: String) -> Bool {
        let c = Array(s.utf8)
        guard c.count == 10, c[4] == 45, c[7] == 45 else { return false } // 45 = "-"
        return c.enumerated().allSatisfy { i, b in i == 4 || i == 7 || (48...57).contains(b) }
    }

    struct Crumb: Equatable {
        let name: String
        let path: String
    }

    /// Vägen till en mapp i albumen: "Resor/2024/Rom" → Resor, Resor/2024, Resor/2024/Rom (tom = översta nivån)
    static func crumbs(_ folder: String) -> [Crumb] {
        let parts = folder.split(separator: "/").map(String.init)
        return parts.indices.map { i in Crumb(name: parts[i], path: parts[0...i].joined(separator: "/")) }
    }

    /// Nästa (delta 1) eller förra (-1) fotot i helskärm; nil vid första och sista (bläddringen går inte runt)
    static func step(_ i: Int, count: Int, delta: Int) -> Int? {
        let n = i + delta
        return n >= 0 && n < count ? n : nil
    }

    /// Hur många rutor per rad: rutor på minst min punkter, minst tre per rad
    static func columns(width: Double, min: Double, gap: Double) -> Int {
        guard width.isFinite, width > 0, min > 0 else { return 3 }
        return max(3, Int(((width + gap) / (min + gap)).rounded(.down)))
    }
}
