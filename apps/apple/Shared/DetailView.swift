import SwiftUI

struct PlayRequest: Identifiable {
    let id = UUID()
    let itemId: Int
    let start: Double
    let audio: Int?
    let subtitle: SubtitleTrack?
    /// Blanda: blandnyckeln från /api/items/:id/shuffle – nästa avsnitt följer den blandade ordningen (ShuffleCore)
    var shuffle: String? = nil
}

/// Enkel väljare som fungerar på både iOS och tvOS (lista i ett ark).
struct OptionButton<T: Hashable>: View {
    let title: String
    let options: [(T, String)]
    @Binding var selection: T
    @State private var open = false
    private var currentLabel: String { options.first(where: { $0.0 == selection })?.1 ?? "–" }
    var body: some View {
        Button { open = true } label: {
            Label("\(title): \(currentLabel)", systemImage: "chevron.up.chevron.down")
        }
        .buttonStyle(.bordered)
        .sheet(isPresented: $open) {
            NavigationStack {
                List(options.indices, id: \.self) { i in
                    Button { selection = options[i].0; open = false } label: {
                        HStack { Text(options[i].1); Spacer(); if options[i].0 == selection { Image(systemName: "checkmark") } }
                    }
                }
                .navigationTitle(title)
            }
        }
    }
}

struct ItemDetailView: View {
    @EnvironmentObject var model: AppModel
    let id: Int
    @State private var item: MediaItem?
    @State private var error: String?
    @State private var play: PlayRequest?
    @State private var season: Int = -1
    @State private var audio: Int = -1
    /// Titelsidans förvalda ljudspår (profilens språk, StartCore.titleAudio) – skickas inte till /playback
    @State private var presetAudio: Int?
    /// Titelsidan har förvärmt Spela-knappens ström (iPhone/iPad, en gång per titelsida)
    @State private var warmed = false
    @State private var subtitle: String = ""
    /// Min lista efter att användaren tryckt (nil = som servern sa i item.inWatchlist)
    @State private var inList: Bool?
    /// Blanda gick inte att starta: texten under knapparna
    @State private var shuffleError: String?
    /// Efter Markera som sedd/osedd/ej påbörjad eller Ångra laddas titeln om (ListenMenu.swift)
    @ObservedObject private var listenGen = ListenActions.shared

