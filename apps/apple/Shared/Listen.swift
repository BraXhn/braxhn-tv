import SwiftUI
import AVFoundation
import MediaPlayer

// MARK: - Modeller (matchar /api/audiobooks och /api/podcasts)

struct BookFile: Decodable, Hashable {
    let id: Int
    let idx: Int
    let offset: Double
    let duration: Double?
    let url: String?
}

struct Book: Decodable, Identifiable, Hashable {
    let id: Int
    let title: String
    let author: String?
    let narrator: String?
    let duration: Double?
    let cover: Bool
    let position: Double
    let finished: Bool
    let description: String?
    let speed: Double?
    let chapters: [Chapter]?
    let files: [BookFile]?
}

struct BookList: Decodable {
    let `continue`: [Book]
    let books: [Book]
}

struct Podcast: Decodable, Identifiable, Hashable {
    let id: Int
    let title: String?
    let author: String?
    let image: Bool
    let unplayed: Int?
    let description: String?
    let episodes: [Episode]?

    // Listan (/api/podcasts) skickar antalet avsnitt som ett tal, detaljvyn en lista –
    // avkoda listan bara när den finns så att hela poddlistan inte misslyckas
    enum CodingKeys: String, CodingKey { case id, title, author, image, unplayed, description, episodes }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        author = try c.decodeIfPresent(String.self, forKey: .author)
        image = (try? c.decodeIfPresent(Bool.self, forKey: .image)) ?? false
        unplayed = try? c.decodeIfPresent(Int.self, forKey: .unplayed)
        description = try? c.decodeIfPresent(String.self, forKey: .description)
        episodes = try? c.decodeIfPresent([Episode].self, forKey: .episodes)
    }
}

struct Episode: Decodable, Identifiable, Hashable {
    let id: Int
    let podcast: Int
    let podcastTitle: String?
    let title: String
    let description: String?
    let published: Double?
    let duration: Double?
    let position: Double
    let played: Bool
}

struct PodcastList: Decodable {
    let podcasts: [Podcast]
    let latest: [Episode]
}

// MARK: - Spelare för tal (ljudböcker och poddar)

/// Spelar ljudböcker (flera filer med gemensam tidslinje) och poddavsnitt. Sparar positionen regelbundet,
/// har hastighetsval och hopp ±15/30 s på låsskärmen, i Kontrollcenter och på AirPods.
@MainActor
final class SpokenPlayer: ObservableObject {
    static let shared = SpokenPlayer()

    enum Kind { case book, podcast }
    /// local = filerna på enheten för en nedladdad bok eller ett nedladdat avsnitt (OfflineAudio.swift), artFile = bilden
    struct Track { let kind: Kind; let id: Int; let title: String; let subtitle: String; let artPath: String?; let duration: Double; var files: [BookFile]; let chapters: [Chapter]
        var local: [URL]? = nil; var artFile: URL? = nil }

    @Published private(set) var track: Track?
    @Published private(set) var playing = false { didSet { clock.playing(playing, now: Date().timeIntervalSince1970) } }
    /// Tiden som spelats sedan förra framsteget – räknas som skärmtid i appen när en nedladdad fil spelas utan nät
    private var clock = PlayClock()
    /// Uppspelningens id för skärmtiden utan nät (PendingScreenTime)
    private var localPlay = ""
    /// Publiceras bara när kapitlet byts – positionen i sig publiceras inte (annars ritas kapitellistan om varje sekund)
    @Published private(set) var chapterIndex: Int?
    private(set) var position: Double = 0
    @Published var speed: Float = Float(UserDefaults.standard.double(forKey: "speed") == 0 ? 1 : UserDefaults.standard.double(forKey: "speed")) {
        didSet { UserDefaults.standard.set(Double(speed), forKey: "speed"); if playing { player.rate = speed } }
    }

    private let player = AVPlayer()
    private weak var model: AppModel?
    private var fileIndex = 0
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var failObserver: NSObjectProtocol?
    private var statusObservation: NSKeyValueObservation?
    private var lastSave = Date.distantPast
    /// Ström-URL:erna har en mediatoken som gäller 24 h – förnyas efter 20 h
    private var urlsFetched = Date()
    private var refreshing = false
    private var retried = false
    /// Ökas när ett nytt spår startas eller spelaren stoppas
    private var trackGen = 0

    private init() {
        player.allowsExternalPlayback = true
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { [weak self] t in
            let s = t.seconds
            Task { @MainActor [weak self] in self?.tick(s) }
        }
        // Samtal och hörlurar som dras ur pausar (Listening.swift)
        AudioInterruptions.shared.start()
    }

    /// Hoppintervallen på låsskärmen följer lyssningsinställningarna
    func refreshSkipIntervals() {
        let cc = MPRemoteCommandCenter.shared()
        cc.skipBackwardCommand.preferredIntervals = [NSNumber(value: ListenSettings.shared.skipBack)]
        cc.skipForwardCommand.preferredIntervals = [NSNumber(value: ListenSettings.shared.skipForward)]
    }

    /// Kommandon på låsskärmen – registreras när tal spelas (musikspelaren registrerar sina egna)
    private func installCommands() {
        let cc = MPRemoteCommandCenter.shared()
        refreshSkipIntervals()
        cc.skipBackwardCommand.removeTarget(nil)
        cc.skipForwardCommand.removeTarget(nil)
        cc.skipBackwardCommand.addTarget { [weak self] _ in Task { @MainActor in self?.skip(-Double(ListenSettings.shared.skipBack)) }; return .success }
        cc.skipForwardCommand.addTarget { [weak self] _ in Task { @MainActor in self?.skip(Double(ListenSettings.shared.skipForward)) }; return .success }
        // Spolningen på låsskärmen registrerar musikspelaren (den går till det som spelas, även boken)
        _ = MusicPlayer.shared
        Self.setSkipCommands(true)
    }

    /// Hopp ±15/30 s visas bara på låsskärmen när tal spelas (annars syns inte musikens nästa/föregående).
    /// Spolningen gäller både musik och tal och är alltid på.
    static func setSkipCommands(_ on: Bool) {
        let cc = MPRemoteCommandCenter.shared()
        cc.skipBackwardCommand.isEnabled = on
        cc.skipForwardCommand.isEnabled = on
    }

    func play(book id: Int, model: AppModel, from start: Double? = nil) async {
        self.model = model
        Task { await ListenSettings.shared.refresh(model) }
        // Nedladdad: spelas från enheten, utan att vänta på nätet
        if let r = AudioDownloads.shared.local(ProgressQueue.book, id) { await playLocal(r, model: model, from: start); return }
        do {
            let b: Book = try await model.get("/api/audiobooks/book/\(id)/play", [URLQueryItem(name: "a", value: "mp3,aac,flac,alac")])
            let t = Track(kind: .book, id: b.id, title: b.title, subtitle: b.author ?? "", artPath: b.cover ? "/api/audiobooks/cover/\(b.id)" : nil,
                          duration: b.duration ?? 0, files: b.files ?? [], chapters: b.chapters ?? [])
            if let s = b.speed, s > 0 { speed = Float(s) }
            begin(t, at: start ?? (b.finished ? 0 : b.position))
        } catch {}
    }

