import SwiftUI
import AVFoundation
import AVKit
import MediaPlayer
import Combine
import CoreImage

// MARK: - Modeller (matchar /api/music)

struct MAlbum: Decodable, Identifiable, Hashable {
    let id: Int
    let title: String
    let year: Int?
    let cover: Bool
    let artist: String?
    let artistId: Int?
    let tracks: Int?
}

struct MTrack: Decodable, Identifiable, Hashable {
    let id: Int
    let title: String
    let track: Int?
    let duration: Double?
    let albumId: Int?
    let album: String?
    let cover: Bool
    let artist: String?
    /// Jämn ljudnivå: dB mot -18 LUFS och toppvärde (saknas på äldre servrar)
    let gain: Double?
    let peak: Double?
    /// Skiva (album med flera skivor), artistens id (Gå till artist) och favorit (hjärtat i Nu spelas)
    var disc: Int? = nil
    var artistId: Int? = nil
    var favorite: Bool? = nil
}

struct MAlbumDetail: Decodable {
    let id: Int
    let title: String
    let artist: String?
    let year: Int?
    let cover: Bool
    let trackList: [MTrack]
    var artistId: Int? = nil
    var genre: String? = nil
    var duration: Double? = nil
    /// album, single, ep, compilation, live … (gissad utan MusicBrainz)
    var type: String? = nil
}

struct MHome: Decodable {
    let recentAlbums: [MAlbum]
    let recentlyPlayed: [MAlbum]
    let favorites: [MTrack]
    let smart: [MSmart]?
    /// Profilens egna spellistor (saknas på äldre servrar)
    var playlists: [MPlaylist]? = nil
}

/// Smarta spellistor (byggs av servern per användare)
struct MSmart: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let count: Int
}

struct MSmartDetail: Decodable {
    let id: String
    let name: String?
    let trackList: [MTrack]
}

struct PlayURL: Decodable { let url: String }

// MARK: - Ljudfokus: bara en ljudkälla åt gången

/// Samordnar video, musik och tal så att bara en sak spelas åt gången.
@MainActor
enum AudioFocus {
    enum Who { case video, music, spoken }
    /// Senast startade ljudkälla (musik eller tal) – styr låsskärmens knappar
    private(set) static var last: Who?

    static func willPlay(_ who: Who) {
        if who != .music { MusicPlayer.shared.yieldFocus() }
        if who != .spoken { SpokenPlayer.shared.yieldFocus() }
        if who != .video { last = who }
        if who == .music { SpokenPlayer.setSkipCommands(false) }
    }

    /// Ska låsskärmens/hörlurarnas knappar styra ljudbok/podd?
    static var spokenHasControls: Bool {
        guard SpokenPlayer.shared.track != nil else { return false }
        return last != .music || MusicPlayer.shared.current == nil
    }
}

// MARK: - Spelare (bakgrundsljud, låsskärm, Kontrollcenter)

/// GET /api/me/queue (server/musicqueue.js): kön som webben, Expo-appen och den här appen sparar. tracks är tom när
/// ingen kö finns; spoken = en ljudbok eller ett poddavsnitt spelades sist (då visas ingen musik).
struct MQueue: Decodable {
    let tracks: [MTrack]?
    let idx: Int?
    let pos: Double?
    let `repeat`: Bool?
    let radio: MusicRadio?
    let spoken: MQueueSpoken?
}

struct MQueueSpoken: Decodable {
    let kind: String
    let id: Int
}

/// Spelar musikkön med AVQueuePlayer: nästa låt läggs i spelarens kö innan låten slutar och startar utan paus.
/// Reglerna (nästa låt, förladdningen, fel och kön på servern) står i MusicQueueCore.swift. Nedladdade låtar (album i
/// Nedladdat, OfflineAudio.swift) spelas från filen i samma kö: trackURL ger filen före strömmen. Svarar servern inte
/// hoppar kön till nästa nedladdade låt, lyssningen sparas och lämnas in senare (PendingListens), och tiden en fil
/// spelar räknas som ljud i skärmtiden (som nedladdade böcker). Reglerna: MusicOfflineCore.swift.
@MainActor
final class MusicPlayer: ObservableObject {
    static let shared = MusicPlayer()
    @Published private(set) var queue: [MTrack] = []
    @Published private(set) var index = 0
    /// Ändras playing räknas skärmtiden för en nedladdad låt (paus: det som är kvar räknas nu)
    @Published private(set) var playing = false { didSet { if playing != oldValue { countLocal(flush: !playing) } } }
    /// Visas i minispelaren när en låt inte gick att spela (nil = inget fel)
    @Published private(set) var error: String?
    /// Upprepning (av, hela kön, samma låt) och blandning i Nu spelas. unshuffled = kön före blandningen.
    @Published private(set) var repeatMode: MusicRepeat = .off {
        didSet { MPRemoteCommandCenter.shared().changeRepeatModeCommand.currentRepeatType = repeatMode == .one ? .one : repeatMode == .all ? .all : .off }
    }
    @Published private(set) var shuffled = false {
        // Systemets Nu spelas visar samma läge (changeShuffleModeCommand nedan)
        didSet { MPRemoteCommandCenter.shared().changeShuffleModeCommand.currentShuffleType = shuffled ? .items : .off }
    }
    private var unshuffled: [MTrack]?

    var current: MTrack? { queue.indices.contains(index) ? queue[index] : nil }
    private let player = AVQueuePlayer()
    private weak var model: AppModel?
    private var endObserver: NSObjectProtocol?
    private var failObserver: NSObjectProtocol?
    private var statusObserver: NSKeyValueObservation?
    /// Låten som spelas just nu (ett fel från en låt som redan bytts ut räknas inte)
    private var currentItem: ObjectIdentifier?
    /// Ökas för varje laddning – en långsam laddning får inte vinna över en senare (snabba "nästa")
    private var loadGen = 0
    /// Spårets volym (jämn ljudnivå, bara dämpning) och sovtimerns nedtoning
    private var gainVolume: Float = 1
    private var fade: Float = 1
    /// Nästa låt, redan i AVQueuePlayer efter den som spelas
    private var pre: (index: Int, id: Int, item: AVPlayerItem)?
    private var preStatus: NSKeyValueObservation?
    /// Spåret vars adress hämtas för förladdning, och ett spår vars förladdning misslyckats (provas när låten börjar)
    private var preloading: Int?
    private var preloadFailed: Int?
    /// Låtar i rad som inte gick att spela (MusicFailure)
    private var failures = 0
    /// Kön på servern: profilen den hör till, om den använts här (en kö som bara visas skrivs inte, som Expo-appen)
    /// och när den sparades senast
    private var owner: Int?
    private var touched = false
    private var lastSave: Double = 0
    /// Upprepning av hela kön och låtradio från webben följer med när appen sparar kön (samma låt sparas inte)
    private var repeating: Bool {
        get { repeatMode == .all }
        set { repeatMode = newValue ? .all : .off }
    }
    private var radio: MusicRadio?
    /// Hämtad kö som inte laddats än: Spela börjar här
    private var restoredPos: Double?
    /// Anropen till /api/me/queue går i tur och ordning (✕ efter en sparning som är på väg tar bort kön)
    private var sending: Task<Void, Never>?
    /// Låten som spelas är en nedladdad fil (inte en ström): tiden räknas i appen för skärmtiden (LocalListenClock),
    /// med ett eget id per kö i kön som lämnas in (PendingScreenTime)
    private var currentLocal = false
    private var localClock = LocalListenClock()
    private var localPlay = UUID().uuidString

