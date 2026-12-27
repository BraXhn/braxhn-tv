import SwiftUI

/// Nedladdning av en bok, ett avsnitt eller ett album som pågår (sparas, så att filerna som blir klara efter en omstart av
/// appen hamnar rätt). names[n] = filens namn när den är hämtad ("" = inte än). Ett albums record.files har också namnen,
/// försöken och de saknade låtarna (AlbumFetch).
struct AudioPending: Codable {
    let scope: String
    var record: AudioRecord
    var names: [String]
    var sizes: [Int64]
    var id: String { scope + "|" + record.key }
}

/// Nedladdade ljudböcker, poddavsnitt och album (iPhone/iPad), som filmerna i Offline.swift: per server och profil, i
/// profilens mapp (Downloads/<server>-<profil>/<key>.<n>.<ändelse> och <key>.jpg) med listan audio.json där. Böckerna
/// hämtas med GET /api/audiobooks/book/:id/offline (kräver rätten att ladda ner), poddavsnitten med play-adressen och
/// albumen med GET /api/music/albums/:id/offline (en fil per låt, kräver rätten att ladda ner). Filerna går i filmernas
/// bakgrundssession (märkningen AudioTag) och spelas av SpokenPlayer (Listen.swift) respektive MusicPlayer (Music.swift)
/// utan nät; en låt spelas från filen så fort den är klar, även medan resten av albumet laddas ner (localTrack).
/// En bok behöver alla filer: misslyckas en tas boken bort. Ett album inte: en låt som misslyckas försöks igen med en ny
/// länk och saknas efter AlbumFetch.tries försök, och albumet blir delvis nedladdat (Försök igen i Nedladdat). Avslutas
/// appen medan ett album laddas ner finns de klara låtarna kvar och resten får nya länkar (findLost).
/// Reglerna står i AudioOfflineCore.swift och MusicOfflineCore.swift; samma som Android-appens OfflineAudio.kt och
/// Expo-appens offline.ts.
@MainActor
final class AudioDownloads: ObservableObject {
    static let shared = AudioDownloads()
    /// Ljudformat som AVPlayer spelar direkt (samma som strömmarna i SpokenPlayer)
    static let caps = "mp3,aac,flac,alac"

    /// Det som profilen som är inloggad nu har laddat ner (alla filer finns)
    @Published private(set) var records: [AudioRecord] = []
    /// Ljudböckerna och poddavsnitten (Lyssna och Nedladdat) och albumen (Musik i Nedladdat)
    var spoken: [AudioRecord] { records.filter { !$0.isAlbum } }
    var albums: [AudioRecord] { records.filter { $0.isAlbum } }
    /// Profilens pågående nedladdningar (AudioKey → 0…1)
    @Published private(set) var active: [String: Double] = [:]
    @Published var lastError: String?

    /// Profilen vars nedladdningar visas (nil = utloggad, eller profilen är inte känd än)
    private(set) var scope: String?
    /// Alla profilers pågående nedladdningar (AudioPending.id) – bara den inloggade profilens visas
    private var pending: [String: AudioPending] = [:]
    /// Hämtat och storlek per fil i det som pågår (AudioPending.id → filens index)
    private var bytes: [String: [Int: (Int64, Int64)]] = [:]
    /// Väntar på serverns svar (filernas adresser)
    private var preparing: Set<String> = []
    private var checked: [String: Date] = [:]
    private var checking = false
    /// Appens modell (inloggningen): nya länkar för ett albums låtar hämtas med den
    private weak var model: AppModel?
    /// Albumens låtar som väntar på en ny länk (AudioPending.id → index): inget nät, eller en annan profil är inloggad
    private var waiting: [String: Set<Int>] = [:]
    /// Album vars länkar hämtas just nu
    private var relinking: Set<String> = []