    func play(episode e: Episode, model: AppModel) async {
        self.model = model
        Task { await ListenSettings.shared.refresh(model) }
        if let r = AudioDownloads.shared.local(ProgressQueue.pod, e.id) { await playLocal(r, model: model); return }
        guard let u: PlayURL = try? await model.get("/api/podcasts/episodes/\(e.id)/play") else { return }
        let t = Track(kind: .podcast, id: e.id, title: e.title, subtitle: e.podcastTitle ?? "", artPath: "/api/podcasts/\(e.podcast)/image",
                      duration: e.duration ?? 0, files: [BookFile(id: e.id, idx: 0, offset: 0, duration: e.duration, url: u.url)], chapters: [])
        begin(t, at: e.played ? 0 : e.position)
    }

    /// Nedladdad bok eller nedladdat avsnitt (OfflineAudio.swift): spelas från filerna, även utan nät. Skärmtiden
    /// först, utan att vänta på nätet: den senaste statusen från servern och tiden som spelats utan nät sedan dess
    /// (OfflineScreen, bara när profilens regel gäller ljud). Säger den nej frågas servern (en vuxen kan ha gett mer
    /// tid). Positionen är serverns om den svarar inom 4 s och ingen position härifrån väntar på att skickas
    /// (AudioResume.start, som Android- och Expo-appen).
    func playLocal(_ r: AudioRecord, model: AppModel, from start: Double? = nil) async {
        self.model = model
        guard let urls = AudioDownloads.shared.urls(r) else { return }
        var gate = OfflineScreen.gateNow(model, audio: true)
        if !gate.allowed, await OfflineScreen.refresh(model) { gate = OfflineScreen.gateNow(model, audio: true) }
        if !gate.allowed { model.notice = OfflineScreen.message(gate); return }
        let local = AudioDownloads.shared.localPos(r.kind, r.id)
        let book = r.isBook, rid = r.id
        var server: ServerPos?
        if start == nil, local?.sent != false {
            server = await Self.quick(4) {
                if book {
                    guard let b: Book = try? await model.get("/api/audiobooks/book/\(rid)") else { return nil }
                    return ServerPos(pos: b.position, done: b.finished)
                }
                guard let e: Episode = try? await model.get("/api/podcasts/episodes/\(rid)") else { return nil }
                return ServerPos(pos: e.position, done: e.played)
            }
        }
        let files = r.files.enumerated().map { i, f in BookFile(id: f.id, idx: i, offset: f.offset, duration: f.duration > 0 ? f.duration : nil, url: nil) }
        let art: String? = book ? (r.art ? "/api/audiobooks/cover/\(r.id)" : nil) : r.podcast.map { "/api/podcasts/\($0)/image" }
        let t = Track(kind: book ? .book : .podcast, id: r.id, title: r.title, subtitle: r.author ?? "", artPath: art, duration: r.duration,
                      files: files, chapters: [], local: urls, artFile: AudioDownloads.shared.artURL(r))
        begin(t, at: AudioResume.start(server: server, local: local, duration: r.duration, from: start))
    }

