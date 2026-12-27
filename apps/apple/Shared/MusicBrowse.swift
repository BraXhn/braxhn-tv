import SwiftUI

// Musiken att bläddra i (iPhone, iPad och Apple TV): artister, spellistor, smarta listor och sökning, och de delar
// som albumsidan och startsidan i Music.swift också använder (kort, låtrader, Spela/Blanda). Spelaren: MusicPlayer i
// Music.swift. Anropen: GET /api/music/:lib/artists, /api/music/artists/:arid, /api/music/playlists/:pid,
// /api/music/:lib/smart/:sid och /api/music/:lib/search (docs/api.md).

// MARK: - Modeller

/// En artist i listan (GET /api/music/:lib/artists) och bland relaterade artister
struct MArtist: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    var albums: Int? = nil
    var coverAlbum: Int? = nil
    var image: Bool? = nil

    enum CodingKeys: String, CodingKey { case id, name, albums, coverAlbum = "cover_album", image }
}

struct MArtistInfo: Decodable, Hashable {
    var bio: String? = nil
    var country: String? = nil
    var genres: [String]? = nil
}

/// Artistens sida (GET /api/music/artists/:arid)
struct MArtistDetail: Decodable {
    let id: Int
    let name: String
    let albums: [MAlbum]
    let popular: [MTrack]
    var image: Bool? = nil
    var backdrop: Bool? = nil
    var info: MArtistInfo? = nil
    var related: [MArtist]? = nil
}

/// En egen spellista (GET /api/music/playlists och playlists i /api/music/:lib/home)
struct MPlaylist: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    var tracks: Int? = nil
    var duration: Double? = nil
}

struct MPlaylistDetail: Decodable {
    let id: Int
    let name: String
    let trackList: [MTrack]
}

/// Sökningen i musiken (GET /api/music/:lib/search?q=)
struct MSearch: Decodable {
    let artists: [MArtist]
    let albums: [MAlbum]
    let tracks: [MTrack]
}

/// Sidorna i musikfliken
enum MusicRoute: Hashable {
    case album(MAlbum)
    case artist(id: Int, name: String)
    case playlist(MPlaylist)
    case smart(MSmart, lib: Int)
}

extension View {
    /// Albumsidan, artistsidan, spellistor och smarta listor i en NavigationStack
    func musicRoutes() -> some View {
        navigationDestination(for: MusicRoute.self) { r in
            switch r {
            case .album(let a): AlbumView(album: a)
            case .artist(let id, let name): ArtistView(artistId: id, name: name)
            case .playlist(let p): TrackListView(source: .playlist(p))
            case .smart(let s, let lib): TrackListView(source: .smart(s, lib: lib))
            }
        }
    }

    /// Knapp för en rad (låt, avsnitt): hela raden är tryckbar; på Apple TV syns raden med fokus
    @ViewBuilder func listRowButton() -> some View {
        #if os(tvOS)
        buttonStyle(.card)
        #else
        buttonStyle(.plain)
        #endif
    }
}

// MARK: - Mått

enum MusicMetrics {
    #if os(tvOS)
    static let card: CGFloat = 250
    static let artist: CGFloat = 200
    static let gridMin: CGFloat = 240
    static let pad: CGFloat = 60
    static let rowCover: CGFloat = 64
    #else
    static let card: CGFloat = 150
    static let artist: CGFloat = 112
    static let gridMin: CGFloat = 150
    static let pad: CGFloat = 20
    static let rowCover: CGFloat = 46
    #endif
}

// MARK: - Delar

/// Rubrik över en rad på startsidan, med en valfri knapp till höger (Visa alla, Blanda)
struct MusicHeader<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: () -> Trailing
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, MusicMetrics.pad)
    }
}

extension MusicHeader where Trailing == EmptyView {
    init(_ title: String) { self.init(title: title) { EmptyView() } }
}