    private init() {
        player.allowsExternalPlayback = true
        let cc = MPRemoteCommandCenter.shared()
        // Spelas en ljudbok/podd styr knapparna den i stället
        cc.playCommand.addTarget { [weak self] _ in Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.resume() } else { self?.resume() } }; return .success }
        cc.pauseCommand.addTarget { [weak self] _ in Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.pause() } else { self?.pause() } }; return .success }
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.toggle() } else { self?.toggle() } }; return .success }
        cc.nextTrackCommand.addTarget { [weak self] _ in Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.skip(Double(ListenSettings.shared.skipForward)) } else { self?.next() } }; return .success }
        cc.previousTrackCommand.addTarget { [weak self] _ in Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.skip(-Double(ListenSettings.shared.skipBack)) } else { self?.previous() } }; return .success }
        // Spolning på låsskärmen och i Kontrollcenter: låten eller boken/avsnittet som spelas
        cc.changePlaybackPositionCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            let t = e.positionTime
            Task { @MainActor in if AudioFocus.spokenHasControls { SpokenPlayer.shared.seek(t) } else { self?.seek(to: t) } }
            return .success
        }
        cc.changePlaybackPositionCommand.isEnabled = true
        // Blanda och upprepa från systemets Nu spelas (Apple TV:s Kontrollcenter, låsskärmen, Siri: "blanda")
        cc.changeShuffleModeCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangeShuffleModeCommandEvent else { return .commandFailed }
            let on = e.shuffleType != .off
            Task { @MainActor in guard let self, !AudioFocus.spokenHasControls, on != self.shuffled else { return }; self.toggleShuffle() }
            return .success
        }
        cc.changeRepeatModeCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangeRepeatModeCommandEvent else { return .commandFailed }
            let want: MusicRepeat = e.repeatType == .one ? .one : e.repeatType == .all ? .all : .off
            Task { @MainActor in guard let self, !AudioFocus.spokenHasControls else { return }; while self.repeatMode != want { self.cycleRepeat() } }
            return .success
        }
        // Samtal, larm och hörlurar som dras ur pausar (Listening.swift)
        AudioInterruptions.shared.start()
        // Varje sekund: ladda nästa låt i tid och spara kön då och då
        _ = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 1), queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.tick() }
        }
        // Appen lämnas: spara kön direkt (systemet kan avsluta appen när som helst efter det)
        _ = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.saveQueue() }
        }
    }

    func play(_ tracks: [MTrack], at i: Int, model: AppModel, shuffle: Bool = false) {
        self.model = model
        SpokenPlayer.shared.stop()
        // Blanda: låten på i först (Blanda-knappen väljer en slumpad), resten i slumpad ordning; ordningen före sparas
        var g = SystemRandomNumberGenerator()
        unshuffled = shuffle ? tracks : nil
        shuffled = shuffle
        queue = shuffle ? MusicQueueEdit.shuffled(tracks, current: i, using: &g) : tracks
        owner = model.user?.id
        touched = true
        repeating = false
        radio = nil
        restoredPos = nil
        failures = 0
        error = nil
        localPlay = UUID().uuidString
        let start = shuffle ? 0 : i
        Task { await load(start) }
    }

    /// Spårets adress (mediatoken per spår) med formaten enheten spelar själv. Nedladdad: filen, utan nät och utan token.
    private func trackURL(_ id: Int, model: AppModel) async throws -> URL {
        if let f = AudioDownloads.shared.localTrack(id) { return f }
        let p: PlayURL = try await model.get("/api/music/tracks/\(id)/play")
        guard let url = model.absolute(p.url + "&a=mp3,aac,flac,alac") else { throw APIError(message: L("Ogiltig serveradress")) }
        return url
    }

    private func load(_ i: Int, at start: Double = 0) async {
        guard let model = model, queue.indices.contains(i) else { return }
        loadGen += 1
        let gen = loadGen
        index = i
        restoredPos = nil
        dropPreload()
        let t = queue[i]
        let url: URL
        do { url = try await trackURL(t.id, model: model) } catch {
            guard gen == loadGen, !isCancellation(error) else { return }
            // Servern svarar inte: nästa nedladdade låt i kön spelas i stället (en blandad kö går vidare med det som
            // finns på enheten), finns ingen stannar musiken med en förklaring
            if (error as? APIError)?.status ?? 0 == 0 {
                if let n = MusicLocal.nextIndex(queue.map(\.id), from: i, repeating: repeating, isLocal: { AudioDownloads.shared.localTrack($0) != nil }), n != i {
                    self.error = L("Ingen kontakt med servern – spelar nästa nedladdade låt.")
                    Task { await load(n) }
                } else {
                    halt(L("Ingen kontakt med servern – bara nedladdade låtar spelas utan nät."), clear: true)
                }
                return
            }
            failed(at: i)
            return
        }
        guard gen == loadGen else { return }
        // Nedladdad låt: skärmtiden räknas i appen (som böckerna), så den frågas först
        if url.isFileURL, !(await localAllowed(gen)) { return }
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        AudioFocus.willPlay(.music)
        let item = AVPlayerItem(url: url)
        player.removeAllItems()
        player.insert(item, after: nil)
        attach(item, index: i)
        // Med completionHandler: i en async-funktion väljer Swift annars seek(to:) som är async
        if start > 0 { player.seek(to: CMTime(seconds: start, preferredTimescale: 600), completionHandler: { _ in }) }
        player.play()
        playing = true
        updateNowPlaying()
        saveQueue()
        played(t.id)
    }

    /// Lyssningen räknas (historik, ListenBrainz/Last.fm) när en låt startar, som webben. En nedladdad låt utan svar från
    /// servern: lyssningen sparas med starttiden och lämnas in med POST /api/music/plays när servern svarar.
    private func played(_ id: Int) {
        guard let model else { return }
        let at = Date()
        Task {
            do {
                try await model.post("/api/music/tracks/\(id)/played")
                PendingListens.shared.flush(model)
            } catch {
                guard (error as? APIError)?.status ?? 0 == 0, !isCancellation(error), AudioDownloads.shared.localTrack(id) != nil else { return }
                PendingListens.shared.add(model, id: id, at: at)
            }
        }
    }

    /// Får en nedladdad låt spela nu? Skärmtiden enligt senaste status och tiden som räknats i appen (gäller bara när
    /// profilens regel gäller ljud); säger den nej frågas servern (en vuxen kan ha gett mer tid). Nej: musiken stannar
    /// med samma besked som servern ger.
    private func localAllowed(_ gen: Int, clear: Bool = true) async -> Bool {
        guard let model else { return true }
        var g = OfflineScreen.gateNow(model, audio: true)
        if !g.allowed, await OfflineScreen.refresh(model) { g = OfflineScreen.gateNow(model, audio: true) }
        guard gen == loadGen else { return false }
        if !g.allowed { halt(OfflineScreen.message(g), clear: clear) }
        return g.allowed
    }

    /// Musiken stannar med ett besked i minispelaren. clear = det som låg i spelaren tas bort, så att Spela laddar låten
    /// på index igen (annars fortsätter Spela där den var)
    private func halt(_ message: String, clear: Bool) {
        dropPreload()
        player.pause()
        if clear { player.removeAllItems(); currentItem = nil; currentLocal = false }
        playing = false
        error = message
        updateNowPlaying()
    }

    /// Räknar tiden som en nedladdad låt spelat (var 15:e sekund, och det som är kvar vid paus och stopp) som ljud i
    /// skärmtiden: OfflineScreen.played sparar den för inlämning (POST /api/screentime/offline) och ger svaret om
    /// musiken får fortsätta. Slut på tiden: pausar med skärmtidens besked.
    private func countLocal(flush: Bool = false) {
        guard let model, let s = localClock.step(on: playing && currentLocal, now: Date().timeIntervalSince1970, flush: flush) else { return }
        let g = OfflineScreen.played(model, seconds: s, play: localPlay, audio: true)
        PendingScreenTime.shared.flush(model)
        if !g.allowed, playing, currentLocal { halt(OfflineScreen.message(g), clear: false) }
    }

    /// Låten som spelas: slutet, fel och spårets ljudnivå följer den
    private func attach(_ item: AVPlayerItem, index i: Int) {
        let nc = NotificationCenter.default
        if let e = endObserver { nc.removeObserver(e) }
        if let f = failObserver { nc.removeObserver(f) }
        let id = ObjectIdentifier(item)
        currentItem = id
        currentLocal = (item.asset as? AVURLAsset)?.url.isFileURL ?? false
        endObserver = nc.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.trackEnded() }
        }
        // Strömmen bröts mitt i låten
        failObserver = nc.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.itemFailed(id, index: i) }
        }
        statusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] it, _ in
            let st = it.status
            Task { @MainActor [weak self] in
                if st == .failed { self?.itemFailed(id, index: i) } else if st == .readyToPlay { self?.failures = 0 }
            }
        }
        gainVolume = ListenSettings.shared.volume(gain: queue.indices.contains(i) ? queue[i].gain : nil)
        player.volume = gainVolume * fade
    }

    /// AVPlayer kunde inte spela låten (fel format, strömmen bröts, ingen server)
    private func itemFailed(_ id: ObjectIdentifier, index i: Int) {
        guard currentItem == id else { return }
        currentItem = nil
        failed(at: i)
    }

    /// En låt gick inte att spela: säg det och prova nästa, eller stanna efter några fel i rad (MusicFailure)
    private func failed(at i: Int) {
        guard i == index else { return }
        failures += 1
        dropPreload()
        // Det som låg i spelaren (förra låten eller den trasiga) slutar, så att Spela laddar just den här låten
        player.removeAllItems()
        currentItem = nil
        switch MusicFailure.step(failedAt: i, inRow: failures, count: queue.count, repeating: repeating) {
        case .tryNext(let n):
            error = L("Låten gick inte att spela – provar nästa.")
            Task { await load(n) }
        case .stop:
            failures = 0
            player.pause()
            playing = false
            error = L("Musiken stannade: låtarna gick inte att spela. Kontrollera nätet och tryck på Spela igen.")
            updateNowPlaying()
        }
    }

    /// Laddar nästa låt i AVQueuePlayer när låten snart är slut (MusicNext). Inte med sovtimern "när låten tar slut".
    private func preloadIfDue() {
        guard let model, SleepTimer.shared.mode != .endOfItem, repeatMode != .one, let cur = player.currentItem,
              let n = MusicNext.after(index, count: queue.count, repeating: repeating) else { return }
        let t = queue[n]
        if let p = pre, p.index == n, p.id == t.id { return }
        guard preloading != t.id, preloadFailed != t.id, MusicNext.shouldPreload(remaining: remainingInTrack()) else { return }
        preloading = t.id
        let gen = loadGen
        Task {
            defer { if self.preloading == t.id { self.preloading = nil } }
            guard let url = try? await self.trackURL(t.id, model: model) else {
                if gen == self.loadGen { self.preloadFailed = t.id }
                return
            }
            guard gen == self.loadGen, self.queue.indices.contains(n), self.queue[n].id == t.id, self.player.currentItem === cur else { return }
            self.dropPreload()
            let item = AVPlayerItem(url: url)
            guard self.player.canInsert(item, after: cur) else { return }
            self.player.insert(item, after: cur)
            self.pre = (n, t.id, item)
            let id = ObjectIdentifier(item)
            // Nästa låt går inte att spela: ta bort den, så provas den på vanligt sätt när låten slutar (med felet)
            self.preStatus = item.observe(\.status, options: [.new]) { [weak self] it, _ in
                guard it.status == .failed else { return }
                Task { @MainActor [weak self] in
                    guard let self, let p = self.pre, ObjectIdentifier(p.item) == id, self.currentItem != id else { return }
                    self.dropPreload()
                    self.preloadFailed = t.id
                }
            }
        }
    }

    /// Tar bort nästa låt ur AVQueuePlayer (kön ändrades eller en annan låt laddas)
    private func dropPreload() {
        if let p = pre, player.currentItem !== p.item { player.remove(p.item) }
        pre = nil
        preStatus = nil
        preloadFailed = nil
    }

    /// Nästa låt låg redan i AVQueuePlayer och har tagit över: den blir låten som spelas
    private func take(_ p: (index: Int, id: Int, item: AVPlayerItem), play: Bool) {
        pre = nil
        preStatus = nil
        index = p.index
        attach(p.item, index: p.index)
        if !play { player.pause(); playing = false }
        updateNowPlaying()
        touched = true
        saveQueue()
        if play { played(p.id) }
    }

    private func tick() {
        guard playing, current != nil else { return }
        // Meddelandet om en låt som hoppades över försvinner när nästa har spelat en stund
        if error != nil, failures == 0, player.currentTime().seconds > 5 { error = nil }
        countLocal()
        preloadIfDue()
        if touched, MusicQueueSync.due(last: lastSave, now: Date().timeIntervalSince1970) { saveQueue() }
    }

    /// Pausar utan att ta över låsskärmen (när video eller tal startar)
    func yieldFocus() {
        guard playing else { return }
        player.pause()
        playing = false
        saveQueue()
    }

    func toggle() { playing ? pause() : resume() }
    func pause() { player.pause(); playing = false; updateNowPlaying(); saveQueue() }
    /// Sovtimern: tona ner (0…1)
    func setFade(_ f: Float) { fade = f; player.volume = gainVolume * fade }
    /// Platsen i låten i sekunder (låttexten läser den flera gånger i sekunden)
    var position: Double {
        if player.currentItem == nil { return restoredPos ?? 0 }
        let s = player.currentTime().seconds
        return s.isFinite ? max(0, s) : 0
    }
    /// Spolar i låten (en rad i låttexten). Hämtad kö som inte laddats än: Spela börjar där.
    func seek(to s: Double) {
        guard current != nil else { return }
        touched = true
        guard player.currentItem != nil else { restoredPos = max(0, s); return }
        player.seek(to: CMTime(seconds: max(0, s), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            Task { @MainActor [weak self] in self?.updateNowPlaying() }
        }
    }
    /// Sekunder kvar av låten (för sovtimern "när låten tar slut" och förladdningen)
    func remainingInTrack() -> Double? {
        guard let t = current else { return nil }
        let d = player.currentItem?.duration.seconds ?? .nan
        let total = d.isFinite && d > 0 ? d : (t.duration ?? 0)
        let now = player.currentTime().seconds
        guard total > 0, now.isFinite else { return nil }
        return total - now
    }
    private func trackEnded() {
        let sleep = SleepTimer.shared.mode == .endOfItem
        if sleep { SleepTimer.shared.set(.off) }
        // Upprepa samma låt: den laddas om från början (AVQueuePlayer har redan släppt den)
        if repeatMode == .one, !sleep { Task { await load(index) }; return }
        // Nästa låt var förladdad: AVQueuePlayer går vidare själv, utan paus
        if let p = pre, player.items().contains(where: { $0 === p.item }) { take(p, play: !sleep); return }
        guard sleep else { advance(); return }
        // Sovtimern: pausa, och Spela fortsätter med nästa låt (den slutade låten finns inte kvar i AVQueuePlayer)
        if let n = MusicNext.after(index, count: queue.count, repeating: repeating) { index = n; restoredPos = nil }
        pause()
    }
    func resume() {
        guard current != nil else { return }
        touched = true
        error = nil
        // Hämtad kö (inget laddat än) eller en låt som inte gick att spela: ladda den, på sparad plats
        if player.currentItem == nil || player.currentItem?.status == .failed {
            let at = restoredPos ?? 0
            Task { await load(index, at: at) }
            return
        }
        // Nedladdad låt: skärmtiden först (som när den laddas)
        if currentLocal {
            let gen = loadGen
            Task {
                guard await localAllowed(gen, clear: false), gen == loadGen, player.currentItem != nil else { return }
                AudioFocus.willPlay(.music)
                player.play(); playing = true; updateNowPlaying()
            }
            return
        }
        AudioFocus.willPlay(.music)
        player.play(); playing = true; updateNowPlaying()
    }
    func next() {
        touched = true
        error = nil
        failures = 0
        advance()
    }
    /// Nästa låt i kön: den förladdade direkt, annars laddas den nu. Kön slut: paus.
    private func advance() {
        guard let n = MusicNext.after(index, count: queue.count, repeating: repeating) else { pause(); return }
        if let p = pre, p.index == n, player.items().contains(where: { $0 === p.item }) {
            player.advanceToNextItem()
            player.play()
            playing = true
            take(p, play: true)
            return
        }
        Task { await load(n) }
    }
    func previous() {
        touched = true
        error = nil
        failures = 0
        if player.currentTime().seconds > 3 { player.seek(to: .zero) }
        else if index > 0 { Task { await load(index - 1) } }
    }
    // MARK: Nu spelas: blanda, upprepa och kön

    /// Låtens längd: spelarens om den är känd, annars serverns
    var duration: Double {
        let d = player.currentItem?.duration.seconds ?? .nan
        if d.isFinite && d > 0 { return d }
        return current?.duration ?? 0
    }

    /// Låtarna efter den som spelas (listan Nästa i kön)
    var upcoming: ArraySlice<MTrack> { queue.indices.contains(index) ? queue[(index + 1)...] : [] }

    /// Upprepa: av → hela kön → samma låt → av. Hela kön sparas på servern (som webben).
    func cycleRepeat() {
        repeatMode = repeatMode.next
        touched = true
        dropPreload()
        saveQueue()
    }

    /// Blanda: låten som spelas först och resten i slumpad ordning; av igen ger den ursprungliga ordningen tillbaka
    func toggleShuffle() {
        guard let cur = current else { return }
        if shuffled, let orig = unshuffled {
            let r = MusicQueueEdit.unshuffled(original: orig, currentId: cur.id) { $0.id }
            queue = r.queue
            index = r.index
            unshuffled = nil
            shuffled = false
        } else {
            var g = SystemRandomNumberGenerator()
            unshuffled = queue
            queue = MusicQueueEdit.shuffled(queue, current: index, using: &g)
            index = 0
            shuffled = true
        }
        queueChanged()
    }

    /// Flyttar rader i listan Nästa (rad 0 = låten efter den som spelas). Kön blir då din egen ordning (blandningen
    /// slutar gälla, som i Apple Musik).
    func moveUpcoming(from rows: IndexSet, to row: Int) {
        let from = MusicQueueEdit.upcoming(Array(rows), current: index)
        let to = MusicQueueEdit.upcoming([row], current: index)[0]
        let r = MusicQueueEdit.move(queue, current: index, from: from, to: to)
        queue = r.queue
        index = r.current
        endShuffleOrder()
        queueChanged()
    }

    /// Tar bort rader ur listan Nästa
    func removeUpcoming(at rows: IndexSet) {
        let r = MusicQueueEdit.remove(queue, current: index, at: MusicQueueEdit.upcoming(Array(rows), current: index))
        queue = r.queue
        index = r.current
        endShuffleOrder()
        queueChanged()
    }

    /// Spela härnäst: låtarna läggs direkt efter den som spelas. Inget spelas: de börjar spela.
    func playNext(_ tracks: [MTrack], model: AppModel) {
        guard !tracks.isEmpty else { return }
        guard current != nil else { play(tracks, at: 0, model: model); return }
        queue = MusicQueueEdit.playNext(queue, current: index, items: tracks)
        if let orig = unshuffled, let cur = current, let at = orig.firstIndex(where: { $0.id == cur.id }) {
            unshuffled = MusicQueueEdit.playNext(orig, current: at, items: tracks)
        }
        queueChanged()
    }

    /// Lägg sist i kön. Inget spelas: de börjar spela.
    func addToQueue(_ tracks: [MTrack], model: AppModel) {
        guard !tracks.isEmpty else { return }
        guard current != nil else { play(tracks, at: 0, model: model); return }
        queue += tracks
        unshuffled? += tracks
        queueChanged()
    }

    /// En rad i kön trycks: den låten spelas
    func jump(to i: Int) {
        guard queue.indices.contains(i), i != index else { return }
        touched = true
        error = nil
        failures = 0
        Task { await load(i) }
    }

    /// Ordningen i kön är ändrad för hand: blandningen glöms (Blanda av ger inte tillbaka en gammal ordning)
    private func endShuffleOrder() {
        unshuffled = nil
        shuffled = false
    }

    /// Kön har ändrats runt låten som spelas: nästa låt laddas om, låtens fel och slut följer den nya platsen, och kön sparas
    private func queueChanged() {
        touched = true
        dropPreload()
        if let item = player.currentItem, currentItem == ObjectIdentifier(item) { attach(item, index: index) }
        updateNowPlaying()
        saveQueue()
    }

    /// Krysset: spelaren stängs och kön tas bort på servern (som webben och Expo-appen när spelaren stängs med ✕)
    func stop() {
        let o = owner, m = model
        stopLocal()
        if let o, let m, m.user?.id == o { send { _ = try? await m.delete("/api/me/queue") } }
    }
    /// Stoppar och tömmer utan att röra serverns kö (profilbyte, utloggning, 409)
    private func stopLocal() {
        loadGen += 1
        dropPreload()
        player.pause()
        player.removeAllItems()
        currentItem = nil
        queue = []
        playing = false
        currentLocal = false
        error = nil
        unshuffled = nil
        shuffled = false
        repeatMode = .off
        owner = nil
        touched = false
        restoredPos = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    // MARK: Kön på servern (/api/me/queue)

    private func send(_ op: @escaping @MainActor () async -> Void) {
        let prev = sending
        sending = Task { @MainActor in await prev?.value; await op() }
    }

    /// Sparar kön, om den använts här och profilen är densamma som när den startade (uid skickas med)
    private func saveQueue() {
        guard let model, let o = owner, touched, model.user?.id == o else { return }
        let now = player.currentTime().seconds
        let pos = restoredPos ?? (now.isFinite ? now : 0)
        guard let body = MusicQueueSync.body(ids: queue.map(\.id), idx: index, pos: pos, uid: o, repeating: repeating, radio: radio) else { return }
        lastSave = Date().timeIntervalSince1970
        send { [weak self] in
            do { try await model.put("/api/me/queue", body) }
            catch let e as APIError where e.status == 409 {
                // En annan profil är inloggad nu: kön hör inte till den – stäng spelaren utan att röra serverns kö
                if let self, self.owner == o { self.stopLocal() }
            } catch {}
        }
    }

    /// Vid start, inloggning och profilbyte: den sparade kön (från webben, Expo-appen eller förra gången) visas pausad
    /// på platsen – inget laddas förrän Spela. Musik från en annan profil (eller efter utloggning) stoppas först.
    func restore(model: AppModel) async {
        let uid = model.user?.id
        if let o = owner, o != uid { stopLocal() }
        guard let uid, current == nil, SpokenPlayer.shared.track == nil else { return }
        guard let q: MQueue = try? await model.get("/api/me/queue") else { return }
        guard current == nil, SpokenPlayer.shared.track == nil, model.user?.id == uid, q.spoken == nil,
              let tracks = q.tracks, let i = MusicQueueSync.restoreIndex(q.idx, count: tracks.count) else { return }
        self.model = model
        queue = tracks
        index = i
        owner = uid
        touched = false
        repeating = q.repeat ?? false
        unshuffled = nil
        shuffled = false
        radio = q.radio
        restoredPos = MusicQueueSync.restorePos(q.pos, duration: tracks[i].duration)
        playing = false
        error = nil
        failures = 0
    }

    /// Omslaget på låsskärmen: hämtas en gång per album (inte vid varje paus)
    private var artAlbum: Int?
    private var artwork: MPMediaItemArtwork?

    private func updateNowPlaying() {
        guard let t = current else { return }
        let now = player.currentTime().seconds
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: t.title,
            MPMediaItemPropertyArtist: t.artist ?? "",
            MPMediaItemPropertyAlbumTitle: t.album ?? "",
            MPNowPlayingInfoPropertyElapsedPlaybackTime: now.isFinite ? now : (restoredPos ?? 0),
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackQueueIndex: index,
            MPNowPlayingInfoPropertyPlaybackQueueCount: queue.count
        ]
        let d = duration
        if d > 0 { info[MPMediaItemPropertyPlaybackDuration] = d }
        if artAlbum == t.albumId, let art = artwork { info[MPMediaItemPropertyArtwork] = art }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        guard artAlbum != t.albumId else { return }
        artAlbum = t.albumId
        artwork = nil
        // Omslag laddas i bakgrunden (ett nedladdat album: bilden som sparades med det, även utan nät)
        if let a = t.albumId, t.cover, let model = model,
           let url = AudioDownloads.shared.albumArt(a) ?? model.imageToken.flatMap({ model.url("/api/music/cover/\(a)", [URLQueryItem(name: "t", value: $0)]) }) {
            Task { [weak self] in
                guard let img = await ArtCache.shared.image(url) else { return }
                let art = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                guard let self, self.current?.albumId == a else { return }
                self.artwork = art
                var cur = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                cur[MPMediaItemPropertyArtwork] = art
                MPNowPlayingInfoCenter.default().nowPlayingInfo = cur
            }
        }
    }
}

