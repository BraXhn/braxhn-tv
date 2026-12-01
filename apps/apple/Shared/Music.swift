import SwiftUI
import AVFoundation
import MediaPlayer
import Combine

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
    /// Låtens artist (artistsidan från låtens meny); saknas i nedladdade album
    var artistId: Int? = nil
}

struct MAlbumDetail: Decodable {
    let id: Int
    let title: String
    let artist: String?
    let artistId: Int?
    let year: Int?
    let cover: Bool
    let trackList: [MTrack]
}

struct MHome: Decodable {
    let recentAlbums: [MAlbum]
    let recentlyPlayed: [MAlbum]
    let favorites: [MTrack]
    let smart: [MSmart]?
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
    /// Upprepning och låtradio från webben följer med när appen sparar kön
    private var repeating = false
    private var radio: MusicRadio?
    /// Låtradion fylls på (extendRadio): en påfyllning i taget, ökas när en ny kö startar, och efter ett fel eller ett
    /// svar utan nya låtar väntar nästa försök (Unix-sekunder)
    private var radioLoading = false
    private var radioGen = 0
    private var radioRetry: Double = 0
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
        // Varje sekund: ladda nästa låt i tid och spara kön då och då
        _ = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 1), queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.tick() }
        }
        // Appen lämnas: spara kön direkt (systemet kan avsluta appen när som helst efter det)
        _ = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.saveQueue() }
        }
    }

    /// Spelar låtarna från plats i. radio = kön är en låtradio (startRadio) och fylls på medan den spelar.
    func play(_ tracks: [MTrack], at i: Int, model: AppModel, radio: MusicRadio? = nil) {
        self.model = model
        SpokenPlayer.shared.stop()
        queue = tracks
        owner = model.user?.id
        touched = true
        repeating = false
        self.radio = radio
        newRadio()
        restoredPos = nil
        failures = 0
        error = nil
        localPlay = UUID().uuidString
        Task { await load(i) }
    }

    /// Startar en låtradio från en låt, ett album eller en artist (POST /api/music/radio, som webben och Expo-appen):
    /// kön blir radions låtar och fylls på medan den spelar (extendRadio). Inga låtar eller inget svar: felet kastas
    /// till vyn, och det som spelas fortsätter.
    func startRadio(_ seed: MusicRadio.Seed, name: String, model: AppModel) async throws {
        guard let body = MusicRadioFill.startBody(seed) else { return }
        let data = try await model.post("/api/music/radio", body)
        guard let r = try? JSONDecoder().decode(MRadioReply.self, from: data) else {
            throw APIError(message: L("Servern svarade med något som appen inte förstår. Uppdatera appen eller servern."))
        }
        guard !r.trackList.isEmpty else { throw APIError(message: L("Hittade inga låtar till radion. Ljudanalysen kan behöva mer tid.")) }
        play(r.trackList, at: 0, model: model, radio: MusicRadio(seed: seed, name: r.name ?? name))
    }

    /// En ny kö: en påfyllning som är på väg gäller inte längre
    private func newRadio() {
        radioGen += 1
        radioLoading = false
        radioRetry = 0
    }

    /// Låtradion: 20 låtar till när tre återstår (MusicRadioFill), utan sådana som redan finns i kön – som webben och
    /// Expo-appen. Gäller också en radio som startats i webben (kön hämtas med radion, restore). Efter ett fel eller ett
    /// svar utan nya låtar väntar nästa försök en halv minut (annars en fråga i sekunden).
    private func extendRadio() {
        let now = Date().timeIntervalSince1970
        guard let model, let r = radio, !radioLoading, now >= radioRetry, MusicRadioFill.due(count: queue.count, index: index),
              let body = MusicRadioFill.moreBody(r.seed, ids: queue.map(\.id), index: index) else { return }
        radioLoading = true
        let gen = radioGen
        Task {
            defer { if self.radioGen == gen { self.radioLoading = false } }
            var reply: MRadioReply?
            if let data = try? await model.post("/api/music/radio", body) { reply = try? JSONDecoder().decode(MRadioReply.self, from: data) }
            guard self.radio == r, self.radioGen == gen else { return }
            let before = self.queue.count
            if let reply { self.queue = MusicRadioFill.appending(self.queue, reply.trackList, id: \.id) }
            if self.queue.count > before { self.touched = true } else { self.radioRetry = Date().timeIntervalSince1970 + 30 }
        }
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
        guard let model, SleepTimer.shared.mode != .endOfItem, let cur = player.currentItem,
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
        extendRadio()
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
        radio = nil
        newRadio()
        playing = false
        currentLocal = false
        error = nil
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
        radio = q.radio
        newRadio()
        restoredPos = MusicQueueSync.restorePos(q.pos, duration: tracks[i].duration)
        playing = false
        error = nil
        failures = 0
    }

    private func updateNowPlaying() {
        guard let t = current else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: t.title,
            MPMediaItemPropertyArtist: t.artist ?? "",
            MPMediaItemPropertyAlbumTitle: t.album ?? "",
            MPNowPlayingInfoPropertyElapsedPlaybackTime: player.currentTime().seconds.isFinite ? player.currentTime().seconds : 0,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0
        ]
        if let d = t.duration { info[MPMediaItemPropertyPlaybackDuration] = d }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        // Omslag laddas i bakgrunden (ett nedladdat album: bilden som sparades med det, även utan nät)
        if let a = t.albumId, t.cover, let model = model,
           let url = AudioDownloads.shared.albumArt(a) ?? model.imageToken.flatMap({ model.url("/api/music/cover/\(a)", [URLQueryItem(name: "t", value: $0)]) }) {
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
}