/// Spela och Blanda: två lika breda fyllda knappar som aldrig bryter texten mitt i ett ord. Får de inte plats bredvid
/// varandra (stor text, smal skärm) läggs de under varandra.
struct PlayShuffleButtons: View {
    var playTitle: LocalizedStringKey = "Spela"
    let play: () -> Void
    let shuffle: () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { playButton; shuffleButton }
            VStack(spacing: 10) { playButton; shuffleButton }
        }
    }

    @ViewBuilder private var playButton: some View {
        #if os(tvOS)
        Button(action: play) { label(playTitle, "play.fill") }.buttonStyle(.borderedProminent)
        #else
        Button(action: play) { label(playTitle, "play.fill") }.buttonStyle(FilledButtonStyle(prominent: true))
        #endif
    }

    @ViewBuilder private var shuffleButton: some View {
        #if os(tvOS)
        Button(action: shuffle) { label("Blanda", "shuffle") }.buttonStyle(.bordered)
        #else
        Button(action: shuffle) { label("Blanda", "shuffle") }.buttonStyle(FilledButtonStyle(prominent: false))
        #endif
    }

    private func label(_ title: LocalizedStringKey, _ symbol: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).imageScale(.medium)
            Text(title).lineLimit(1).fixedSize()
        }
        .font(.body.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 30)
    }
}