// MARK: - Vyer

// MARK: - Bilder (omslag med cache)

/// Omslag och bilder i minnet: varje bild hämtas en gång, förminskas för skärmen och visas direkt nästa gång (inga
/// grå rutor när man går tillbaka eller rullar). Nedladdade omslag läses från filen.
final class ArtCache: @unchecked Sendable {
    static let shared = ArtCache()
    private let cache = NSCache<NSURL, UIImage>()
    private let lock = NSLock()
    private var running: [URL: Task<UIImage?, Never>] = [:]

    private init() { cache.countLimit = 400 }

    func cached(_ url: URL?) -> UIImage? {
        guard let url else { return nil }
        return cache.object(forKey: url as NSURL) ?? (url.isFileURL ? nil : ImageStore.shared.cached(url))
    }

    /// Bilden (nil = finns inte eller gick inte att hämta)
    func image(_ url: URL, maxSide: CGFloat = 1400) async -> UIImage? {
        if let i = cached(url) { return i }
        let task: Task<UIImage?, Never> = lock.withLock {
            if let t = running[url] { return t }
            let t = Task.detached(priority: .userInitiated) { () -> UIImage? in
                // Serverns bilder går genom appens gemensamma cache (ImageStore i Design.swift: på disk, och samma
                // bild även när bildtoken byts); de nedladdade omslagen läses från filen
                let img: UIImage
                if url.isFileURL {
                    guard let data = try? Data(contentsOf: url), let i = UIImage(data: data) else { return nil }
                    img = i
                } else {
                    guard let i = await ImageStore.shared.image(url).0 else { return nil }
                    img = i
                }
                // Stora bilder förminskas (minnet), och alla avkodas här i stället för när de ritas
                let side = max(img.size.width, img.size.height)
                if side > maxSide {
                    let k = maxSide / side
                    if let small = await img.byPreparingThumbnail(ofSize: CGSize(width: img.size.width * k, height: img.size.height * k)) { return small }
                }
                return await img.byPreparingForDisplay() ?? img
            }
            running[url] = t
            return t
        }
        let img = await task.value
        lock.withLock { running[url] = nil }
        if let img { cache.setObject(img, forKey: url as NSURL) }
        return img
    }
}