// MARK: - Vyer

@MainActor
func coverView(_ model: AppModel, albumId: Int?, has: Bool, size: CGFloat) -> some View {
    let url: URL? = {
        guard let a = albumId, has else { return nil }
        // Nedladdat album: omslaget som sparades med det (syns utan nät)
        if let f = AudioDownloads.shared.albumArt(a) { return f }
        guard let t = model.imageToken else { return nil }
        return model.url("/api/music/cover/\(a)", [URLQueryItem(name: "t", value: t)])
    }()
    let empty = ZStack { LinearGradient(colors: [.purple.opacity(0.5), .black], startPoint: .topLeading, endPoint: .bottomTrailing); Image(systemName: "music.note").font(.title) }
    return AsyncImage(url: url) { ph in
        if let img = ph.image { img.resizable().scaledToFill() }
        // Omslaget gick inte att ladda: kanske bildtoken som inte gäller längre (AppModel.imageFailed)
        else if ph.error != nil { empty.onAppear { model.imageFailed(url) } }
        else { empty }
    }
    .frame(width: size, height: size)
    .clipShape(RoundedRectangle(cornerRadius: 8))
}

/// Musikfliken: startsidan, sökfältet (artister, album och låtar), Spellistor och Artister (MusicBrowse.swift)
struct MusicView: View {
    @EnvironmentObject var model: AppModel
    @StateObject private var actions = TrackActions()
    @State private var libs: [Library] = []
    @State private var home: MHome?
    @State private var albums: [MAlbum] = []
    @State private var error: String?
    @State private var query = ""