    var body: some View {
        Group {
            if let it = item {
                ScrollView { content(it).padding(.bottom, 40) }
            } else if let e = error {
                Text(e).foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        }
        .navigationTitle(item?.title ?? "")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
        .fullScreenCover(item: $play, onDismiss: { Task { await load() } }) { req in
            PlayerScreen(request: req).environmentObject(model)
        }
    }

    @MainActor func load() async {
        do {
            let it: MediaItem = try await model.get("/api/items/\(id)")
            item = it
            inList = nil
            if season < 0 { season = it.next?.season ?? it.children?.first?.season ?? 1 }
            // Ljudspåret: profilens förval som webben och Android-appen. Det skickas bara om man valt ett annat – annars
            // väljer servern, så att förvärmningen och uppspelningen får samma ström (StartCore.playAudio)
            presetAudio = StartCore.titleAudio(defaultAudio: it.defaultAudio, tracks: it.audio, index: { $0.index }, isDefault: { $0.default == true })
            if audio < 0 { audio = presetAudio ?? -1 }
            if subtitle.isEmpty, let subs = it.subtitles {
                subtitle = (subs.first { $0.forced == true && $0.bitmap != true }
                            ?? subs.first { !model.subtitleLang.isEmpty && $0.lang == model.subtitleLang && $0.bitmap != true })?.id ?? "none"
            }
            #if os(iOS)
            // iPhone/iPad: ingen fokus att vänta på – förvärm det som Spela-knappen spelar när titelsidan öppnas
            // (en gång: load körs igen när spelaren stängs, då behövs ingen ström)
            if !warmed { warmed = true; warmPrimary(it) }
            #endif
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    /// Ljudspåret i frågan till /playback: inget när det är förvalet (servern väljer profilens språk)
    private var playAudio: Int? { StartCore.playAudio(chosen: audio >= 0 ? audio : nil, preset: presetAudio) }

    /// Det som Spela-knappen (Fortsätt, Spela eller nästa avsnitt) spelar: titel och position
    @MainActor private func primary(_ it: MediaItem) -> (id: Int, start: Double, own: Bool)? {
        if it.isShow {
            guard let n = it.next else { return nil }
            return (id: n.id, start: n.position ?? 0, own: false)
        }
        if let p = it.position, p > 30 { return (id: it.id, start: p, own: true) }
        return (id: it.id, start: 0, own: true)
    }

    /// Förvärm Spela-knappens ström (samma fråga som uppspelningen, Start.warm)
    @MainActor private func warmPrimary(_ it: MediaItem) {
        guard let p = primary(it) else { return }
        Start.warm(model, id: p.id, start: p.start, audio: p.own ? playAudio : nil, subtitle: p.own ? selectedSubtitle(it) : nil)
    }

    @MainActor @ViewBuilder func header(_ it: MediaItem) -> some View {
        ZStack(alignment: .bottomLeading) {
            let bg = model.backdropURL(it) ?? model.imageURL(it, landscape: true)
            AsyncImage(url: bg) { ph in
                if let img = ph.image { img.resizable().scaledToFill() }
                // Bilden gick inte att ladda: kanske bildtoken som inte gäller längre (AppModel.imageFailed)
                else if ph.error != nil { Color.secondary.opacity(0.15).onAppear { model.imageFailed(bg) } }
                else { Color.secondary.opacity(0.15) }
            }
            .frame(height: headerHeight).frame(maxWidth: .infinity).clipped()
            .overlay(LinearGradient(colors: [.clear, Color.black.opacity(0.85)], startPoint: .center, endPoint: .bottom))
            VStack(alignment: .leading, spacing: 6) {
                if it.isEpisode { Text("\(it.showTitle ?? "") · \(it.sxe)").font(.subheadline).foregroundStyle(.secondary) }
                Text(it.title).font(.largeTitle.bold()).lineLimit(2)
                HStack(spacing: 12) {
                    if let y = it.year { Text(String(y)) }
                    // Speltid före start (RuntimeCore): filmens eller avsnittets längd
                    if !it.isShow, let l = RuntimeCore.amount(it.length, tr: L) { Text(l) }
                    if let r = it.rating { Label(String(format: "%.1f", r), systemImage: "star.fill") }
                    if let h = it.hdr { Text(h.uppercased()).font(.caption.bold()).padding(.horizontal, 6).padding(.vertical, 2).overlay(RoundedRectangle(cornerRadius: 4).stroke()) }
                }
                .font(.subheadline).foregroundStyle(.secondary)
                if it.isShow {
                    // "3 säsonger · 24 avsnitt · ca 45 min per avsnitt"
                    if let line = showLine(it) { Text(line).font(.subheadline).foregroundStyle(.secondary) }
                } else {
                    // "38 min kvar · slutar 21:47" när titeln är påbörjad; sluttiden följer klockan medan sidan är öppen
                    TimelineView(.everyMinute) { ctx in
                        if let line = RuntimeCore.progressLine(RuntimeCore.movie(runtime: it.length, position: it.position, watched: it.watched, now: ctx.date, tr: L)) {
                            Text(line).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .padding()
        }
    }

    /// Seriens omfång: säsonger och avsnitt ur avsnittslistan som webben (utan specialavsnitt när det finns vanliga
    /// säsonger), annars serverns seasons och episodes; avsnittslängden är serverns median (episodeRuntime)
    private func showLine(_ it: MediaItem) -> String? {
        let c = RuntimeCore.counts(seasonsOf: (it.children ?? []).map { $0.season })
        return RuntimeCore.show(seasons: c?.seasons ?? it.seasons, episodes: c?.episodes ?? it.episodes,
                                episodeRuntime: it.episodeRuntime.map(Double.init), tr: L)
    }

    private var headerHeight: CGFloat {
        #if os(tvOS)
        return 520
        #else
        return 280
        #endif
    }

    @MainActor @ViewBuilder func content(_ it: MediaItem) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            header(it)
            if it.isShow { showContent(it) } else { mediaContent(it) }
        }
    }

    private func selectedSubtitle(_ it: MediaItem) -> SubtitleTrack? { it.subtitles?.first { $0.id == subtitle } }

    @MainActor @ViewBuilder func mediaContent(_ it: MediaItem) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                if let p = it.position, p > 30 {
                    Button { play = PlayRequest(itemId: it.id, start: p, audio: playAudio, subtitle: selectedSubtitle(it)) } label: {
                        Label("Fortsätt från \(formatTime(p))", systemImage: "play.fill")
                    }.buttonStyle(.borderedProminent)
                    .warmOnFocus(it.id, start: p, audio: playAudio, subtitle: selectedSubtitle(it))
                    Button("Börja om") { play = PlayRequest(itemId: it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it)) }
                        .buttonStyle(.bordered)
                        .warmOnFocus(it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it))
                } else {
                    Button { play = PlayRequest(itemId: it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it)) } label: {
                        Label("Spela", systemImage: "play.fill")
                    }.buttonStyle(.borderedProminent)
                    .warmOnFocus(it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it))
                }
            }
            // Samma val som i Fortsätt titta (ListenMenu.swift), utom Ta bort: här gör den samma sak som ej påbörjad.
            // Titeln laddas om efteråt, Ångra visas ovanför flikarna och fel visas i stället för att sväljas.
            HStack(spacing: 14) {
                let pos = it.position ?? 0
                let seen = it.watched == true
                ForEach(ListenMenuCore.choices(position: pos, done: seen, inShelf: false, kind: .item).filter { $0 != .remove }, id: \.self) { c in
                    Button {
                        Task { await ListenActions.shared.run(c, kind: .item, id: it.id, model: model, before: ListenPrev.item(position: pos, watched: seen)) }
                    } label: {
                        Label(ListenActions.title(c, .item, done: seen), systemImage: ListenActions.symbol(c))
                    }
                    .buttonStyle(.bordered)
                }
            }
            HStack(spacing: 14) {
                watchlistButton(it)
                #if os(iOS)
                // Konton utan rätt att ladda ner (rättigheter per användare) får 403 – visa inte knappen alls
                if model.user?.canDownload != false { DownloadButton(item: it) }
                #endif
            }
            HStack(spacing: 14) {
                if let a = it.audio, a.count > 1 {
                    OptionButton<Int>(title: L("Ljud"), options: a.map { ($0.index, $0.label) }, selection: $audio)
                }
                if let s = it.subtitles, !s.isEmpty {
                    OptionButton<String>(title: L("Undertext"), options: [("none", L("Inga"))] + s.map { ($0.id, $0.label) }, selection: $subtitle)
                }
            }
            if let o = it.overview { Text(o).font(.body).foregroundStyle(.secondary) }
            if let c = castLine(it.cast) { Text(c).font(.callout).foregroundStyle(.secondary) }
        }
        .padding(.horizontal)
    }

    @MainActor @ViewBuilder func showContent(_ it: MediaItem) -> some View {
        let eps = it.children ?? []
        let seasons = Array(Set(eps.compactMap { $0.season })).sorted()
        VStack(alignment: .leading, spacing: 16) {
            if let n = it.next {
                Button {
                    play = PlayRequest(itemId: n.id, start: n.position ?? 0, audio: nil, subtitle: nil)
                } label: {
                    Label(String(format: L((n.position ?? 0) > 0 ? "Fortsätt S%dE%d" : "Spela S%dE%d"), n.season ?? 0, n.episode ?? 0), systemImage: "play.fill")
                }
                .buttonStyle(.borderedProminent)
                .warmOnFocus(n.id, start: n.position ?? 0)
            }
            let mix = ShuffleCore.buttons(seasons: eps.map { $0.season }, season: season)
            HStack(spacing: 14) {
                // Blanda hela serien (som webben): servern slumpar första avsnittet, spelaren följer nyckeln
                if mix.show {
                    Button { Task { await shuffle(it, season: nil) } } label: { Label("Blanda", systemImage: "shuffle") }
                        .buttonStyle(.bordered)
                }
                watchlistButton(it)
            }
            if let e = shuffleError { Text(e).font(.callout).foregroundStyle(.red) }
            if let o = it.overview { Text(o).foregroundStyle(.secondary) }
            if let c = castLine(it.cast) { Text(c).font(.callout).foregroundStyle(.secondary) }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(seasons, id: \.self) { s in
                        Button(s == 0 ? L("Special") : String(format: L("Säsong %d"), s)) { season = s }
                            .buttonStyle(.bordered)
                            .tint(s == season ? accent : Color.secondary)
                    }
                }
            }
            if mix.season {
                Button { Task { await shuffle(it, season: season) } } label: { Label("Blanda säsongen", systemImage: "shuffle") }
                    .buttonStyle(.bordered)
            }
            ForEach(eps.filter { $0.season == season }) { e in
                Button {
                    play = PlayRequest(itemId: e.id, start: (e.position ?? 0) > 30 ? (e.position ?? 0) : 0, audio: nil, subtitle: nil)
                } label: {
                    HStack(alignment: .top, spacing: 14) {
                        PosterCard(item: e, landscape: true).frame(maxWidth: 250)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(e.episode ?? 0). \(e.title)").font(.headline)
                            // Avsnittets längd, tid kvar om det är påbörjat, eller Sedd (RuntimeCore)
                            let line = RuntimeCore.episode(runtime: e.length, position: e.position, watched: e.watched, tr: L)
                            if !line.isEmpty { Text(line).font(.caption).foregroundStyle(.secondary) }
                            if let o = e.overview { Text(o).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
                        }
                        Spacer()
                    }
                }
                .cardButton()
                .warmOnFocus(e.id, start: (e.position ?? 0) > 30 ? (e.position ?? 0) : 0)
            }
        }
        .padding(.horizontal)
    }
}

