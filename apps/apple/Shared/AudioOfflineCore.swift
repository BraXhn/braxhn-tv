import Foundation

// Nedladdade ljudböcker, poddavsnitt och album (iPhone/iPad), utan filer, nät eller SwiftUI: posten för det som laddats ner,
// bakgrundsuppgifternas märkning, filens ändelse, var uppspelningen börjar och tiden som spelats
// (skärmtiden utan nät). Samma regler som Android-appen (apps/automotive/.../AudioDownloadCore.kt) och Expo-appen
// (apps/expo/src/offlinecore.ts bookEntry och bookFileAt, music.ts playLocalBook). Filerna och anropen sköter
// OfflineAudio.swift, uppspelningen SpokenPlayer i Listen.swift. Albumens egna regler (en fil per låt, kön utan nät,
// lyssningar utan nät) står i MusicOfflineCore.swift. Swift kompileras inte här: test/apple-audio-offline.test.js
// kontrollerar reglerna statiskt, och filen ingår i målet CoreTests (XCTest i apple.yml) eftersom musikens kärna bygger på den.

/// En ljudfil i en nedladdning: offset = var i boken filen börjar (sekunder), name = filens namn i profilens mapp
/// (Downloads/<server>-<profil>/<key>.<n>.<ändelse>; tom tills filen är hämtad). Ett albums fil är en låt: id = låtens
/// id, och titel, artist, nummer, skiva och ljudnivå följer med så att kön kan spelas utan nät (saknas för böcker och poddar).
/// tries = försök som misslyckats och missing = låten gick inte att hämta (albumet är delvis nedladdat, AlbumFetch i
/// MusicOfflineCore.swift); valfria, så att äldre audio.json avkodas.
struct AudioFile: Codable, Equatable, Hashable {
    let id: Int
    var offset: Double = 0
    var duration: Double = 0
    var name: String = ""
    var title: String? = nil
    var artist: String? = nil
    var track: Int? = nil
    var disc: Int? = nil
    var gain: Double? = nil
    var peak: Double? = nil
    var tries: Int? = nil
    var missing: Bool? = nil
}

/// En nedladdad bok, ett nedladdat poddavsnitt eller ett album. kind = ProgressQueue.book eller .pod (samma slag som kön
/// med positioner) eller AudioKind.album, podcast = poddens id (för bilden), art = bilden sparades som <key>.jpg,
/// author = albumets artist, year = albumets år
struct AudioRecord: Codable, Equatable, Hashable {
    let kind: String
    let id: Int
    let title: String
    var author: String? = nil
    var podcast: Int? = nil
    var duration: Double = 0
    var files: [AudioFile] = []
    var size: Int64 = 0
    var art: Bool = false
    var year: Int? = nil

    var key: String { AudioKey.of(kind, id) }
    var artName: String { key + ".jpg" }
    var isBook: Bool { kind == ProgressQueue.book }
    var isAlbum: Bool { kind == AudioKind.album }
}

/// Albumets slag (böckerna och poddarna har ProgressQueue.book och .pod; musiken har ingen position)
enum AudioKind {
    static let album = "album"
}

enum AudioKey {
    /// "b12" för bok 12, "p7" för poddavsnitt 7, "a3" för album 3 – filmernas, böckernas och albumens id kan vara samma tal
    static func of(_ kind: String, _ id: Int) -> String {
        (kind == ProgressQueue.book ? "b" : kind == AudioKind.album ? "a" : "p") + String(id)
    }
}

/// GET /api/audiobooks/book/:id/offline (det som behövs): files[].url har en mediatoken för boken (24 timmar)
struct OfflineBookFile: Decodable {
    let id: Int
    let offset: Double?
    let duration: Double?
    let url: String
}

struct OfflineBook: Decodable {
    let id: Int
    let title: String
    let author: String?
    let duration: Double?
    let cover: Bool?
    let files: [OfflineBookFile]?
}

/// Vad som laddas ner: posten (filnamnen sätts när filerna är hämtade) och adressen för varje fil, i samma ordning
struct AudioPlan: Equatable {
    let record: AudioRecord
    let urls: [String]

    /// En bok: en fil per ljudfil i bokens ordning. nil = boken har inga filer. Utan längd: där sista filen slutar.
    static func book(_ b: OfflineBook) -> AudioPlan? {
        let src = (b.files ?? []).sorted { ($0.offset ?? 0) < ($1.offset ?? 0) }
        guard !src.isEmpty else { return nil }
        let files = src.map { AudioFile(id: $0.id, offset: max(0, $0.offset ?? 0), duration: max(0, $0.duration ?? 0)) }
        let end = files[files.count - 1].offset + files[files.count - 1].duration
        let dur = (b.duration ?? 0) > 0 ? (b.duration ?? 0) : end
        return AudioPlan(record: AudioRecord(kind: ProgressQueue.book, id: b.id, title: b.title, author: b.author, duration: dur,
                                             files: files, art: b.cover ?? false), urls: src.map { $0.url })
    }

    /// Ett poddavsnitt: en fil. url = adressen ur GET /api/podcasts/episodes/:id/play (med mediatoken)
    static func episode(id: Int, title: String, podcastTitle: String?, podcast: Int?, duration: Double?, url: String) -> AudioPlan {
        let d = max(0, duration ?? 0)
        return AudioPlan(record: AudioRecord(kind: ProgressQueue.pod, id: id, title: title, author: podcastTitle, podcast: podcast,
                                             duration: d, files: [AudioFile(id: id, offset: 0, duration: d)], art: podcast != nil),
                         urls: [url])
    }
}