/// Fylld knapp med rundade hörn (iPhone/iPad). Apple TV: systemets knapp, som får fokus.
struct FilledButtonStyle: ButtonStyle {
    var prominent: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.vertical, 12)
            .padding(.horizontal, 16)
            .foregroundStyle(prominent ? Color.white : accent)
            .background(prominent ? accent : Color.primary.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

/// Ett album som kort: omslag och två rader text. width = fast bredd (rader), nil = fyller kolumnen (rutnät).
struct AlbumCard: View {
    @EnvironmentObject var model: AppModel
    let album: MAlbum
    var width: CGFloat? = MusicMetrics.card
    var subtitle: String? = nil

    var body: some View {
        NavigationLink(value: MusicRoute.album(album)) {
            VStack(alignment: .leading, spacing: 6) {
                coverArt(model, albumId: album.id, has: album.cover, w: 400)
                    .shadow(color: .black.opacity(0.25), radius: 6, y: 3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(album.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(subtitle ?? album.artist ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(width: width)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
            .contentShape(Rectangle())
        }
        .cardButton()
        .accessibilityElement(children: .combine)
    }
}

/// En artist som rund bild med namnet under
struct ArtistCard: View {
    @EnvironmentObject var model: AppModel
    let artist: MArtist
    var size: CGFloat = MusicMetrics.artist

    var body: some View {
        NavigationLink(value: MusicRoute.artist(id: artist.id, name: artist.name)) {
            VStack(spacing: 8) {
                ArtImage(url: artistImageURL(model, artist), symbol: "music.mic") { model.imageFailed($0) }
                    .frame(width: size, height: size)
                    .clipShape(Circle())
                Text(artist.name).font(.subheadline.weight(.medium)).lineLimit(1).frame(width: size)
            }
        }
        .cardButton()
    }
}

/// Artistens bild, annars omslaget till artistens senaste album
@MainActor
func artistImageURL(_ model: AppModel, _ a: MArtist, w: Int = 300) -> URL? {
    guard let t = model.imageToken else { return nil }
    if a.image == true { return model.url("/api/music/artists/\(a.id)/image", [URLQueryItem(name: "t", value: t), URLQueryItem(name: "w", value: String(w))]) }
    return coverURL(model, albumId: a.coverAlbum, has: a.coverAlbum != nil, w: w)
}

/// En låt i en lista: nummer eller omslag, titel, artist, längd. Låten som spelas visas med färg och en ljudsymbol.
/// Håll inne: Spela härnäst, Lägg i kön och Visa albumet/artisten.
struct TrackRow: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    let track: MTrack
    var number: Int? = nil
    var showCover = false
    var showArtist = true
    let play: () -> Void
    /// Gå till albumet eller artisten (från listor där låten inte står på sitt album)
    var goTo: ((MusicRoute) -> Void)? = nil

    var body: some View {
        let on = mp.current?.id == track.id
        Button(action: play) {
            HStack(spacing: 14) {
                if showCover {
                    coverView(model, albumId: track.albumId, has: track.cover, size: MusicMetrics.rowCover)
                } else {
                    ZStack {
                        if on { Image(systemName: mp.playing ? "speaker.wave.2.fill" : "speaker.fill").foregroundStyle(accent).font(.footnote) }
                        else { Text(number.map(String.init) ?? "").foregroundStyle(.secondary).monospacedDigit() }
                    }
                    .frame(minWidth: 24, alignment: .center)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(track.title).foregroundStyle(on ? accent : .primary).lineLimit(1)
                    if showArtist, let a = track.artist, !a.isEmpty {
                        Text(a).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                if track.favorite == true { Image(systemName: "heart.fill").font(.caption).foregroundStyle(accent).accessibilityLabel(Text("Favorit")) }
                Text(formatTime(track.duration ?? 0)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
            }
            .padding(.vertical, 10)
            .padding(.horizontal, MusicMetrics.pad)
            .contentShape(Rectangle())
        }
        .listRowButton()
        .contextMenu { TrackMenu(track: track, goTo: goTo) }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Valen för en låt (håll inne): spela härnäst, lägg i kön, gå till albumet eller artisten
struct TrackMenu: View {
    @EnvironmentObject var model: AppModel
    let track: MTrack
    var goTo: ((MusicRoute) -> Void)? = nil
    var body: some View {
        Button { MusicPlayer.shared.playNext([track], model: model) } label: { Label("Spela härnäst", systemImage: "text.insert") }
        Button { MusicPlayer.shared.addToQueue([track], model: model) } label: { Label("Lägg sist i kön", systemImage: "text.append") }
        if let goTo {
            if let a = track.albumId {
                Button { goTo(.album(MAlbum(id: a, title: track.album ?? "", year: nil, cover: track.cover, artist: track.artist, artistId: track.artistId, tracks: nil))) } label: {
                    Label("Visa albumet", systemImage: "square.stack")
                }
            }
            if let ar = track.artistId {
                Button { goTo(.artist(id: ar, name: track.artist ?? "")) } label: { Label("Visa artisten", systemImage: "music.mic") }
            }
        }
    }
}

/// Text för antal låtar och speltid ("7 låtar · 32 min")
func trackSummary(_ count: Int, _ seconds: Double?) -> String {
    let n = count == 1 ? L("1 låt") : String(format: L("%d låtar"), count)
    let d = formatDuration(seconds)
    return d.isEmpty ? n : n + " · " + d
}

// MARK: - Artist

struct ArtistView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    let artistId: Int
    let name: String
    @State private var detail: MArtistDetail?
    @State private var failed = false
    @State private var bioOpen = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                hero
                if let d = detail {
                    PlayShuffleButtons(play: { playAll(d, shuffle: false) }, shuffle: { playAll(d, shuffle: true) })
                        .padding(.horizontal, MusicMetrics.pad)
                        .disabled(d.popular.isEmpty && d.albums.isEmpty)
                    if !d.popular.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            MusicHeader(L("Populära låtar"))
                            ForEach(Array(d.popular.prefix(5).enumerated()), id: \.element.id) { i, t in
                                TrackRow(track: t, showCover: true, showArtist: false) { mp.play(d.popular, at: i, model: model) }
                            }
                        }
                    }
                    if !d.albums.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            MusicHeader(L("Album"))
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: MusicMetrics.gridMin), spacing: 16, alignment: .top)], spacing: 22) {
                                ForEach(d.albums) { a in AlbumCard(album: a, width: nil, subtitle: a.year.map(String.init) ?? "") }
                            }
                            .padding(.horizontal, MusicMetrics.pad)
                        }
                    }
                    if let bio = d.info?.bio, !bio.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            MusicHeader(L("Om artisten"))
                            Text(bio).font(.callout).foregroundStyle(.secondary).lineLimit(bioOpen ? nil : 4)
                                .padding(.horizontal, MusicMetrics.pad)
                            Button(bioOpen ? L("Visa mindre") : L("Visa mer")) { withAnimation { bioOpen.toggle() } }
                                .font(.callout.weight(.semibold)).padding(.horizontal, MusicMetrics.pad)
                        }
                    }
                    if let rel = d.related, !rel.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            MusicHeader(L("Liknande artister"))
                            ScrollView(.horizontal, showsIndicators: false) {
                                LazyHStack(alignment: .top, spacing: 18) { ForEach(rel) { ArtistCard(artist: $0) } }
                                    .padding(.horizontal, MusicMetrics.pad)
                                    #if os(tvOS)
                                    .padding(.vertical, 30)
                                    #endif
                            }
                        }
                    }
                } else if failed {
                    retry
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(.bottom, 30)
        }
        .navigationTitle(name)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
    }

    /// Stor rund bild och namnet (som Plexamp och Apple Musik)
    private var hero: some View {
        VStack(spacing: 14) {
            let a = MArtist(id: artistId, name: name, albums: nil, coverAlbum: detail?.albums.first(where: { $0.cover })?.id, image: detail?.image)
            ArtImage(url: artistImageURL(model, a, w: 600), symbol: "music.mic") { model.imageFailed($0) }
                .frame(width: heroSize, height: heroSize)
                .clipShape(Circle())
                .shadow(color: .black.opacity(0.3), radius: 12, y: 6)
            Text(name).font(.largeTitle.bold()).multilineTextAlignment(.center).lineLimit(3).minimumScaleFactor(0.6)
            if let d = detail {
                let genres = (d.info?.genres ?? []).prefix(3).joined(separator: ", ")
                Text([d.albums.count == 1 ? L("1 album") : String(format: L("%d album"), d.albums.count), genres.isEmpty ? nil : genres]
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
        .padding(.horizontal, MusicMetrics.pad)
    }

    private var heroSize: CGFloat {
        #if os(tvOS)
        return 300
        #else
        return 190
        #endif
    }

    private var retry: some View {
        VStack(spacing: 12) {
            Text("Kunde inte hämta artisten. Kontrollera nätet och försök igen.").foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button("Försök igen") { Task { await load() } }
        }
        .frame(maxWidth: .infinity).padding()
    }

    /// Spela: populära låtarna och sedan albumens låtar (hämtas när man trycker), utan dubbletter
    private func playAll(_ d: MArtistDetail, shuffle: Bool) {
        Task {
            var tracks = d.popular
            var seen = Set(tracks.map(\.id))
            for a in d.albums.prefix(20) {
                guard let al: MAlbumDetail = try? await model.get("/api/music/albums/\(a.id)") else { continue }
                for t in al.trackList where !seen.contains(t.id) { tracks.append(t); seen.insert(t.id) }
            }
            guard !tracks.isEmpty else { return }
            mp.play(tracks, at: shuffle ? Int.random(in: 0..<tracks.count) : 0, model: model, shuffle: shuffle)
        }
    }

    private func load() async {
        failed = false
        await model.refreshImageToken()
        do { detail = try await model.get("/api/music/artists/\(artistId)") }
        catch { if !isCancellation(error) { failed = true } }
    }
}

// MARK: - Spellista och smart lista

/// En spellista eller smart lista: rubrik, Spela/Blanda och låtarna med omslag
struct TrackListView: View {
    enum Source: Hashable {
        case playlist(MPlaylist)
        case smart(MSmart, lib: Int)
    }
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    let source: Source
    @State private var tracks: [MTrack]?
    @State private var failed = false
    @State private var route: MusicRoute?

    private var title: String {
        switch source {
        case .playlist(let p): return p.name
        case .smart(let s, _): return s.name
        }
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                header.padding(.bottom, 18)
                if let t = tracks {
                    if t.isEmpty { Text("Listan är tom.").foregroundStyle(.secondary).padding(MusicMetrics.pad) }
                    ForEach(Array(t.enumerated()), id: \.offset) { i, tr in
                        TrackRow(track: tr, showCover: true, play: { mp.play(t, at: i, model: model) }, goTo: { route = $0 })
                    }
                } else if failed {
                    VStack(spacing: 12) {
                        Text("Kunde inte hämta listan. Kontrollera nätet och försök igen.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                        Button("Försök igen") { Task { await load() } }
                    }.frame(maxWidth: .infinity).padding()
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 30)
                }
            }
            .padding(.bottom, 30)
        }
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .navigationDestination(isPresented: Binding(get: { route != nil }, set: { if !$0 { route = nil } })) {
            if let r = route { MusicRouteView(route: r) }
        }
        .task { await load() }
    }

    private var header: some View {
        VStack(spacing: 14) {
            ZStack {
                LinearGradient(colors: isSmart ? [accent, .purple] : [.indigo, .teal], startPoint: .topLeading, endPoint: .bottomTrailing)
                Image(systemName: isSmart ? "sparkles" : "music.note.list").font(.system(size: 54, weight: .semibold)).foregroundStyle(.white)
            }
            .frame(width: 180, height: 180)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.3), radius: 12, y: 6)
            Text(title).font(.title.bold()).multilineTextAlignment(.center).lineLimit(3)
            if let t = tracks { Text(trackSummary(t.count, t.compactMap(\.duration).reduce(0, +))).font(.subheadline).foregroundStyle(.secondary) }
            if let t = tracks, !t.isEmpty {
                PlayShuffleButtons(play: { mp.play(t, at: 0, model: model) },
                                   shuffle: { mp.play(t, at: Int.random(in: 0..<t.count), model: model, shuffle: true) })
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, MusicMetrics.pad)
        .padding(.top, 10)
    }

    private var isSmart: Bool { if case .smart = source { return true } else { return false } }

    private func load() async {
        failed = false
        await model.refreshImageToken()
        do {
            switch source {
            case .playlist(let p):
                let d: MPlaylistDetail = try await model.get("/api/music/playlists/\(p.id)")
                tracks = d.trackList
            case .smart(let s, let lib):
                let d: MSmartDetail = try await model.get("/api/music/\(lib)/smart/\(s.id)")
                tracks = d.trackList
            }
        } catch { if !isCancellation(error) { failed = true } }
    }
}