    /// Ett anrop som inte får hålla uppe starten utan nät: svarar det inte inom seconds blir det nil
    private static func quick(_ seconds: Double, _ op: @escaping @Sendable () async -> ServerPos?) async -> ServerPos? {
        await withTaskGroup(of: ServerPos?.self) { g in
            g.addTask { await op() }
            g.addTask { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)); return nil }
            let first = await g.next() ?? nil
            g.cancelAll()
            return first
        }
    }

    /// Utloggning och profilbyte: en nedladdad fil hör till profilen och slutar spela (saving = spara positionen först)
    func stopLocal(saving: Bool) {
        if track?.local != nil { stop(saving: saving) }
    }

    private func begin(_ t: Track, at start: Double) {
        save()
        AudioFocus.willPlay(.spoken)
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        installCommands()
        trackGen += 1
        track = t
        localPlay = UUID().uuidString
        clock = PlayClock()
        clock.playing(playing, now: Date().timeIntervalSince1970)
        urlsFetched = Date()
        retried = false
        chapterIndex = nil
        fileIndex = -1
        seek(start)
        updateNowPlaying(artwork: true)
    }

    private func fileFor(_ t: Double) -> Int {
        guard let tr = track else { return 0 }
        return max(0, tr.files.lastIndex { $0.offset <= t } ?? 0)
    }

    /// Nedladdade filer har ingen token som går ut
    private var urlsStale: Bool { track?.local == nil && Date().timeIntervalSince(urlsFetched) > 20 * 3600 }

    func seek(_ t: Double) {
        guard track != nil else { return }
        if urlsStale && !refreshing { refreshThenSeek(t); return }
        load(t)
    }

    private func load(_ t: Double) {
        guard let tr = track, !tr.files.isEmpty else { return }
        let target = max(0, min(t, tr.duration > 0 ? tr.duration - 0.5 : t))
        let i = fileFor(target)
        let local = target - tr.files[i].offset
        if i != fileIndex {
            fileIndex = i
            let url: URL
            if let l = tr.local { guard l.indices.contains(i) else { return }; url = l[i] }
            else { guard let path = tr.files[i].url, let u = model?.absolute(path) else { return }; url = u }
            let item = AVPlayerItem(url: url)
            item.audioTimePitchAlgorithm = .timeDomain // naturlig röst vid högre hastighet
            observe(item)
            player.replaceCurrentItem(with: item)
        }
        position = target
        player.seek(to: CMTime(seconds: local, preferredTimescale: 600))
        startPlayback()
    }

    private func observe(_ item: AVPlayerItem) {
        let nc = NotificationCenter.default
        if let e = endObserver { nc.removeObserver(e) }
        if let f = failObserver { nc.removeObserver(f) }
        endObserver = nc.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.fileEnded() }
        }
        failObserver = nc.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] n in
            let failed = n.object as? AVPlayerItem
            Task { @MainActor [weak self] in self?.itemFailed(failed) }
        }
        statusObservation = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            guard it.status == .failed else { return }
            Task { @MainActor [weak self] in self?.itemFailed(it) }
        }
    }

    /// Strömmen gick inte att spela (troligen utgången token) – hämta nya URL:er och försök en gång till
    private func itemFailed(_ item: AVPlayerItem?) {
        guard let item, item === player.currentItem, let tr = track else { return }
        // En nedladdad fil som inte går att spela: inga nya adresser att hämta
        if tr.local != nil { playing = false; updateNowPlaying(); return }
        if retried || refreshing {
            if !refreshing { playing = false; updateNowPlaying() }
            return
        }
        retried = true
        refreshThenSeek(position)
    }

    /// Hämtar nya ström-URL:er och laddar om aktuell fil på önskad position
    private func refreshThenSeek(_ t: Double) {
        guard let tr = track, tr.local == nil, let model else { load(t); return }
        refreshing = true
        let gen = trackGen
        Task {
            var files: [BookFile]?
            switch tr.kind {
            case .book:
                let b: Book? = try? await model.get("/api/audiobooks/book/\(tr.id)/play", [URLQueryItem(name: "a", value: "mp3,aac,flac,alac")])
                files = b?.files
            case .podcast:
                let u: PlayURL? = try? await model.get("/api/podcasts/episodes/\(tr.id)/play")
                files = u.map { [BookFile(id: tr.id, idx: 0, offset: 0, duration: tr.duration > 0 ? tr.duration : nil, url: $0.url)] }
            }
            refreshing = false
            // Annat spår startat eller spelaren stoppad under tiden
            guard gen == trackGen, track != nil else { return }
            if let f = files, !f.isEmpty {
                track?.files = f
                urlsFetched = Date()
                fileIndex = -1 // tvinga ny AVPlayerItem med de nya URL:erna
            }
            load(t)
        }
    }

    func skip(_ d: Double) { seek(position + d) }
    func toggle() { playing ? pause() : resume() }
    func resume() {
        guard let tr = track else { return }
        // Nedladdad fil och skärmtiden slut enligt appens räkning: servern frågas först (en vuxen kan ha gett mer tid)
        if tr.local != nil, let model, !OfflineScreen.gateNow(model, audio: true).allowed {
            let gen = trackGen
            Task {
                _ = await OfflineScreen.refresh(model)
                guard gen == trackGen else { return }
                startPlayback()
            }
            return
        }
        if urlsStale && !refreshing { refreshThenSeek(position); return }
        startPlayback()
    }
    private func startPlayback() {
        // Nedladdad fil: skärmtiden enligt senaste kända status och tiden som räknats i appen (gäller bara när regeln gäller ljud)
        if track?.local != nil, let model {
            let g = OfflineScreen.gateNow(model, audio: true)
            if !g.allowed { player.pause(); playing = false; updateNowPlaying(); model.notice = OfflineScreen.message(g); return }
        }
        AudioFocus.willPlay(.spoken)
        Self.setSkipCommands(true)
        player.playImmediately(atRate: speed); playing = true; updateNowPlaying()
    }
    func pause() { player.pause(); playing = false; save(); updateNowPlaying() }

    /// Sovtimern: tona ner (0…1)
    func setFade(_ f: Float) { player.volume = f }

    /// Kapitlen som delar i Nu spelas (NowPlayingCore)
    var parts: [NowPlayingCore.Part] { (track?.chapters ?? []).map { NowPlayingCore.Part(start: $0.start, end: $0.end) } }

    /// Föregående kapitel (eller början av kapitlet), nästa kapitel
    func previousChapter() { if let t = NowPlayingCore.previousPart(parts, pos: livePosition) { seek(t + 0.01) } }
    func nextChapter() { if let t = NowPlayingCore.nextPart(parts, pos: livePosition) { seek(t + 0.01) } }

    /// Aktuell position direkt från spelaren (position uppdateras bara en gång per sekund)
    var livePosition: Double {
        guard let tr = track, tr.files.indices.contains(fileIndex) else { return position }
        let s = player.currentTime().seconds
        return s.isFinite ? tr.files[fileIndex].offset + s : position
    }

    /// Sekunder (i verklig tid) kvar av kapitlet (ljudbok) eller avsnittet – för sovtimern
    func remainingInSection() -> Double? {
        guard let tr = track else { return nil }
        let p = livePosition
        var end = tr.duration
        if tr.chapters.count > 1, let c = tr.chapters.last(where: { $0.start <= p }) { end = end > 0 ? min(end, c.end) : c.end }
        if end <= 0, tr.files.indices.contains(fileIndex) {
            let d = player.currentItem?.duration.seconds ?? .nan
            if d.isFinite && d > 0 { end = tr.files[fileIndex].offset + d }
        }
        guard end > 0 else { return nil }
        return (end - p) / Double(max(speed, 0.1))
    }
    /// Pausar utan att ta över låsskärmen (när musik eller video startar)
    func yieldFocus() {
        guard playing else { return }
        player.pause()
        playing = false
        save()
    }
    func stop(saving: Bool = true) {
        if saving { save() }
        trackGen += 1
        player.pause()
        player.replaceCurrentItem(with: nil)
        statusObservation = nil
        track = nil
        chapterIndex = nil
        playing = false
        Self.setSkipCommands(false)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    var chapter: Chapter? {
        guard let i = chapterIndex, let ch = track?.chapters, ch.indices.contains(i) else { return nil }
        return ch[i]
    }

    private func fileEnded() {
        guard let tr = track else { return }
        retried = false
        if fileIndex + 1 < tr.files.count { seek(tr.files[fileIndex + 1].offset + 0.01) }
        else { position = tr.duration; save(final: true); playing = false; updateNowPlaying() }
    }

    private func tick(_ local: Double) {
        guard let tr = track, local.isFinite, tr.files.indices.contains(fileIndex) else { return }
        position = tr.files[fileIndex].offset + local
        let ci = tr.chapters.lastIndex { $0.start <= position }
        if ci != chapterIndex {
            chapterIndex = ci
            updateNowPlaying()
        }
        if playing, Date().timeIntervalSince(lastSave) > 15 { save() }
    }

    private func save(final: Bool = false) {
        guard let tr = track, let model else { return }
        lastSave = Date()
        let pos = final ? tr.duration : position
        guard final || pos > 5 else { return }
        let kind = tr.kind == .book ? ProgressQueue.book : ProgressQueue.pod // utan svar: skickas senare med at (Offline.swift)
        let sp = Double(speed), dur = tr.duration
        let id = tr.id, gen = trackGen
        // Nedladdad fil: tiden sedan förra framsteget räknas som skärmtid i appen om servern inte svarar (lämnas in med
        // audio: true när nätet kommer tillbaka), och positionen sparas för nästa start utan nät
        let local = tr.local != nil
        let started = Date()
        let secs = local ? clock.take(now: started.timeIntervalSince1970) : 0
        let play = localPlay
        let noAnswer: (() -> Void)? = local ? { [weak self] in
            Task { @MainActor [weak self] in self?.playedOffline(secs, play: play, id: id, gen: gen) }
        } : nil
        Task { [weak self] in
            let data = await PendingPositions.shared.post(model, kind: kind, id: id, position: pos, duration: dur, speed: sp, noAnswer: noAnswer)
            if local { AudioDownloads.shared.notePosition(kind, id, pos: pos, at: started, sent: data != nil) }
            #if os(iOS)
            // Skärmtidens status för nästa gång utan nät (OfflineScreen)
            if let data, let ps = try? JSONDecoder().decode(ProgressScreen.self, from: data) { OfflineScreen.note(model, ps.screenTime) }
            #endif
            // Skärmtiden kan vara slut (även för ljud, om föräldern valt det): servern svarar stop – pausa och säg varför
            guard let data,
                  let r = try? JSONDecoder().decode(ProgressReply.self, from: data),
                  r.stop == true, let self, self.trackGen == gen, self.track?.id == id, self.playing else { return }
            self.pause()
            model.notice = model.stopText(r)
        }
    }

    /// Framsteget för en nedladdad fil kom inte fram (inget nät): tiden räknas som skärmtid i appen, och är dagens tid
    /// slut eller klockslaget passerat pausar spelaren med samma besked som servern ger
    private func playedOffline(_ secs: Double, play: String, id: Int, gen: Int) {
        guard let model else { return }
        let g = OfflineScreen.played(model, seconds: secs, play: play, audio: true)
        guard !g.allowed, trackGen == gen, track?.id == id, playing else { return }
        pause()
        model.notice = OfflineScreen.message(g)
    }

    private func updateNowPlaying(artwork: Bool = false) {
        guard let tr = track else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: chapter.map { "\(tr.title) – \($0.title)" } ?? tr.title,
            MPMediaItemPropertyArtist: tr.subtitle,
            MPMediaItemPropertyPlaybackDuration: tr.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? Double(speed) : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0
        ]
        if let old = MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyArtwork], !artwork { info[MPMediaItemPropertyArtwork] = old }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        // Nedladdad: bilden som sparades med filerna (finns även utan nät)
        if artwork, let f = tr.artFile, let img = UIImage(contentsOfFile: f.path) {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
            MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            return
        }
        guard artwork, let p = tr.artPath, let model, let tok = model.imageToken, let url = model.url(p, [URLQueryItem(name: "t", value: tok)]) else { return }
        Task.detached {
            guard let res = try? await URLSession.shared.data(from: url), let img = UIImage(data: res.0) else { return }
            let art = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
            await MainActor.run {
                var cur = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                cur[MPMediaItemPropertyArtwork] = art
                MPNowPlayingInfoCenter.default().nowPlayingInfo = cur
            }
        }
    }
}

