#if os(iOS)
import CarPlay
import Combine
import MediaPlayer
import UIKit

// CarPlay (bara iPhone): musik, poddar och ljudböcker i bilen. Scenen står i Info.plist (UIApplicationSceneManifest i
// project.yml, rollen CPTemplateApplicationSceneSessionRoleApplication) bredvid appens vanliga fönster. Bilen visar
// den bara när appen har rätten com.apple.developer.carplay-audio, som Apple ger efter en ansökan; utan den fungerar
// appen som förut (se apps/apple/README.md, CarPlay). Allt spelas i appens egna spelare (MusicPlayer i Music.swift och
// SpokenPlayer i Listen.swift): kön, Fortsätt lyssna, framstegen till servern, de nedladdade filerna, låsskärmen
// (MPNowPlayingInfoCenter) och knapparna (MPRemoteCommandCenter) är desamma som i appen. Svarar inte servern visas det
// som är nedladdat. Raderna, texterna och gränserna: CarPlayCore.swift. Ingen video: Apple tillåter inte det i CarPlay.

/// Scenen som bilen ansluter till. Appen kan startas av bilen utan telefonens fönster, så modellen är den gemensamma
/// (AppModel.shared, samma som fönstret i BraXhnTVApp.swift)
final class CarPlayScene: UIResponder, CPTemplateApplicationSceneDelegate {
    private var ui: CarPlayUI?

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
        let u = CarPlayUI(controller: interfaceController, model: AppModel.shared)
        ui = u
        u.start()
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didDisconnectInterfaceController interfaceController: CPInterfaceController) {
        ui?.stop()
        ui = nil
    }
}

/// Flikarna, listorna och Spelas nu i bilen
@MainActor
final class CarPlayUI: NSObject, CPTabBarTemplateDelegate, CPNowPlayingTemplateObserver {
    private let controller: CPInterfaceController
    private let model: AppModel
    private var bag: Set<AnyCancellable> = []
    /// Flikarnas listor och hur de hämtas (laddas om när fliken väljs)
    private var loaders: [ObjectIdentifier: () async -> [CPListSection]] = [:]
    private var tabs: [CarPlayCore.Tab] = []
    private var libs: [Library]?
    /// Ökas när inloggningen eller profilen byts: en hämtning från förra får inte fylla i listorna
    private var gen = 0
    /// Senaste hämtningen fick inget svar från servern (en tom lista säger då att inget är nedladdat)
    private var offline = false

    init(controller: CPInterfaceController, model: AppModel) {
        self.controller = controller
        self.model = model
    }

    // MARK: Start och stopp

    func start() {
        // Startad av bilen: det som fönstret annars gör vid start (nedladdningarna för profilen, profilens uppgifter
        // och bildtoken, och musikkön pausad där den var)
        OfflineProfile.changed(model)
        AudioInterruptions.shared.start()
        CPNowPlayingTemplate.shared.add(self)
        // Inloggning, utloggning och profilbyte bygger om flikarna
        model.$token.map { $0 != nil }.removeDuplicates()
            .combineLatest(model.$user.map { "\($0?.id ?? 0) \($0?.kid ?? false)" }.removeDuplicates())
            .receive(on: RunLoop.main)
            .sink { [weak self] _, _ in self?.rebuild() }
            .store(in: &bag)
        // Knapparna i Spelas nu följer det som spelas (tal: hastighet, musik: blanda och upprepa)
        SpokenPlayer.shared.$track.map { $0?.id }.removeDuplicates().sink { [weak self] _ in self?.nowPlayingButtons() }.store(in: &bag)
        MusicPlayer.shared.$queue.map(\.count).removeDuplicates().sink { [weak self] _ in self?.nowPlayingButtons() }.store(in: &bag)
        MusicPlayer.shared.$index.removeDuplicates().sink { [weak self] _ in self?.nowPlayingButtons() }.store(in: &bag)
        // Ett besked från spelarna (t.ex. skärmtiden slut) syns också i bilen
        model.$notice.compactMap { $0 }.removeDuplicates().receive(on: RunLoop.main).sink { [weak self] m in self?.alert(m) }.store(in: &bag)
        Task { [model] in
            if model.isLoggedIn, model.user == nil { await model.restore() }
            await MusicPlayer.shared.restore(model: model)
        }
    }

