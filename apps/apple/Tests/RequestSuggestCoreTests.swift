import XCTest

// Önska från Sök (Shared/RequestSuggestCore.swift): avkodningen av GET /api/requests/suggest (tolerant), rubrikerna,
// raderna under titlarna (låten → albumet, reserven singel/EP), förklaringen när en låt inte går att önska och knappen.
// Körs i målet CoreTests (macOS) av .github/workflows/apple.yml.

final class RequestSuggestCoreTests: XCTestCase {
    private func reply(_ json: String) throws -> RequestSuggestCore.Reply {
        try JSONDecoder().decode(RequestSuggestCore.Reply.self, from: Data(json.utf8))
    }

    func testSvaretAvkodasTolerant() throws {
        let r = try reply("""
        {"movies":[{"id":603,"kind":"movie","title":"The Matrix","year":1999,"inLibrary":null,"request":"pending","requestId":4},{"title":"Utan id"}],
         "shows":null,
         "podcasts":[{"title":"Podden","author":"Anna","feed":"https://exempel.se/rss","episodes":12,"art":"/api/podcasts/search/art?u=x","added":null},
                     {"title":"Utan flöde","feed":"ftp://x"},{"title":7}],
         "music":[{"kind":"album","mbid":"11111111-1111-4111-8111-111111111111","title":"Arrival","artist":"ABBA","year":1976,"type":"Album",
                   "poster":"/api/lidarr/cover?u=x","inLibrary":null,"request":null,"song":"Dancing Queen","single":false},
                  {"kind":"artist","mbid":"22222222-2222-4222-8222-222222222222","title":"Robyn","inLibrary":{"artist":5}},
                  {"title":"Utan id"}],
         "musicNote":null}
        """)
        XCTAssertEqual(r.movies?.map(\.id), [603], "en film utan id tas bort")
        XCTAssertEqual(r.movies?.first?.request, "pending")
        XCTAssertNil(r.shows, "null = typen går inte här")
        XCTAssertEqual(r.podcasts?.map(\.title), ["Podden"], "en podd utan http-flöde eller som inte går att läsa tas bort")
        XCTAssertEqual(r.podcasts?.first?.episodes, 12)
        XCTAssertNil(r.podcasts?.first?.added)
        XCTAssertEqual(r.music?.map(\.title), ["Arrival", "Robyn"])
        XCTAssertEqual(r.music?.first?.song, "Dancing Queen")
        XCTAssertFalse(r.music?.first?.inLibrary ?? true)
        XCTAssertTrue(r.music?.last?.inLibrary ?? false, "{ artist: id } = finns i biblioteket")
        XCTAssertEqual(r.music?.last?.kind, "artist")
        XCTAssertNil(r.musicNote)

        let old = try reply("{}")
        XCTAssertNil(old.movies)
        XCTAssertEqual(RequestSuggestCore.sections(old), [])
    }