// MARK: - Vyer

func speedLabel(_ s: Float) -> String {
    var t = String(format: "%.2f", Double(s))
    while t.hasSuffix("0") { t.removeLast() }
    if t.hasSuffix(".") { t.removeLast() }
    return t.replacingOccurrences(of: ".", with: appLocale.decimalSeparator ?? ",") + "×"
}

/// Adressen till en bild för tal (bokomslag, poddbild) med bildtoken
@MainActor
func artURL(_ model: AppModel, path: String?, w: Int = 400) -> URL? {
    guard let p = path, let t = model.imageToken else { return nil }
    return model.url(p, [URLQueryItem(name: "t", value: t), URLQueryItem(name: "w", value: String(w))])
}

@MainActor
func artView(_ model: AppModel, path: String?, size: CGFloat, symbol: String) -> some View {
    // Bilden gick inte att ladda: kanske bildtoken som inte gäller längre (AppModel.imageFailed)
    ArtImage(url: artURL(model, path: path, w: size > 200 ? 600 : 300), symbol: symbol) { model.imageFailed($0) }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size < 60 ? 6 : 8, style: .continuous))
}

/// Bild för tal i en fyrkant som fyller bredden den får (rutnät, bokens sida, Nu spelas)
@MainActor
func artSquare(_ model: AppModel, path: String?, file: URL? = nil, symbol: String, w: Int = 600, corner: CGFloat = 8) -> some View {
    Color.clear
        .aspectRatio(1, contentMode: .fit)
        .overlay(ArtImage(url: file ?? artURL(model, path: path, w: w), symbol: symbol) { model.imageFailed($0) })
        .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
}