/// Bakgrundsuppgiftens märkning (taskDescription): "audio <key> <n> <profil>". Filmernas märkning börjar med ett tal
/// (DownloadTag), så de två blandas aldrig ihop i den gemensamma bakgrundssessionen.
enum AudioTag {
    static func make(key: String, index: Int, scope: String) -> String { "audio \(key) \(index) \(scope)" }

    static func parse(_ s: String?) -> (key: String, index: Int, scope: String)? {
        guard let s else { return nil }
        let p = s.split(separator: " ", maxSplits: 3, omittingEmptySubsequences: false)
        guard p.count == 4, p[0] == "audio", let i = Int(p[2]), i >= 0, !p[3].isEmpty,
              let k = p[1].first, k == "b" || k == "p" || k == "a", Int(p[1].dropFirst()) != nil else { return nil }
        return (String(p[1]), i, String(p[3]))
    }
}

/// Filens ändelse efter svarets Content-Type: AVPlayer känner igen en lokal fil på ändelsen. Okänt: mp3 (serverns
/// standard för poddar). Ogg/Opus spelar AVPlayer inte – appen ber om mp3, aac, flac eller alac, så det kommer bara
/// från en podd som bara finns så.
enum AudioExt {
    static func of(mime: String?) -> String {
        let m = (mime ?? "").lowercased().split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        switch m {
        case "audio/mpeg", "audio/mp3", "audio/mpeg3", "audio/x-mpeg": return "mp3"
        case "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/x-m4b", "audio/m4b": return "m4a"
        case "audio/aac", "audio/x-aac", "audio/aacp": return "aac"
        case "audio/flac", "audio/x-flac": return "flac"
        case "audio/wav", "audio/x-wav", "audio/wave": return "wav"
        case "audio/ogg", "audio/opus": return "ogg"
        default: return "mp3"
        }
    }

    static func name(key: String, index: Int, mime: String?) -> String { "\(key).\(index).\(of(mime: mime))" }
}

/// Kontrollen när servern svarar igen (DownloadAccess.verdict): 403/404 = profilen får inte ha den längre
enum AudioAccess {
    static func checkPath(_ r: AudioRecord) -> String {
        if r.isAlbum { return "/api/music/albums/\(r.id)" }
        return r.isBook ? "/api/audiobooks/book/\(r.id)" : "/api/podcasts/episodes/\(r.id)"
    }
}

/// Förloppet för en nedladdning med flera filer: hämtade byte av alla filers storlek
enum AudioProgress {
    /// parts = (hämtat, total) per fil; total ≤ 0 = okänd. 0–1. Filer vars storlek inte är känd än räknas som lika
    /// stora som de kända (annars hoppar förloppet bakåt när nästa fil börjar).
    static func of(_ parts: [(Int64, Int64)]) -> Double {
        let known = parts.filter { $0.1 > 0 }
        guard !parts.isEmpty, !known.isEmpty else { return 0 }
        let sum = Double(known.reduce(Int64(0)) { $0 + $1.1 })
        let avg = sum / Double(known.count)
        let total = sum + avg * Double(parts.count - known.count)
        let got = Double(known.reduce(Int64(0)) { $0 + min(max(0, $1.0), $1.1) })
        return min(1, max(0, got / total))
    }
}

/// Senaste positionen i en nedladdad bok/ett avsnitt som appen känner till. at = när den gällde (Unix-sekunder),
/// sent = servern har fått den (false = den väntar i kön och servern har en äldre)
struct LocalPos: Codable, Equatable {
    let pos: Double
    let at: Double
    var sent: Bool = true
}

/// Positionen från servern när en nedladdad bok startar (done = färdig/lyssnad)
struct ServerPos: Equatable, Sendable {
    let pos: Double
    let done: Bool
}

enum AudioResume {
    /// Så nära slutet räknas som färdig: börjar om från början
    static let end: Double = 15

    /// En ny position: den som gällde senast vinner (ett äldre anrop som kommer tillbaka sent ersätter den inte)
    static func note(_ old: LocalPos?, _ new: LocalPos) -> LocalPos {
        guard let old else { return new }
        if new.at > old.at { return new }
        if new.at == old.at { var o = old; o.sent = old.sent || new.sent; return o }
        return old
    }

    /// Var uppspelningen börjar (som Android- och Expo-appen): väntar en position härifrån på att skickas gäller den,
    /// annars serverns om den svarade (den kan ha en senare från webben eller en annan enhet), annars den senaste i
    /// appen. Nära slutet: från början. from = ett val i appen (ett kapitel) går före allt.
    static func start(server: ServerPos?, local: LocalPos?, duration: Double, from: Double? = nil) -> Double {
        if let f = from { return max(0, f) }
        let p: Double
        if let l = local, !l.sent { p = l.pos }
        else if let s = server { p = s.done ? 0 : s.pos }
        else if let l = local { p = l.pos }
        else { p = 0 }
        guard p.isFinite, p > 0 else { return 0 }
        return duration > 0 && p >= duration - end ? 0 : p
    }
}

/// Tiden som spelats (väggklocka, utan pauser) sedan förra gången den lästes – för skärmtiden utan nät
struct PlayClock {
    private var since: Double?
    private var acc: Double = 0

    mutating func playing(_ on: Bool, now: Double) {
        if on { if since == nil { since = now } }
        else { if let s = since { acc += max(0, now - s) }; since = nil }
    }

    /// Sekunder som spelats sedan förra take (och börjar om)
    mutating func take(now: Double) -> Double {
        if let s = since { acc += max(0, now - s); since = now }
        let r = acc
        acc = 0
        return r
    }
}
