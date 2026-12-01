import Foundation

// Nedladdad musik i iPhone/iPad-appen, utan filer, nät, AVFoundation eller SwiftUI: albumet som laddas ner (en fil per
// låt), låtens fil (även medan resten av albumet laddas ner), nästa nedladdade låt när servern inte svarar, lyssningar
// utan nät och skärmtiden för låtar som spelas från fil. Samma regler som Expo-appen (apps/expo/src/offlinecore.ts
// albumEntry, albumTracks, trackFile, nextLocalIndex, addListen, listenRequest, ackListens; music.ts countLocal) och
// serverns POST /api/music/plays (server/routes/music.js). Posten och filerna är bokens (AudioOfflineCore.swift), så
// albumen laddas ner, kontrolleras och tas bort av AudioDownloads i OfflineAudio.swift. Uppspelningen sköter MusicPlayer
// i Music.swift, lyssningarna PendingListens i MusicOffline.swift. Provas med XCTest i
// apps/apple/Tests/MusicOfflineCoreTests.swift (målet CoreTests) och statiskt i test/apple-music-offline.test.js.

/// GET /api/music/albums/:aid/offline (det som behövs): tracks[].url har en mediatoken för låten (ett dygn)
struct OfflineAlbumTrack: Decodable {
    let id: Int
    let title: String
    let track: Int?
    let disc: Int?
    let duration: Double?
    let artist: String?
    let gain: Double?
    let peak: Double?
    let url: String
}

struct OfflineAlbum: Decodable {
    let id: Int
    let title: String
    let artist: String?
    let year: Int?
    let cover: Bool?
    let duration: Double?
    let tracks: [OfflineAlbumTrack]?
}

/// En låt i ett nedladdat album, som musikspelaren gör om till MTrack (Music.swift)
struct OfflineTrack: Equatable {
    let id: Int
    let title: String
    let artist: String?
    let album: String
    let albumId: Int
    let duration: Double?
    let track: Int?
    let cover: Bool
    let gain: Double?
    let peak: Double?
}

enum MusicDownload {
    /// Fler låtar än så laddas inte ner ur ett album (som Expo-appen)
    static let maxTracks = 500

    /// Ett album: en fil per låt i albumets ordning, med låtens uppgifter. nil = albumet har inga låtar. Utan längd:
    /// låtarnas sammanlagda.
    static func plan(_ a: OfflineAlbum) -> AudioPlan? {
        let src = Array((a.tracks ?? []).filter { $0.id > 0 }.prefix(maxTracks))
        guard !src.isEmpty else { return nil }
        let files = src.map { t in
            AudioFile(id: t.id, offset: 0, duration: max(0, t.duration ?? 0), title: t.title, artist: t.artist ?? a.artist,
                      track: t.track, disc: t.disc, gain: t.gain, peak: t.peak)
        }
        let sum = files.reduce(0.0) { $0 + $1.duration }
        let dur = (a.duration ?? 0) > 0 ? (a.duration ?? 0) : sum
        return AudioPlan(record: AudioRecord(kind: AudioKind.album, id: a.id, title: a.title, author: a.artist, duration: dur,
                                             files: files, art: a.cover ?? false, year: a.year),
                         urls: src.map { $0.url })
    }

    /// Låtarna i ett nedladdat album, i albumets ordning (kön spelar dem från filerna). Inget för böcker och poddar.
    static func tracks(_ r: AudioRecord) -> [OfflineTrack] {
        guard r.isAlbum else { return [] }
        return r.files.filter { $0.id > 0 }.map { f in
            OfflineTrack(id: f.id, title: f.title ?? "", artist: f.artist ?? r.author, album: r.title, albumId: r.id,
                         duration: f.duration > 0 ? f.duration : nil, track: f.track, cover: r.art, gain: f.gain, peak: f.peak)
        }
    }

    /// Posten för ett album som laddas ner, med namnen på filerna som redan är klara ("" = inte än)
    static func withNames(_ r: AudioRecord, _ names: [String]) -> AudioRecord {
        var o = r
        for i in o.files.indices where names.indices.contains(i) { o.files[i].name = names[i] }
        return o
    }
}