/// En bild ur ArtCache som fyller sin ram (beskärs), med en tonad ruta och en symbol medan den hämtas eller om den saknas
struct ArtImage: View {
    let url: URL?
    var symbol = "music.note"
    var onFail: ((URL?) -> Void)? = nil
    @State private var img: UIImage?

    init(url: URL?, symbol: String = "music.note", onFail: ((URL?) -> Void)? = nil) {
        self.url = url
        self.symbol = symbol
        self.onFail = onFail
        _img = State(initialValue: ArtCache.shared.cached(url))
    }

    var body: some View {
        ZStack {
            if let img {
                Image(uiImage: img).resizable().scaledToFill()
            } else {
                LinearGradient(colors: [Color(white: 0.24), Color(white: 0.12)], startPoint: .topLeading, endPoint: .bottomTrailing)
                Image(systemName: symbol).font(.title).foregroundStyle(.white.opacity(0.35))
            }
        }
        .task(id: url) {
            guard let url else { img = nil; return }
            if let c = ArtCache.shared.cached(url) { img = c; return }
            if let i = await ArtCache.shared.image(url) {
                withAnimation(.easeOut(duration: 0.2)) { img = i }
            } else if !Task.isCancelled {
                onFail?(url)
            }
        }
    }
}

/// Adressen till ett albumomslag: det nedladdade (syns utan nät) eller serverns i bredden w
@MainActor
func coverURL(_ model: AppModel, albumId: Int?, has: Bool, w: Int = 600) -> URL? {
    guard let a = albumId, has else { return nil }
    if let f = AudioDownloads.shared.albumArt(a) { return f }
    guard let t = model.imageToken else { return nil }
    return model.url("/api/music/cover/\(a)", [URLQueryItem(name: "t", value: t), URLQueryItem(name: "w", value: String(w))])
}