    func stop() {
        bag.removeAll()
        CPNowPlayingTemplate.shared.remove(self)
        loaders.removeAll()
    }

    /// Flikarna efter inloggning och profil, eller beskedet att logga in på telefonen
    private func rebuild() {
        gen += 1
        libs = nil
        loaders.removeAll()
        guard model.isLoggedIn else {
            let t = CPListTemplate(title: "BraXhn TV", sections: [])
            t.emptyViewTitleVariants = ["BraXhn TV"]
            t.emptyViewSubtitleVariants = [CarPlayCore.loginTitle(tr: L)]
            controller.setRootTemplate(t, animated: false, completion: nil)
            return
        }
        tabs = CarPlayCore.tabs(kid: model.user?.kid == true)
        let lists: [CPListTemplate] = tabs.map { tab in
            let t = CPListTemplate(title: CarPlayCore.title(tab, tr: L), sections: [])
            t.tabTitle = CarPlayCore.title(tab, tr: L)
            t.tabImage = UIImage(systemName: CarPlayCore.symbol(tab))
            t.emptyViewTitleVariants = [L("Laddar")]
            loaders[ObjectIdentifier(t)] = { [weak self] in await self?.sections(tab) ?? [] }
            return t
        }
        let bar = CPTabBarTemplate(templates: lists)
        bar.delegate = self
        controller.setRootTemplate(bar, animated: false, completion: nil)
        nowPlayingButtons()
        if let first = lists.first { reload(first) }
    }

    nonisolated func tabBarTemplate(_ tabBarTemplate: CPTabBarTemplate, didSelect selectedTemplate: CPTemplate) {
        Task { @MainActor in if let l = selectedTemplate as? CPListTemplate { self.reload(l) } }
    }

    private func reload(_ t: CPListTemplate) {
        guard let load = loaders[ObjectIdentifier(t)] else { return }
        let g = gen
        Task {
            let s = await load()
            guard g == gen else { return }
            show(s, in: t)
        }
    }

    private func show(_ sections: [CPListSection], in t: CPListTemplate) {
        t.updateSections(sections)
        t.emptyViewTitleVariants = [CarPlayCore.emptyText(offline: offline, tr: L)]
    }

    private func sections(_ tab: CarPlayCore.Tab) async -> [CPListSection] {
        offline = false
        await model.refreshImageToken()
        switch tab {
        case .resume: return await resumeSections()
        case .music: return await musicSections()
        case .podcasts: return await podcastSections()
        case .books: return await bookSections()
        }
    }

    // MARK: Fortsätt lyssna

    /// Det som ligger i spelaren just nu (det som låsskärmen visar)
    private var current: CarPlayCore.Resume? {
        if AudioFocus.spokenHasControls, let t = SpokenPlayer.shared.track {
            return CarPlayCore.Resume(kind: t.kind == .book ? .book : .episode, id: t.id, title: t.title, subtitle: t.subtitle,
                                      duration: t.duration, position: SpokenPlayer.shared.position)
        }
        if let m = MusicPlayer.shared.current {
            return CarPlayCore.Resume(kind: .music, id: m.id, title: m.title, subtitle: m.artist)
        }
        return nil
    }

