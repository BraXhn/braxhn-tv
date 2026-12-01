import XCTest

// Nedladdad musik i iPhone/iPad-appen (Shared/MusicOfflineCore.swift, posten och märkningen i AudioOfflineCore.swift):
// samma fall som Expo-appen (test/expo-music-offline.test.js: albumEntry, albumTracks, trackFile, nextLocalIndex,
// addListen, listenRequest, ackListens) och serverns POST /api/music/plays (högst 60 dygn gamla). Körs i målet
// CoreTests (macOS) av .github/workflows/apple.yml.

final class MusicOfflineCoreTests: XCTestCase {
    private func album(duration: Double? = 400, tracks: [OfflineAlbumTrack]? = nil) -> OfflineAlbum {
        OfflineAlbum(id: 3, title: "Isola", artist: "Kent", year: 1997, cover: true, duration: duration, tracks: tracks ?? [
            OfflineAlbumTrack(id: 31, title: "Saker man ser", track: 1, disc: 1, duration: 200, artist: nil, gain: -3, peak: 0.9,
                              url: "/api/music/tracks/31/stream?a=mp3&t=tok1"),
            OfflineAlbumTrack(id: 32, title: "747", track: 2, disc: 1, duration: 200, artist: "Kent", gain: nil, peak: nil,
                              url: "/api/music/tracks/32/stream?a=mp3&t=tok2"),
        ])
    }

    func testAlbumetEnFilPerLatMedEgenNyckel() {
        XCTAssertEqual(AudioKey.of(AudioKind.album, 3), "a3")
        XCTAssertNotEqual(AudioKey.of(AudioKind.album, 3), AudioKey.of(ProgressQueue.book, 3))
        XCTAssertEqual(AudioKey.of(ProgressQueue.pod, 3), "p3", "poddarnas nyckel är oförändrad")
        let p = MusicDownload.plan(album())!
        XCTAssertEqual(p.record.key, "a3")
        XCTAssertTrue(p.record.isAlbum)
        XCTAssertFalse(p.record.isBook)
        XCTAssertEqual(p.record.author, "Kent")
        XCTAssertEqual(p.record.year, 1997)
        XCTAssertTrue(p.record.art)
        XCTAssertEqual(p.record.duration, 400)
        XCTAssertEqual(p.record.files.map(\.id), [31, 32])
        XCTAssertEqual(p.record.files.map { $0.title ?? "" }, ["Saker man ser", "747"])
        XCTAssertEqual(p.record.files[0].artist, "Kent", "låten utan artist får albumets")
        XCTAssertEqual(p.record.files[0].gain, -3)
        XCTAssertEqual(p.record.files.map(\.name), ["", ""], "inga filer klara än")
        XCTAssertEqual(p.urls, ["/api/music/tracks/31/stream?a=mp3&t=tok1", "/api/music/tracks/32/stream?a=mp3&t=tok2"])
        XCTAssertEqual(AudioAccess.checkPath(p.record), "/api/music/albums/3")
        XCTAssertEqual(MusicDownload.plan(album(duration: nil))!.record.duration, 400, "längden ur låtarna när albumet saknar den")
        XCTAssertNil(MusicDownload.plan(album(tracks: [])), "ett album utan låtar laddas inte ner")
    }

    func testMarkningenTarEmotAlbum() {
        let tag = AudioTag.make(key: "a3", index: 1, scope: "srv-1")
        XCTAssertEqual(tag, "audio a3 1 srv-1")
        let t = AudioTag.parse(tag)
        XCTAssertEqual(t?.key, "a3")
        XCTAssertEqual(t?.index, 1)
        XCTAssertEqual(t?.scope, "srv-1")
        XCTAssertNil(AudioTag.parse("audio x3 1 srv-1"))
        XCTAssertNil(AudioTag.parse("audio a 1 srv-1"))
        XCTAssertNotNil(AudioTag.parse("audio b12 0 srv-1"))
        XCTAssertEqual(AudioExt.name(key: "a3", index: 0, mime: "audio/flac"), "a3.0.flac")
        XCTAssertEqual(AudioExt.name(key: "a3", index: 1, mime: "audio/mp4"), "a3.1.m4a")
    }

    func testLatarnaSomKo() {
        let r = MusicDownload.plan(album())!.record
        let tr = MusicDownload.tracks(r)
        XCTAssertEqual(tr.count, 2)
        XCTAssertEqual(tr[1], OfflineTrack(id: 32, title: "747", artist: "Kent", album: "Isola", albumId: 3, duration: 200, track: 2,
                                           cover: true, gain: nil, peak: nil))
        let book = AudioRecord(kind: ProgressQueue.book, id: 1, title: "B", files: [AudioFile(id: 5)])
        XCTAssertEqual(MusicDownload.tracks(book), [], "en bok är ingen kö")
    }