/// Albumomslag i en fyrkant som fyller bredden den får (rutnät, albumsidan, Nu spelas)
@MainActor
func coverArt(_ model: AppModel, albumId: Int?, has: Bool, w: Int = 600, corner: CGFloat = 8) -> some View {
    Color.clear
        .aspectRatio(1, contentMode: .fit)
        .overlay(ArtImage(url: coverURL(model, albumId: albumId, has: has, w: w)) { model.imageFailed($0) })
        .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
}

@MainActor
func coverView(_ model: AppModel, albumId: Int?, has: Bool, size: CGFloat) -> some View {
    // Omslaget gick inte att ladda: kanske bildtoken som inte gäller längre (AppModel.imageFailed)
    ArtImage(url: coverURL(model, albumId: albumId, has: has, w: size > 200 ? 600 : 300)) { model.imageFailed($0) }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size < 60 ? 6 : 8, style: .continuous))
}

struct MusicView: View {
    @EnvironmentObject var model: AppModel
    @State private var libs: [Library] = []
    @State private var home: MHome?
    @State private var albums: [MAlbum] = []
    @State private var artists: [MArtist] = []
    @State private var error: String?
    @State private var loaded = false
    @State private var query = ""

    var body: some View {
        ScrollView {
            // VStack (inte Lazy): sökresultatet har en navigationDestination, som inte får ligga i en lat behållare
            VStack(alignment: .leading, spacing: 30) {
                if let lib = libs.first, !query.trimmingCharacters(in: .whitespaces).isEmpty {
                    MusicSearchResults(lib: lib.id, query: query.trimmingCharacters(in: .whitespaces))
                } else {
                    content
                }
            }
            .padding(.vertical, 12)
        }
        .navigationTitle("Musik")
        .searchable(text: $query, prompt: Text("Artister, album och låtar"))
        .musicRoutes()
        .task { if !loaded { await load() } }
        .refreshable { await load() }
    }

    @ViewBuilder private var content: some View {
        if let e = error {
            ErrorState(message: e) { Task { await load() } }
        }
        if loaded && libs.isEmpty && error == nil {
            EmptyState(symbol: "music.note.house", title: L("Inget musikbibliotek ännu"), message: L("Lägg till ett under Administration i webben."))
        }
        if !loaded && error == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
        if let h = home, let lib = libs.first {
            if !h.recentlyPlayed.isEmpty { albumRow(L("Spelat nyligen"), h.recentlyPlayed, big: true) }
            if let s = h.smart, !s.isEmpty { smartRow(s, lib: lib.id) }
            if let p = h.playlists, !p.isEmpty { playlistRow(p) }
            if !h.recentAlbums.isEmpty { albumRow(L("Nytt"), h.recentAlbums, big: false) }
            if !artists.isEmpty { artistRow }
            if !h.favorites.isEmpty { favorites(h.favorites) }
        }
        if !albums.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                MusicHeader(L("Alla album"))
                LazyVGrid(columns: [GridItem(.adaptive(minimum: MusicMetrics.gridMin), spacing: 16, alignment: .top)], spacing: 22) {
                    ForEach(albums) { a in AlbumCard(album: a, width: nil) }
                }
                .padding(.horizontal, MusicMetrics.pad)
            }
        }
    }

    private func albumRow(_ title: String, _ list: [MAlbum], big: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            MusicHeader(title)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 16) {
                    ForEach(list) { a in AlbumCard(album: a, width: big ? MusicMetrics.card * 1.2 : MusicMetrics.card) }
                }
                .padding(.horizontal, MusicMetrics.pad)
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
    }

    /// Smarta listor som färgade rutor (tryck: listan öppnas; spela direkt med knappen i rutan)
    private func smartRow(_ list: [MSmart], lib: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            MusicHeader(L("Smarta listor"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 14) {
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, s in
                        NavigationLink(value: MusicRoute.smart(s, lib: lib)) {
                            ListTile(title: s.name, subtitle: trackSummary(s.count, nil), symbol: "sparkles", colors: Self.tileColors(i))
                        }
                        .cardButton()
                    }
                }
                .padding(.horizontal, MusicMetrics.pad)
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
    }

    private func playlistRow(_ list: [MPlaylist]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            MusicHeader(L("Spellistor"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 14) {
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, p in
                        NavigationLink(value: MusicRoute.playlist(p)) {
                            ListTile(title: p.name, subtitle: trackSummary(p.tracks ?? 0, p.duration), symbol: "music.note.list", colors: Self.tileColors(i + 3))
                        }
                        .cardButton()
                    }
                }
                .padding(.horizontal, MusicMetrics.pad)
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
    }

    private var artistRow: some View {
        VStack(alignment: .leading, spacing: 12) {
            MusicHeader(L("Artister"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 18) { ForEach(artists) { ArtistCard(artist: $0) } }
                    .padding(.horizontal, MusicMetrics.pad)
                    #if os(tvOS)
                    .padding(.vertical, 30)
                    #endif
            }
        }
    }

    private func favorites(_ list: [MTrack]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            MusicHeader(title: L("Favoriter")) {
                Button { MusicPlayer.shared.play(list, at: Int.random(in: 0..<list.count), model: model, shuffle: true) } label: {
                    Label("Blanda", systemImage: "shuffle").font(.subheadline.weight(.semibold)).lineLimit(1)
                }
                #if os(iOS)
                .buttonStyle(.borderless)
                #endif
            }
            ForEach(Array(list.prefix(6).enumerated()), id: \.element.id) { i, t in
                TrackRow(track: t, showCover: true) { MusicPlayer.shared.play(list, at: i, model: model) }
            }
        }
    }

    /// Färgerna för listrutorna (växlar så att rutorna bredvid varandra skiljer sig)
    static func tileColors(_ i: Int) -> [Color] {
        let sets: [[Color]] = [[accent, .pink], [.purple, .indigo], [.teal, .blue], [.orange, .red], [.green, .teal], [.indigo, .pink]]
        return sets[i % sets.count]
    }

    private func load() async {
        await ListenSettings.shared.refresh(model)
        do {
            await model.refreshImageToken()
            let l: [Library] = try await model.get("/api/libraries")
            libs = l.filter { $0.type == "music" }
            error = nil
            guard let m = libs.first else { loaded = true; return }
            async let h: MHome = model.get("/api/music/\(m.id)/home")
            async let a: [MAlbum] = model.get("/api/music/\(m.id)/albums", [URLQueryItem(name: "sort", value: "artist")])
            async let ar: [MArtist]? = try? model.get("/api/music/\(m.id)/artists")
            let (hh, aa) = try await (h, a)
            home = hh
            albums = aa
            artists = await ar ?? []
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
        loaded = true
    }
}