    private func resumeSections() async -> [CPListSection] {
        var rows: [CarPlayCore.Resume]
        do {
            let h: HomeResponse = try await model.get("/api/home")
            let kid = model.user?.kid == true
            rows = (h.listening ?? []).filter { !kid || $0.type == "book" }.map {
                CarPlayCore.Resume(kind: $0.type == "book" ? .book : .episode, id: $0.id, title: $0.title ?? "",
                                   subtitle: $0.type == "book" ? $0.author : $0.podcastTitle, podcast: $0.podcast,
                                   duration: $0.duration, position: $0.position)
            }
        } catch {
            guard CarPlayCore.offline(status: (error as? APIError)?.status) else { return failed(error) }
            offline = true
            rows = CarPlayCore.offlineResume(downloadedSpoken())
        }
        let list = CarPlayCore.resume(current: current, listening: rows)
        let now = current?.key
        let items = CarPlayCore.capped(list, max: CPListTemplate.maximumItemCount).map { r -> CPListItem in
            let item = CPListItem(text: r.title, detailText: CarPlayCore.resumeDetail(r, tr: L), image: placeholder(r.kind == .book ? "book" : r.kind == .episode ? "mic" : "music.note"))
            if let d = r.duration, d > 0, let p = r.position, p > 0 { item.playbackProgress = CGFloat(min(1, p / d)) }
            item.isPlaying = r.key == now && (SpokenPlayer.shared.playing || MusicPlayer.shared.playing)
            loadImage(item, resumeArt(r))
            item.handler = { [weak self] _, done in
                Task { @MainActor in await self?.play(r, isCurrent: r.key == now); done() }
            }
            return item
        }
        if items.isEmpty { return [] }
        return [CPListSection(items: items, header: offline ? CarPlayCore.offlineNote(tr: L) : nil, sectionIndexTitle: nil)]
    }

    /// De nedladdade böckerna och avsnitten med positionen som sparats på enheten
    private func downloadedSpoken() -> [CarPlayCore.Resume] {
        let dl = AudioDownloads.shared
        return dl.spoken.map { r in
            let lp = dl.localPos(r.kind, r.id)
            return CarPlayCore.Resume(kind: r.isBook ? .book : .episode, id: r.id, title: r.title, subtitle: r.author, podcast: r.podcast,
                                      duration: r.duration, position: lp?.pos, at: lp?.at)
        }
    }

    private func resumeArt(_ r: CarPlayCore.Resume) -> URL? {
        switch r.kind {
        case .book:
            if let rec = AudioDownloads.shared.local(ProgressQueue.book, r.id), let f = AudioDownloads.shared.artURL(rec) { return f }
            return artURL(model, path: "/api/audiobooks/cover/\(r.id)", w: 200)
        case .episode:
            if let rec = AudioDownloads.shared.local(ProgressQueue.pod, r.id), let f = AudioDownloads.shared.artURL(rec) { return f }
            return r.podcast.flatMap { artURL(model, path: "/api/podcasts/\($0)/image", w: 200) }
        case .music:
            let t = MusicPlayer.shared.current
            return coverURL(model, albumId: t?.albumId, has: t?.cover ?? false, w: 200)
        }
    }

    private func play(_ r: CarPlayCore.Resume, isCurrent: Bool) async {
        if isCurrent {
            if r.kind == .music { MusicPlayer.shared.resume() } else { SpokenPlayer.shared.resume() }
            showNowPlaying()
            return
        }
        switch r.kind {
        case .book: await playBook(r.id)
        case .episode:
            await playEpisode(Episode(id: r.id, podcast: r.podcast ?? 0, podcastTitle: r.subtitle, title: r.title, description: nil,
                                      published: nil, duration: r.duration, position: r.position ?? 0, played: false))
        case .music:
            MusicPlayer.shared.resume()
            showNowPlaying()
        }
    }

    // MARK: Musik

    private func library(_ type: String) async throws -> Library? {
        if libs == nil { libs = try await model.get("/api/libraries") }
        return libs?.first { $0.type == type }
    }