/// En sida i musiken utifrån en MusicRoute (när den öppnas utan NavigationLink, t.ex. från en låts meny)
struct MusicRouteView: View {
    let route: MusicRoute
    var body: some View {
        switch route {
        case .album(let a): AlbumView(album: a)
        case .artist(let id, let name): ArtistView(artistId: id, name: name)
        case .playlist(let p): TrackListView(source: .playlist(p))
        case .smart(let s, let lib): TrackListView(source: .smart(s, lib: lib))
        }
    }
}

// MARK: - Sök

/// Sökresultatet i musiken: artister, album och låtar
struct MusicSearchResults: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var mp = MusicPlayer.shared
    let lib: Int
    let query: String
    @State private var result: MSearch?
    @State private var failed = false
    @State private var route: MusicRoute?

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 22) {
            if let r = result {
                if r.artists.isEmpty && r.albums.isEmpty && r.tracks.isEmpty {
                    Text(String(format: L("Inget hittades för ”%@”."), query)).foregroundStyle(.secondary).padding(.horizontal, MusicMetrics.pad)
                }
                if !r.artists.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        MusicHeader(L("Artister"))
                        ScrollView(.horizontal, showsIndicators: false) {
                            LazyHStack(alignment: .top, spacing: 18) { ForEach(r.artists) { ArtistCard(artist: $0) } }
                                .padding(.horizontal, MusicMetrics.pad)
                        }
                    }
                }
                if !r.albums.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        MusicHeader(L("Album"))
                        ScrollView(.horizontal, showsIndicators: false) {
                            LazyHStack(alignment: .top, spacing: 16) { ForEach(r.albums) { AlbumCard(album: $0) } }
                                .padding(.horizontal, MusicMetrics.pad)
                        }
                    }
                }
                if !r.tracks.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        MusicHeader(L("Låtar"))
                        ForEach(Array(r.tracks.prefix(30).enumerated()), id: \.element.id) { i, t in
                            TrackRow(track: t, showCover: true, play: { mp.play(Array(r.tracks.prefix(30)), at: i, model: model) }, goTo: { route = $0 })
                        }
                    }
                }
            } else if failed {
                Text("Sökningen gick inte. Kontrollera nätet och försök igen.").foregroundStyle(.secondary).padding(.horizontal, MusicMetrics.pad)
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 30)
            }
        }
        .navigationDestination(isPresented: Binding(get: { route != nil }, set: { if !$0 { route = nil } })) {
            if let r = route { MusicRouteView(route: r) }
        }
        .task(id: query) {
            // Vänta tills man slutat skriva en stund
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            failed = false
            do { result = try await model.get("/api/music/\(lib)/search", [URLQueryItem(name: "q", value: query)]) }
            catch { if !isCancellation(error) { failed = true } }
        }
    }
}
