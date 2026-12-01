import SwiftUI

// Sök i musiken, artistsidor, egna spellistor och låtradio i iPhone-, iPad- och Apple TV-appen. Samma anrop som webben
// (web/js/views/music.js) och Expo-appen (apps/expo/src/screens/Music.tsx). Vad som skickas och hur radion fylls på:
// MusicBrowseCore.swift. Musikfliken (MusicView) och albumsidan (AlbumView) finns i Music.swift.

// MARK: - Modeller (matchar /api/music)

/// En artist i sökresultatet (GET /api/music/:lib/search: bara id och namn)
struct MArtistRef: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
}

/// En artist i listan (GET /api/music/:lib/artists)
struct MArtist: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    let albums: Int?
    /// Artistens senaste album med omslag (bilden i listan)
    let coverAlbum: Int?
    enum CodingKeys: String, CodingKey { case id, name, albums, coverAlbum = "cover_album" }
}

/// Artistsidan (GET /api/music/artists/:arid): albumen (nyast först) och de mest spelade låtarna
struct MArtistDetail: Decodable {
    let id: Int
    let name: String
    let albums: [MAlbum]
    let popular: [MTrack]
}

/// GET /api/music/:lib/search
struct MSearch: Decodable {
    let artists: [MArtistRef]
    let albums: [MAlbum]
    let tracks: [MTrack]
}

/// En egen spellista (GET /api/music/playlists)
struct MPlaylist: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    let tracks: Int?
    let duration: Double?
}

/// GET /api/music/playlists/:pid
struct MPlaylistDetail: Decodable {
    let id: Int
    let name: String
    let trackList: [MTrack]
}

/// POST /api/music/radio: radions låtar (sonic = false när ljudanalysen inte är klar: låtarna väljs då efter artist och genre)
struct MRadioReply: Decodable {
    let name: String?
    let sonic: Bool?
    let trackList: [MTrack]
}

/// Artistsidan öppnas med id och namn (från sökningen, artistlistan och albumsidan)
struct MArtistLink: Hashable {
    let id: Int
    let name: String
}

/// Sidorna som musikfliken länkar till
enum MusicPage: Hashable {
    case artists(lib: Int)
    case playlists
}

// MARK: - Låtradio och låtens meny

/// Startar låtradion från en låt, ett album eller en artist (MusicPlayer.startRadio); ett fel visas i appens ruta
@MainActor
func startRadio(_ seed: MusicRadio.Seed, name: String, model: AppModel) {
    Task {
        do { try await MusicPlayer.shared.startRadio(seed, name: name, model: model) }
        catch { if !isCancellation(error) { model.notice = error.localizedDescription } }
    }
}

/// Det som låtens meny öppnar på en sida (Lägg till i spellista). Varje sida med låtar har en egen (trackActions).
@MainActor
final class TrackActions: ObservableObject {
    struct Adding: Identifiable {
        let id = UUID()
        let trackIds: [Int]
    }
    @Published var adding: Adding?
    func addToPlaylist(_ ids: [Int]) { if !ids.isEmpty { adding = Adding(trackIds: ids) } }
}

private struct TrackActionsModifier: ViewModifier {
    @EnvironmentObject var model: AppModel
    @ObservedObject var actions: TrackActions
    func body(content: Content) -> some View {
        content
            .environmentObject(actions)
            .sheet(item: $actions.adding) { a in AddToPlaylistSheet(trackIds: a.trackIds).environmentObject(model) }
    }
}

extension View {
    /// Sidan har låtar med meny (MusicTrackRow): väljaren för spellistor visas härifrån
    func trackActions(_ a: TrackActions) -> some View { modifier(TrackActionsModifier(actions: a)) }
}