    private func musicSections() async -> [CPListSection] {
        let lib: Library
        let home: MHome
        do {
            guard let l = try await library("music") else { return downloadedAlbums(header: nil) }
            lib = l
            home = try await model.get("/api/music/\(l.id)/home")
        } catch {
            guard CarPlayCore.offline(status: (error as? APIError)?.status) else { return failed(error) }
            offline = true
            return downloadedAlbums(header: CarPlayCore.offlineNote(tr: L))
        }
        var browse: [CPListItem] = [
            nav(L("Album"), symbol: "square.stack") { [weak self] in await self?.albumList(lib) ?? [] },
            nav(L("Artister"), symbol: "music.mic") { [weak self] in await self?.artistList(lib) ?? [] }
        ]
        if !(home.playlists ?? []).isEmpty || !(home.smart ?? []).isEmpty {
            browse.append(nav(L("Spellistor"), symbol: "music.note.list") { [weak self] in self?.playlistSections(home, lib: lib) ?? [] })
        }
        if !home.favorites.isEmpty {
            let favs = home.favorites
            browse.append(nav(L("Favoriter"), symbol: "heart") { [weak self] in self?.trackSections(favs) ?? [] })
        }
        if !AudioDownloads.shared.albums.isEmpty {
            browse.append(nav(L("Nedladdat"), symbol: "arrow.down.circle") { [weak self] in self?.downloadedAlbums(header: nil) ?? [] })
        }
        let s = CarPlayCore.fit([
            CarPlayCore.Section(title: nil, items: browse),
            CarPlayCore.Section(title: L("Spelat nyligen"), items: home.recentlyPlayed.map(albumItem)),
            CarPlayCore.Section(title: L("Nytt"), items: home.recentAlbums.map(albumItem))
        ], maxItems: CPListTemplate.maximumItemCount, maxSections: CPListTemplate.maximumSectionCount)
        return s.map { CPListSection(items: $0.items, header: $0.title, sectionIndexTitle: nil) }
    }

    private func albumItem(_ a: MAlbum) -> CPListItem {
        let item = CPListItem(text: a.title, detailText: CarPlayCore.albumDetail(artist: a.artist, year: a.year), image: placeholder("square.stack"))
        item.accessoryType = .disclosureIndicator
        loadImage(item, coverURL(model, albumId: a.id, has: a.cover, w: 200))
        item.handler = { [weak self] _, done in
            Task { @MainActor in
                self?.push(a.title) { [weak self] in await self?.albumSections(a.id) ?? [] }
                done()
            }
        }
        return item
    }

    private func albumList(_ lib: Library) async -> [CPListSection] {
        do {
            let a: [MAlbum] = try await model.get("/api/music/\(lib.id)/albums", [URLQueryItem(name: "sort", value: "artist")])
            return [CPListSection(items: CarPlayCore.capped(a, max: CPListTemplate.maximumItemCount).map(albumItem))]
        } catch { return failed(error) }
    }

    private func artistList(_ lib: Library) async -> [CPListSection] {
        do {
            let list: [MArtist] = try await model.get("/api/music/\(lib.id)/artists")
            let items = CarPlayCore.capped(list, max: CPListTemplate.maximumItemCount).map { ar -> CPListItem in
                let item = CPListItem(text: ar.name, detailText: nil, image: placeholder("music.mic"))
                item.accessoryType = .disclosureIndicator
                loadImage(item, coverURL(model, albumId: ar.coverAlbum, has: ar.coverAlbum != nil, w: 200))
                item.handler = { [weak self] _, done in
                    Task { @MainActor in
                        self?.push(ar.name) { [weak self] in await self?.artistSections(ar.id) ?? [] }
                        done()
                    }
                }
                return item
            }
            return [CPListSection(items: items)]
        } catch { return failed(error) }
    }

    private func artistSections(_ id: Int) async -> [CPListSection] {
        do {
            let d: MArtistDetail = try await model.get("/api/music/artists/\(id)")
            let popular = d.popular
            let s = CarPlayCore.fit([
                CarPlayCore.Section(title: L("Populära låtar"), items: popular.enumerated().map { i, t in trackItem(t, in: popular, at: i) }),
                CarPlayCore.Section(title: L("Album"), items: d.albums.map(albumItem))
            ], maxItems: CPListTemplate.maximumItemCount, maxSections: CPListTemplate.maximumSectionCount)
            return s.map { CPListSection(items: $0.items, header: $0.title, sectionIndexTitle: nil) }
        } catch { return failed(error) }
    }

    /// Albumets låtar; ett nedladdat album spelas från filerna, även utan nät
    private func albumSections(_ id: Int) async -> [CPListSection] {
        do {
            let d: MAlbumDetail = try await model.get("/api/music/albums/\(id)")
            return trackSections(d.trackList)
        } catch {
            guard CarPlayCore.offline(status: (error as? APIError)?.status),
                  let r = AudioDownloads.shared.albums.first(where: { $0.id == id }) else { return failed(error) }
            return trackSections(MusicDownload.tracks(r).map { MTrack($0) })
        }
    }