struct ListenView: View {
    @EnvironmentObject var model: AppModel
    /// Efter ett val i menyn (Markera som färdig …) eller Ångra laddas listorna om (ListenMenu.swift)
    @ObservedObject private var listenGen = ListenActions.shared
    #if os(iOS)
    @ObservedObject private var dl = AudioDownloads.shared
    #endif
    @State private var tab = 0
    @State private var bookLib: Library?
    @State private var books: BookList?
    @State private var pods: PodcastList?
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                // Poddar finns inte för barnprofiler (servern ger en tom lista) – då visas bara ljudböckerna
                if !isKid {
                    Picker("", selection: $tab) {
                        Text("Ljudböcker").tag(0)
                        Text("Poddar").tag(1)
                    }
                    .pickerStyle(.segmented).padding(.horizontal, MusicMetrics.pad)
                }
                if let e = error {
                    VStack(spacing: 12) {
                        Text(e).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        Button("Försök igen") { Task { await load() } }
                    }.frame(maxWidth: .infinity).padding(.horizontal, MusicMetrics.pad)
                }
                if !loaded && error == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
                #if os(iOS)
                downloadedSection
                #endif
                if tab == 0 || isKid { booksSection } else { podsSection }
            }
            .padding(.vertical, 12)
        }
        .navigationTitle("Lyssna")
        .navigationDestination(for: Book.self) { BookView(bookId: $0.id).miniPlayerInset() }
        .navigationDestination(for: Podcast.self) { PodcastView(podcastId: $0.id).miniPlayerInset() }
        .task { await load() }
        .refreshable { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
    }

    #if os(iOS)
    /// Nedladdade böcker och avsnitt: spelas från enheten, även när servern inte svarar
    @ViewBuilder private var downloadedSection: some View {
        if let e = dl.lastError {
            HStack {
                Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(.callout)
                Spacer()
                Button { dl.lastError = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).accessibilityLabel(Text("Stäng"))
            }.padding(.horizontal, MusicMetrics.pad)
        }
        if !dl.spoken.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                MusicHeader(L("Nedladdat"))
                VStack(spacing: 10) { ForEach(dl.spoken, id: \.key) { AudioDownloadRow(record: $0) } }.padding(.horizontal, MusicMetrics.pad)
            }
        }
    }
    #endif

    @ViewBuilder private var booksSection: some View {
        if loaded && bookLib == nil { Text("Inget ljudboksbibliotek ännu – lägg till ett under Administration i webben.").foregroundStyle(.secondary).padding(.horizontal, MusicMetrics.pad) }
        if let b = books {
            if !b.continue.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    MusicHeader(L("Fortsätt lyssna"))
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(alignment: .top, spacing: 16) { ForEach(b.continue) { bookLink($0, inShelf: true, width: MusicMetrics.card * 1.2) } }
                            .padding(.horizontal, MusicMetrics.pad)
                            #if os(tvOS)
                            .padding(.vertical, 30)
                            #endif
                    }
                }
            }
            if !b.books.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    MusicHeader(L("Alla böcker"))
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: MusicMetrics.gridMin), spacing: 16, alignment: .top)], spacing: 22) {
                        ForEach(b.books) { bookLink($0) }
                    }.padding(.horizontal, MusicMetrics.pad)
                }
            }
        }
    }

    @ViewBuilder private var podsSection: some View {
        if let p = pods {
            if p.podcasts.isEmpty { Text("Inga poddar ännu – lägg till under Poddar i webben.").foregroundStyle(.secondary).padding(.horizontal, MusicMetrics.pad) }
            if !p.latest.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    MusicHeader(L("Senaste avsnitten"))
                    VStack(spacing: 0) {
                        ForEach(p.latest.prefix(8)) { EpisodeRow(episode: $0, showArt: true); Divider() }
                    }.padding(.horizontal, MusicMetrics.pad)
                }
            }
            if !p.podcasts.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    MusicHeader(L("Poddar"))
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: MusicMetrics.gridMin), spacing: 16, alignment: .top)], spacing: 22) {
                        ForEach(p.podcasts) { pod in
                            NavigationLink(value: pod) {
                                VStack(alignment: .leading, spacing: 6) {
                                    artSquare(model, path: pod.image ? "/api/podcasts/\(pod.id)/image" : nil, symbol: "mic", w: 400)
                                        .overlay(alignment: .topTrailing) {
                                            if let n = pod.unplayed, n > 0 {
                                                Text("\(n)").font(.caption.bold()).foregroundStyle(.white)
                                                    .padding(.horizontal, 7).padding(.vertical, 3)
                                                    .background(accent, in: Capsule()).padding(6)
                                                    .accessibilityLabel(Text(String(format: L("%d nya"), n)))
                                            }
                                        }
                                    Text(pod.title ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
                                    Text(pod.author ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .cardButton()
                        }
                    }.padding(.horizontal, MusicMetrics.pad)
                }
            }
        }
    }

    /// Bokens kort; håll inne för Markera som färdig, Markera som ej påbörjad och (i Fortsätt lyssna) Ta bort
    private func bookLink(_ b: Book, inShelf: Bool = false, width: CGFloat? = nil) -> some View {
        NavigationLink(value: b) {
            VStack(alignment: .leading, spacing: 6) {
                artSquare(model, path: b.cover ? "/api/audiobooks/cover/\(b.id)" : nil, symbol: "book", w: 400)
                    .overlay(alignment: .bottom) {
                        if let d = b.duration, d > 0, b.position > 0, !b.finished {
                            ProgressView(value: min(1, b.position / d)).tint(accent).padding(.horizontal, 8).padding(.bottom, 6)
                        }
                    }
                    .shadow(color: .black.opacity(0.25), radius: 6, y: 3)
                Text(b.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(b.finished ? L("Lyssnad") : (b.author ?? "")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(width: width)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
        }
        .cardButton()
        .contextMenu { ListenMenuItems(model: model, kind: .book, id: b.id, position: b.position, done: b.finished, inShelf: inShelf) }
    }

    private var isKid: Bool { model.user?.kid == true }

    private func load() async {
        do {
            await model.refreshImageToken()
            let l: [Library] = try await model.get("/api/libraries")
            bookLib = l.first { $0.type == "audiobook" }
            if let bl = bookLib { books = try await model.get("/api/audiobooks/\(bl.id)", [URLQueryItem(name: "sort", value: "recent")]) }
            error = nil
        } catch {
            if !isCancellation(error) { self.error = error.localizedDescription }
        }
        loaded = true
        // Poddarna för sig: ett fel där (t.ex. 404 för en barnprofil på en äldre server) ska inte dölja ljudböckerna
        guard !isKid else { pods = nil; return }
        pods = try? await model.get("/api/podcasts")
    }
}

struct EpisodeRow: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var sp = SpokenPlayer.shared
    #if os(iOS)
    @ObservedObject private var dl = AudioDownloads.shared
    #endif
    let episode: Episode
    var showArt = false
    var body: some View {
        let on = sp.track?.kind == .podcast && sp.track?.id == episode.id
        Button { Task { await SpokenPlayer.shared.play(episode: episode, model: model) } } label: {
            HStack(spacing: 12) {
                if showArt { artView(model, path: "/api/podcasts/\(episode.podcast)/image", size: 52, symbol: "mic") }
                VStack(alignment: .leading, spacing: 3) {
                    Text(episode.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                        .foregroundStyle(on ? accent : episode.played ? .secondary : .primary)
                    Text(meta).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    if let d = episode.duration, d > 0, episode.position > 0, !episode.played {
                        ProgressView(value: min(1, episode.position / d)).tint(accent).frame(maxWidth: 160)
                    }
                }
                Spacer(minLength: 8)
                #if os(iOS)
                if dl.isDownloaded(ProgressQueue.pod, episode.id) {
                    Image(systemName: "arrow.down.circle.fill").foregroundStyle(.secondary).accessibilityLabel(Text("Nedladdad"))
                } else if let p = dl.active[AudioKey.of(ProgressQueue.pod, episode.id)] {
                    ProgressView(value: p).frame(width: 40)
                }
                #endif
                Image(systemName: on && sp.playing ? "speaker.wave.2.circle.fill" : "play.circle.fill").font(.title).foregroundStyle(accent)
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            #if os(tvOS)
            .padding(.horizontal, 16)
            #endif
        }
        #if os(tvOS)
        // Siri Remote: raden måste synas när den har fokus
        .buttonStyle(.card)
        #else
        .buttonStyle(.plain)
        #endif
        // Håll inne på raden (Apple TV: håll inne Välj): Markera som färdig/ej påbörjad, Ta bort från Fortsätt lyssna
        // och på iPhone/iPad Ladda ner, som knappen på ljudbokens sida
        .contextMenu {
            ListenMenuItems(model: model, kind: .episode, id: episode.id, position: episode.position, done: episode.played)
            #if os(iOS)
            downloadMenu
            #endif
        }
    }

    /// "Poddens namn · 12 maj · 45 min · Lyssnad" (kvar: "12 min kvar")
    private var meta: String {
        let date = episode.published.map { Date(timeIntervalSince1970: $0 > 1e12 ? $0 / 1000 : $0).formatted(.dateTime.day().month(.abbreviated)) }
        let left: String? = {
            guard let d = episode.duration, d > 0 else { return nil }
            if episode.position > 30, !episode.played { return String(format: L("%@ kvar"), formatDuration(d - episode.position)) }
            return formatDuration(d)
        }()
        return [showArt ? episode.podcastTitle : nil, date, left, episode.played ? L("Lyssnad") : nil].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    #if os(iOS)
    @ViewBuilder private var downloadMenu: some View {
        let key = AudioKey.of(ProgressQueue.pod, episode.id)
        if let r = dl.records.first(where: { $0.key == key }) {
            Button(role: .destructive) { dl.remove(r) } label: { Label("Ta bort nedladdning", systemImage: "trash") }
        } else if dl.active[key] != nil {
            Button { dl.cancel(key) } label: { Label("Avbryt nedladdningen", systemImage: "xmark") }
        } else if model.user?.canDownload != false {
            Button { dl.downloadEpisode(episode, model: model) } label: { Label("Ladda ner", systemImage: "arrow.down.circle") }
        }
    }
    #endif
}

struct BookView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var sp = SpokenPlayer.shared
    @ObservedObject private var listenGen = ListenActions.shared
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var hsize
    #endif
    let bookId: Int
    @State private var book: Book?
    @State private var failed = false
    @State private var more = false

    private var wide: Bool {
        #if os(iOS)
        return hsize == .regular
        #else
        return true
        #endif
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 22) {
                if let b = book {
                    header(b)
                    if let d = b.description, !d.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(d).font(.callout).foregroundStyle(.secondary).lineLimit(more ? nil : 4)
                            Button(more ? L("Visa mindre") : L("Visa mer")) { withAnimation { more.toggle() } }
                                .font(.callout.weight(.semibold))
                                #if os(iOS)
                                .buttonStyle(.borderless)
                                #endif
                        }
                        .padding(.horizontal, MusicMetrics.pad)
                    }
                    chapters(b)
                } else if failed {
                    VStack(spacing: 12) {
                        Text("Kunde inte hämta boken. Kontrollera nätet och försök igen.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                        Button("Försök igen") { Task { await load() } }
                    }.frame(maxWidth: .infinity).padding()
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(.bottom, 30)
        }
        .navigationTitle(book?.title ?? "")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
    }

    private var playingThis: Bool { sp.track?.kind == .book && sp.track?.id == bookId }

    @ViewBuilder private func header(_ b: Book) -> some View {
        let cover = artSquare(model, path: b.cover ? "/api/audiobooks/cover/\(b.id)" : nil, symbol: "book", w: 900, corner: 12)
            .shadow(color: .black.opacity(0.35), radius: 16, y: 8)
        if wide {
            HStack(alignment: .bottom, spacing: 28) {
                cover.frame(width: 300)
                VStack(alignment: .leading, spacing: 14) { info(b, center: false); actions(b) }
            }
            .padding(.horizontal, MusicMetrics.pad).padding(.top, 16)
        } else {
            VStack(spacing: 16) {
                cover.frame(maxWidth: 280).padding(.horizontal, 36)
                info(b, center: true)
                actions(b)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, MusicMetrics.pad).padding(.top, 8)
        }
    }

    private func info(_ b: Book, center: Bool) -> some View {
        let align: TextAlignment = center ? .center : .leading
        return VStack(alignment: center ? .center : .leading, spacing: 4) {
            Text(b.title).font(.title2.bold()).multilineTextAlignment(align).lineLimit(3)
            if let a = b.author, !a.isEmpty { Text(a).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(align) }
            if let n = b.narrator, !n.isEmpty { Text("Uppläsare: \(n)").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(align) }
            if let d = b.duration, d > 0 {
                if b.position > 30 && !b.finished {
                    VStack(spacing: 4) {
                        ProgressView(value: min(1, b.position / d)).tint(accent).frame(maxWidth: 260)
                        Text(String(format: L("%@ kvar"), formatDuration(d - b.position))).font(.footnote).foregroundStyle(.secondary)
                    }.padding(.top, 6)
                } else {
                    Text([formatDuration(d), b.finished ? L("Lyssnad") : nil].compactMap { $0 }.joined(separator: " · "))
                        .font(.footnote).foregroundStyle(.secondary).padding(.top, 2)
                }
            }
        }
    }

    /// Lyssna/Fortsätt som stor knapp, nedladdning och menyn (Markera som lyssnad …) som ikoner bredvid
    private func actions(_ b: Book) -> some View {
        HStack(spacing: 12) {
            Button { Task { await sp.play(book: b.id, model: model) } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "play.fill")
                    Text(b.position > 30 && !b.finished ? L("Fortsätt") : L("Lyssna")).lineLimit(1).fixedSize()
                }
                .font(.body.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 30)
            }
            .dsPrimaryButton()
            .accessibilityIdentifier("bok-lyssna")
            #if os(iOS)
            // Konton utan rätt att ladda ner får 403 – visa inte knappen alls (som filmerna)
            if model.user?.canDownload != false { AudioDownloadButton(kind: ProgressQueue.book, id: b.id, episode: nil) }
            #endif
            menu(b)
        }
        .frame(maxWidth: 460)
    }

    /// Samma val som i Fortsätt lyssna (ListenMenu.swift); boken laddas om efteråt och Ångra visas ovanför flikarna
    @ViewBuilder private func menu(_ b: Book) -> some View {
        let choices = ListenMenuCore.choices(position: b.position, done: b.finished, inShelf: false)
        #if os(iOS)
        Menu {
            ForEach(choices, id: \.self) { c in
                Button(role: c == .remove ? ButtonRole.destructive : nil) {
                    Task { await ListenActions.shared.run(c, kind: .book, id: b.id, model: model) }
                } label: {
                    Label(ListenActions.title(c), systemImage: ListenActions.symbol(c))
                }
            }
        } label: {
            Image(systemName: "ellipsis.circle").font(.title2).foregroundStyle(accent).frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel(Text("Fler val"))
        #else
        ForEach(choices, id: \.self) { c in
            Button { Task { await ListenActions.shared.run(c, kind: .book, id: b.id, model: model) } } label: {
                Image(systemName: ListenActions.symbol(c))
            }
            .accessibilityLabel(Text(ListenActions.title(c)))
        }
        #endif
    }

    @ViewBuilder private func chapters(_ b: Book) -> some View {
        let list = b.chapters ?? []
        if list.count > 1 {
            VStack(alignment: .leading, spacing: 0) {
                MusicHeader(L("Kapitel"))
                    .padding(.bottom, 6)
                ForEach(Array(list.enumerated()), id: \.element.id) { i, c in
                    let on = playingThis && sp.chapter == c
                    Button {
                        if playingThis { sp.seek(c.start + 0.01) }
                        else { Task { await sp.play(book: b.id, model: model, from: c.start + 0.01) } }
                    } label: {
                        HStack(spacing: 14) {
                            ZStack {
                                if on { Image(systemName: sp.playing ? "speaker.wave.2.fill" : "speaker.fill").font(.footnote).foregroundStyle(accent) }
                                else { Text("\(i + 1)").foregroundStyle(.secondary).monospacedDigit() }
                            }.frame(minWidth: 28)
                            Text(c.title).foregroundStyle(on ? accent : .primary).lineLimit(2)
                            Spacer(minLength: 8)
                            Text(formatTime(c.end - c.start)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                        }
                        .padding(.vertical, 10)
                        .padding(.horizontal, MusicMetrics.pad)
                        .contentShape(Rectangle())
                    }
                    .listRowButton()
                    if i < list.count - 1 { Divider().padding(.leading, MusicMetrics.pad + 42) }
                }
            }
        }
    }

    private func load() async {
        failed = false
        await model.refreshImageToken()
        do { book = try await model.get("/api/audiobooks/book/\(bookId)") }
        catch { if !isCancellation(error) && book == nil { failed = true } }
    }
}

struct PodcastView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var listenGen = ListenActions.shared
    let podcastId: Int
    @State private var pod: Podcast?
    @State private var more = false
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if let p = pod {
                    VStack(spacing: 12) {
                        artSquare(model, path: p.image ? "/api/podcasts/\(p.id)/image" : nil, symbol: "mic", w: 600, corner: 12)
                            .frame(maxWidth: 220)
                            .shadow(color: .black.opacity(0.3), radius: 12, y: 6)
                        Text(p.title ?? "").font(.title2.bold()).multilineTextAlignment(.center)
                        if let a = p.author, !a.isEmpty { Text(a).foregroundStyle(.secondary).multilineTextAlignment(.center) }
                        if let d = p.description, !d.isEmpty {
                            Text(d).font(.callout).foregroundStyle(.secondary).lineLimit(more ? nil : 3).multilineTextAlignment(.center)
                                .onTapGesture { withAnimation { more.toggle() } }
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, MusicMetrics.pad).padding(.top, 8)
                    VStack(spacing: 0) {
                        ForEach((p.episodes ?? []).map { Episode(id: $0.id, podcast: $0.podcast, podcastTitle: p.title, title: $0.title, description: $0.description,
                                                                 published: $0.published, duration: $0.duration, position: $0.position, played: $0.played) }) { EpisodeRow(episode: $0); Divider() }
                    }
                    .padding(.horizontal, MusicMetrics.pad)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(.bottom, 30)
        }
        .navigationTitle(pod?.title ?? "")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
        // Avsnittets meny (Markera som färdig …) eller Ångra: raderna visar det nya läget
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
    }

    private func load() async {
        await model.refreshImageToken()
        if let p: Podcast = try? await model.get("/api/podcasts/\(podcastId)") { pod = p }
    }
}

/// Minispelare för tal (visas ovanför flikarna, under musikens minispelare): bild, titel, kapitel, hoppa bakåt och
/// Spela/Paus. Tryck (eller dra uppåt): Nu spelas i helskärm. Håll inne: Stäng spelaren.
struct SpokenMiniPlayer: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var sp = SpokenPlayer.shared
    @ObservedObject private var ls = ListenSettings.shared
    @State private var full = false
    // Apple TV: knappar i tv-storlek, som musikens minispelare (MiniPlayer)
    #if os(tvOS)
    private let side: CGFloat = 76, coverSide: CGFloat = 64, rowSpacing: CGFloat = 18
    #else
    private let side: CGFloat = 44, coverSide: CGFloat = 44, rowSpacing: CGFloat = 10
    #endif
    var body: some View {
        if let t = sp.track {
            HStack(spacing: rowSpacing) {
                Button { full = true } label: {
                    HStack(spacing: 12) {
                        ArtImage(url: t.artFile ?? artURL(model, path: t.artPath, w: 300), symbol: t.kind == .book ? "book" : "mic") { model.imageFailed($0) }
                            .frame(width: coverSide, height: coverSide).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(t.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text(sp.chapter?.title ?? t.subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .accessibilityHint(Text("Öppnar Nu spelas"))
                .accessibilityIdentifier("minispelare-tal")
                Button { sp.skip(-Double(ls.skipBack)) } label: { Image(systemName: "gobackward.\(ls.skipBack)").font(.title3).frame(width: side, height: side) }
                    .accessibilityLabel(Text(String(format: L("Bakåt %d sekunder"), ls.skipBack)))
                Button { sp.toggle() } label: { Image(systemName: sp.playing ? "pause.fill" : "play.fill").font(.title2).frame(width: side, height: side) }
                    .accessibilityLabel(Text(sp.playing ? L("Pausa") : L("Spela")))
                #if os(tvOS)
                Button { sp.skip(Double(ls.skipForward)) } label: { Image(systemName: "goforward.\(ls.skipForward)").font(.title3).frame(width: side, height: side) }
                    .accessibilityLabel(Text(String(format: L("Framåt %d sekunder"), ls.skipForward)))
                Button { SleepTimer.shared.cycle() } label: { SleepLabel().frame(minWidth: side, minHeight: side) }
                Button { sp.stop() } label: { Image(systemName: "xmark").font(.title3).frame(width: side, height: side) }
                    .accessibilityLabel(Text("Stäng spelaren"))
                #else
                // Pausad: ett kryss stänger minispelaren (håll inne fungerar också)
                if !sp.playing {
                    Button { sp.stop() } label: { Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 36, height: 44) }
                        .accessibilityLabel(Text("Stäng spelaren"))
                        .accessibilityIdentifier("minispelare-tal-stang")
                }
                #endif
            }
            #if os(tvOS)
            .buttonStyle(TVRoundButtonStyle())
            .padding(.horizontal, 20).padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .frame(maxWidth: 1200)
            .focusSection()
            #else
            .buttonStyle(.plain)
            .padding(.leading, 8).padding(.trailing, 6).padding(.vertical, 6)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            #endif
            .shadow(color: .black.opacity(0.18), radius: 10, y: 3)
            .padding(.horizontal, 10)
            #if os(iOS)
            .gesture(DragGesture(minimumDistance: 20).onEnded { if $0.translation.height < -30 { full = true } })
            #endif
            .contextMenu {
                Button(role: .destructive) { sp.stop() } label: { Label("Stäng spelaren", systemImage: "xmark") }
            }
            .fullScreenCover(isPresented: $full) { SpokenNowPlayingView().environmentObject(model) }
        }
    }
}

/// Nu spelas för ljudböcker och poddar: stor bild, kapitlet, spolning i kapitlet, hopp bakåt/framåt, föregående och
/// nästa kapitel, hastighet, sovtimer (slut på kapitlet) och kapitellistan.
struct SpokenNowPlayingView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var sp = SpokenPlayer.shared
    @ObservedObject private var ls = ListenSettings.shared
    @Environment(\.dismiss) private var dismiss
    @State private var tint = Color(white: 0.22)
    @State private var scrub: Double?
    @State private var chaptersOpen = false

    var body: some View {
        ZStack {
            LinearGradient(colors: [tint, tint.opacity(0.55), .black], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .animation(.easeInOut(duration: 0.6), value: tint)
            if let t = sp.track {
                GeometryReader { g in
                    if g.size.width > g.size.height * 1.1 {
                        HStack(spacing: 36) {
                            art(t).frame(width: min(g.size.height - 40, g.size.width * 0.42))
                            VStack(spacing: 18) { topBar(t); Spacer(minLength: 0); details(t) }
                        }
                        .padding(.horizontal, 28).padding(.vertical, 12)
                    } else {
                        VStack(spacing: 0) {
                            topBar(t)
                            Spacer(minLength: 12)
                            art(t).frame(width: min(g.size.width - 64, g.size.height * 0.42))
                            Spacer(minLength: 12)
                            details(t)
                        }
                        .padding(.horizontal, 24).padding(.bottom, 8)
                    }
                }
            } else {
                VStack(spacing: 16) {
                    Text("Inget spelas just nu.").foregroundStyle(.secondary)
                    Button("Stäng") { dismiss() }
                }
            }
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        // Apple TV: ingen skärmsläckare medan boken eller podden spelar och Nu spelas visas (KeepAwake.swift)
        .keepAwake(while: sp.playing)
        .task(id: sp.track?.id) {
            guard let t = sp.track else { return }
            if let c = await tintColor(t.artFile ?? artURL(model, path: t.artPath, w: 600)) { tint = c }
        }
        .sheet(isPresented: $chaptersOpen) { ChapterListView().environmentObject(model) }
    }

    private func topBar(_ t: SpokenPlayer.Track) -> some View {
        HStack {
            Button { dismiss() } label: { Image(systemName: "chevron.down").font(.title3.weight(.semibold)).frame(width: 44, height: 44) }
                .accessibilityLabel(Text("Stäng"))
                .accessibilityIdentifier("nu-spelas-stang")
            Spacer()
            Text(t.kind == .book ? L("Ljudbok") : L("Podd")).font(.footnote.weight(.semibold)).opacity(0.8)
            Spacer()
            #if os(iOS)
            Menu {
                Button { markDone(t) } label: { Label("Markera som lyssnad", systemImage: "checkmark.circle") }
                Button(role: .destructive) { sp.stop(); dismiss() } label: { Label("Stäng spelaren", systemImage: "xmark") }
            } label: {
                Image(systemName: "ellipsis").font(.title3.weight(.semibold)).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("Fler val"))
            .accessibilityIdentifier("nu-spelas-meny")
            #else
            Button { markDone(t) } label: { Image(systemName: "checkmark.circle") }.accessibilityLabel(Text("Markera som lyssnad"))
            #endif
        }
        .buttonStyle(.plain)
    }

    private func art(_ t: SpokenPlayer.Track) -> some View {
        artSquare(model, path: t.artPath, file: t.artFile, symbol: t.kind == .book ? "book" : "mic", w: 1200, corner: 14)
            .shadow(color: .black.opacity(0.45), radius: 24, y: 12)
            .scaleEffect(sp.playing ? 1 : 0.88)
            .animation(.spring(response: 0.45, dampingFraction: 0.75), value: sp.playing)
            .accessibilityHidden(true)
    }

    private func details(_ t: SpokenPlayer.Track) -> some View {
        VStack(spacing: 18) {
            VStack(alignment: .leading, spacing: 3) {
                Text(t.title).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.8)
                Text(t.subtitle).font(.title3).opacity(0.7).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            scrubber(t)
            controls
            bottomRow(t)
        }
        .frame(maxWidth: 560)
    }

    private func scrubber(_ t: SpokenPlayer.Track) -> some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { _ in
            let pos = sp.livePosition
            let sec = NowPlayingCore.section(sp.parts, pos: pos, duration: t.duration)
            let len = max(1, sec.end - sec.start)
            let local = scrub ?? (pos - sec.start)
            VStack(spacing: 4) {
                if let i = sec.index, let c = sp.chapter {
                    Text(String(format: L("Kapitel %d av %d"), i + 1, sp.parts.count) + " · " + c.title)
                        .font(.footnote.weight(.semibold)).opacity(0.8).lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                #if os(iOS)
                Slider(value: Binding(get: { min(max(0, local), len) }, set: { scrub = $0 }), in: 0...len, onEditingChanged: { editing in
                    if !editing, let s = scrub { sp.seek(NowPlayingCore.seekTarget(sec.start + s, duration: t.duration)); scrub = nil }
                })
                .tint(.white)
                .accessibilityLabel(Text("Spola"))
                #else
                ProgressView(value: NowPlayingCore.fraction(local, duration: len)).tint(.white)
                #endif
                HStack {
                    Text(NowPlayingCore.elapsed(local))
                    Spacer()
                    Text(String(format: L("%@ kvar"), formatDuration(NowPlayingCore.timeLeft(duration: t.duration, pos: pos, speed: sp.speed))))
                    Spacer()
                    Text(NowPlayingCore.remaining(local, duration: len))
                }
                .font(.caption.monospacedDigit()).opacity(0.7)
            }
        }
    }

    private var controls: some View {
        HStack {
            if sp.parts.count > 1 {
                Button { sp.previousChapter() } label: { Image(systemName: "backward.end.fill").font(.title3).frame(width: 44, height: 44) }
                    .accessibilityLabel(Text("Föregående kapitel"))
                Spacer()
            }
            Button { sp.skip(-Double(ls.skipBack)) } label: { Image(systemName: "gobackward.\(ls.skipBack)").font(.system(size: 32)).frame(width: 60, height: 60) }
                .accessibilityLabel(Text(String(format: L("Bakåt %d sekunder"), ls.skipBack)))
            Spacer()
            Button { sp.toggle() } label: {
                Image(systemName: sp.playing ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 72)).frame(width: 84, height: 84)
            }
            .accessibilityLabel(Text(sp.playing ? L("Pausa") : L("Spela")))
            Spacer()
            Button { sp.skip(Double(ls.skipForward)) } label: { Image(systemName: "goforward.\(ls.skipForward)").font(.system(size: 32)).frame(width: 60, height: 60) }
                .accessibilityLabel(Text(String(format: L("Framåt %d sekunder"), ls.skipForward)))
            if sp.parts.count > 1 {
                Spacer()
                Button { sp.nextChapter() } label: { Image(systemName: "forward.end.fill").font(.title3).frame(width: 44, height: 44) }
                    .accessibilityLabel(Text("Nästa kapitel"))
            }
        }
        .buttonStyle(.plain)
    }

    private func bottomRow(_ t: SpokenPlayer.Track) -> some View {
        HStack {
            speedControl
            Spacer()
            #if os(iOS)
            MusicAirPlayButton().frame(width: 44, height: 44).accessibilityLabel(Text("AirPlay"))
            Spacer()
            SleepMenu(endText: t.kind == .book && sp.parts.count > 1 ? L("När kapitlet tar slut") : L("När avsnittet tar slut"))
                .font(.title3).frame(minWidth: 44, minHeight: 44)
            #else
            Button { SleepTimer.shared.cycle() } label: { SleepLabel() }
            #endif
            if sp.parts.count > 1 {
                Spacer()
                Button { chaptersOpen = true } label: { Image(systemName: "list.bullet").font(.title3).frame(width: 44, height: 44) }
                    .accessibilityLabel(Text("Kapitel"))
            }
        }
        .buttonStyle(.plain)
        .opacity(0.9)
    }

    @ViewBuilder private var speedControl: some View {
        #if os(iOS)
        Menu {
            ForEach(NowPlayingCore.speeds, id: \.self) { s in
                Button { sp.speed = s } label: {
                    if abs(sp.speed - s) < 0.01 { Label(speedLabel(s), systemImage: "checkmark") } else { Text(speedLabel(s)) }
                }
            }
        } label: {
            Text(speedLabel(sp.speed)).font(.callout.weight(.bold)).frame(minWidth: 52, minHeight: 44)
        }
        .accessibilityLabel(Text("Hastighet"))
        .accessibilityValue(Text(speedLabel(sp.speed)))
        #else
        Button {
            let steps = NowPlayingCore.speeds
            let i = steps.firstIndex { $0 >= sp.speed - 0.01 } ?? 0
            sp.speed = steps[(i + 1) % steps.count]
        } label: { Text(speedLabel(sp.speed)).font(.callout.weight(.bold)) }
        #endif
    }

    /// Markera som lyssnad (samma som i Fortsätt lyssna, med Ångra ovanför flikarna); spelaren stängs
    private func markDone(_ t: SpokenPlayer.Track) {
        let kind: ListenKind = t.kind == .book ? .book : .episode
        Task { if await ListenActions.shared.run(.finished, kind: kind, id: t.id, model: model) { dismiss() } }
    }
}

/// Kapitlen i boken som spelas: tryck för att spela från kapitlet
struct ChapterListView: View {
    @ObservedObject private var sp = SpokenPlayer.shared
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    ForEach(Array((sp.track?.chapters ?? []).enumerated()), id: \.element.id) { i, c in
                        let on = sp.chapter == c
                        Button { sp.seek(c.start + 0.01); dismiss() } label: {
                            HStack {
                                Text("\(i + 1)").foregroundStyle(.secondary).monospacedDigit().frame(minWidth: 28, alignment: .leading)
                                Text(c.title).foregroundStyle(on ? accent : .primary).lineLimit(2)
                                Spacer()
                                Text(formatTime(c.end - c.start)).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .id(i)
                    }
                }
                .onAppear { if let i = sp.chapterIndex { proxy.scrollTo(i, anchor: .center) } }
            }
            .navigationTitle("Kapitel")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Klar") { dismiss() } } }
        }
    }
}