    private init() {
        if let d = UserDefaults.standard.data(forKey: "audio.pending"), let p = try? JSONDecoder().decode([AudioPending].self, from: d) {
            pending = Dictionary(p.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            // Sparat av en äldre version: albumets klara låtar fanns bara i names
            for (k, v) in pending where v.record.isAlbum { pending[k]?.record = MusicDownload.withNames(v.record, v.names) }
        }
        // En nedladdning vars uppgifter inte finns kvar (appen avslutades medan den pågick): en bok tas bort, ett album
        // fortsätter med nya länkar – efter en stund, när systemet hunnit lämna över det som blev klart under tiden
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 15_000_000_000)
            self?.findLost()
        }
    }

    // MARK: Lagring per profil

    private func listURL(_ sc: String) -> URL { downloadFolder(sc).appendingPathComponent("audio.json") }
    private func posKey(_ sc: String) -> String { "audiopos." + sc }

    private func rawList(_ sc: String) -> [AudioRecord] {
        guard let d = try? Data(contentsOf: listURL(sc)) else { return [] }
        return (try? JSONDecoder().decode([AudioRecord].self, from: d)) ?? []
    }
    /// Alla filer finns (ett delvis nedladdat album: låtarna som inte saknas, minst en)
    private func complete(_ sc: String, _ r: AudioRecord) -> Bool {
        let k = AlbumFetch.kept(r)
        return !k.isEmpty && k.allSatisfy { !$0.name.isEmpty && FileManager.default.fileExists(atPath: downloadFolder(sc).appendingPathComponent($0.name).path) }
    }
    private func loadList(_ sc: String) -> [AudioRecord] { rawList(sc).filter { complete(sc, $0) } }
    private func saveList(_ sc: String, _ list: [AudioRecord]) {
        if list.isEmpty { try? FileManager.default.removeItem(at: listURL(sc)); return }
        _ = downloadFolder(sc, create: true)
        if let d = try? JSONEncoder().encode(list) { try? d.write(to: listURL(sc), options: .atomic) }
    }
    private func savePending() {
        if pending.isEmpty { UserDefaults.standard.removeObject(forKey: "audio.pending") }
        else if let d = try? JSONEncoder().encode(Array(pending.values)) { UserDefaults.standard.set(d, forKey: "audio.pending") }
    }
    private func loadPos(_ sc: String) -> [String: LocalPos] {
        guard let d = UserDefaults.standard.data(forKey: posKey(sc)) else { return [:] }
        return (try? JSONDecoder().decode([String: LocalPos].self, from: d)) ?? [:]
    }
    private func savePos(_ sc: String, _ m: [String: LocalPos]) {
        if m.isEmpty { UserDefaults.standard.removeObject(forKey: posKey(sc)) }
        else if let d = try? JSONEncoder().encode(m) { UserDefaults.standard.set(d, forKey: posKey(sc)) }
    }

    // MARK: Vilken profil som visas

    func open(model: AppModel) {
        self.model = model
        let sc = LoginPrint.scope(server: model.server, token: model.token)
        // En annan profil: den förras nedladdade bok slutar spela (positionen skulle annars sparas hos den nya)
        if let old = scope, old != sc { SpokenPlayer.shared.stopLocal(saving: false) }
        scope = sc
        reload()
    }

    private func reload() {
        records = scope.map { loadList($0) } ?? []
        publish()
    }

    /// Förloppet för den inloggade profilens nedladdningar
    private func publish() {
        var a: [String: Double] = [:]
        if let sc = scope {
            for id in preparing where id.hasPrefix(sc + "|") { a[String(id.dropFirst(sc.count + 1))] = 0 }
            for p in pending.values where p.scope == sc {
                let b = bytes[p.id] ?? [:]
                // En saknad låt räknas inte
                let parts = p.names.indices.filter { !(p.record.files.indices.contains($0) && p.record.files[$0].missing == true) }.map { i -> (Int64, Int64) in
                    if !p.names[i].isEmpty { return (p.sizes[i], max(1, p.sizes[i])) }
                    return b[i] ?? (0, -1)
                }
                a[p.record.key] = AudioProgress.of(parts)
            }
        }
        if a != active { active = a }
    }

    // MARK: För spelaren

    /// Den nedladdade boken/avsnittet för profilen som är inloggad nu (alla filer finns), annars nil
    func local(_ kind: String, _ id: Int) -> AudioRecord? {
        guard let sc = scope, let r = records.first(where: { $0.kind == kind && $0.id == id }), complete(sc, r) else { return nil }
        return r
    }

    func isDownloaded(_ kind: String, _ id: Int) -> Bool { records.contains { $0.kind == kind && $0.id == id } }

    /// Filernas adresser på enheten, i bokens ordning (nil om någon saknas)
    func urls(_ r: AudioRecord) -> [URL]? {
        guard let sc = scope else { return nil }
        let u = r.files.map { downloadFolder(sc).appendingPathComponent($0.name) }
        return u.allSatisfy({ FileManager.default.fileExists(atPath: $0.path) }) ? u : nil
    }

    /// Bilden som sparades med nedladdningen (låsskärmen utan nät)
    func artURL(_ r: AudioRecord) -> URL? {
        guard let sc = scope else { return nil }
        let u = downloadFolder(sc).appendingPathComponent(r.artName)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    /// Senaste positionen i en nedladdad bok/avsnitt (även när servern fick den): där börjar den utan nät
    func notePosition(_ kind: String, _ id: Int, pos: Double, at: Date, sent: Bool) {
        guard let sc = scope, isDownloaded(kind, id) else { return }
        var all = loadPos(sc)
        let k = AudioKey.of(kind, id)
        all[k] = AudioResume.note(all[k], LocalPos(pos: pos, at: at.timeIntervalSince1970, sent: sent))
        savePos(sc, all)
    }

    func localPos(_ kind: String, _ id: Int) -> LocalPos? { scope.flatMap { loadPos($0)[AudioKey.of(kind, id)] } }

    // MARK: För musikspelaren

    /// Album som laddas ner just nu för profilen som är inloggad, med de låtar som redan är klara (inte de som redan finns
    /// i listan och får Försök igen)
    func partialAlbums() -> [AudioRecord] {
        guard let sc = scope else { return [] }
        return pending.values.filter { p in p.scope == sc && p.record.isAlbum && !records.contains { $0.key == p.record.key } }
            .sorted { $0.record.title < $1.record.title }
            .map { MusicDownload.withNames($0.record, $0.names) }
    }

    /// Den nedladdade låten som fil på enheten (ett klart album, eller en klar låt i ett album som fortfarande laddas
    /// ner), annars nil – musikspelaren spelar den i stället för strömmen, även utan nät och utan token
    func localTrack(_ id: Int) -> URL? {
        guard let sc = scope, let n = MusicLocal.fileName(albums + partialAlbums(), trackId: id) else { return nil }
        let u = downloadFolder(sc).appendingPathComponent(n)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    /// Omslaget som sparades med ett nedladdat album (även medan det laddas ner), annars nil
    func albumArt(_ id: Int) -> URL? {
        guard let sc = scope, isDownloaded(AudioKind.album, id) || active[AudioKey.of(AudioKind.album, id)] != nil else { return nil }
        let u = downloadFolder(sc).appendingPathComponent(AudioKey.of(AudioKind.album, id) + ".jpg")
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    // MARK: Ladda ner

    func downloadBook(_ id: Int, model: AppModel) {
        start(ProgressQueue.book, id, model) {
            let b: OfflineBook = try await model.get("/api/audiobooks/book/\(id)/offline", [URLQueryItem(name: "a", value: AudioDownloads.caps)])
            guard let plan = AudioPlan.book(b) else { throw APIError(message: L("Boken har inga ljudfiler att ladda ner.")) }
            return plan
        }
    }

    /// Ett album: en fil per låt, med adresserna (mediatoken per låt) ur GET /api/music/albums/:id/offline
    func downloadAlbum(_ id: Int, model: AppModel) {
        start(AudioKind.album, id, model) {
            let a: OfflineAlbum = try await model.get("/api/music/albums/\(id)/offline", [URLQueryItem(name: "a", value: AudioDownloads.caps)])
            guard let plan = MusicDownload.plan(a) else { throw APIError(message: L("Albumet har inga låtar att ladda ner.")) }
            return plan
        }
    }

    func downloadEpisode(_ e: Episode, model: AppModel) {
        start(ProgressQueue.pod, e.id, model) {
            let u: PlayURL = try await model.get("/api/podcasts/episodes/\(e.id)/play")
            return AudioPlan.episode(id: e.id, title: e.title, podcastTitle: e.podcastTitle, podcast: e.podcast, duration: e.duration, url: u.url)
        }
    }

    private func start(_ kind: String, _ id: Int, _ model: AppModel, plan: @escaping @Sendable () async throws -> AudioPlan) {
        guard let sc = scope else { lastError = L("Nedladdning går när servern har svarat en gång efter inloggningen. Försök igen om en stund."); return }
        // Servern svarar 403 för böcker och album; poddarnas play-adress kontrollerar inte rätten, så appen gör det
        guard model.user?.canDownload != false else { lastError = L("Ditt konto får inte ladda ner."); return }
        let key = AudioKey.of(kind, id)
        let pid = sc + "|" + key
        guard local(kind, id) == nil, pending[pid] == nil, !preparing.contains(pid) else { return }
        preparing.insert(pid)
        lastError = nil
        publish()
        Task {
            do {
                let p = try await plan()
                preparing.remove(pid)
                guard scope == sc else { publish(); return } // profilen byttes under tiden
                pending[pid] = AudioPending(scope: sc, record: p.record, names: Array(repeating: "", count: p.urls.count), sizes: Array(repeating: Int64(0), count: p.urls.count))
                savePending()
                publish()
                for (i, u) in p.urls.enumerated() {
                    // Den sparade adressen: nedladdningen fortsätter i bakgrunden, kanske på ett annat nät (Hemma.swift).
                    // Token i adressen gäller bara boken/avsnittet.
                    guard let url = model.savedAbsolute(u) else { throw APIError(message: L("Ingen nedladdningslänk")) }
                    let task = Downloads.shared.session.downloadTask(with: url)
                    task.taskDescription = AudioTag.make(key: key, index: i, scope: sc)
                    task.resume()
                }
                if p.record.art { await saveArt(p.record, scope: sc, model: model) }
            } catch {
                preparing.remove(pid)
                if scope == sc { lastError = error.localizedDescription }
                if let p = pending[pid] { drop(p) } else { publish() }
            }
        }
    }

    /// Bilden (300 px) sparas som fil, så att låsskärmen har den utan nät. Går det inte blir det utan bild.
    private func saveArt(_ r: AudioRecord, scope sc: String, model: AppModel) async {
        let path: String
        if r.isAlbum { path = "/api/music/cover/\(r.id)" }
        else if r.isBook { path = "/api/audiobooks/cover/\(r.id)" } else if let p = r.podcast { path = "/api/podcasts/\(p)/image" } else { return }
        guard let t = model.imageToken, let url = model.url(path, [URLQueryItem(name: "w", value: "300"), URLQueryItem(name: "t", value: t)]),
              let res = try? await URLSession.shared.data(from: url),
              (res.1 as? HTTPURLResponse)?.statusCode == 200, res.0.count < 2_000_000 else { return }
        try? res.0.write(to: downloadFolder(sc, create: true).appendingPathComponent(r.artName), options: .atomic)
    }

    // MARK: Anrop från DownloadDelegate (Offline.swift)

    func progress(_ tag: String, written: Int64, total: Int64) {
        guard let t = AudioTag.parse(tag) else { return }
        let pid = t.scope + "|" + t.key
        guard pending[pid] != nil else { return }
        bytes[pid, default: [:]][t.index] = (written, total)
        if t.scope == scope { publish() }
    }

    /// En fil är klar och ligger i profilens mapp. När alla bokens filer är klara hamnar den i profilens lista. Väntar
    /// ingen på filen (borttagen, utloggad) tas den bort. Ett albums låt går att spela direkt (namnet sparas i pending).
    func fileDone(_ tag: String, name: String, size: Int64) {
        guard let t = AudioTag.parse(tag) else { return }
        let pid = t.scope + "|" + t.key
        guard var p = pending[pid], p.names.indices.contains(t.index) else {
            try? FileManager.default.removeItem(at: downloadFolder(t.scope).appendingPathComponent(name))
            return
        }
        p.names[t.index] = name
        p.sizes[t.index] = size
        if p.record.files.indices.contains(t.index) { p.record.files[t.index].name = name }
        bytes[pid]?[t.index] = nil
        pending[pid] = p
        savePending()
        settle(pid)
    }

    /// Klart? En bok när alla filer är hämtade, ett album när varje låt är hämtad eller saknas: då hamnar det i profilens
    /// lista (ett album delvis nedladdat). Ett album där ingen låt gick att hämta tas bort, med ett besked.
    private func settle(_ pid: String) {
        guard let p = pending[pid] else { return }
        let done = p.record.isAlbum ? AlbumFetch.todo(p.record).isEmpty : p.names.allSatisfy { !$0.isEmpty }
        guard done else { publish(); return }
        if p.record.isAlbum && AlbumFetch.doneCount(p.record) == 0 {
            if p.scope == scope { lastError = String(format: L("Ingen låt i %@ gick att ladda ner. Försök igen senare."), p.record.title) }
            drop(p)
            return
        }
        var r = p.record
        for i in r.files.indices where p.names.indices.contains(i) { r.files[i].name = p.names[i] }
        r.size = p.sizes.reduce(0, +)
        saveList(p.scope, rawList(p.scope).filter { $0.key != r.key } + [r])
        pending[pid] = nil
        bytes[pid] = nil
        waiting[pid] = nil
        savePending()
        reload()
    }

    /// En fil gick inte att ladda ner. En bok tas bort helt (den behöver alla filer, som Android-appen), med beskedet om
    /// det inte var appen själv som avbröt. Ett albums låt försöks igen med en ny länk och saknas efter AlbumFetch.tries
    /// försök – de andra låtarna finns kvar.
    func fileFailed(_ tag: String, message: String?) {
        guard let t = AudioTag.parse(tag) else { return }
        let pid = t.scope + "|" + t.key
        guard var p = pending[pid] else { return }
        guard p.record.isAlbum else {
            if let m = message, p.scope == scope { lastError = String(format: L("%@ gick inte att ladda ner: %@"), p.record.title, m) }
            drop(p)
            return
        }
        bytes[pid]?[t.index] = nil
        p.record = AlbumFetch.failed(p.record, t.index)
        pending[pid] = p
        savePending()
        if AlbumFetch.todo(p.record).contains(t.index) { relink(pid, [t.index]) } else { settle(pid) }
    }

    /// Nya länkar för albumets låtar idx (GET /api/music/albums/:id/offline, tokenen är kortlivad) och nya uppgifter för
    /// dem. En låt som inte finns på servern längre saknas. Inget nät, eller en annan profil är inloggad: låtarna väntar
    /// tills servern svarar för profilen (online). Ett annat fel från servern räknas som ett försök.
    private func relink(_ pid: String, _ idx: [Int]) {
        guard let p = pending[pid] else { return }
        var all = waiting[pid] ?? []
        all.formUnion(idx)
        guard !all.isEmpty else { return }
        guard let model, scope == p.scope, !relinking.contains(pid) else { waiting[pid] = all; return }
        waiting[pid] = nil
        relinking.insert(pid)
        let want = all.sorted()
        Task {
            do {
                let a: OfflineAlbum = try await model.get("/api/music/albums/\(p.record.id)/offline", [URLQueryItem(name: "a", value: AudioDownloads.caps)])
                relinking.remove(pid)
                guard var q = pending[pid] else { return }
                let links = AlbumFetch.links(a, q.record, want)
                for i in want where links[i] == nil { q.record = AlbumFetch.gone(q.record, i) }
                pending[pid] = q
                savePending()
                for (i, u) in links {
                    guard let url = model.savedAbsolute(u) else { continue }
                    let task = Downloads.shared.session.downloadTask(with: url)
                    task.taskDescription = AudioTag.make(key: q.record.key, index: i, scope: q.scope)
                    task.resume()
                }
                settle(pid)
                if let w = waiting[pid], !w.isEmpty { relink(pid, []) } // misslyckades under tiden
            } catch {
                relinking.remove(pid)
                guard var q = pending[pid] else { return }
                if (error as? APIError)?.status ?? 0 != 0 { for i in want { q.record = AlbumFetch.failed(q.record, i) } }
                pending[pid] = q
                savePending()
                let left = Set(AlbumFetch.todo(q.record)).intersection(want)
                if !left.isEmpty { waiting[pid, default: []].formUnion(left) }
                settle(pid)
            }
        }
    }

    /// Glömmer en pågående nedladdning: uppgifterna avbryts och filerna som hunnit bli klara tas bort (inte de som ett
    /// album i listan redan har, när Försök igen avbryts)
    private func drop(_ p: AudioPending) {
        pending[p.id] = nil
        bytes[p.id] = nil
        waiting[p.id] = nil
        savePending()
        let folder = downloadFolder(p.scope)
        let listed = Set(rawList(p.scope).first(where: { $0.key == p.record.key })?.files.map(\.name) ?? [])
        for n in p.names where !n.isEmpty && !listed.contains(n) { try? FileManager.default.removeItem(at: folder.appendingPathComponent(n)) }
        if !rawList(p.scope).contains(where: { $0.key == p.record.key }) { try? FileManager.default.removeItem(at: folder.appendingPathComponent(p.record.artName)) }
        let key = p.record.key, sc = p.scope
        Downloads.shared.session.getAllTasks { all in
            for task in all { if let t = AudioTag.parse(task.taskDescription), t.key == key, t.scope == sc { task.cancel() } }
        }
        publish()
    }

    /// Nedladdningar vars uppgifter inte finns i bakgrundssessionen längre (appen avslutades): en bok tas bort, ett albums
    /// låtar utan uppgift får nya länkar (utan att räknas som ett försök) och de klara ligger kvar
    private func findLost() {
        guard !pending.isEmpty else { return }
        Downloads.shared.session.getAllTasks { all in
            let tags = all.filter { $0.state == .running || $0.state == .suspended }.compactMap { AudioTag.parse($0.taskDescription) }
            let live = Set(tags.map { $0.scope + "|" + $0.key })
            let liveFiles = Set(tags.map { $0.scope + "|" + $0.key + "|" + String($0.index) })
            Task { @MainActor in
                let s = AudioDownloads.shared
                for p in Array(s.pending.values) {
                    if p.record.isAlbum {
                        let lost = AlbumFetch.todo(p.record).filter { !liveFiles.contains(p.id + "|" + String($0)) }
                        if !lost.isEmpty { s.relink(p.id, lost) } else { s.settle(p.id) }
                    } else if !live.contains(p.id) && p.names.contains(where: { $0.isEmpty }) { s.drop(p) }
                }
            }
        }
    }

    /// Försök igen för ett delvis nedladdat album: de saknade låtarna hämtas med nya länkar. Albumet ligger kvar i listan
    /// under tiden, och de klara låtarna spelas som förut.
    func retryAlbum(_ r: AudioRecord) {
        guard let sc = scope, AlbumFetch.partial(r) else { return }
        guard model?.user?.canDownload != false else { lastError = L("Ditt konto får inte ladda ner."); return }
        let pid = sc + "|" + r.key
        guard pending[pid] == nil else { return }
        let next = AlbumFetch.retry(r)
        let folder = downloadFolder(sc)
        let sizes = next.files.map { f -> Int64 in
            guard !f.name.isEmpty else { return 0 }
            return ((try? FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent(f.name).path))?[.size] as? NSNumber)?.int64Value ?? 0
        }
        lastError = nil
        pending[pid] = AudioPending(scope: sc, record: next, names: next.files.map(\.name), sizes: sizes)
        savePending()
        publish()
        relink(pid, AlbumFetch.todo(next))
    }

    // MARK: Ta bort

    func remove(_ r: AudioRecord) {
        guard let sc = scope else { return }
        if let p = pending[sc + "|" + r.key] { drop(p) }
        removeFrom(sc, r.key)
        reload()
    }

    func cancel(_ key: String) {
        guard let sc = scope, let p = pending[sc + "|" + key] else { return }
        drop(p)
    }

    private func removeFrom(_ sc: String, _ key: String) {
        let list = rawList(sc)
        let folder = downloadFolder(sc)
        for r in list where r.key == key {
            for f in r.files where !f.name.isEmpty { try? FileManager.default.removeItem(at: folder.appendingPathComponent(f.name)) }
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(r.artName))
        }
        saveList(sc, list.filter { $0.key != key })
        var pos = loadPos(sc)
        pos[key] = nil
        savePos(sc, pos)
    }

    /// Pågår en nedladdning från servern (någon av dess profiler)? Filerna som är klara syns i mapparna (Downloads)
    func hasPending(_ server: String) -> Bool { pending.values.contains { DownloadScope.ofServer($0.scope, server: server) } }

    /// Utloggning (Downloads.removeServer tar bort mapparna med filerna och listorna): pågående nedladdningar och
    /// positionerna från servern
    func removeServer(_ server: String) {
        for p in Array(pending.values) where DownloadScope.ofServer(p.scope, server: server) { drop(p) }
        for k in UserDefaults.standard.dictionaryRepresentation().keys
        where k.hasPrefix("audiopos.") && DownloadScope.ofServer(String(k.dropFirst("audiopos.".count)), server: server) {
            UserDefaults.standard.removeObject(forKey: k)
        }
        for k in checked.keys where DownloadScope.ofServer(k, server: server) { checked[k] = nil }
        if let sc = scope, DownloadScope.ofServer(sc, server: server) { records = []; publish() }
    }

    // MARK: Behörighet

    /// Servern svarar (AppModel.user satt): får kontot inte ladda ner längre tas allt bort, och böcker/avsnitt som
    /// profilen inte får ha längre (403/404) tas bort – högst var sjätte timme (som filmerna, DownloadAccess)
    func online(model: AppModel) async {
        self.model = model
        guard let sc = scope, let user = model.user else { return }
        if DownloadAccess.removeAll(canDownload: user.canDownload ?? true, count: records.count + pending.values.filter({ $0.scope == sc }).count) {
            for p in Array(pending.values) where p.scope == sc { drop(p) }
            for r in rawList(sc) { removeFrom(sc, r.key) }
            reload()
            lastError = L("Nedladdningarna togs bort eftersom profilen inte får ladda ner längre.")
            return
        }
        // Albumens låtar som väntade på nät (eller på profilen) får sina länkar
        for pid in Array(waiting.keys) where pending[pid]?.scope == sc { relink(pid, []) }
        let now = Date()
        guard !checking, DownloadAccess.due(last: checked[sc], now: now) else { return }
        checking = true
        defer { checking = false }
        checked[sc] = now
        var gone: [String] = []
        check: for r in loadList(sc) {
            guard scope == sc else { return } // profilen byttes under tiden
            let status: Int
            do {
                if r.isAlbum { let _: MAlbumDetail = try await model.get(AudioAccess.checkPath(r)) }
                else if r.isBook { let _: Book = try await model.get(AudioAccess.checkPath(r)) }
                else { let _: Episode = try await model.get(AudioAccess.checkPath(r)) }
                status = 200
            } catch { status = (error as? APIError)?.status ?? 0 }
            switch DownloadAccess.verdict(status) {
            case .stop: checked[sc] = nil; break check // inget nät: igen nästa gång
            case .remove: if scope == sc { removeFrom(sc, r.key) }; gone.append(r.title)
            case .keep: break
            }
        }
        if !gone.isEmpty, scope == sc {
            reload()
            lastError = String(format: L("Togs bort eftersom profilen inte får se dem längre: %@"), gone.joined(separator: ", "))
        }
    }
}