    private func playlistSections(_ home: MHome, lib: Library) -> [CPListSection] {
        let own = (home.playlists ?? []).map { p -> CPListItem in
            nav(p.name, detail: CarPlayCore.tracksText(p.tracks, tr: L), symbol: "music.note.list") { [weak self] in
                guard let self else { return [] }
                do { let d: MPlaylistDetail = try await self.model.get("/api/music/playlists/\(p.id)"); return self.trackSections(d.trackList) }
                catch { return self.failed(error) }
            }
        }
        let smart = (home.smart ?? []).map { s -> CPListItem in
            nav(s.name, detail: CarPlayCore.tracksText(s.count, tr: L), symbol: "sparkles") { [weak self] in
                guard let self else { return [] }
                do { let d: MSmartDetail = try await self.model.get("/api/music/\(lib.id)/smart/\(s.id)"); return self.trackSections(d.trackList) }
                catch { return self.failed(error) }
            }
        }
        let s = CarPlayCore.fit([
            CarPlayCore.Section(title: L("Spellistor"), items: own),
            CarPlayCore.Section(title: L("Smarta listor"), items: smart)
        ], maxItems: CPListTemplate.maximumItemCount, maxSections: CPListTemplate.maximumSectionCount)
        return s.map { CPListSection(items: $0.items, header: $0.title, sectionIndexTitle: nil) }
    }

    /// Låtarna med Blanda först; ett tryck på en låt spelar listan från den
    private func trackSections(_ tracks: [MTrack]) -> [CPListSection] {
        guard !tracks.isEmpty else { return [] }
        let shuffle = CPListItem(text: L("Blanda"), detailText: CarPlayCore.tracksText(tracks.count, tr: L), image: placeholder("shuffle"))
        shuffle.handler = { [weak self] _, done in
            Task { @MainActor in
                guard let self else { done(); return }
                MusicPlayer.shared.play(tracks, at: Int.random(in: 0..<tracks.count), model: self.model, shuffle: true)
                self.showNowPlaying()
                done()
            }
        }
        let rows = CarPlayCore.capped(tracks, max: CPListTemplate.maximumItemCount - 1).enumerated().map { i, t in trackItem(t, in: tracks, at: i) }
        return [CPListSection(items: [shuffle] + rows)]
    }

    private func trackItem(_ t: MTrack, in list: [MTrack], at i: Int) -> CPListItem {
        let item = CPListItem(text: t.title, detailText: CarPlayCore.trackDetail(artist: t.artist, album: t.album), image: placeholder("music.note"))
        item.isPlaying = MusicPlayer.shared.current?.id == t.id && MusicPlayer.shared.playing
        loadImage(item, coverURL(model, albumId: t.albumId, has: t.cover, w: 200))
        item.handler = { [weak self] _, done in
            Task { @MainActor in
                guard let self else { done(); return }
                MusicPlayer.shared.play(list, at: i, model: self.model)
                self.showNowPlaying()
                done()
            }
        }
        return item
    }

    /// Nedladdade album (spelas från filerna, även utan nät)
    private func downloadedAlbums(header: String?) -> [CPListSection] {
        let items = CarPlayCore.capped(AudioDownloads.shared.albums, max: CPListTemplate.maximumItemCount).map { r -> CPListItem in
            let tracks = MusicDownload.tracks(r).map { MTrack($0) }
            let item = CPListItem(text: r.title, detailText: CarPlayCore.join([r.author, CarPlayCore.tracksText(tracks.count, tr: L)]), image: placeholder("square.stack"))
            item.accessoryType = .disclosureIndicator
            loadImage(item, AudioDownloads.shared.albumArt(r.id))
            item.handler = { [weak self] _, done in
                Task { @MainActor in
                    self?.push(r.title) { [weak self] in self?.trackSections(tracks) ?? [] }
                    done()
                }
            }
            return item
        }
        return items.isEmpty ? [] : [CPListSection(items: items, header: header, sectionIndexTitle: nil)]
    }

    // MARK: Poddar