#if os(iOS)
struct DownloadButton: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var dl = Downloads.shared
    let item: MediaItem
    @State private var ask = false
    var body: some View {
        if dl.isDownloaded(item.id) {
            Button(role: .destructive) { dl.remove(item.id) } label: { Label("Ta bort nedladdning", systemImage: "trash") }.buttonStyle(.bordered)
        } else if let p = dl.active[item.id] {
            HStack { ProgressView(value: p).frame(width: 160); Text(p < 0.5 ? "Förbereder…" : "Laddar ner…").font(.caption) }
        } else {
            Button { ask = true } label: { Label("Ladda ner för offline", systemImage: "arrow.down.circle") }
                .buttonStyle(.bordered)
                .confirmationDialog("Kvalitet", isPresented: $ask) {
                    Button("Hög (1080p)") { dl.download(item, quality: "1080", model: model) }
                    Button("Mellan (720p)") { dl.download(item, quality: "720", model: model) }
                    Button("Låg (480p, sparar utrymme)") { dl.download(item, quality: "480", model: model) }
                }
        }
    }
}
#endif

// MARK: - Blanda

extension ItemDetailView {
    /// Blanda serien (season = nil) eller säsongen: första avsnittet från början med blandnyckeln (ShuffleCore)
    @MainActor func shuffle(_ it: MediaItem, season: Int?) async {
        do {
            let r: ShuffleStart = try await model.get(ShuffleCore.startPath(show: it.id), ShuffleCore.startQuery(season: season))
            guard let s = ShuffleCore.start(r) else { shuffleError = L("Det gick inte att blanda avsnitten. Försök igen."); return }
            shuffleError = nil
            play = PlayRequest(itemId: s.id, start: 0, audio: nil, subtitle: nil, shuffle: s.key)
        } catch {
            if !isCancellation(error) { shuffleError = error.localizedDescription }
        }
    }
}

// MARK: - Min lista

// (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)
extension ItemDetailView {
    /// Lägg till/ta bort i Min lista – bara filmer och serier, och bara när servern skickar inWatchlist
    @MainActor @ViewBuilder func watchlistButton(_ it: MediaItem) -> some View {
        if !it.isEpisode, let on = inList ?? it.inWatchlist {
            Button {
                Task {
                    do { try await model.setWatchlist(it.id, !on); inList = !on } catch {}
                }
            } label: {
                Label(on ? "I Min lista" : "Min lista", systemImage: on ? "checkmark" : "plus")
            }
            .buttonStyle(.bordered)
        }
    }
}