/// En färgad ruta för en smart lista eller spellista
struct ListTile: View {
    let title: String
    let subtitle: String
    let symbol: String
    let colors: [Color]
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: symbol).font(.title2.weight(.semibold))
            Spacer(minLength: 8)
            Text(title).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
            Text(subtitle).font(.caption).opacity(0.85).lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(14)
        .frame(width: MusicMetrics.card * 1.25, height: MusicMetrics.card * 0.95, alignment: .leading)
        .background(LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

struct AlbumView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var hsize
    #endif
    let album: MAlbum
    @State private var detail: MAlbumDetail?
    @State private var failed = false
    @State private var route: MusicRoute?

    private var wide: Bool {
        #if os(iOS)
        return hsize == .regular
        #else
        return true
        #endif
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                header.padding(.bottom, 18)
                if let d = detail { trackList(d) }
                else if failed {
                    ErrorState(message: L("Kunde inte hämta albumet. Kontrollera nätet och försök igen.")) { Task { await load() } }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 20)
                }
            }
            .padding(.bottom, 30)
        }
        .navigationTitle(album.title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .primaryAction) { downloadItem } }
        #endif
        .navigationDestination(isPresented: Binding(get: { route != nil }, set: { if !$0 { route = nil } })) {
            if let r = route { MusicRouteView(route: r) }
        }
        .task { await load() }
    }

    /// Ladda ner albumet (OfflineAudio.swift): spelas sedan från filerna, även utan nät
    @ViewBuilder private var downloadItem: some View {
        #if os(iOS)
        if model.user?.canDownload != false { AudioDownloadButton(kind: AudioKind.album, id: album.id, episode: nil) }
        #endif
    }

    @ViewBuilder private var header: some View {
        if wide {
            HStack(alignment: .bottom, spacing: 28) {
                coverArt(model, albumId: album.id, has: album.cover, w: 900, corner: 12)
                    .frame(width: coverSide)
                    .shadow(color: .black.opacity(0.35), radius: 16, y: 8)
                VStack(alignment: .leading, spacing: 10) {
                    info(alignment: .leading)
                    PlayShuffleButtons(play: { play(shuffle: false) }, shuffle: { play(shuffle: true) })
                        .frame(maxWidth: 420)
                        .disabled(detail?.trackList.isEmpty != false)
                }
            }
            .padding(.horizontal, MusicMetrics.pad)
            .padding(.top, 16)
        } else {
            VStack(spacing: 14) {
                coverArt(model, albumId: album.id, has: album.cover, w: 900, corner: 12)
                    .frame(maxWidth: coverSide)
                    .padding(.horizontal, 28)
                    .shadow(color: .black.opacity(0.35), radius: 16, y: 8)
                info(alignment: .center)
                PlayShuffleButtons(play: { play(shuffle: false) }, shuffle: { play(shuffle: true) })
                    .disabled(detail?.trackList.isEmpty != false)
                    .padding(.top, 4)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, MusicMetrics.pad)
            .padding(.top, 8)
        }
    }

    private var coverSide: CGFloat {
        #if os(tvOS)
        return 420
        #else
        return wide ? 300 : 320
        #endif
    }

    private func info(alignment: HorizontalAlignment) -> some View {
        let text: TextAlignment = alignment == .center ? .center : .leading
        return VStack(alignment: alignment, spacing: 4) {
            Text(album.title).font(.title2.bold()).multilineTextAlignment(text).lineLimit(3)
            if let artist = detail?.artist ?? album.artist, !artist.isEmpty {
                if let id = detail?.artistId ?? album.artistId {
                    Button { route = .artist(id: id, name: artist) } label: {
                        Text(artist).font(.title3).foregroundStyle(accent).multilineTextAlignment(text).lineLimit(2)
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(artist).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(text)
                }
            }
            Text(meta).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(text).padding(.top, 2)
        }
    }

    /// "Album · Rock · 2006"
    private var meta: String {
        [Self.kind(detail?.type), detail?.genre, (detail?.year ?? album.year).map(String.init)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    static func kind(_ t: String?) -> String? {
        switch t {
        case "album": return L("Album")
        case "single": return L("Singel")
        case "ep": return L("EP")
        case "compilation": return L("Samling")
        case "live": return L("Livealbum")
        case "soundtrack": return L("Soundtrack")
        default: return nil
        }
    }

    @ViewBuilder private func trackList(_ d: MAlbumDetail) -> some View {
        let discs = Set(d.trackList.compactMap(\.disc))
        let byDisc = discs.count > 1
        ForEach(Array(d.trackList.enumerated()), id: \.element.id) { i, t in
            if byDisc, t.disc != (i > 0 ? d.trackList[i - 1].disc : nil) {
                Text(String(format: L("Skiva %d"), t.disc ?? 1)).font(.headline).foregroundStyle(.secondary)
                    .padding(.horizontal, MusicMetrics.pad).padding(.top, i == 0 ? 0 : 18).padding(.bottom, 4)
            }
            TrackRow(track: t, number: t.track ?? i + 1, showArtist: t.artist != nil && t.artist != d.artist) {
                mp.play(d.trackList, at: i, model: model)
            }
            if i < d.trackList.count - 1 { Divider().padding(.leading, MusicMetrics.pad + 38) }
        }
        Text(trackSummary(d.trackList.count, d.duration ?? d.trackList.compactMap(\.duration).reduce(0, +)))
            .font(.footnote).foregroundStyle(.secondary)
            .padding(.horizontal, MusicMetrics.pad).padding(.top, 16)
    }

    private func play(shuffle: Bool) {
        guard let d = detail, !d.trackList.isEmpty else { return }
        mp.play(d.trackList, at: shuffle ? Int.random(in: 0..<d.trackList.count) : 0, model: model, shuffle: shuffle)
    }

    private func load() async {
        failed = false
        do { detail = try await model.get("/api/music/albums/\(album.id)") }
        catch { if !isCancellation(error) && detail == nil { failed = true } }
    }
}

/// Minispelare ovanför flikarna när musik spelas: omslag, låt, Spela/Paus och Nästa, och en tunn linje för hur långt
/// låten kommit. Tryck (eller dra uppåt): Nu spelas i helskärm. Pausad: kryss som stänger. Håll inne: Stäng spelaren.
struct MiniPlayer: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @State private var full = false
    // Apple TV: knappar i tv-storlek (iPhone-måtten 44 punkter tryckte ihop ikonerna ovanpå varandra)
    #if os(tvOS)
    private let side: CGFloat = 76, coverSide: CGFloat = 64, rowSpacing: CGFloat = 18
    #else
    private let side: CGFloat = 44, coverSide: CGFloat = 44, rowSpacing: CGFloat = 10
    #endif
    var body: some View {
        if let t = mp.current {
            HStack(spacing: rowSpacing) {
                Button { full = true } label: {
                    HStack(spacing: 12) {
                        coverView(model, albumId: t.albumId, has: t.cover, size: coverSide)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(t.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            // En låt som inte gick att spela: felet i stället för artisten (MusicPlayer.failed)
                            if let e = mp.error { Text(e).font(.caption).foregroundStyle(.orange).lineLimit(2) }
                            else { Text(t.artist ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .accessibilityLabel(Text(t.title))
                .accessibilityHint(Text("Öppnar Nu spelas"))
                .accessibilityIdentifier("minispelare")
                Button { mp.toggle() } label: {
                    Image(systemName: mp.playing ? "pause.fill" : "play.fill").font(.title2).frame(width: side, height: side)
                }
                .accessibilityLabel(Text(mp.playing ? L("Pausa") : L("Spela")))
                Button { mp.next() } label: { Image(systemName: "forward.fill").font(.title3).frame(width: side, height: side) }
                    .accessibilityLabel(Text("Nästa"))
                #if os(tvOS)
                Button { mp.toggleShuffle() } label: {
                    Image(systemName: "shuffle").font(.title3).foregroundStyle(mp.shuffled ? accent : .primary).frame(width: side, height: side)
                }
                .accessibilityLabel(Text("Blanda"))
                .accessibilityAddTraits(mp.shuffled ? .isSelected : [])
                Button { mp.stop() } label: { Image(systemName: "xmark").font(.title3).frame(width: side, height: side) }
                    .accessibilityLabel(Text("Stäng spelaren"))
                #else
                // Pausad: ett kryss stänger minispelaren (håll inne fungerar också)
                if !mp.playing {
                    Button { mp.stop() } label: { Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 36, height: 44) }
                        .accessibilityLabel(Text("Stäng spelaren"))
                        .accessibilityIdentifier("minispelare-stang")
                }
                #endif
            }
            #if os(tvOS)
            // Tydlig rund markering på knappen fjärrkontrollen står på; egen fokusdel så att ett svep nedåt från
            // listan ovanför hamnar i minispelaren
            .buttonStyle(TVRoundButtonStyle())
            .padding(.horizontal, 20).padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(alignment: .bottom) { MusicProgressLine().padding(.horizontal, 24) }
            .frame(maxWidth: 1200)
            .focusSection()
            #else
            .buttonStyle(.plain)
            .padding(.leading, 8).padding(.trailing, 6).padding(.vertical, 6)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(alignment: .bottom) { MusicProgressLine().padding(.horizontal, 14) }
            #endif
            .shadow(color: .black.opacity(0.18), radius: 10, y: 3)
            .padding(.horizontal, 10)
            #if os(iOS)
            .gesture(DragGesture(minimumDistance: 20).onEnded { if $0.translation.height < -30 { full = true } })
            #endif
            .contextMenu {
                Button(role: .destructive) { mp.stop() } label: { Label("Stäng spelaren", systemImage: "xmark") }
            }
            .fullScreenCover(isPresented: $full) { NowPlayingView().environmentObject(model).environment(\.noMiniPlayer, true) }
        }
    }
}

/// Tunn linje för hur långt låten kommit (minispelaren)
struct MusicProgressLine: View {
    @ObservedObject private var mp = MusicPlayer.shared
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            GeometryReader { g in
                Capsule().fill(accent)
                    .frame(width: g.size.width * NowPlayingCore.fraction(mp.position, duration: mp.duration), height: 2)
            }
            .frame(height: 2)
        }
        .accessibilityHidden(true)
    }
}

/// Plats för minispelarna längst ned, så att de inte täcker innehållet (läggs på varje fliks NavigationStack)
struct MiniPlayerInset: ViewModifier {
    @ObservedObject private var mp = MusicPlayer.shared
    @ObservedObject private var sp = SpokenPlayer.shared
    @Environment(\.noMiniPlayer) private var noMiniPlayer
    func body(content: Content) -> some View {
        #if os(iOS)
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            // I blad (kön och sidorna från Nu spelas) syns inga minispelare: ingen tom yta längst ned
            let n = noMiniPlayer ? 0 : (mp.current != nil ? 1 : 0) + (sp.track != nil ? 1 : 0)
            Color.clear.frame(height: n == 0 ? 0 : CGFloat(n) * 62 + 6).allowsHitTesting(false)
        }
        #else
        // Apple TV: listorna slutar ovanför minispelarna i stället för att glida in under dem
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            let n = noMiniPlayer ? 0 : (mp.current != nil ? 1 : 0) + (sp.track != nil ? 1 : 0)
            Color.clear.frame(height: n == 0 ? 0 : CGFloat(n) * 112 + 20).allowsHitTesting(false)
        }
        #endif
    }
}

extension View {
    func miniPlayerInset() -> some View { modifier(MiniPlayerInset()) }
}

private struct NoMiniPlayerKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    /// Vyn ligger i ett blad ovanpå minispelarna (MiniPlayerInset lämnar då ingen plats)
    var noMiniPlayer: Bool {
        get { self[NoMiniPlayerKey.self] }
        set { self[NoMiniPlayerKey.self] = newValue }
    }
}