    private var size: CGFloat {
        #if os(tvOS)
        return 260
        #else
        return 150
        #endif
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let e = error { Text(e).foregroundStyle(.secondary) }
                if libs.isEmpty && error == nil { Text("Inget musikbibliotek ännu – lägg till ett under Administration i webben.").foregroundStyle(.secondary).padding() }
                if let q = MusicSearchText.query(query), let lib = libs.first {
                    MusicSearchResults(lib: lib.id, query: q, size: size)
                } else {
                    content
                }
            }
            .padding(.vertical)
        }
        .navigationTitle("Musik")
        .searchable(text: $query, prompt: "Artister, album och låtar")
        .navigationDestination(for: MAlbum.self) { AlbumView(album: $0) }
        .navigationDestination(for: MArtistLink.self) { ArtistView(artist: $0) }
        .navigationDestination(for: MPlaylist.self) { PlaylistView(playlist: $0) }
        .navigationDestination(for: MusicPage.self) { page in
            switch page {
            case .artists(let lib): ArtistsView(lib: lib)
            case .playlists: PlaylistsView()
            }
        }
        .trackActions(actions)
        .task { await load() }
    }

    /// Startsidan: Spellistor och Artister, Spelat nyligen, smarta listor, Nytt, Favoriter och alla album
    @ViewBuilder private var content: some View {
        if let lib = libs.first {
            HStack(spacing: 12) {
                NavigationLink(value: MusicPage.playlists) { Label("Spellistor", systemImage: "music.note.list") }
                NavigationLink(value: MusicPage.artists(lib: lib.id)) { Label("Artister", systemImage: "music.mic") }
            }
            .buttonStyle(.bordered)
            .padding(.horizontal)
        }
        if let h = home {
            if !h.recentlyPlayed.isEmpty { albumRow(L("Spelat nyligen"), h.recentlyPlayed) }
            if let s = h.smart, !s.isEmpty, let lib = libs.first { smartRow(s, lib: lib.id) }
            if !h.recentAlbums.isEmpty { albumRow(L("Nytt"), h.recentAlbums) }
            if !h.favorites.isEmpty {
                HStack { Text("Favoriter").font(.title3.bold()); Spacer()
                    Button { MusicPlayer.shared.play(h.favorites.shuffled(), at: 0, model: model) } label: { Label("Blanda", systemImage: "shuffle") }.buttonStyle(.bordered)
                }.padding(.horizontal)
            }
        }
        if !albums.isEmpty {
            Text("Alla album").font(.title3.bold()).padding(.horizontal)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: size), spacing: 16)], spacing: 20) {
                ForEach(albums) { a in albumLink(a) }
            }.padding(.horizontal)
        }
    }

    private func albumRow(_ title: String, _ list: [MAlbum]) -> some View {
        VStack(alignment: .leading) {
            Text(title).font(.title3.bold()).padding(.horizontal)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 16) { ForEach(list) { a in albumLink(a) } }.padding(.horizontal)
                #if os(tvOS)
                    .padding(.vertical, 30)
                #endif
            }
        }
    }

    private func smartRow(_ list: [MSmart], lib: Int) -> some View {
        VStack(alignment: .leading) {
            Text("Smarta listor").font(.title3.bold()).padding(.horizontal)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 16) {
                    ForEach(list) { s in
                        Button { Task { await playSmart(s, lib: lib) } } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Image(systemName: "sparkles").font(.title2).foregroundStyle(accent)
                                Text(s.name).font(.subheadline.weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
                                Text("\(s.count) låtar").font(.caption).foregroundStyle(.secondary)
                            }
                            .frame(width: size, alignment: .leading)
                            .padding(12)
                            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                        }
                        .cardButton()
                    }
                }.padding(.horizontal)
                #if os(tvOS)
                    .padding(.vertical, 30)
                #endif
            }
        }
    }

    private func playSmart(_ s: MSmart, lib: Int) async {
        guard let d: MSmartDetail = try? await model.get("/api/music/\(lib)/smart/\(s.id)"), !d.trackList.isEmpty else { return }
        MusicPlayer.shared.play(d.trackList, at: 0, model: model)
    }

    private func albumLink(_ a: MAlbum) -> some View {
        NavigationLink(value: a) {
            VStack(alignment: .leading, spacing: 4) {
                coverView(model, albumId: a.id, has: a.cover, size: size)
                Text(a.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(a.artist ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }.frame(width: size)
        }
        .cardButton()
    }

    private func load() async {
        await ListenSettings.shared.refresh(model)
        do {
            await model.refreshImageToken()
            let l: [Library] = try await model.get("/api/libraries")
            libs = l.filter { $0.type == "music" }
            guard let m = libs.first else { return }
            async let h: MHome = model.get("/api/music/\(m.id)/home")
            async let a: [MAlbum] = model.get("/api/music/\(m.id)/albums", [URLQueryItem(name: "sort", value: "artist")])
            let (hh, aa) = try await (h, a)
            home = hh
            albums = aa
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

struct AlbumView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @StateObject private var actions = TrackActions()
    let album: MAlbum
    @State private var detail: MAlbumDetail?

    var body: some View {
        List {
            HStack(spacing: 16) {
                coverView(model, albumId: album.id, has: album.cover, size: 140)
                VStack(alignment: .leading, spacing: 6) {
                    Text(album.title).font(.title2.bold())
                    Text([album.artist, album.year.map(String.init)].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                    HStack {
                        Button { if let d = detail { mp.play(d.trackList, at: 0, model: model) } } label: { Label("Spela", systemImage: "play.fill") }.buttonStyle(.borderedProminent)
                        Button { if let d = detail { mp.play(d.trackList.shuffled(), at: 0, model: model) } } label: { Label("Blanda", systemImage: "shuffle") }.buttonStyle(.bordered)
                    }
                    HStack {
                        // Låtradio från albumet och hela albumet till en spellista (som webbens knappar)
                        Button { startRadio(.init(albumId: album.id), name: album.title, model: model) } label: { Label("Låtradio", systemImage: "dot.radiowaves.left.and.right") }.buttonStyle(.bordered)
                        Button { actions.addToPlaylist(detail?.trackList.map(\.id) ?? []) } label: { Label("Spellista", systemImage: "text.badge.plus") }.buttonStyle(.bordered)
                    }
                    #if os(iOS)
                    // Ladda ner albumet (OfflineAudio.swift): spelas sedan från filerna, även utan nät
                    if model.user?.canDownload != false { AudioDownloadButton(kind: AudioKind.album, id: album.id, episode: nil) }
                    #endif
                }
            }
            // Artistsidan (MusicBrowse.swift)
            if let id = album.artistId ?? detail?.artistId, let name = album.artist ?? detail?.artist {
                NavigationLink(value: MArtistLink(id: id, name: name)) { Label(name, systemImage: "music.mic") }
            }
            // Låten: tryck spelar albumet från låten, låtens meny har låtradio och spellistor (MusicTrackRow)
            let tracks = detail?.trackList ?? []
            ForEach(Array(tracks.enumerated()), id: \.element.id) { i, t in
                MusicTrackRow(tracks: tracks, index: i, number: t.track.map(String.init) ?? "\(i + 1)")
            }
        }
        .navigationTitle(album.title)
        .trackActions(actions)
        .task { detail = try? await model.get("/api/music/albums/\(album.id)") }
    }
}

/// Minispelare som visas ovanför flikarna när musik spelas.
struct MiniPlayer: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    @State private var lyrics = false
    var body: some View {
        if let t = mp.current {
            HStack(spacing: 12) {
                coverView(model, albumId: t.albumId, has: t.cover, size: 44)
                VStack(alignment: .leading) {
                    Text(t.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    // En låt som inte gick att spela: felet i stället för artisten (MusicPlayer.failed)
                    if let e = mp.error { Text(e).font(.caption).foregroundStyle(.orange).lineLimit(2) }
                    else { Text(t.artist ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
                Button { mp.previous() } label: { Image(systemName: "backward.fill") }
                Button { mp.toggle() } label: { Image(systemName: mp.playing ? "pause.fill" : "play.fill").font(.title2) }
                Button { mp.next() } label: { Image(systemName: "forward.fill") }
                Button { lyrics = true } label: { Image(systemName: "quote.bubble") }.accessibilityLabel(Text("Låttext"))
                Button { SleepTimer.shared.cycle() } label: { SleepLabel() }
                Button { mp.stop() } label: { Image(systemName: "xmark") }
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
            .padding(.horizontal, 10)
            .sheet(isPresented: $lyrics) { LyricsView().environmentObject(model) }
        }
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
