import XCTest

// Skärmtiden utan nät (ScreenClock i Shared/OfflineCore.swift): en ny dag följer den veckodagens regel (week i
// statusen, index 0 = söndag). Felet var att en ny dag fick gårdagens regel (fredagens 30 min 19–20 stoppade lördag
// 10:00). Samma fall som webben (test/screentime-nedladdning.test.js), Expo (test/expo-offline.test.js) och Android
// (OfflineCoreTest.kt). Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class OfflineCoreTests: XCTestCase {
    private let cal = ScreenClock.calendar(TimeZone(identifier: "Europe/Stockholm")!)
    /// Standard 60 min; fredag 30 min 19–20; lördag 120 min till 21; söndag 20 min 07–19
    private let week = [ScreenDay(daily: 20, from: "07:00", until: "19:00"), ScreenDay(daily: 60), ScreenDay(daily: 60),
                        ScreenDay(daily: 60), ScreenDay(daily: 60), ScreenDay(daily: 30, from: "19:00", until: "20:00"),
                        ScreenDay(daily: 120, until: "21:00")]

    private func at(_ y: Int, _ mo: Int, _ d: Int, _ h: Int, _ mi: Int = 0, _ s: Int = 0) -> Date {
        cal.date(from: DateComponents(year: y, month: mo, day: d, hour: h, minute: mi, second: s))!
    }
    private func status(_ day: String, _ wd: Int, extra: Int = 0) -> ScreenCache {
        let w = week[wd]
        return ScreenClock.fresh(ScreenStatus(limited: true, day: day, daily: w.daily, extra: extra,
                                              remaining: Double((w.daily ?? 0) + extra) * 60, from: w.from, until: w.until, week: week))
    }
    private func gate(_ c: ScreenCache?, _ d: Date) -> ScreenGate { ScreenClock.gate(c, now: d, calendar: cal) }

    func testNyVeckodagFoljerDagensRegel() {
        let fri = status("2026-11-27", 5)
        XCTAssertEqual(gate(fri, at(2026, 11, 28, 10)), ScreenGate(allowed: true, left: 7200), "lördag 10: lördagens regel")
        XCTAssertEqual(gate(fri, at(2026, 11, 28, 19, 30)).left, 5400, "lördag 19:30: fram till 21:00")
        XCTAssertEqual(gate(fri, at(2026, 11, 28, 21, 30)), ScreenGate(allowed: false, left: 0, reason: "window", until: "21:00", weekday: 6))
        // Midnatt: fredagens tid slut 23:59:59, lördagen börjar 00:00:00
        var spent = fri
        spent.status.remaining = 0
        spent.status.used = 1800
        XCTAssertEqual(gate(spent, at(2026, 11, 27, 23, 59, 59)), ScreenGate(allowed: false, left: 0, reason: "limit", usedMinutes: 30, totalMinutes: 30, weekday: 5))
        XCTAssertEqual(gate(spent, at(2026, 11, 28, 0, 0, 0)), ScreenGate(allowed: true, left: 7200))
        // Söndag strängare än lördag; söndag → måndag standardvärdena; flera dagar (nästa fredag)
        let sat = status("2026-11-28", 6)
        XCTAssertEqual(gate(sat, at(2026, 11, 29, 19, 30)), ScreenGate(allowed: false, left: 0, reason: "window", from: "07:00", until: "19:00", weekday: 0))
        XCTAssertEqual(gate(sat, at(2026, 11, 29, 12)).left, 1200)
        let sun = status("2026-11-29", 0)
        XCTAssertEqual(gate(sun, at(2026, 11, 30, 12)).left, 3600)
        XCTAssertTrue(gate(sun, at(2026, 11, 30, 20)).allowed)
        XCTAssertEqual(gate(sun, at(2026, 12, 4, 19, 30)).left, 1800)
        // Ny dag när tiden är slut: beskedet räknar med den dagens minuter (20 av 20)
        var sunSpent: ScreenCache? = fri
        for _ in 1...30 { sunSpent = ScreenClock.addOffline(sunSpent, now: at(2026, 11, 29, 12), seconds: 40, calendar: cal) }
        XCTAssertEqual(gate(sunSpent, at(2026, 11, 29, 12, 30)), ScreenGate(allowed: false, left: 0, reason: "limit", usedMinutes: 20, totalMinutes: 20, weekday: 0))
        // Extra tid gäller bara statusens dag
        var ex = status("2026-11-27", 5, extra: 30)
        ex.status.until = "20:30"
        XCTAssertEqual(gate(ex, at(2026, 11, 27, 20, 10)).left, 1200)
        XCTAssertEqual(gate(ex, at(2026, 11, 28, 10)).left, 7200)
        // Äldre server utan week (eller trasig): som förut
        var old = fri
        old.status.week = nil
        XCTAssertFalse(gate(old, at(2026, 11, 28, 10)).allowed)
        old.status.week = Array(week.prefix(2))
        XCTAssertFalse(gate(old, at(2026, 11, 28, 10)).allowed)
    }

    func testVeckodagensRegelVidSommartid() {
        // Sommartiden börjar 29 mars och slutar 25 oktober 2026 (båda söndagar); statusen är från lördagen före
        for (mo, satDay) in [(3, 28), (10, 24)] {
            let sat = status(String(format: "2026-%02d-%02d", mo, satDay), 6)
            XCTAssertEqual(gate(sat, at(2026, mo, satDay + 1, 1, 30)), ScreenGate(allowed: false, left: 0, reason: "window", from: "07:00", until: "19:00", weekday: 0))
            XCTAssertEqual(gate(sat, at(2026, mo, satDay + 1, 12)).left, 1200)
            XCTAssertFalse(gate(sat, at(2026, mo, satDay + 1, 20)).allowed, "inte lördagens 21:00")
            XCTAssertEqual(gate(sat, at(2026, mo, satDay + 1, 18)).left, 1200)
        }
    }

    func testStatusMedWeekAvkodas() throws {
        let json = #"{"limited":true,"day":"2026-11-27","daily":30,"remaining":1800,"from":"19:00","until":"20:00","week":[{"daily":20,"from":"07:00","until":"19:00"},{"daily":60,"from":null,"until":null},{"daily":60},{"daily":60.0},{"daily":60},{"daily":30,"from":"19:00","until":"20:00"},{"daily":120,"from":null,"until":"21:00"}]}"#
        let s = try JSONDecoder().decode(ScreenStatus.self, from: Data(json.utf8))
        XCTAssertEqual(s.week, week)
        // Sparas och läses tillbaka (ScreenCache i Offline.swift)
        let c = ScreenClock.fresh(s)
        XCTAssertEqual(try JSONDecoder().decode(ScreenCache.self, from: JSONEncoder().encode(c)), c)
        XCTAssertEqual(gate(c, at(2026, 11, 28, 10)).left, 7200)
        // Äldre server: ingen week
        XCTAssertNil(try JSONDecoder().decode(ScreenStatus.self, from: Data(#"{"limited":true,"daily":30}"#.utf8)).week)
    }

    // Felet: extra tid till midnatt (och en regel "till 00:00" i week) kom som "00:00" och lästes som 0 – allt stoppades
    // efter gränsen. Servern skickar nu "24:00"; "00:00" läses också som midnatt. Samma fall som webben, Expo och Android.
    func testMidnattSomSluttid() {
        XCTAssertEqual(ScreenClock.endMin("24:00"), 1440)
        XCTAssertEqual(ScreenClock.endMin("00:00"), 1440)
        XCTAssertEqual(ScreenClock.endMin("02:00"), 120)
        XCTAssertNil(ScreenClock.endMin("24:30"))
        XCTAssertNil(ScreenClock.toMin("24:00"))
        XCTAssertEqual(ScreenClock.hhmm(1440), "24:00")
        XCTAssertEqual(ScreenClock.hhmm(30), "00:30")
        var w = week
        w[6] = ScreenDay(daily: 120, until: "24:00")
        let st = ScreenStatus(limited: true, day: "2026-11-27", daily: 30, extra: 60, remaining: 5400, until: "24:00", week: w)
        let fri = ScreenClock.fresh(st)
        XCTAssertEqual(gate(fri, at(2026, 11, 27, 23, 30)), ScreenGate(allowed: true, left: 1800), "23:30: en halvtimme till midnatt")
        XCTAssertEqual(gate(fri, at(2026, 11, 27, 23, 59, 59)).left, 1)
        var older = st
        older.until = "00:00"
        XCTAssertEqual(gate(ScreenClock.fresh(older), at(2026, 11, 27, 23, 30)).left, 1800, "äldre server: 00:00")
        XCTAssertEqual(gate(fri, at(2026, 11, 28, 22)), ScreenGate(allowed: true, left: 7200), "lördag ur week: till midnatt")
        var w0 = st
        w[6] = ScreenDay(daily: 120, until: "00:00")
        w0.week = w
        XCTAssertEqual(gate(ScreenClock.fresh(w0), at(2026, 11, 28, 22)).left, 7200, "week med 00:00")
        // Äldre server utan week: statusens sluttid minus dagens extra tid (24:00 − 60 min = 23:00)
        var noWeek = st
        noWeek.week = nil
        XCTAssertEqual(gate(ScreenClock.fresh(noWeek), at(2026, 11, 28, 23, 30)), ScreenGate(allowed: false, left: 0, reason: "window", until: "23:00", weekday: 6))
        // Från 20:00 till midnatt
        var eve = st
        eve.from = "20:00"
        XCTAssertEqual(gate(ScreenClock.fresh(eve), at(2026, 11, 27, 23)).left, 3600)
        XCTAssertEqual(gate(ScreenClock.fresh(eve), at(2026, 11, 27, 19)), ScreenGate(allowed: false, left: 0, reason: "window", from: "20:00", until: "24:00", weekday: 5))
    }

    // Tiden till sluttiden i riktig tid (webben och Expo räknade i väggklockans minuter): fönstret 22:00–04:00 över
    // natten då klockan ställs om. 01:30 → 04:00 är 1,5 h 29 mars och 3,5 h 25 oktober 2026.
    func testTidenKvarIRiktigTidNarKlockanStallsOm() {
        let night = (0..<7).map { _ in ScreenDay(from: "22:00", until: "04:00") }
        for (mo, day, left) in [(3, 29, 90 * 60), (10, 25, 210 * 60)] {
            let same = ScreenClock.fresh(ScreenStatus(limited: true, day: String(format: "2026-%02d-%02d", mo, day), from: "22:00", until: "04:00", week: night))
            XCTAssertEqual(gate(same, at(2026, mo, day, 1, 30)).left, left, "samma dag \(mo)")
            let eve = ScreenClock.fresh(ScreenStatus(limited: true, day: String(format: "2026-%02d-%02d", mo, day - 1), from: "22:00", until: "04:00", week: night))
            XCTAssertEqual(gate(eve, at(2026, mo, day, 1, 30)).left, left, "dagen efter statusen \(mo)")
            XCTAssertEqual(gate(eve, at(2026, mo, day - 1, 23)).left, left + 150 * 60, "från kvällen före \(mo)")
        }
        // 02:30 finns två gånger den 25 oktober: den andra (vintertid) har 1,5 h kvar
        let second = at(2026, 10, 25, 1, 30).addingTimeInterval(2 * 3600) // 01:30 sommartid + 2 h
        XCTAssertEqual(cal.component(.hour, from: second), 2)
        let oct = ScreenClock.fresh(ScreenStatus(limited: true, day: "2026-10-25", from: "22:00", until: "04:00", week: night))
        XCTAssertEqual(gate(oct, second).left, 90 * 60)
    }
}