/// Album som bara delvis gick att ladda ner. En bok behöver alla sina filer, ett album inte: en låt som inte går att hämta
/// tar inte bort de andra. Den försöks igen med nya länkar (GET /api/music/albums/:id/offline, tokenen är kortlivad) högst
/// `tries` gånger och markeras sedan som saknad (AudioFile.missing). Albumet blir klart med de låtar som finns – "delvis
/// nedladdat" – och Försök igen hämtar de saknade. En låt är klar när den har ett filnamn. Samma regler som Expo-appen
/// (offlinecore.ts trackFailed, trackGone, albumTodo, retryAlbum) och Android-appen (AlbumFetch i MusicOfflineCore.kt).
enum AlbumFetch {
    static let tries = 3

    private static func change(_ r: AudioRecord, _ i: Int, _ f: (inout AudioFile) -> Void) -> AudioRecord {
        guard r.files.indices.contains(i), r.files[i].name.isEmpty else { return r }
        var o = r
        f(&o.files[i])
        return o
    }

    /// Låten i gick inte att hämta: ett försök till räknas, och efter `tries` är den saknad
    static func failed(_ r: AudioRecord, _ i: Int) -> AudioRecord {
        change(r, i) { f in
            let n = (f.tries ?? 0) + 1
            f.tries = n
            f.missing = n >= tries
        }
    }

    /// Låten i finns inte längre på servern: saknad direkt
    static func gone(_ r: AudioRecord, _ i: Int) -> AudioRecord { change(r, i) { $0.missing = true } }

    /// Låtarna som ska hämtas (inte klara och inte saknade), som index i r.files
    static func todo(_ r: AudioRecord) -> [Int] { r.files.indices.filter { r.files[$0].name.isEmpty && r.files[$0].missing != true } }

    /// Albumet är klart men några låtar saknas
    static func partial(_ r: AudioRecord) -> Bool { r.isAlbum && r.files.contains { $0.missing == true && $0.name.isEmpty } }

    /// Hur många låtar som finns på enheten
    static func doneCount(_ r: AudioRecord) -> Int { r.files.filter { !$0.name.isEmpty }.count }

    /// Filerna som ska finnas på enheten för en klar post (en saknad låt har ingen fil; böckerna: alla)
    static func kept(_ r: AudioRecord) -> [AudioFile] { r.files.filter { !($0.missing == true && $0.name.isEmpty) } }

    /// De nya länkarna för låtarna idx: index → adress. En låt som inte finns i svaret har tagits bort på servern (gone).
    static func links(_ a: OfflineAlbum, _ r: AudioRecord, _ idx: [Int]) -> [Int: String] {
        var byId: [Int: String] = [:]
        for t in a.tracks ?? [] where byId[t.id] == nil { byId[t.id] = t.url }
        var out: [Int: String] = [:]
        for i in idx where r.files.indices.contains(i) { if let u = byId[r.files[i].id] { out[i] = u } }
        return out
    }

    /// Försök igen för ett delvis nedladdat album: de saknade låtarna hämtas igen från början, de klara ligger kvar
    static func retry(_ r: AudioRecord) -> AudioRecord {
        guard partial(r) else { return r }
        var o = r
        for i in o.files.indices where o.files[i].name.isEmpty { o.files[i].missing = nil; o.files[i].tries = nil }
        return o
    }
}

enum MusicLocal {
    /// Filens namn för en låt: i ett nedladdat album, eller en klar låt i ett album som fortfarande laddas ner. Bara
    /// album räknas (ett poddavsnitt med samma id är ingen låt). nil = inte nedladdad.
    static func fileName(_ list: [AudioRecord], trackId: Int) -> String? {
        guard trackId > 0 else { return nil }
        for r in list where r.isAlbum {
            if let f = r.files.first(where: { $0.id == trackId && !$0.name.isEmpty }) { return f.name }
        }
        return nil
    }