#if os(iOS)
/// AirPlay: systemets knapp för att välja högtalare och Apple TV
struct MusicAirPlayButton: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = .white
        v.activeTintColor = UIColor(accent)
        v.prioritizesVideoDevices = false
        return v
    }
    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}
#endif

/// Medelfärgen i en bild (r, g, b i 0…1), för bakgrunden i Nu spelas
func averageColor(_ img: UIImage) -> (Double, Double, Double)? {
    guard let ci = img.cgImage.map({ CIImage(cgImage: $0) }) ?? CIImage(image: img),
          let f = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ci, kCIInputExtentKey: CIVector(cgRect: ci.extent)]),
          let out = f.outputImage else { return nil }
    var px = [UInt8](repeating: 0, count: 4)
    CIContext(options: [.workingColorSpace: NSNull()]).render(out, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: nil)
    return (Double(px[0]) / 255, Double(px[1]) / 255, Double(px[2]) / 255)
}

/// Bakgrundsfärgen ur ett omslag (NowPlayingCore.tint), nil = ingen bild
func tintColor(_ url: URL?) async -> Color? {
    guard let url, let img = await ArtCache.shared.image(url) else { return nil }
    let avg = await Task.detached(priority: .utility) { averageColor(img) }.value
    guard let (r, g, b) = avg else { return nil }
    let t = NowPlayingCore.tint(r: r, g: g, b: b)
    return Color(red: t.r, green: t.g, blue: t.b)
}

/// Nu spelas i helskärm: stort omslag, bakgrund i omslagets färg, spolning, blanda och upprepa, kön, låttexten, AirPlay
/// och sovtimern. Liggande: omslaget till vänster och knapparna till höger.
struct NowPlayingView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @Environment(\.dismiss) private var dismiss
    @State private var tint = Color(white: 0.22)
    @State private var lyrics = false
    @State private var queueOpen = false
    @State private var sheet: MusicRoute?
    @State private var scrub: Double?
    @State private var favs: [Int: Bool] = [:]

    var body: some View {
        ZStack {
            LinearGradient(colors: [tint, tint.opacity(0.55), .black], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .animation(.easeInOut(duration: 0.6), value: tint)
            if let t = mp.current {
                GeometryReader { g in
                    if g.size.width > g.size.height * 1.1 {
                        HStack(spacing: 36) {
                            cover(t).frame(width: min(g.size.height - 40, g.size.width * 0.42))
                            VStack(spacing: 18) { topBar; Spacer(minLength: 0); details(t) }
                        }
                        .padding(.horizontal, 28).padding(.vertical, 12)
                    } else {
                        VStack(spacing: 0) {
                            topBar
                            Spacer(minLength: 12)
                            cover(t).frame(width: min(g.size.width - 48, g.size.height * 0.46))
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
        // Apple TV: ingen skärmsläckare medan musiken spelar och omslaget visas (KeepAwake.swift)
        .keepAwake(while: mp.playing)
        .task(id: mp.current?.albumId) {
            guard let t = mp.current else { return }
            if let c = await tintColor(coverURL(model, albumId: t.albumId, has: t.cover, w: 600)) { tint = c }
            else { tint = Color(white: 0.22) }
        }
        .sheet(isPresented: $lyrics) { LyricsView().environmentObject(model) }
        .sheet(isPresented: $queueOpen) { QueueView().environmentObject(model).environment(\.noMiniPlayer, true) }
        .sheet(item: $sheet) { r in
            NavigationStack {
                MusicRouteView(route: r)
                    .musicRoutes()
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { sheet = nil } } }
            }
            .environmentObject(model)
            .environment(\.noMiniPlayer, true)
        }
    }

    private var topBar: some View {
        HStack {
            Button { dismiss() } label: {
                Image(systemName: "chevron.down").font(.title3.weight(.semibold)).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("Stäng"))
            .accessibilityIdentifier("nu-spelas-stang")
            Spacer()
            if let a = mp.current?.album, !a.isEmpty {
                Text(a).font(.footnote.weight(.semibold)).lineLimit(1).opacity(0.8)
            }
            Spacer()
            moreMenu
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var moreMenu: some View {
        #if os(iOS)
        Menu {
            if let t = mp.current {
                Button { toggleFavorite(t) } label: {
                    Label(isFavorite(t) ? L("Ta bort från favoriter") : L("Lägg till i favoriter"), systemImage: isFavorite(t) ? "heart.slash" : "heart")
                }
                if let a = t.albumId {
                    Button { sheet = .album(MAlbum(id: a, title: t.album ?? "", year: nil, cover: t.cover, artist: t.artist, artistId: t.artistId, tracks: nil)) } label: {
                        Label("Visa albumet", systemImage: "square.stack")
                    }
                }
                if let ar = t.artistId {
                    Button { sheet = .artist(id: ar, name: t.artist ?? "") } label: { Label("Visa artisten", systemImage: "music.mic") }
                }
            }
            Button(role: .destructive) { mp.stop(); dismiss() } label: { Label("Stäng spelaren", systemImage: "xmark") }
        } label: {
            Image(systemName: "ellipsis").font(.title3.weight(.semibold)).frame(width: 44, height: 44)
        }
        .accessibilityLabel(Text("Fler val"))
        .accessibilityIdentifier("nu-spelas-meny")
        #else
        Button(role: .destructive) { mp.stop(); dismiss() } label: { Image(systemName: "xmark") }
            .accessibilityLabel(Text("Stäng spelaren"))
        #endif
    }

    private func cover(_ t: MTrack) -> some View {
        coverArt(model, albumId: t.albumId, has: t.cover, w: 1200, corner: 14)
            .shadow(color: .black.opacity(0.45), radius: 24, y: 12)
            .scaleEffect(mp.playing ? 1 : 0.86)
            .animation(.spring(response: 0.45, dampingFraction: 0.75), value: mp.playing)
            .accessibilityHidden(true)
    }

    private func details(_ t: MTrack) -> some View {
        VStack(spacing: 18) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(t.title).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.8)
                    if let e = mp.error { Text(e).font(.subheadline).foregroundStyle(.orange).lineLimit(2) }
                    else { Text(t.artist ?? "").font(.title3).opacity(0.7).lineLimit(1) }
                }
                Spacer(minLength: 8)
                Button { toggleFavorite(t) } label: {
                    Image(systemName: isFavorite(t) ? "heart.fill" : "heart").font(.title2)
                        .foregroundStyle(isFavorite(t) ? accent : .white.opacity(0.85)).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(isFavorite(t) ? L("Ta bort från favoriter") : L("Lägg till i favoriter")))
            }
            scrubber
            controls
            bottomRow
        }
        .frame(maxWidth: 560)
    }

    private var scrubber: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { _ in
            let d = mp.duration
            let pos = scrub ?? mp.position
            VStack(spacing: 4) {
                #if os(iOS)
                Slider(value: Binding(get: { min(pos, max(d, 1)) }, set: { scrub = $0 }), in: 0...max(d, 1), onEditingChanged: { editing in
                    if !editing, let s = scrub { mp.seek(to: NowPlayingCore.seekTarget(s, duration: d)); scrub = nil }
                })
                .tint(.white)
                .accessibilityLabel(Text("Spola"))
                #else
                ProgressView(value: NowPlayingCore.fraction(pos, duration: d)).tint(.white)
                #endif
                HStack {
                    Text(NowPlayingCore.elapsed(pos))
                    Spacer()
                    Text(NowPlayingCore.remaining(pos, duration: d))
                }
                .font(.caption.monospacedDigit()).opacity(0.7)
            }
        }
    }

    private var controls: some View {
        HStack {
            Button { mp.toggleShuffle() } label: {
                Image(systemName: "shuffle").font(.title3).foregroundStyle(mp.shuffled ? accent : .white.opacity(0.75)).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("Blanda"))
            .accessibilityAddTraits(mp.shuffled ? .isSelected : [])
            Spacer()
            Button { mp.previous() } label: { Image(systemName: "backward.fill").font(.system(size: 30)).frame(width: 60, height: 60) }
                .accessibilityLabel(Text("Föregående"))
            Spacer()
            Button { mp.toggle() } label: {
                Image(systemName: mp.playing ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 72)).frame(width: 84, height: 84)
            }
            .accessibilityLabel(Text(mp.playing ? L("Pausa") : L("Spela")))
            Spacer()
            Button { mp.next() } label: { Image(systemName: "forward.fill").font(.system(size: 30)).frame(width: 60, height: 60) }
                .accessibilityLabel(Text("Nästa"))
            Spacer()
            Button { mp.cycleRepeat() } label: {
                Image(systemName: mp.repeatMode == .one ? "repeat.1" : "repeat").font(.title3)
                    .foregroundStyle(mp.repeatMode == .off ? .white.opacity(0.75) : accent).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text(mp.repeatMode == .one ? L("Upprepa låten") : mp.repeatMode == .all ? L("Upprepa alla") : L("Upprepa av")))
        }
        .nowPlayingButtons()
    }

    private var bottomRow: some View {
        HStack {
            Button { lyrics = true } label: { Image(systemName: "quote.bubble").font(.title3).frame(width: 44, height: 44) }
                .accessibilityLabel(Text("Låttext"))
            Spacer()
            #if os(iOS)
            MusicAirPlayButton().frame(width: 44, height: 44).accessibilityLabel(Text("AirPlay"))
            Spacer()
            SleepMenu(endText: L("När låten tar slut")).font(.title3).frame(minWidth: 44, minHeight: 44)
            #else
            Button { SleepTimer.shared.cycle() } label: { SleepLabel() }
            #endif
            Spacer()
            Button { queueOpen = true } label: { Image(systemName: "list.bullet").font(.title3).frame(width: 44, height: 44) }
                .accessibilityLabel(Text("Kö"))
                .accessibilityIdentifier("nu-spelas-ko")
        }
        .nowPlayingButtons()
        .opacity(0.9)
    }

    private func isFavorite(_ t: MTrack) -> Bool { favs[t.id] ?? t.favorite ?? false }

    /// Favorit (POST /api/music/tracks/:tid/favorite): syns direkt och går tillbaka om servern inte svarar
    private func toggleFavorite(_ t: MTrack) {
        let on = !isFavorite(t)
        favs[t.id] = on
        Task {
            do { _ = try await model.post("/api/music/tracks/\(t.id)/favorite", ["on": on]) }
            catch { favs[t.id] = !on }
        }
    }
}