// MARK: - Vyer (iPhone/iPad)

#if os(iOS)
/// Knappen på ljudbokens sida och albumsidan, som en rund ikon (bryts aldrig, oavsett textstorlek): Ladda ner, en
/// ring med förloppet medan den laddas ner (tryck: avbryt) och en bock när den är nedladdad (tryck: ta bort, efter en fråga)
struct AudioDownloadButton: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var dl = AudioDownloads.shared
    let kind: String
    let id: Int
    let episode: Episode?
    @State private var confirmRemove = false

    var body: some View {
        let key = AudioKey.of(kind, id)
        Group {
            if let r = dl.records.first(where: { $0.key == key }) {
                Button { confirmRemove = true } label: {
                    Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(accent)
                }
                .accessibilityLabel(Text("Nedladdad"))
                .accessibilityHint(Text("Ta bort nedladdning"))
                .confirmationDialog(Text(r.title), isPresented: $confirmRemove, titleVisibility: .visible) {
                    Button(role: .destructive) { dl.remove(r) } label: { Label("Ta bort nedladdning", systemImage: "trash") }
                }
            } else if let p = dl.active[key] {
                Button { dl.cancel(key) } label: {
                    ZStack {
                        Circle().stroke(Color.secondary.opacity(0.3), lineWidth: 3)
                        Circle().trim(from: 0, to: max(0.02, p)).stroke(accent, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                            .animation(.linear(duration: 0.3), value: p)
                        Image(systemName: "stop.fill").font(.system(size: 9)).foregroundStyle(accent)
                    }
                    .frame(width: 24, height: 24)
                }
                .accessibilityLabel(Text("Laddar ner…"))
                .accessibilityValue(Text("\(Int(p * 100)) %"))
                .accessibilityHint(Text("Avbryt"))
            } else {
                Button {
                    if kind == AudioKind.album { dl.downloadAlbum(id, model: model) }
                    else if let e = episode { dl.downloadEpisode(e, model: model) } else { dl.downloadBook(id, model: model) }
                } label: {
                    if kind == AudioKind.album { Label("Ladda ner albumet", systemImage: "arrow.down.circle") }
                    else { Label("Ladda ner", systemImage: "arrow.down.circle") }
                }
                .labelStyle(.iconOnly)
                .font(.title2)
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(accent)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// Raden för en nedladdad bok eller ett nedladdat avsnitt (Lyssna och Nedladdat): spelas från enheten, även utan nät
struct AudioDownloadRow: View {
    @EnvironmentObject var model: AppModel
    let record: AudioRecord
    var body: some View {
        Button { Task { await SpokenPlayer.shared.playLocal(record, model: model) } } label: {
            HStack(spacing: 12) {
                Image(systemName: record.isBook ? "book" : "mic").frame(width: 28).foregroundStyle(accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(record.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                    Text([record.author, record.duration > 0 ? formatTime(record.duration) : nil,
                          ByteCountFormatter.string(fromByteCount: record.size, countStyle: .file)].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(accent)
            }
        }
        .buttonStyle(.plain)
    }
}
#endif

extension AudioDownloads {
    /// Böcker och avsnitt som laddas ner nu, med förloppet (Pågår i Nedladdat; albumen visas under Musik)
    var activeSpoken: [(record: AudioRecord, progress: Double)] {
        guard let sc = scope else { return [] }
        return pending.values.filter { $0.scope == sc && !$0.record.isAlbum }
            .map { (record: $0.record, progress: active[$0.record.key] ?? 0) }
            .sorted { $0.record.title < $1.record.title }
    }
}