    private func podcastSections() async -> [CPListSection] {
        do {
            let p: PodcastList = try await model.get("/api/podcasts")
            let latest = CarPlayCore.newestFirst(p.latest.map(core)).prefix(5).compactMap { c in p.latest.first { $0.id == c.id } }
            let pods = p.podcasts.map { pod -> CPListItem in
                let item = CPListItem(text: pod.title ?? "", detailText: CarPlayCore.podcastDetail(author: pod.author, unplayed: pod.unplayed, tr: L), image: placeholder("mic"))
                item.accessoryType = .disclosureIndicator
                if pod.image { loadImage(item, artURL(model, path: "/api/podcasts/\(pod.id)/image", w: 200)) }
                item.handler = { [weak self] _, done in
                    Task { @MainActor in
                        self?.push(pod.title ?? L("Poddar")) { [weak self] in await self?.episodeSections(pod.id) ?? [] }
                        done()
                    }
                }
                return item
            }
            let s = CarPlayCore.fit([
                CarPlayCore.Section(title: L("Senaste avsnitten"), items: latest.map { episodeItem($0) }),
                CarPlayCore.Section(title: L("Poddar"), items: pods)
            ], maxItems: CPListTemplate.maximumItemCount, maxSections: CPListTemplate.maximumSectionCount)
            return s.map { CPListSection(items: $0.items, header: $0.title, sectionIndexTitle: nil) }
        } catch {
            guard CarPlayCore.offline(status: (error as? APIError)?.status) else { return failed(error) }
            offline = true
            return downloadedSpokenSections(book: false)
        }
    }