/// En låt i en lista: trycket spelar listan från låten. Låtens meny (⋯ och håll inne på iPhone och iPad, håll inne på
/// Apple TV): Starta låtradio, Lägg till i spellista och – i en egen spellista – Ta bort ur spellistan.
/// number = spårnumret (albumsidan); utan visas omslag och artist.
struct MusicTrackRow: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var actions: TrackActions
    @ObservedObject private var mp = MusicPlayer.shared
    let tracks: [MTrack]
    let index: Int
    var number: String? = nil
    var onRemove: (() -> Void)? = nil

    var body: some View {
        let track = tracks[index]
        HStack(spacing: 8) {
            playButton(track)
            #if os(iOS)
            Menu { menu(track) } label: {
                Image(systemName: "ellipsis").frame(width: 32, height: 32).contentShape(Rectangle())
            }
            .accessibilityLabel(Text("Mer om låten"))
            #endif
        }
    }

    /// Trycket spelar listan från låten; håll inne öppnar låtens meny
    private func playButton(_ track: MTrack) -> some View {
        Button { mp.play(tracks, at: index, model: model) } label: {
            HStack(spacing: 12) {
                if let n = number {
                    Text(n).foregroundStyle(.secondary).frame(width: 28, alignment: .leading)
                } else {
                    coverView(model, albumId: track.albumId, has: track.cover, size: 40)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(track.title).foregroundStyle(mp.current?.id == track.id ? accent : .primary).lineLimit(1)
                    if number == nil, let a = track.artist { Text(a).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
                Text(formatTime(track.duration ?? 0)).foregroundStyle(.secondary).font(.caption)
            }
            .contentShape(Rectangle())
        }
        #if os(iOS)
        .buttonStyle(.plain)
        #endif
        .contextMenu { menu(track) }
    }

    @ViewBuilder private func menu(_ track: MTrack) -> some View {
        Button { startRadio(.init(trackId: track.id), name: track.title, model: model) } label: {
            Label("Starta låtradio", systemImage: "dot.radiowaves.left.and.right")
        }
        Button { actions.addToPlaylist([track.id]) } label: {
            Label("Lägg till i spellista", systemImage: "text.badge.plus")
        }
        if let onRemove {
            Button(role: .destructive, action: onRemove) { Label("Ta bort ur spellistan", systemImage: "minus.circle") }
        }
    }
}

/// Albumkort (omslag, titel, artist) som öppnar albumsidan
struct MusicAlbumCard: View {
    @EnvironmentObject var model: AppModel
    let album: MAlbum
    let size: CGFloat
    var body: some View {
        NavigationLink(value: album) {
            VStack(alignment: .leading, spacing: 4) {
                coverView(model, albumId: album.id, has: album.cover, size: size)
                Text(album.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(album.artist ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }.frame(width: size)
        }
        .cardButton()
    }
}

// MARK: - Sök

/// Sökresultatet i musikfliken (GET /api/music/:lib/search): artister, album och låtar. Söker 0,3 s efter sista
/// tangenten, som appens sökning bland filmer och serier.
struct MusicSearchResults: View {
    @EnvironmentObject var model: AppModel
    let lib: Int
    let query: String
    let size: CGFloat
    @State private var result: MSearch?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let e = error {
                Text(e).foregroundStyle(.secondary).padding(.horizontal)
            } else if let r = result {
                if r.artists.isEmpty && r.albums.isEmpty && r.tracks.isEmpty {
                    Text("Inga träffar").foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(40)
                }
                if !r.artists.isEmpty {
                    Text("Artister").font(.title3.bold()).padding(.horizontal)
                    ForEach(r.artists) { a in
                        NavigationLink(value: MArtistLink(id: a.id, name: a.name)) {
                            Label(a.name, systemImage: "music.mic").frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.horizontal)
                    }
                }
                if !r.albums.isEmpty {
                    Text("Album").font(.title3.bold()).padding(.horizontal)
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 16) { ForEach(r.albums) { MusicAlbumCard(album: $0, size: size) } }.padding(.horizontal)
                        #if os(tvOS)
                            .padding(.vertical, 30)
                        #endif
                    }
                }
                if !r.tracks.isEmpty {
                    Text("Låtar").font(.title3.bold()).padding(.horizontal)
                    LazyVStack(alignment: .leading, spacing: 10) {
                        ForEach(r.tracks.indices, id: \.self) { i in MusicTrackRow(tracks: r.tracks, index: i) }
                    }.padding(.horizontal)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(40)
            }
        }
        .task(id: query) { await search() }
    }

    private func search() async {
        try? await Task.sleep(nanoseconds: 300_000_000)
        guard !Task.isCancelled else { return }
        let q = query
        do {
            let r: MSearch = try await model.get("/api/music/\(lib)/search", [URLQueryItem(name: "q", value: q)])
            if q == query { result = r; error = nil }
        } catch {
            if !isCancellation(error) { self.error = error.localizedDescription }
        }
    }
}

// MARK: - Artister