    func testLatensFilBaraKlaraAvenUnderNedladdning() {
        let r = MusicDownload.plan(album())!.record
        XCTAssertNil(MusicLocal.fileName([r], trackId: 31), "inte nedladdad än")
        let half = MusicDownload.withNames(r, ["a3.0.mp3", ""])
        XCTAssertEqual(MusicLocal.fileName([half], trackId: 31), "a3.0.mp3")
        XCTAssertNil(MusicLocal.fileName([half], trackId: 32))
        XCTAssertNil(MusicLocal.fileName([half], trackId: 0))
        XCTAssertEqual(MusicDownload.withNames(r, ["x"]).files.map(\.name), ["x", ""], "färre namn än filer går bra")
        var pod = AudioRecord(kind: ProgressQueue.pod, id: 31, title: "P", files: [AudioFile(id: 31)])
        pod.files[0].name = "p31.0.mp3"
        XCTAssertNil(MusicLocal.fileName([pod], trackId: 31), "ett poddavsnitt med samma id är ingen låt")
    }

    // Ett album där en låt inte går att hämta tar inte bort de andra (OfflineAudio.swift fileFailed/relink/settle). Samma
    // fall som Expo-appen (trackFailed, trackGone, albumTodo, retryAlbum) och Android-appen (delvisNedladdatAlbum).
    func testDelvisNedladdatAlbum() {
        XCTAssertEqual(AlbumFetch.tries, 3)
        var r = MusicDownload.plan(album())!.record
        XCTAssertEqual(AlbumFetch.todo(r), [0, 1])
        r = AlbumFetch.failed(r, 0)
        XCTAssertEqual(r.files[0].tries, 1)
        XCTAssertNotEqual(r.files[0].missing, true)
        XCTAssertEqual(AlbumFetch.todo(r), [0, 1], "ett försök till")
        r = AlbumFetch.failed(AlbumFetch.failed(r, 0), 0)
        XCTAssertEqual(r.files[0].missing, true, "efter tre försök saknas låten")
        XCTAssertEqual(AlbumFetch.todo(r), [1])
        r = MusicDownload.withNames(r, ["", "a3.1.mp3"])
        XCTAssertEqual(AlbumFetch.failed(r, 1).files[1], r.files[1], "en klar låt ändras inte")
        XCTAssertEqual(AlbumFetch.todo(r), [])
        XCTAssertTrue(AlbumFetch.partial(r))
        XCTAssertEqual(AlbumFetch.doneCount(r), 1)
        XCTAssertEqual(AlbumFetch.kept(r).map(\.id), [32], "den saknade låten har ingen fil")
        // Den saknade låten spelas inte från en fil (strömmas med nät, hoppas över utan)
        XCTAssertNil(MusicLocal.fileName([r], trackId: 31))
        XCTAssertEqual(MusicLocal.fileName([r], trackId: 32), "a3.1.mp3")
        // Försök igen: de saknade hämtas igen från början, de klara ligger kvar
        let again = AlbumFetch.retry(r)
        XCTAssertEqual(AlbumFetch.todo(again), [0])
        XCTAssertNil(again.files[0].missing)
        XCTAssertNil(again.files[0].tries)
        XCTAssertEqual(again.files[1].name, "a3.1.mp3")
        XCTAssertFalse(AlbumFetch.partial(again))
        // Borta från servern: saknas direkt; länkarna för de låtar som finns kvar
        let p = MusicDownload.plan(album())!.record
        let a = OfflineAlbum(id: 3, title: "Isola", artist: nil, year: nil, cover: nil, duration: nil, tracks: [
            OfflineAlbumTrack(id: 32, title: "747", track: 2, disc: 1, duration: 200, artist: nil, gain: nil, peak: nil, url: "/ny")])
        XCTAssertEqual(AlbumFetch.links(a, p, [0, 1]), [1: "/ny"])
        XCTAssertEqual(AlbumFetch.gone(p, 0).files[0].missing, true)
        // Böckerna: alla filer behövs och de har inga saknade
        let book = AudioRecord(kind: ProgressQueue.book, id: 1, title: "B", files: [AudioFile(id: 5, name: "b1.0.mp3"), AudioFile(id: 6, name: "b1.1.mp3")])
        XCTAssertEqual(AlbumFetch.kept(book).count, 2)
        XCTAssertFalse(AlbumFetch.partial(book))
        XCTAssertEqual(AlbumFetch.retry(book), book)
        // Sparas och läses tillbaka; en post från en äldre version saknar fälten och är inte delvis
        let back = try? JSONDecoder().decode(AudioRecord.self, from: JSONEncoder().encode(r))
        XCTAssertEqual(back, r)
        let old = try? JSONDecoder().decode(AudioRecord.self, from: Data(#"{"kind":"album","id":3,"title":"V","duration":0,"size":0,"art":false,"files":[{"id":31,"offset":0,"duration":0,"name":"a3.0.mp3"}]}"#.utf8))
        XCTAssertNotNil(old)
        XCTAssertFalse(old.map(AlbumFetch.partial) ?? true)
    }

    func testKonUtanNatNastaNedladdadeLat() {
        let ok: (Int) -> Bool = { $0 == 2 }
        XCTAssertEqual(MusicLocal.nextIndex([1, 2, 3], from: 0, isLocal: ok), 1)
        XCTAssertEqual(MusicLocal.nextIndex([1, 2, 3], from: 1, isLocal: ok), 1, "låten själv först")
        XCTAssertNil(MusicLocal.nextIndex([1, 2, 3], from: 2, isLocal: ok), "inget efter")
        XCTAssertEqual(MusicLocal.nextIndex([1, 2, 3], from: 2, repeating: true, isLocal: ok), 1, "upprepning börjar om")
        XCTAssertNil(MusicLocal.nextIndex([1, 3], from: 0, repeating: true, isLocal: ok), "inget nedladdat alls")
        XCTAssertNil(MusicLocal.nextIndex([], from: 0, isLocal: ok))
        XCTAssertNil(MusicLocal.nextIndex([5], from: 4, isLocal: ok), "utanför kön")
    }

    func testLyssningarUtanNat() {
        var l = ListenLog.add([], id: 31, at: 1000)
        XCTAssertEqual(l, [MusicListen(id: 31, at: 1000)])
        XCTAssertEqual(ListenLog.add(l, id: 31, at: 1020), l, "samma låt igen strax efter räknas en gång")
        l = ListenLog.add(l, id: 31, at: 1030)
        l = ListenLog.add(l, id: 32, at: 1031)
        XCTAssertEqual(l.count, 3)
        XCTAssertEqual(ListenLog.add(l, id: 0, at: 5), l)
        XCTAssertEqual(ListenLog.add(l, id: 7, at: 0), l)
        let many = (1...ListenLog.keep).map { MusicListen(id: $0, at: Int64($0) * 100) }
        let more = ListenLog.add(many, id: 9999, at: 1)
        XCTAssertEqual(more.count, ListenLog.keep, "de äldsta tas bort")
        XCTAssertEqual(more.last, MusicListen(id: 9999, at: 1))
        XCTAssertEqual(ListenLog.next(many).count, ListenLog.sendMax, "högst 200 åt gången")
        XCTAssertEqual(ListenLog.next(l), l)
        // Kroppen i POST /api/music/plays
        let b = ListenLog.body([MusicListen(id: 31, at: 1000)])
        let plays = b["plays"] as? [[String: Any]]
        XCTAssertEqual(plays?.count, 1)
        XCTAssertEqual(plays?.first?["id"] as? Int, 31)
        XCTAssertEqual(plays?.first?["at"] as? Int64, 1000)
        XCTAssertNoThrow(try JSONSerialization.data(withJSONObject: b))
        // Svaret: 2xx tar bort det skickade, annat behåller (inget nät, äldre server); nya under tiden ligger kvar
        let later = l + [MusicListen(id: 33, at: 1300)]
        XCTAssertEqual(ListenLog.ack(later, sent: l, status: 200), [MusicListen(id: 33, at: 1300)])
        XCTAssertEqual(ListenLog.ack(later, sent: l, status: 0), later, "inget nät: ligger kvar")
        XCTAssertEqual(ListenLog.ack(later, sent: l, status: 404), later, "äldre server utan vägen: ligger kvar")
    }

    func testLyssningarHogst60DygnGamla() {
        let now: Int64 = 1_800_000_000
        let day: Int64 = 86400
        let l = [MusicListen(id: 1, at: now - 61 * day), MusicListen(id: 2, at: now - 60 * day), MusicListen(id: 3, at: now - 59 * day),
                 MusicListen(id: -1, at: now)]
        // Servern hoppar över at ≤ nu − 60 dygn: de skickas inte alls
        XCTAssertEqual(ListenLog.prune(l, now: now), [MusicListen(id: 3, at: now - 59 * day)])
    }

    func testSkarmtidenForNedladdadMusik() {
        var c = LocalListenClock()
        XCTAssertNil(c.step(on: true, now: 0))
        XCTAssertNil(c.step(on: true, now: 10), "inte förrän efter 15 s")
        XCTAssertEqual(c.step(on: true, now: 15), 15)
        XCTAssertNil(c.step(on: true, now: 20))
        XCTAssertEqual(c.step(on: false, now: 22, flush: true), 7, "paus: det som är kvar räknas")
        XCTAssertNil(c.step(on: false, now: 60), "pausad: ingen tid")
        XCTAssertNil(c.step(on: false, now: 70, flush: true))
        // En ström (inte nedladdad) räknas inte i appen – servern räknar den
        XCTAssertNil(c.step(on: false, now: 100))
        XCTAssertNil(c.step(on: true, now: 101))
        XCTAssertEqual(c.step(on: true, now: 116), 15)
    }
}