    /// Poddens avsnitt, nyaste först, med spelat och ospelat
    private func episodeSections(_ id: Int) async -> [CPListSection] {
        do {
            let pod: Podcast = try await model.get("/api/podcasts/\(id)")
            let eps = (pod.episodes ?? []).map {
                Episode(id: $0.id, podcast: pod.id, podcastTitle: pod.title, title: $0.title, description: nil, published: $0.published,
                        duration: $0.duration, position: $0.position, played: $0.played)
            }
            let order = CarPlayCore.newestFirst(eps.map(core)).map(\.id)
            let byId = Dictionary(eps.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            let sorted = order.compactMap { byId[$0] }
            return [CPListSection(items: CarPlayCore.capped(sorted, max: CPListTemplate.maximumItemCount).map { episodeItem($0, art: false) })]
        } catch { return failed(error) }
    }

    private func core(_ e: Episode) -> CarPlayCore.Episode {
        CarPlayCore.Episode(id: e.id, title: e.title, published: e.published, duration: e.duration, position: e.position, played: e.played)
    }

    private func episodeItem(_ e: Episode, art: Bool = true) -> CPListItem {
        let item = CPListItem(text: e.title, detailText: CarPlayCore.episodeDetail(core(e), tr: L), image: placeholder("mic"))
        if let d = e.duration, d > 0, e.position > 0, !e.played { item.playbackProgress = CGFloat(min(1, e.position / d)) }
        item.isPlaying = SpokenPlayer.shared.track?.kind == .podcast && SpokenPlayer.shared.track?.id == e.id && SpokenPlayer.shared.playing
        if art { loadImage(item, artURL(model, path: "/api/podcasts/\(e.podcast)/image", w: 200)) }
        item.handler = { [weak self] _, done in
            Task { @MainActor in await self?.playEpisode(e); done() }
        }
        return item
    }

    private func playEpisode(_ e: Episode) async {
        await SpokenPlayer.shared.play(episode: e, model: model)
        playedOrAlert(SpokenPlayer.shared.track?.kind == .podcast && SpokenPlayer.shared.track?.id == e.id)
    }

    // MARK: Ljudböcker

    private func bookSections() async -> [CPListSection] {
        do {
            guard let lib = try await library("audiobook") else { return [] }
            let b: BookList = try await model.get("/api/audiobooks/\(lib.id)", [URLQueryItem(name: "sort", value: "recent")])
            let s = CarPlayCore.fit([
                CarPlayCore.Section(title: L("Fortsätt lyssna"), items: b.continue.map(bookItem)),
                CarPlayCore.Section(title: L("Alla böcker"), items: b.books.map(bookItem))
            ], maxItems: CPListTemplate.maximumItemCount, maxSections: CPListTemplate.maximumSectionCount)
            return s.map { CPListSection(items: $0.items, header: $0.title, sectionIndexTitle: nil) }
        } catch {
            guard CarPlayCore.offline(status: (error as? APIError)?.status) else { return failed(error) }
            offline = true
            return downloadedSpokenSections(book: true)
        }
    }

    private func bookItem(_ b: Book) -> CPListItem {
        let item = CPListItem(text: b.title, detailText: CarPlayCore.bookDetail(author: b.author, duration: b.duration, position: b.position, finished: b.finished, tr: L),
                              image: placeholder("book"))
        if let d = b.duration, d > 0, b.position > 0, !b.finished { item.playbackProgress = CGFloat(min(1, b.position / d)) }
        item.isPlaying = SpokenPlayer.shared.track?.kind == .book && SpokenPlayer.shared.track?.id == b.id && SpokenPlayer.shared.playing
        if b.cover { loadImage(item, artURL(model, path: "/api/audiobooks/cover/\(b.id)", w: 200)) }
        item.handler = { [weak self] _, done in
            Task { @MainActor in await self?.playBook(b.id); done() }
        }
        return item
    }

    /// Boken spelas från där man var (serverns position, eller den på enheten för en nedladdad bok utan nät)
    private func playBook(_ id: Int) async {
        await SpokenPlayer.shared.play(book: id, model: model)
        playedOrAlert(SpokenPlayer.shared.track?.kind == .book && SpokenPlayer.shared.track?.id == id)
    }

    /// Utan nät: de nedladdade böckerna eller avsnitten, påbörjade först
    private func downloadedSpokenSections(book: Bool) -> [CPListSection] {
        let rows = CarPlayCore.offlineResume(downloadedSpoken().filter { ($0.kind == .book) == book })
        let items = CarPlayCore.capped(rows, max: CPListTemplate.maximumItemCount).map { r -> CPListItem in
            let item = CPListItem(text: r.title, detailText: CarPlayCore.join([r.subtitle, CarPlayCore.left(duration: r.duration, position: r.position, tr: L)]),
                                  image: placeholder(book ? "book" : "mic"))
            loadImage(item, resumeArt(r))
            item.handler = { [weak self] _, done in
                Task { @MainActor in await self?.play(r, isCurrent: false); done() }
            }
            return item
        }
        return items.isEmpty ? [] : [CPListSection(items: items, header: CarPlayCore.offlineNote(tr: L), sectionIndexTitle: nil)]
    }

    // MARK: Spelas nu

    private func showNowPlaying() {
        let np = CPNowPlayingTemplate.shared
        if controller.topTemplate === np { return }
        if controller.templates.contains(where: { $0 === np }) { controller.pop(to: np, animated: true, completion: nil) }
        else { controller.pushTemplate(np, animated: true, completion: nil) }
    }

    /// Spelaren startade: Spelas nu. Annars (inget nät och inte nedladdat, eller skärmtiden) säger bilen det
    private func playedOrAlert(_ started: Bool) {
        if started { showNowPlaying() }
        else if model.notice == nil { alert(L("Kunde inte spela")) }
    }

    /// Hastighet för ljudböcker och poddar, blanda och upprepa för musik
    private func nowPlayingButtons() {
        let np = CPNowPlayingTemplate.shared
        let spoken = AudioFocus.spokenHasControls
        let buttons: [CPNowPlayingButton] = CarPlayCore.controls(spoken: spoken).map { c -> CPNowPlayingButton in
            switch c {
            case .rate:
                return CPNowPlayingPlaybackRateButton { _ in
                    Task { @MainActor in
                        let sp = SpokenPlayer.shared
                        sp.speed = CarPlayCore.nextSpeed(sp.speed)
                        // Låsskärmen och bilen visar den nya hastigheten direkt (spelaren skriver den annars vid nästa ändring)
                        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = sp.livePosition
                        info[MPNowPlayingInfoPropertyPlaybackRate] = sp.playing ? Double(sp.speed) : 0.0
                        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
                    }
                }
            case .shuffle:
                return CPNowPlayingShuffleButton { _ in Task { @MainActor in MusicPlayer.shared.toggleShuffle() } }
            case .repeating:
                return CPNowPlayingRepeatButton { _ in Task { @MainActor in MusicPlayer.shared.cycleRepeat() } }
            }
        }
        np.updateNowPlayingButtons(buttons)
        np.upNextTitle = L("Kö")
        np.isUpNextButtonEnabled = !spoken && !MusicPlayer.shared.upcoming.isEmpty
    }

    /// Kö-knappen i Spelas nu: låtarna efter den som spelas
    nonisolated func nowPlayingTemplateUpNextButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
        Task { @MainActor in
            let mp = MusicPlayer.shared
            let start = mp.index + 1
            let items = CarPlayCore.capped(Array(mp.upcoming), max: CPListTemplate.maximumItemCount).enumerated().map { i, t -> CPListItem in
                let item = CPListItem(text: t.title, detailText: CarPlayCore.trackDetail(artist: t.artist, album: t.album), image: self.placeholder("music.note"))
                self.loadImage(item, coverURL(self.model, albumId: t.albumId, has: t.cover, w: 200))
                item.handler = { _, done in
                    Task { @MainActor in
                        MusicPlayer.shared.jump(to: start + i)
                        self.controller.popTemplate(animated: true, completion: nil)
                        done()
                    }
                }
                return item
            }
            let t = CPListTemplate(title: L("Kö"), sections: [CPListSection(items: items)])
            self.controller.pushTemplate(t, animated: true, completion: nil)
        }
    }

