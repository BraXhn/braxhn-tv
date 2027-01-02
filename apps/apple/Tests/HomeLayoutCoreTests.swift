import XCTest

// "Anpassa startsidan" (Shared/HomeLayoutCore.swift): ordningen kompletteras som på servern (fullOrder i
// server/homeshelves.js), bladets rader, att webbens hyllor står kvar när ordningen sparas, flytt, dolda hyllor och
// Utvalt. Körs i målet CoreTests (macOS, bara de rena kärnorna) av .github/workflows/apple.yml.

final class HomeLayoutCoreTests: XCTestCase {
    private let all = HomeLayoutCore.defaultOrder

    func testFullOrderUtanSparadOrdningArStandard() {
        XCTAssertEqual(HomeLayoutCore.fullOrder(nil), all)
        XCTAssertEqual(HomeLayoutCore.fullOrder([]), all)
    }

    func testFullOrderKompletterarSomServern() {
        // Sparad ordning från innan Fortsätt läsa och Minnen fanns: nya hyllor hamnar efter närmaste föregående
        let saved = ["recent", "foryou", "continue", "listening", "watchlist", "upcoming", "because", "recommended", "custom",
                     "short", "toprated", "onthisday", "genre", "gems", "collections"]
        let o = HomeLayoutCore.fullOrder(saved)
        XCTAssertEqual(o.count, all.count)
        XCTAssertEqual(Set(o), Set(all))
        XCTAssertEqual(o.first, "recent", "den sparade ordningen gäller")
        XCTAssertEqual(o[o.firstIndex(of: "listening")! + 1], "reading", "Fortsätt läsa direkt efter Fortsätt lyssna")
        XCTAssertEqual(o[o.firstIndex(of: "onthisday")! + 1], "memories", "Minnen direkt efter Den här dagen")
    }

    func testFullOrderTarBortOkandaOchDubbletter() {
        let o = HomeLayoutCore.fullOrder(["gems", "okänd", "gems", "foryou"])
        // Samlingar saknas och hamnar direkt efter Glömda guldkorn (närmaste föregående i standardordningen), som på servern
        XCTAssertEqual(Array(o.prefix(4)), ["gems", "collections", "foryou", "continue"])
        XCTAssertEqual(o.count, all.count)
        XCTAssertFalse(o.contains("okänd"))
    }

    func testFullOrderForstaHyllanSaknas() {
        // Nytt för dig saknas i den sparade ordningen och har ingen föregående hylla: den hamnar först
        let o = HomeLayoutCore.fullOrder(["gems", "continue"])
        XCTAssertEqual(o.first, "foryou")
    }

    func testVisibleOrderDoljerDolda() {
        let v = HomeLayoutCore.visibleOrder(order: ["gems", "foryou"], hidden: ["foryou", "recent"])
        XCTAssertEqual(v.first, "gems")
        XCTAssertFalse(v.contains("foryou"))
        XCTAssertFalse(v.contains("recent"))
        XCTAssertTrue(v.contains("continue"), "hyllor som inte är dolda visas")
        XCTAssertEqual(HomeLayoutCore.visibleOrder(order: nil, hidden: nil), all, "äldre server utan homeLayout: standard")
    }

    func testRaderBaraAppensHyllorMedServernsNamn() {
        let names = [HomeShelfName(id: "foryou", name: "New for you"), HomeShelfName(id: "gems", name: "Forgotten gems"),
                     HomeShelfName(id: "reading", name: "Continue reading")]
        let r = HomeLayoutCore.rows(order: ["gems", "foryou", "reading"], hidden: ["foryou"], shelves: names)
        XCTAssertEqual(r.count, HomeLayoutCore.appShelves.count)
        XCTAssertEqual(r[0], HomeShelfRow(id: "gems", name: "Forgotten gems", shown: true))
        XCTAssertEqual(r[1], HomeShelfRow(id: "foryou", name: "New for you", shown: false))
        XCTAssertFalse(r.contains { $0.id == "reading" || $0.id == "memories" || $0.id == "collections" }, "webbens hyllor listas inte")
        XCTAssertEqual(r.first { $0.id == "continue" }?.name, "continue", "namn saknas: id:t hellre än ingenting")
    }

    func testMergeBehallerWebbensHyllorPaSinaPlatser() {
        let order = HomeLayoutCore.fullOrder(nil)
        let rows = order.filter { HomeLayoutCore.appShelves.contains($0) }
        // Flytta Glömda guldkorn först
        let edited = HomeLayoutCore.move(rows, from: [rows.firstIndex(of: "gems")!], to: 0)
        let merged = HomeLayoutCore.merge(edited, into: order)
        XCTAssertEqual(merged.count, all.count)
        XCTAssertEqual(merged.first, "gems")
        for id in ["reading", "memories", "collections"] {
            XCTAssertEqual(merged.firstIndex(of: id), order.firstIndex(of: id), "\(id) står kvar på sin plats")
        }
        XCTAssertEqual(merged.filter { HomeLayoutCore.appShelves.contains($0) }, edited)
    }

    func testMergeOforandradOrdning() {
        let order = HomeLayoutCore.fullOrder(["recent", "memories", "foryou"])
        let rows = order.filter { HomeLayoutCore.appShelves.contains($0) }
        XCTAssertEqual(HomeLayoutCore.merge(rows, into: order), order)
    }