    /// Utan svar från servern: nästa låt i kön från from (from själv först) som finns på enheten, så att en blandad kö
    /// spelar det som är nedladdat. Med upprepning fortsätter sökningen från början. nil = ingen.
    static func nextIndex(_ ids: [Int], from: Int, repeating: Bool = false, isLocal: (Int) -> Bool) -> Int? {
        let n = ids.count
        guard from >= 0, from < n else { return nil }
        for k in 0..<n {
            let i = from + k
            if i >= n && !repeating { return nil }
            if isLocal(ids[i % n]) { return i % n }
        }
        return nil
    }
}

/// En lyssning som inte kom fram: låtens id och när den startade (Unix-sekunder)
struct MusicListen: Codable, Equatable, Hashable {
    let id: Int
    let at: Int64
}

/// Lyssningar på nedladdad musik utan nät. Servern räknar en lyssning (historik, smarta listor, ListenBrainz/Last.fm)
/// när appen anropar /played när låten startar; går det inte sparas { id, at } och lämnas in med POST /api/music/plays
/// när servern svarar (samma lyssning två gånger räknas en gång där).
enum ListenLog {
    /// Högst så många väntar (de äldsta tas bort), högst så många skickas åt gången
    static let keep = 2000
    static let sendMax = 200
    /// Samma låt igen inom så många sekunder (omstart, hopp fram och tillbaka) räknas en gång, som servern
    static let same: Int64 = 30
    /// Äldre än så tar servern inte emot (60 dygn): de tas bort här i stället för att skickas
    static let maxAge: Int64 = 60 * 86400

    static func add(_ list: [MusicListen], id: Int, at: Int64) -> [MusicListen] {
        guard id > 0, at > 0 else { return list }
        if list.contains(where: { $0.id == id && abs($0.at - at) < same }) { return list }
        return Array((list + [MusicListen(id: id, at: at)]).suffix(keep))
    }

    /// Det som fortfarande får lämnas in (inget ogiltigt, inget äldre än 60 dygn)
    static func prune(_ list: [MusicListen], now: Int64) -> [MusicListen] {
        list.filter { $0.id > 0 && $0.at > now - maxAge }
    }

    /// Nästa omgång att skicka (de äldsta först)
    static func next(_ list: [MusicListen]) -> [MusicListen] { Array(list.prefix(sendMax)) }

    /// Kroppen i POST /api/music/plays
    static func body(_ sent: [MusicListen]) -> [String: Any] {
        ["plays": sent.map { ["id": $0.id, "at": $0.at] as [String: Any] }]
    }

    /// Efter svaret: 2xx tar bort det som skickades. Annat svar (0 = inget nät, en äldre server utan vägen) behåller
    /// dem till nästa gång. Lyssningar som kommit till under tiden ligger kvar.
    static func ack(_ list: [MusicListen], sent: [MusicListen], status: Int) -> [MusicListen] {
        guard (200..<300).contains(status) else { return list }
        let gone = Set(sent)
        return list.filter { !gone.contains($0) }
    }
}

/// Skärmtiden för nedladdad musik: servern räknar musiken medan strömmen hämtas, en fil hämtas inte. Tiden som en
/// nedladdad låt spelar räknas därför i appen som ljud (som Expo-appens countLocal): var 15:e sekund och när musiken
/// pausas, byter till en ström eller stannar. Det som räknats lämnas in med POST /api/screentime/offline
/// (OfflineScreen.played, PendingScreenTime) och avgör om nästa låt får spela.
struct LocalListenClock {
    static let every: Double = 15
    private var clock = PlayClock()
    private var last: Double?

    /// Varje sekund och vid varje ändring. on = en nedladdad låt spelar just nu; flush = räkna det som är kvar nu
    /// (paus, stopp). Ger sekunderna som ska räknas när det är dags, annars nil.
    mutating func step(on: Bool, now: Double, flush: Bool = false) -> Double? {
        clock.playing(on, now: now)
        let from = last ?? now
        if last == nil { last = now }
        guard flush || now - from >= Self.every else { return nil }
        last = now
        let s = clock.take(now: now)
        return s > 0 ? s : nil
    }
}
