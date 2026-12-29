import XCTest

// Önska filmer och serier (Shared/RequestsCore.swift): avkodningen av serverns svar (tolerant), statustexterna,
// knappen vid en sökträff, nedladdningsförloppet i ord (samma texter som webbens reqstatus.js), vad administratören
// och andra kan göra, och felen i ord. Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class RequestsCoreTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // MARK: Avkodning

    func testOversiktenAvkodasMedStandardvarden() throws {
        let o = try decode(RequestsCore.Overview.self, """
        {"canRequest":true,"radarr":true,"sonarr":false,"autoApprove":false,"all":true,"items":[
          {"id":3,"kind":"show","tmdbId":1399,"title":"Serien","year":2011,"poster":"https://image.tmdb.org/t/p/w154/a.jpg","overview":"Om",
           "status":"sent","note":null,"user":"Anna","userId":2,"created":1767000000},
          {"id":4,"title":"Utan fält"},
          {"title":"Utan id"}
        ]}
        """)
        XCTAssertTrue(o.canRequest)
        XCTAssertTrue(o.all)
        XCTAssertTrue(o.downloads)
        XCTAssertEqual(o.items.map(\.id), [3, 4], "en önskan utan id tas bort")
        XCTAssertEqual(o.items[0].kind, "show")
        XCTAssertEqual(o.items[0].tmdbId, 1399)
        XCTAssertNil(o.items[0].note)
        XCTAssertEqual(o.items[1].status, "pending", "saknad status")
        XCTAssertEqual(o.items[1].kind, "movie")
        XCTAssertNil(o.items[1].userId)
    }

    func testAldreServerUtanFaltOchFelTyp() throws {
        let o = try decode(RequestsCore.Overview.self, #"{"canRequest":"ja","items":"inga"}"#)
        XCTAssertFalse(o.canRequest)
        XCTAssertTrue(o.items.isEmpty)
        XCTAssertFalse(o.downloads)
        // Svaret för en annans önskan (servern döljer vem): user och userId null
        let r = try decode(RequestsCore.Request.self, #"{"id":9,"status":"approved","user":null,"userId":null,"created":null,"year":"2020"}"#)
        XCTAssertEqual(r.id, 9)
        XCTAssertNil(r.user)
        XCTAssertEqual(r.year, 2020, "år som sträng")
    }

    func testTraffarnaEnTrasigTraffTasBort() throws {
        let hits = try RequestsCore.decodeHits(Data("""
        [{"id":603,"title":"The Matrix","original":"The Matrix","year":1999,"overview":"Neo","poster":"https://image.tmdb.org/t/p/w154/m.jpg",
          "kind":"movie","inLibrary":12,"request":null,"requestId":null,"streaming":[]},
         {"id":604,"title":"Reloaded","inLibrary":null,"request":"pending","requestId":5,"streaming":["Netflix"]},
         {"id":"fel","title":"Trasig"},
         {"id":605,"title":""},
         {"id":606,"title":"Utan fält","streaming":"Netflix"}]
        """.utf8))
        XCTAssertEqual(hits.map(\.id), [603, 604, 606])
        XCTAssertEqual(hits[0].inLibrary, 12)
        XCTAssertEqual(hits[1].request, "pending")
        XCTAssertEqual(hits[1].requestId, 5)
        XCTAssertEqual(hits[1].streaming, ["Netflix"])
        XCTAssertEqual(hits[2].streaming, [], "fel typ")
        XCTAssertNil(hits[2].year)
    }

    func testForloppetNycklarnaArId() throws {
        let p = try decode(RequestsCore.ProgressReply.self, """
        {"items":{"3":{"state":"downloading","service":"Sonarr","percent":64.4,"eta":720,"have":3,"total":10,"downloading":2,"queued":1,
          "libraryId":40,"seasons":[{"season":1,"have":3,"total":5,"downloading":2},{"season":2,"have":0,"total":5}]},
          "x":{"state":"queued"},"7":"trasig","8":{"state":"available","libraryId":null}},"at":1}
        """)
        XCTAssertEqual(Set(p.items.keys), [3, 8])
        let d = try XCTUnwrap(p.items[3])
        XCTAssertEqual(d.service, "Sonarr")
        XCTAssertEqual(d.libraryId, 40)
        XCTAssertEqual(d.seasons.count, 2)
        XCTAssertEqual(d.bar ?? -1, 0.644, accuracy: 0.0001)
        XCTAssertEqual(p.items[8]?.service, "Radarr", "saknad tjänst")
        XCTAssertNil(p.items[8]?.bar)
        XCTAssertTrue(try decode(RequestsCore.ProgressReply.self, "{}").items.isEmpty)
    }

    // MARK: Texter

    func testStatustexterSomWebben() {
        XCTAssertEqual(RequestsCore.statusText("pending"), "Väntar på godkännande")
        XCTAssertEqual(RequestsCore.statusText("approved"), "Godkänd")
        XCTAssertEqual(RequestsCore.statusText("sent"), "Skickad för nedladdning")
        XCTAssertEqual(RequestsCore.statusText("available"), "Finns att titta på")
        XCTAssertEqual(RequestsCore.statusText("declined"), "Nekad")
        XCTAssertEqual(RequestsCore.statusText("failed"), "Misslyckades")
        XCTAssertEqual(RequestsCore.statusText("okänd"), "Önskad", "en ny status från en nyare server")
        XCTAssertEqual(RequestsCore.statusTone("sent"), .ok)
        XCTAssertEqual(RequestsCore.statusTone("pending"), .warn)
        XCTAssertEqual(RequestsCore.statusTone("failed"), .err)
        XCTAssertEqual(RequestsCore.statusText("pending", tr: { "[\($0)]" }), "[Väntar på godkännande]", "texten går genom tr")
    }

    func testNedladdningenIOrd() {
        typealias D = RequestsCore.Download
        XCTAssertEqual(RequestsCore.downloadText(D(state: "downloading", percent: 64, eta: 720)), "Laddas ner – 64 %, klar om 12 min")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "downloading", percent: 5.6, eta: 30)), "Laddas ner – 6 %, klar om under en minut")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "downloading", percent: 10, eta: 3900)), "Laddas ner – 10 %, klar om 1 h 5 min")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "downloading", percent: 10, eta: 7200)), "Laddas ner – 10 %, klar om 2 h")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "downloading")), "Laddas ner – 0 %")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "paused", percent: 40)), "Nedladdningen är pausad – 40 %")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "searching")), "Söker…")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "queued")), "Väntar på nedladdning")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "importing")), "Läggs in i biblioteket…")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "notFound", service: "Sonarr")), "Hittades inte än – Sonarr letar vidare")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "unreleased", service: "Sonarr", total: 0)), "Inga avsnitt har sänts än")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "unreleased")), "Inte utgiven än – laddas ner när den släpps")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "error", reason: "client")), "Fel: nedladdningsprogrammet svarar inte")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "error", error: "Disken är full")), "Fel: Disken är full")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "error")), "Fel vid nedladdningen")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "gone")), "Finns inte längre i Radarr")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "offline", service: "Sonarr")), "Kan inte nå Sonarr just nu")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "available")), "Finns nu")
        XCTAssertEqual(RequestsCore.downloadText(D(state: "nytt")), "")
        XCTAssertEqual(RequestsCore.downloadTone("offline"), .err)
        XCTAssertEqual(RequestsCore.downloadTone("paused"), .warn)
        XCTAssertEqual(RequestsCore.downloadTone("downloading"), .ok)
    }

    func testAvsnittOchSasonger() {
        typealias D = RequestsCore.Download
        XCTAssertEqual(RequestsCore.episodeText(D(state: "downloading", service: "Sonarr", have: 3, total: 10, downloading: 2, queued: 1)),
                       "3 av 10 avsnitt klara, 2 laddas ner, 1 väntar")
        XCTAssertEqual(RequestsCore.episodeText(D(state: "importing", service: "Sonarr", have: 0, total: 1)), "0 av 1 avsnitt klart")
        XCTAssertNil(RequestsCore.episodeText(D(state: "downloading", have: 0, total: 1)), "filmer")
        XCTAssertNil(RequestsCore.episodeText(D(state: "unreleased", service: "Sonarr", total: 0)))
        let s = D(state: "downloading", service: "Sonarr", seasons: [
            .init(season: 1, have: 5, total: 5), .init(season: 2, have: 3, total: 10, downloading: 2), .init(season: 3, have: 0, total: 8)])
        XCTAssertEqual(RequestsCore.seasonsText(s), "Säsong 2: 3 av 10 (2 laddas ner) · Säsong 3: 0 av 8")
        XCTAssertNil(RequestsCore.seasonsText(D(state: "downloading", service: "Sonarr", seasons: [.init(season: 1, have: 0, total: 5)])), "bara en säsong")
        XCTAssertEqual(RequestsCore.watchLabel(D(state: "available", libraryId: 4)), "Finns nu – titta")
        XCTAssertEqual(RequestsCore.watchLabel(D(state: "downloading", libraryId: 4)), "Titta på det som finns")
        XCTAssertNil(RequestsCore.watchLabel(D(state: "available")))
    }

    // MARK: Sökträffar

    func testKnappenVidEnTraff() {
        typealias H = RequestsCore.Hit
        XCTAssertEqual(RequestsCore.action(for: H(id: 1, title: "A", inLibrary: 12, request: "available")), .open(12), "finns: öppna, även om den önskats")
        XCTAssertEqual(RequestsCore.label(.open(12)), "Finns redan – titta")
        XCTAssertEqual(RequestsCore.action(for: H(id: 1, title: "A", request: "pending")), .status("Väntar på godkännande", .warn))
        XCTAssertEqual(RequestsCore.action(for: H(id: 1, title: "A", request: "sent", requestId: 3),
                                           download: RequestsCore.Download(state: "downloading", percent: 50, eta: 600)),
                       .status("Laddas ner – 50 %, klar om 10 min", .ok), "nedladdningen går före statusen")
        XCTAssertEqual(RequestsCore.action(for: H(id: 1, title: "A", request: "sent"), download: RequestsCore.Download(state: "nytt")),
                       .status("Skickad för nedladdning", .ok), "okänt läge: statusen")
        XCTAssertEqual(RequestsCore.action(for: H(id: 1, title: "A", streaming: ["Netflix"])), .request(streaming: ["Netflix"]))
        XCTAssertEqual(RequestsCore.label(.request(streaming: [])), "Önska")
        XCTAssertEqual(RequestsCore.streamingText(["Netflix", " Max "]), "Finns redan på Netflix, Max – den behöver inte laddas ner")
        XCTAssertNil(RequestsCore.streamingText([""]))
    }

    func testEfterEnOnskan() {
        let hit = RequestsCore.Hit(id: 603, title: "The Matrix", year: 1999, overview: "Neo", poster: "https://image.tmdb.org/t/p/w154/m.jpg")
        let after = RequestsCore.applying(.init(id: 7, status: "approved"), to: hit)
        XCTAssertEqual(after.request, "approved")
        XCTAssertEqual(after.requestId, 7)
        XCTAssertEqual(RequestsCore.progressIds([after, hit, RequestsCore.Hit(id: 2, title: "B", requestId: 9)]), [7], "bara önskade")
        let b = RequestsCore.body(for: hit, kind: "movie")
        XCTAssertEqual(b["kind"] as? String, "movie")
        XCTAssertEqual(b["tmdbId"] as? Int, 603)
        XCTAssertEqual(b["year"] as? Int, 1999)
        XCTAssertEqual(b["poster"] as? String, "https://image.tmdb.org/t/p/w154/m.jpg")
        let other = RequestsCore.body(for: RequestsCore.Hit(id: 1, title: "X", poster: "http://example.com/a.jpg"), kind: "podd")
        XCTAssertNil(other["poster"], "servern tar bara TMDB:s bilder")
        XCTAssertNil(other["year"])
        XCTAssertEqual(other["kind"] as? String, "movie")
    }

    func testAffischen() {
        XCTAssertEqual(RequestsCore.posterURL("https://image.tmdb.org/t/p/w154/m.jpg")?.absoluteString, "https://image.tmdb.org/t/p/w154/m.jpg")
        XCTAssertEqual(RequestsCore.posterURL("https://image.tmdb.org/t/p/w154/m.jpg", large: true)?.absoluteString, "https://image.tmdb.org/t/p/w342/m.jpg")
        XCTAssertNil(RequestsCore.posterURL("http://image.tmdb.org/t/p/w154/m.jpg"))
        XCTAssertNil(RequestsCore.posterURL(nil))
    }

    func testBakgrundsbildenOchSokningen() throws {
        let hits = try RequestsCore.decodeHits(Data(#"[{"id":1,"title":"A","backdrop":"https://image.tmdb.org/t/p/w780/b.jpg","poster":"https://image.tmdb.org/t/p/w154/p.jpg"},{"id":2,"title":"B","backdrop":7,"poster":"https://image.tmdb.org/t/p/w154/p.jpg"},{"id":3,"title":"C","backdrop":"http://annan.se/b.jpg"}]"#.utf8))
        XCTAssertEqual(hits[0].backdrop, "https://image.tmdb.org/t/p/w780/b.jpg")
        XCTAssertNil(hits[1].backdrop, "fel typ")
        XCTAssertEqual(RequestsCore.backdropURL(hits[0])?.absoluteString, "https://image.tmdb.org/t/p/w780/b.jpg")
        XCTAssertEqual(RequestsCore.backdropURL(hits[1])?.absoluteString, "https://image.tmdb.org/t/p/w342/p.jpg", "utan bakgrund: affischen")
        XCTAssertNil(RequestsCore.backdropURL(hits[2]), "bara TMDB:s bilder")
        XCTAssertFalse(RequestsCore.shouldSearch(" a "))
        XCTAssertTrue(RequestsCore.shouldSearch("du"))
        XCTAssertFalse(RequestsCore.shouldSearch("   "))
    }

    func testBrickanPaKortet() {
        typealias H = RequestsCore.Hit
        typealias D = RequestsCore.Download
        typealias B = RequestsCore.Badge
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A")), B(text: "Önska", symbol: "plus", tone: .action))
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", inLibrary: 4, request: "available")).text, "Finns – titta", "biblioteket går före")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", streaming: ["Netflix"])), B(text: "På Netflix", symbol: "tv", tone: .info))
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", streaming: ["Netflix", "Max", " "])).text, "På Netflix +1")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "pending")), B(text: "Önskad", symbol: "clock.fill", tone: .warn))
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "sent", requestId: 3), download: D(state: "downloading", percent: 44.6)).text, "Laddas ner 45 %")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "sent"), download: D(state: "downloading", percent: 130)).text, "Laddas ner 100 %")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "sent"), download: D(state: "paused", percent: 20)).tone, .warn)
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "sent"), download: D(state: "notFound")).text, "Letas efter")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "sent"), download: D(state: "offline")).text, "På väg", "okänt läge: statusen")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "declined")).tone, .err)
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A", request: "nytt")).text, "Önskad", "en ny status från en nyare server")
        let b = RequestsCore.badge(for: H(id: 1, kind: "show", title: "Bron", year: 2011))
        XCTAssertEqual(RequestsCore.cardLabel(H(id: 1, kind: "show", title: "Bron", year: 2011), badge: b), "Bron, 2011, Serie, Önska")
        XCTAssertEqual(RequestsCore.badge(for: H(id: 1, title: "A"), tr: { "[\($0)]" }).text, "[Önska]", "texten går genom tr")
    }

    // MARK: Mina önskemål

    func testGrupperna() {
        typealias R = RequestsCore.Request
        let items = [R(id: 1, status: "available"), R(id: 2, status: "pending"), R(id: 3, status: "sent"), R(id: 4, status: "declined"),
                     R(id: 5, status: "failed"), R(id: 6, status: "approved"), R(id: 7, status: "nytt"), R(id: 8, status: "pending")]
        let mine = RequestsCore.grouped(items, admin: false)
        XCTAssertEqual(mine.map(\.group), [.active, .pending, .done, .declined])
        XCTAssertEqual(mine[0].items.map(\.id), [3, 5, 6, 7], "skickade, misslyckade, godkända och okända pågår, i samma ordning")
        XCTAssertEqual(mine[1].items.map(\.id), [2, 8])
        XCTAssertEqual(RequestsCore.grouped(items, admin: true).map(\.group), [.pending, .active, .done, .declined], "administratören: det som väntar först")
        XCTAssertEqual(RequestsCore.grouped([R(id: 1, status: "available")], admin: false).map(\.group), [.done], "tomma grupper visas inte")
        XCTAssertTrue(RequestsCore.grouped([], admin: true).isEmpty)
        XCTAssertEqual(RequestsCore.Group.allCases.map { RequestsCore.groupTitle($0) }, ["Pågår", "Väntar på svar", "Klara", "Nekade"])
    }

    func testVadSomFoljsOchHurLange() {
        typealias R = RequestsCore.Request
        let items = [R(id: 1, kind: "movie", status: "sent"), R(id: 2, kind: "show", status: "available"), R(id: 3, kind: "movie", status: "available"), R(id: 4, status: "pending")]
        XCTAssertEqual(RequestsCore.liveIds(items), [1, 2])
        XCTAssertTrue(RequestsCore.keepPolling([1: .init(state: "downloading"), 2: .init(state: "available")]))
        XCTAssertFalse(RequestsCore.keepPolling([1: .init(state: "gone"), 2: .init(state: "available")]))
        XCTAssertFalse(RequestsCore.keepPolling([:]))
    }

    func testVadManKanGora() {
        typealias R = RequestsCore.Request
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "pending", userId: 5), admin: true, me: 1), [.approve("Godkänn"), .decline, .delete])
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "approved", userId: 5), admin: true, me: 1), [.approve("Skicka"), .delete])
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "failed", userId: 5), admin: true, me: 1), [.approve("Försök igen"), .delete])
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "sent", userId: 5), admin: true, me: 1), [.delete])
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "pending", userId: 5), admin: false, me: 5), [.delete], "egen väntande")
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "approved", userId: 5), admin: false, me: 5), [], "egen godkänd")
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "pending", userId: 6), admin: false, me: 5), [], "någon annans")
        XCTAssertEqual(RequestsCore.actions(for: R(id: 1, status: "pending"), admin: false, me: nil), [])
    }

    func testRadernaOchRubrikerna() {
        let r = RequestsCore.Request(id: 1, kind: "show", status: "declined", note: "Finns på dvd", user: "Anna")
        XCTAssertEqual(RequestsCore.metaLine(r, date: "12 dec. 2026", showUser: true), "Serie · Anna · 12 dec. 2026 · Finns på dvd")
        XCTAssertEqual(RequestsCore.metaLine(r, date: nil, showUser: false), "Serie · Finns på dvd")
        XCTAssertEqual(RequestsCore.listTitle(.init(all: true)), "Alla önskemål")
        XCTAssertEqual(RequestsCore.listTitle(.init()), "Mina önskemål")
        XCTAssertEqual(RequestsCore.intro(.init(sonarr: true)), "Önska filmer och serier som saknas – de laddas ner automatiskt när de godkänts.")
        XCTAssertEqual(RequestsCore.intro(.init()), "Önska filmer och serier som saknas.")
        XCTAssertEqual(RequestsCore.autoText(.init(autoApprove: true)), "Godkänns direkt: dina önskemål behöver inte vänta på en administratör.", "betrodd profil")
        XCTAssertNil(RequestsCore.autoText(.init()))
    }

    // MARK: Notiser utan push

    func testStegenAvkodas() throws {
        let r = try decode(RequestsCore.Request.self, #"{"id":3,"steps":["approved","downloading"],"pushed":["approved"]}"#)
        XCTAssertEqual(r.steps, ["approved", "downloading"])
        XCTAssertEqual(r.pushed, ["approved"])
        XCTAssertEqual(try decode(RequestsCore.Request.self, #"{"id":3,"steps":"fel"}"#).steps, [], "äldre eller trasig server")
    }

    func testForstaGangenSparasAlltUtanNotiser() {
        typealias R = RequestsCore.Request
        let items = [R(id: 1, title: "Filmen", year: 2020, userId: 5, steps: ["approved", "downloading"])]
        let (notes, shown) = RequestsCore.newSteps(items, profile: 5, shown: nil)
        XCTAssertEqual(notes, [])
        XCTAssertEqual(shown.seen, ["1 approved", "1 downloading"])
        XCTAssertNil(RequestsCore.decodeShown(nil), "inget sparat")
        XCTAssertEqual(RequestsCore.decodeShown(RequestsCore.encodeShown(shown)), shown)
    }

    func testNyaStegSomPushenInteFickFram() {
        typealias R = RequestsCore.Request
        let shown = RequestsCore.Shown(seen: ["1 approved", "9 approved"])
        let items = [
            R(id: 1, title: "Filmen", year: 2020, userId: 5, steps: ["approved", "downloading", "available"], pushed: ["available"]),
            R(id: 2, title: "Serien", userId: 5, steps: ["declined"]),
            R(id: 3, title: "Någon annans", userId: 6, steps: ["approved"]),
            R(id: 4, title: "Okänt steg", userId: 5, steps: ["nytt"]),
        ]
        let (notes, next) = RequestsCore.newSteps(items, profile: 5, shown: shown)
        XCTAssertEqual(notes, [.init(id: 1, step: "downloading", title: "Filmen (2020)"), .init(id: 2, step: "declined", title: "Serien")],
                       "inte det som redan visats, inte det som pushen fick fram, inte andras")
        XCTAssertEqual(next.seen, ["1 approved", "1 available", "1 downloading", "2 declined"], "en önskan som inte längre finns glöms")
        XCTAssertEqual(RequestsCore.newSteps(items, profile: 5, shown: next).notes, [], "en gång per steg")
        let many = (1...5).map { R(id: $0, title: "T\($0)", userId: 5, steps: ["available"]) }
        XCTAssertEqual(RequestsCore.newSteps(many, profile: 5, shown: .init()).notes.count, RequestsCore.maxNotesAtOnce)
    }

    func testNotisensTexterSomServernsPush() {
        let n = { (step: String) in RequestsCore.StepNote(id: 7, step: step, title: "Filmen (2020)") }
        XCTAssertEqual(RequestsCore.noteTitle("approved"), "Din önskan är godkänd")
        XCTAssertEqual(RequestsCore.noteBody(n("approved")), "Filmen (2020) ska laddas ner. Du får en notis när den finns att titta på.")
        XCTAssertEqual(RequestsCore.noteTitle("declined"), "Din önskan blev inte av")
        XCTAssertEqual(RequestsCore.noteBody(n("declined")), "Filmen (2020) läggs inte till just nu. Öppna Önska för att se varför.")
        XCTAssertEqual(RequestsCore.noteTitle("downloading"), "Nedladdningen har börjat")
        XCTAssertEqual(RequestsCore.noteBody(n("downloading")), "Filmen (2020) har hittats och laddas ner nu.")
        XCTAssertEqual(RequestsCore.noteTitle("available"), "Finns nu att titta på")
        XCTAssertEqual(RequestsCore.noteBody(n("available")), "Filmen (2020) som du önskade finns nu i biblioteket.")
        // Ett tryck öppnar Önskningar som pushen
        XCTAssertEqual(PushCore.target(RequestsCore.noteInfo(n("available"))), .request(7))
        XCTAssertEqual(RequestsCore.shownKey(server: "HTTP://Tv.lan:8420/ ", profile: 2), "requestsShown http://tv.lan:8420 2")
        XCTAssertEqual(RequestsCore.noteId(storeKey: "k", n("approved")), "k 7 approved")
    }

    // MARK: Fel

    func testFelenSagerVadManSkaGora() {
        func e(_ s: Int, _ m: String? = nil, _ step: RequestsCore.Step) -> String { RequestsCore.errorText(status: s, message: m, step: step) }
        XCTAssertTrue(e(403, "Önskemål är inte tillgängliga", .search).contains("från den här profilen"))
        XCTAssertTrue(e(403, nil, .delete).contains("dina egna"))
        XCTAssertTrue(e(400, "Kräver en TMDB-nyckel", .search).contains("Administration → Inställningar"))
        XCTAssertTrue(e(400, "Ogiltig önskan", .request).contains("försök en gång till"))
        XCTAssertTrue(e(429, nil, .request).contains("20 önskemål"))
        XCTAssertTrue(e(502, "TMDB: timeout", .search).contains("svarar inte just nu"))
        XCTAssertTrue(e(502, "Radarr: 500", .request).contains("Önskan är sparad"))
        XCTAssertTrue(e(502, "Radarr: 500", .approve).hasSuffix("(Radarr: 500)"), "administratören får serverns förklaring")
        XCTAssertEqual(e(0, "Ingen nätverksanslutning.", .load), "Ingen nätverksanslutning.", "nätverksfelet som det är")
        XCTAssertEqual(e(500, "  ", .load), "Något gick fel. Försök igen om en stund.")
        XCTAssertTrue(e(404, nil, .approve).contains("finns inte längre"))
    }
}