    nonisolated func nowPlayingTemplateAlbumArtistButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {}

    // MARK: Hjälp

    /// En rad som öppnar en lista
    private func nav(_ title: String, detail: String? = nil, symbol: String, load: @escaping () async -> [CPListSection]) -> CPListItem {
        let item = CPListItem(text: title, detailText: detail, image: placeholder(symbol))
        item.accessoryType = .disclosureIndicator
        item.handler = { [weak self] _, done in
            Task { @MainActor in self?.push(title, load); done() }
        }
        return item
    }

    /// Ny lista som visas direkt (Laddar) och fylls när svaret kommer
    private func push(_ title: String, _ load: @escaping () async -> [CPListSection]) {
        let t = CPListTemplate(title: title, sections: [])
        t.emptyViewTitleVariants = [L("Laddar")]
        controller.pushTemplate(t, animated: true, completion: nil)
        let g = gen
        Task {
            offline = false
            await model.refreshImageToken()
            let s = await load()
            guard g == gen else { return }
            show(s, in: t)
        }
    }

    /// Ett fel med svar från servern: vad som hände och Försök igen (som laddar om fliken)
    private func failed(_ error: Error) -> [CPListSection] {
        guard !isCancellation(error) else { return [] }
        let msg = CPListItem(text: error.localizedDescription, detailText: nil)
        let retry = CPListItem(text: L("Försök igen"), detailText: nil, image: placeholder("arrow.clockwise"))
        retry.handler = { [weak self] _, done in
            Task { @MainActor in
                guard let self else { done(); return }
                self.libs = nil
                if let bar = self.controller.rootTemplate as? CPTabBarTemplate, let l = bar.selectedTemplate as? CPListTemplate { self.reload(l) }
                done()
            }
        }
        return [CPListSection(items: [msg, retry])]
    }

    private func alert(_ message: String) {
        guard controller.presentedTemplate == nil else { return }
        let a = CPAlertTemplate(titleVariants: [message], actions: [
            CPAlertAction(title: L("OK"), style: .cancel) { [weak self] _ in self?.controller.dismissTemplate(animated: true, completion: nil) }
        ])
        controller.presentTemplate(a, animated: true, completion: nil)
    }

    private func placeholder(_ symbol: String) -> UIImage? { UIImage(systemName: symbol) }

    /// Omslaget med appens bildhämtning (ArtCache: bildtoken, cachen på disk och de nedladdade omslagen)
    private func loadImage(_ item: CPListItem, _ url: URL?) {
        guard let url else { return }
        let side = max(CPListItem.maximumImageSize.width, CPListItem.maximumImageSize.height) * 3
        Task {
            guard let img = await ArtCache.shared.image(url, maxSide: max(side, 120)) else { model.imageFailed(url); return }
            item.setImage(img)
        }
    }
}
#endif