    func testRubrikerBaraForTyperMedForslag() throws {
        let r = try reply("""
        {"movies":[],"shows":[{"id":1,"kind":"show","title":"Serien"}],"podcasts":[{"title":"P","feed":"https://p"}],"music":[],"musicNote":null}
        """)
        XCTAssertEqual(RequestSuggestCore.sections(r), [.shows, .podcasts])
        XCTAssertEqual(RequestSuggestCore.title(.shows), "Serier att önska")
        XCTAssertEqual(RequestSuggestCore.title(.podcasts), "Poddar att lägga till")
        // En låt som inte gick att önska: musikraden visas med förklaringen
        let note = try reply(#"{"music":[],"musicNote":"noAlbum"}"#)
        XCTAssertEqual(RequestSuggestCore.sections(note), [.music])
        XCTAssertNotNil(RequestSuggestCore.noteText(note.musicNote))
        XCTAssertNotNil(RequestSuggestCore.noteText("notInLidarr"))
        XCTAssertNil(RequestSuggestCore.noteText("okänd"))
        XCTAssertEqual(RequestSuggestCore.sections(try reply(#"{"music":null,"musicNote":"noAlbum"}"#)), [], "musik går inte här")
    }

    func testTitlarSomFinnsSist() {
        let hits = [RequestsCore.Hit(id: 1, inLibrary: 9), RequestsCore.Hit(id: 2), RequestsCore.Hit(id: 3)]
        XCTAssertEqual(RequestSuggestCore.ordered(hits).map(\.id), [2, 3, 1])
    }

    func testMusikensRader() {
        let album = RequestSuggestCore.Music(mbid: "a", title: "Arrival", artist: "ABBA", year: 1976, type: "Album", song: "Dancing Queen")
        XCTAssertEqual(RequestSuggestCore.musicLine(album), "Album · ABBA · 1976")
        XCTAssertEqual(RequestSuggestCore.cardLine(album), "ABBA · Har låten Dancing Queen")
        XCTAssertEqual(RequestSuggestCore.songLine(album), "Har låten Dancing Queen")
        XCTAssertEqual(RequestSuggestCore.buttonTitle(for: album), "Önska albumet")

        let single = RequestSuggestCore.Music(mbid: "s", title: "Dansa", artist: "Robyn", type: "Single", song: "Dansa", single: true)
        XCTAssertEqual(RequestSuggestCore.cardLine(single), "Robyn · Singel med låten Dansa")
        XCTAssertTrue(RequestSuggestCore.songLine(single)?.contains("finns inte på något album") ?? false)
        XCTAssertEqual(RequestSuggestCore.buttonTitle(for: single), "Önska singeln")
        XCTAssertEqual(RequestSuggestCore.musicType(RequestSuggestCore.Music(mbid: "e", type: "EP")), "EP")

        let plain = RequestSuggestCore.Music(mbid: "p", title: "Isola", artist: "Kent")
        XCTAssertEqual(RequestSuggestCore.cardLine(plain), "Album · Kent")
        XCTAssertNil(RequestSuggestCore.songLine(plain))

        let artist = RequestSuggestCore.Music(kind: "artist", mbid: "r", title: "Robyn", artist: "Robyn")
        XCTAssertEqual(RequestSuggestCore.cardLine(artist), "Artist")
        XCTAssertEqual(RequestSuggestCore.buttonTitle(for: artist), "Önska artisten")
        XCTAssertTrue(RequestSuggestCore.buttonHint(for: album, autoApprove: true).hasPrefix("Hela albumet önskas"))
        XCTAssertTrue(RequestSuggestCore.buttonHint(for: artist, autoApprove: false).hasPrefix("Alla artistens album"))
    }

    func testKnappenOchBrickan() {
        var m = RequestSuggestCore.Music(mbid: "a", title: "Arrival")
        XCTAssertEqual(RequestSuggestCore.action(for: m), .request)
        XCTAssertEqual(RequestSuggestCore.badge(for: m).tone, .action)
        m = RequestSuggestCore.applying(status: "pending", to: m)
        XCTAssertEqual(RequestSuggestCore.action(for: m), .status("Önskad – väntar på svar"))
        XCTAssertEqual(RequestSuggestCore.badge(for: m).text, "Önskad")
        XCTAssertEqual(RequestSuggestCore.action(for: RequestSuggestCore.applying(status: "sent", to: m)), .status("Skickad för nedladdning"))
        let have = RequestSuggestCore.applying(status: "available", to: RequestSuggestCore.Music(mbid: "b"))
        XCTAssertTrue(have.inLibrary)
        XCTAssertEqual(RequestSuggestCore.badge(for: have).text, "Finns")

        var p = RequestSuggestCore.Podcast(title: "Podden", author: "Anna", feed: "https://p", episodes: 1)
        XCTAssertEqual(RequestSuggestCore.action(for: p), .request)
        XCTAssertEqual(RequestSuggestCore.badge(for: p).text, "Lägg till")
        XCTAssertEqual(RequestSuggestCore.podcastLine(p), "Anna · 1 avsnitt")
        p = RequestSuggestCore.applying(added: 7, to: p)
        XCTAssertEqual(p.added, 7)
        XCTAssertEqual(RequestSuggestCore.badge(for: p).text, "Tillagd")
        XCTAssertEqual(RequestSuggestCore.applying(added: 0, to: p).added, 7, "ett svar utan id ändrar inget")
        XCTAssertEqual(RequestSuggestCore.podcastLine(RequestSuggestCore.Podcast(feed: "https://x", episodes: 30)), "30 avsnitt")
    }

    func testKroppenOchEtiketten() {
        let m = RequestSuggestCore.Music(kind: "artist", mbid: "abc")
        XCTAssertEqual(RequestSuggestCore.body(for: m)["kind"] as? String, "artist")
        XCTAssertEqual(RequestSuggestCore.body(for: m)["mbid"] as? String, "abc")
        let b = RequestsCore.Badge(text: "Önska", symbol: "plus", tone: .action)
        XCTAssertEqual(RequestSuggestCore.cardLabel("Arrival", "Album · ABBA", badge: b), "Arrival, Album · ABBA, Önska")
        XCTAssertEqual(RequestSuggestCore.cardLabel("Arrival", "", badge: b), "Arrival, Önska")
    }
}