/// Alla artister i biblioteket (GET /api/music/:lib/artists)
struct ArtistsView: View {
    @EnvironmentObject var model: AppModel
    let lib: Int
    @State private var artists: [MArtist]?
    @State private var error: String?

    var body: some View {
        List {
            if let e = error { Text(e).foregroundStyle(.secondary) }
            if artists == nil && error == nil { ProgressView() }
            ForEach(artists ?? []) { a in
                NavigationLink(value: MArtistLink(id: a.id, name: a.name)) {
                    HStack(spacing: 12) {
                        coverView(model, albumId: a.coverAlbum, has: a.coverAlbum != nil, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.name).lineLimit(1)
                            if let n = a.albums { Text("\(n) album").font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
        }
        .navigationTitle("Artister")
        .task { await load() }
    }

    private func load() async {
        do {
            let l: [MArtist] = try await model.get("/api/music/\(lib)/artists")
            artists = l
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

/// Artistsidan (GET /api/music/artists/:arid): Spela populära, Låtradio, de populäraste låtarna och albumen
struct ArtistView: View {
    @EnvironmentObject var model: AppModel
    @StateObject private var actions = TrackActions()
    let artist: MArtistLink
    @State private var detail: MArtistDetail?
    @State private var error: String?

    var body: some View {
        List {
            VStack(alignment: .leading, spacing: 8) {
                Text(artist.name).font(.title2.bold())
                if let d = detail { Text("\(d.albums.count) album").foregroundStyle(.secondary) }
                HStack {
                    Button { if let d = detail, !d.popular.isEmpty { MusicPlayer.shared.play(d.popular, at: 0, model: model) } } label: {
                        Label("Spela populära", systemImage: "play.fill")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(detail?.popular.isEmpty ?? true)
                    Button { startRadio(.init(artistId: artist.id), name: artist.name, model: model) } label: {
                        Label("Låtradio", systemImage: "dot.radiowaves.left.and.right")
                    }
                    .buttonStyle(.bordered)
                }
            }
            if let e = error { Text(e).foregroundStyle(.secondary) }
            if let d = detail, !d.popular.isEmpty {
                Section("Populärt") {
                    ForEach(d.popular.indices, id: \.self) { i in MusicTrackRow(tracks: d.popular, index: i) }
                }
            }
            if let d = detail, !d.albums.isEmpty {
                Section("Album") {
                    ForEach(d.albums) { a in
                        NavigationLink(value: a) {
                            HStack(spacing: 12) {
                                coverView(model, albumId: a.id, has: a.cover, size: 56)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(a.title).lineLimit(2)
                                    if let y = a.year { Text(String(y)).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(artist.name)
        .trackActions(actions)
        .task { await load() }
    }

    private func load() async {
        do {
            detail = try await model.get("/api/music/artists/\(artist.id)")
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

// MARK: - Spellistor

/// Profilens egna spellistor (GET /api/music/playlists) och Ny spellista (POST /api/music/playlists)
struct PlaylistsView: View {
    @EnvironmentObject var model: AppModel
    @State private var lists: [MPlaylist]?
    @State private var error: String?
    @State private var naming = false
    @State private var name = ""

    var body: some View {
        List {
            Button { name = ""; naming = true } label: { Label("Ny spellista", systemImage: "plus") }
            if let e = error { Text(e).foregroundStyle(.secondary) }
            if let l = lists, l.isEmpty {
                Text("Inga spellistor ännu. Skapa en här, eller lägg till en låt från låtens meny.").foregroundStyle(.secondary)
            }
            if lists == nil && error == nil { ProgressView() }
            ForEach(lists ?? []) { p in
                NavigationLink(value: p) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(p.name).lineLimit(1)
                        Text("\(p.tracks ?? 0) låtar").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Spellistor")
        .alert("Ny spellista", isPresented: $naming) {
            TextField("Namn", text: $name)
            Button("Skapa") { Task { await create() } }
            Button("Avbryt", role: .cancel) {}
        }
        .task { await load() }
    }

    private func load() async {
        do {
            let l: [MPlaylist] = try await model.get("/api/music/playlists")
            lists = l
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    private func create() async {
        guard let body = PlaylistEdit.create(name: name) else { return }
        do {
            try await model.post("/api/music/playlists", body)
            await load()
        } catch { if !isCancellation(error) { model.notice = error.localizedDescription } }
    }
}

/// En egen spellista (GET /api/music/playlists/:pid): Spela, Blanda, ta bort en låt (svep eller låtens meny: PUT med
/// listan utan låten, som webben) och Ta bort spellistan (DELETE)
struct PlaylistView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var actions = TrackActions()
    let playlist: MPlaylist
    @State private var tracks: [MTrack]?
    @State private var error: String?
    @State private var askDelete = false

    var body: some View {
        List {
            VStack(alignment: .leading, spacing: 8) {
                Text(playlist.name).font(.title2.bold())
                if let t = tracks { Text("\(t.count) låtar").foregroundStyle(.secondary) }
                HStack {
                    Button { if let t = tracks, !t.isEmpty { MusicPlayer.shared.play(t, at: 0, model: model) } } label: { Label("Spela", systemImage: "play.fill") }
                        .buttonStyle(.borderedProminent)
                    Button { if let t = tracks, !t.isEmpty { MusicPlayer.shared.play(t.shuffled(), at: 0, model: model) } } label: { Label("Blanda", systemImage: "shuffle") }
                        .buttonStyle(.bordered)
                    Button(role: .destructive) { askDelete = true } label: { Label("Ta bort", systemImage: "trash") }
                        .buttonStyle(.bordered)
                }
            }
            if let e = error { Text(e).foregroundStyle(.secondary) }
            if let t = tracks, t.isEmpty {
                Text("Spellistan är tom. Lägg till låtar från låtens meny.").foregroundStyle(.secondary)
            }
            ForEach(Array((tracks ?? []).enumerated()), id: \.offset) { i, _ in
                MusicTrackRow(tracks: tracks ?? [], index: i, onRemove: { Task { await remove(IndexSet(integer: i)) } })
            }
            #if os(iOS)
            .onDelete { o in Task { await remove(o) } }
            #endif
        }
        .navigationTitle(playlist.name)
        .confirmationDialog(Text("Ta bort spellistan?"), isPresented: $askDelete, titleVisibility: .visible) {
            Button("Ta bort", role: .destructive) { Task { await deleteList() } }
            Button("Avbryt", role: .cancel) {}
        }
        .trackActions(actions)
        .task { await load() }
    }

    private func load() async {
        do {
            let d: MPlaylistDetail = try await model.get("/api/music/playlists/\(playlist.id)")
            tracks = d.trackList
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    /// Låten försvinner direkt; går ändringen inte att spara hämtas listan igen och felet visas
    private func remove(_ offsets: IndexSet) async {
        guard let t = tracks, let body = PlaylistEdit.remove(t.map(\.id), at: offsets) else { return }
        tracks = t.enumerated().filter { !offsets.contains($0.offset) }.map(\.element)
        do {
            try await model.put("/api/music/playlists/\(playlist.id)", body)
        } catch {
            if !isCancellation(error) { model.notice = error.localizedDescription }
            await load()
        }
    }

    private func deleteList() async {
        do {
            try await model.delete("/api/music/playlists/\(playlist.id)")
            dismiss()
        } catch { if !isCancellation(error) { model.notice = error.localizedDescription } }
    }
}

/// Lägg till låtar i en spellista (låtens meny, albumets knapp): en befintlig (POST …/tracks) eller en ny med låtarna
struct AddToPlaylistSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let trackIds: [Int]
    @State private var lists: [MPlaylist]?
    @State private var name = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Ny spellista", text: $name)
                    Button("Skapa och lägg till") { Task { await create() } }
                        .disabled(PlaylistEdit.name(name) == nil || busy)
                }
                if let e = error { Text(e).foregroundStyle(.orange) }
                Section("Spellistor") {
                    if lists == nil && error == nil { ProgressView() }
                    ForEach(lists ?? []) { p in
                        Button { Task { await add(p) } } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).lineLimit(1)
                                Text("\(p.tracks ?? 0) låtar").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .disabled(busy)
                    }
                }
            }
            .navigationTitle("Lägg till i spellista")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            let l: [MPlaylist] = try await model.get("/api/music/playlists")
            lists = l
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    private func add(_ p: MPlaylist) async {
        guard let body = PlaylistEdit.add(trackIds) else { return }
        busy = true
        defer { busy = false }
        do {
            try await model.post("/api/music/playlists/\(p.id)/tracks", body)
            dismiss()
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    private func create() async {
        guard let body = PlaylistEdit.create(name: name, trackIds: trackIds) else { return }
        busy = true
        defer { busy = false }
        do {
            try await model.post("/api/music/playlists", body)
            dismiss()
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}