extension MusicRoute: Identifiable {
    var id: Self { self }
}

/// Kön: låten som spelas och de som kommer sedan. Tryck på en låt för att spela den; dra för att ordna om och svep för
/// att ta bort (iPhone/iPad).
struct QueueView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let t = mp.current {
                    Section("Spelas nu") { row(t, on: true) }
                }
                Section {
                    ForEach(Array(mp.upcoming.enumerated()), id: \.offset) { i, t in
                        Button { mp.jump(to: mp.index + 1 + i) } label: { row(t, on: false) }
                            .buttonStyle(.plain)
                    }
                    #if os(iOS)
                    .onMove { mp.moveUpcoming(from: $0, to: $1) }
                    .onDelete { mp.removeUpcoming(at: $0) }
                    #endif
                } header: {
                    HStack {
                        Text("Nästa")
                        Spacer()
                        Button { mp.toggleShuffle() } label: { Image(systemName: "shuffle").foregroundStyle(mp.shuffled ? accent : .secondary) }
                            .accessibilityLabel(Text("Blanda"))
                        Button { mp.cycleRepeat() } label: {
                            Image(systemName: mp.repeatMode == .one ? "repeat.1" : "repeat").foregroundStyle(mp.repeatMode == .off ? .secondary : accent)
                        }
                        .accessibilityLabel(Text("Upprepa"))
                    }
                    .buttonStyle(.plain)
                } footer: {
                    if mp.upcoming.isEmpty { Text("Inget mer i kön.") }
                }
            }
            .navigationTitle("Kö")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Klar") { dismiss() } }
                ToolbarItem(placement: .navigationBarLeading) { EditButton() }
            }
            #endif
        }
    }

    private func row(_ t: MTrack, on: Bool) -> some View {
        HStack(spacing: 12) {
            coverView(model, albumId: t.albumId, has: t.cover, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(t.title).foregroundStyle(on ? accent : .primary).lineLimit(1)
                Text(t.artist ?? "").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 6)
            Text(formatTime(t.duration ?? 0)).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
        }
        .contentShape(Rectangle())
    }
}

/// Låttexten till låten som spelas (GET /api/music/tracks/:tid/lyrics, samma text som webbens låttextpanel), från
/// knappen i minispelaren. Synkad text: raden som sjungs markeras och rullas till mitten, och ett tryck på en rad
/// spolar dit. Har man rullat själv följer texten inte med på fyra sekunder. Vanlig text visas som den är.
/// Reglerna står i LyricsCore.swift (samma som webben och Expo-appen).
struct LyricsView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @Environment(\.dismiss) private var dismiss
    @State private var lyrics: Lyrics?
    @State private var failed = false
    @State private var attempt = 0
    @State private var pos: Double = 0
    @State private var manualAt: Double = 0
    private let clock = Timer.publish(every: 0.25, on: .main, in: .common).autoconnect()

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .navigationTitle(mp.current?.title ?? "")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
        .task(id: "\(mp.current?.id ?? 0)-\(attempt)") { await load() }
        // Apple TV: ingen skärmsläckare medan låten spelar och texten visas (KeepAwake.swift)
        .keepAwake(while: mp.playing)
        .onReceive(clock) { _ in pos = mp.position }
    }

    @ViewBuilder private var content: some View {
        if mp.current == nil {
            Text("Inget spelas just nu.").foregroundStyle(.secondary)
        } else if failed {
            VStack(spacing: 14) {
                Text("Kunde inte hämta låttexten. Kontrollera nätet och försök igen.").multilineTextAlignment(.center).foregroundStyle(.secondary)
                Button("Försök igen") { attempt += 1 }
            }.padding()
        } else if let ly = lyrics {
            switch LyricsCore.shown(ly) {
            case .text: lines(ly)
            case .instrumental: Text("Instrumental – ingen text").foregroundStyle(.secondary)
            case .none: Text("Ingen låttext").foregroundStyle(.secondary)
            }
        } else {
            VStack(spacing: 10) { ProgressView(); Text("Hämtar låttext…").foregroundStyle(.secondary) }
        }
    }

    private func lines(_ ly: Lyrics) -> some View {
        let idx = LyricsCore.active(ly, pos: pos)
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: ly.synced ? 12 : 6) {
                    ForEach(ly.lines.indices, id: \.self) { i in row(ly, i, idx: idx).id(i) }
                    if ly.source == "lrclib" { Text("Text från LRCLIB").font(.caption).foregroundStyle(.secondary).padding(.top, 12) }
                }
                .padding()
            }
            #if os(iOS)
            .simultaneousGesture(DragGesture().onChanged { _ in manualAt = Date().timeIntervalSince1970 })
            #else
            .onMoveCommand { _ in manualAt = Date().timeIntervalSince1970 }
            #endif
            .onChange(of: idx) { i in
                guard i >= 0, LyricsCore.follow(manualAt: manualAt, now: Date().timeIntervalSince1970) else { return }
                withAnimation { proxy.scrollTo(i, anchor: .center) }
            }
            .onAppear { if idx >= 0 { proxy.scrollTo(idx, anchor: .center) } }
        }
    }

    @ViewBuilder private func row(_ ly: Lyrics, _ i: Int, idx: Int) -> some View {
        let on = i == idx
        let label = Text(ly.lines[i].text.isEmpty ? " " : ly.lines[i].text)
            .font(ly.synced ? .title3.weight(.bold) : .body)
            .foregroundStyle(on ? Color.accentColor : ly.synced ? Color.secondary : Color.primary)
            .opacity(ly.synced && i < idx ? 0.6 : 1)
            .frame(maxWidth: .infinity, alignment: .leading)
        if let at = LyricsCore.seekTarget(ly, i) {
            Button { manualAt = 0; mp.seek(to: at) } label: { label }
                .buttonStyle(.plain)
                .accessibilityHint(Text("Spola hit"))
                .accessibilityAddTraits(on ? .isSelected : [])
        } else {
            label
        }
    }

    private func load() async {
        guard let t = mp.current else { lyrics = nil; return }
        lyrics = nil; failed = false; manualAt = 0
        do {
            let d = try await model.data("/api/music/tracks/\(t.id)/lyrics")
            if mp.current?.id == t.id { lyrics = LyricsCore.from(data: d) }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

// Knapparna i Nu spelas och minispelaren. Apple TV: en tydlig markering och lite större när knappen har fokus – med .plain syns
// inte vilken av de små ikonerna (blanda, upprepa, låttext, kön) fjärrkontrollen står på. iPhone och iPad: som förut.
private struct NowPlayingButtonsModifier: ViewModifier {
    func body(content: Content) -> some View {
        #if os(tvOS)
        content.buttonStyle(TVRoundButtonStyle())
        #else
        content.buttonStyle(.plain)
        #endif
    }
}
extension View {
    func nowPlayingButtons() -> some View { modifier(NowPlayingButtonsModifier()) }
}
#if os(tvOS)
struct TVRoundButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Label(configuration: configuration) }
    private struct Label: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isFocused) private var focused
        var body: some View {
            configuration.label
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.white.opacity(focused ? 0.25 : 0)))
                .scaleEffect(configuration.isPressed ? 0.95 : focused ? 1.1 : 1)
                .animation(.easeOut(duration: 0.15), value: focused)
        }
    }
}
#endif