    func testMoveSomListOnMove() {
        let l = ["a", "b", "c", "d"]
        XCTAssertEqual(HomeLayoutCore.move(l, from: [0], to: 2), ["b", "a", "c", "d"], "före platsen 2")
        XCTAssertEqual(HomeLayoutCore.move(l, from: [0], to: 4), ["b", "c", "d", "a"], "sist")
        XCTAssertEqual(HomeLayoutCore.move(l, from: [3], to: 0), ["d", "a", "b", "c"], "först")
        XCTAssertEqual(HomeLayoutCore.move(l, from: [1, 2], to: 4), ["a", "d", "b", "c"], "flera rader")
        XCTAssertEqual(HomeLayoutCore.move(l, from: [9], to: 0), l, "okänd plats: ingenting händer")
    }

    func testStepUppOchNed() {
        let l = ["a", "b", "c"]
        XCTAssertEqual(HomeLayoutCore.step(l, at: 1, by: -1), ["b", "a", "c"])
        XCTAssertEqual(HomeLayoutCore.step(l, at: 1, by: 1), ["a", "c", "b"])
        XCTAssertEqual(HomeLayoutCore.step(l, at: 0, by: -1), l, "den första kan inte flyttas upp")
        XCTAssertEqual(HomeLayoutCore.step(l, at: 2, by: 1), l, "den sista kan inte flyttas ned")
    }

    func testDoldaHyllor() {
        XCTAssertEqual(HomeLayoutCore.hidden(["a"], id: "b", shown: false), ["a", "b"])
        XCTAssertEqual(HomeLayoutCore.hidden(["a", "b"], id: "a", shown: true), ["b"])
        XCTAssertEqual(HomeLayoutCore.hidden(["a"], id: "a", shown: false), ["a"], "inga dubbletter")
    }

    func testUtvalt() {
        XCTAssertEqual(HomeLayoutCore.hero(nil), "auto")
        XCTAssertEqual(HomeLayoutCore.hero("konstig"), "auto")
        XCTAssertEqual(HomeLayoutCore.hero("on"), "on")
        XCTAssertTrue(HomeLayoutCore.showsHero(nil))
        XCTAssertTrue(HomeLayoutCore.showsHero("auto"))
        XCTAssertTrue(HomeLayoutCore.showsHero("on"))
        XCTAssertFalse(HomeLayoutCore.showsHero("off"))
        XCTAssertEqual(HomeLayoutCore.heroValue(show: false, previous: "on"), "off")
        XCTAssertEqual(HomeLayoutCore.heroValue(show: true, previous: "on"), "on", "webbens Alltid behålls")
        XCTAssertEqual(HomeLayoutCore.heroValue(show: true, previous: "off"), "auto")
        XCTAssertEqual(HomeLayoutCore.heroValue(show: true, previous: nil), "auto")
    }

    func testKropparnaSomServernVantarSig() throws {
        let order = HomeLayoutCore.fullOrder(nil)
        let rows = order.filter { HomeLayoutCore.appShelves.contains($0) }
        let o = HomeLayoutCore.orderBody(rows, into: order)
        XCTAssertEqual(Array(o.keys), ["order"])
        XCTAssertEqual(o["order"] as? [String], order)
        XCTAssertEqual(HomeLayoutCore.hiddenBody(["gems"])["hidden"] as? [String], ["gems"])
        XCTAssertEqual(HomeLayoutCore.heroBody("off")["hero"] as? String, "off")
        XCTAssertEqual(HomeLayoutCore.heroBody("x")["hero"] as? String, "auto")
        XCTAssertEqual(HomeLayoutCore.heroKidsBody(false)["heroKids"] as? Bool, false)
        XCTAssertEqual(HomeLayoutCore.heroHide([3], id: 5, shown: false), [3, 5])
        XCTAssertEqual(HomeLayoutCore.heroHide([3, 5], id: 3, shown: true), [5])
        XCTAssertEqual(HomeLayoutCore.heroHideBody([5])["heroHide"] as? [Int], [5])
        XCTAssertEqual(HomeLayoutCore.resetBody["reset"] as? Bool, true)
        // Kropparna går att skicka som JSON (AppModel.put)
        for b in [o, HomeLayoutCore.hiddenBody([]), HomeLayoutCore.heroBody("on"), HomeLayoutCore.resetBody] {
            XCTAssertNoThrow(try JSONSerialization.data(withJSONObject: b))
        }
    }

    func testSvaretAvkodas() throws {
        let json = #"{"order":["foryou","gems"],"hidden":["gems"],"hero":"off","custom":true,"shelves":[{"id":"foryou","name":"Nytt för dig"}]}"#
        let r = try JSONDecoder().decode(HomeLayoutReply.self, from: Data(json.utf8))
        XCTAssertEqual(r.order, ["foryou", "gems"])
        XCTAssertEqual(r.hidden, ["gems"])
        XCTAssertEqual(r.hero, "off")
        XCTAssertEqual(r.custom, true)
        XCTAssertEqual(r.shelves, [HomeShelfName(id: "foryou", name: "Nytt för dig")])
        let empty = try JSONDecoder().decode(HomeLayoutReply.self, from: Data("{}".utf8))
        XCTAssertNil(empty.order)
        XCTAssertNil(empty.shelves)
    }
}
