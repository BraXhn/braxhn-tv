import SwiftUI

struct PlayRequest: Identifiable {
    let id = UUID()
    let itemId: Int
    let start: Double
    let audio: Int?
    let subtitle: SubtitleTrack?
}

/// Titelsidan (film, serie och avsnitt): bakgrundsbild med mjuk toning, logotyp eller titel, metadata, en stor
/// Spela/Fortsätt-knapp, diskreta ikonknappar, beskrivning, säsonger och avsnitt, skådespelare, liknande titlar och
/// uppgifter om filen. Utseendet kommer från designsystemet (Design.swift).
struct ItemDetailView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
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
    @State private var showTracks = false
    /// Sidan har rullats förbi bilden: navigationsraden får bakgrund och titel
    @State private var scrolled = false
    /// Efter Markera som sedd/osedd/ej påbörjad eller Ångra laddas titeln om (ListenMenu.swift)
    @ObservedObject private var listenGen = ListenActions.shared
    /// Filmens versioner (VersionCore, versionRow sist i filen), dialogen och ett fel när valet inte gick att spara
    @State private var versions: VersionsReply?
    @State private var showVersions = false
    @State private var versionError: String?
    /// Seriesidan: ljud och undertext per avsnitt (EpisodeTrackSheet i SubSearch.swift) och arket som är öppet
    @State private var epChoice = EpisodeChoices()

    var body: some View {
        GeometryReader { geo in
            let h = headerHeight(geo.size)
            Group {
                if let it = item {
                    ScrollView {
                        content(it, headerH: h, top: geo.safeAreaInsets.top)
                            .padding(.bottom, 90)
                            .background(GeometryReader { g in
                                Color.clear.preference(key: DetailScrollKey.self, value: g.frame(in: .named("detail")).minY)
                            })
                    }
                    .coordinateSpace(name: "detail")
                    #if os(tvOS)
                    .background(alignment: .top) {
                        TVBackdrop(url: backdrop(it), placeholder: backdropPlaceholder(it), height: h + geo.safeAreaInsets.top + 60, dimmed: scrolled)
                    }
                    #endif
                    .onPreferenceChange(DetailScrollKey.self) { y in
                        #if os(tvOS)
                        let s = y < -(h - geo.safeAreaInsets.top - 80)
                        if s != scrolled { withAnimation(.easeInOut(duration: 0.2)) { scrolled = s } }
                        #endif
                    }
                    #if os(iOS)
                    // Navigeringsraden får bakgrund och titel när texten under bilden når raden (inte först när hela
                    // bilden rullats bort): annars hamnar titeln, metadata och tillbakaknappen ovanpå varandra
                    .onPreferenceChange(DetailTextKey.self) { y in
                        let s = y < geo.safeAreaInsets.top + 52
                        if s != scrolled { withAnimation(.easeInOut(duration: 0.2)) { scrolled = s } }
                    }
                    #endif
                    .ignoresSafeArea(edges: .top)
                    #if os(iOS)
                    // Egen bakgrund bakom navigeringsraden när bilden rullats bort: på nyare iOS är raden genomskinlig
                    // och knapparna skulle annars hamna ovanpå texten
                    .overlay(alignment: .top) {
                        // Nästan heltäckande: .bar är också genomskinlig på nyare iOS
                        Rectangle().fill(DS.background.opacity(0.94))
                            .frame(height: geo.safeAreaInsets.top)
                            .ignoresSafeArea(edges: .top)
                            .opacity(scrolled ? 1 : 0)
                            .allowsHitTesting(false)
                    }
                    #endif
                } else if let e = error {
                    ErrorState(message: e) { Task { await load() } }.frame(maxHeight: .infinity)
                } else {
                    skeleton(h).ignoresSafeArea(edges: .top)
                }
            }
        }
        .navigationTitle(scrolled ? (item?.title ?? "") : "")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(scrolled ? .visible : .hidden, for: .navigationBar)
        #endif
        .task { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
        .fullScreenCover(item: $play, onDismiss: { Task { await load() } }) { req in
            PlayerScreen(request: req).environmentObject(model)
        }
        .sheet(isPresented: $showTracks) {
            if let it = item {
                TrackSheet(audioTracks: it.audio ?? [], subtitles: it.subtitles ?? [], audio: $audio, subtitle: $subtitle,
                           search: subSearchTarget(it), onGot: { await gotSubtitle($0) })
                    .environmentObject(model)
            }
        }
        .sheet(item: $epChoice.sheet) { s in
            EpisodeTrackSheet(episodeId: s.id, initial: epChoice.picks[s.id], onPick: { epChoice.picks[s.id] = $0 }).environmentObject(model)
        }
    }

    @MainActor func load() async {
        do {
            let it: MediaItem = try await model.get("/api/items/\(id)")
            item = it
            inList = nil
            if !it.isShow { versions = try? await model.get("/api/items/\(id)") }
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
        } catch { if !isCancellation(error) && item == nil { self.error = error.localizedDescription } }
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

    // MARK: Mått

    private var compact: Bool {
        #if os(tvOS)
        return false
        #else
        return sizeClass != .regular
        #endif
    }

    private func headerHeight(_ s: CGSize) -> CGFloat {
        #if os(tvOS)
        return 620
        #else
        if s.width < s.height { return min(max(s.width * 1.0, 340), 560) }
        return max(min(s.height * 0.72, s.width * 0.45), 280)
        #endif
    }

    // MARK: Bilden överst

    @MainActor @ViewBuilder func header(_ it: MediaItem, height: CGFloat) -> some View {
        ZStack(alignment: .bottom) {
            #if os(tvOS)
            // Apple TV: bilden ligger bakom hela sidan (TVBackdrop i body), ut till skärmens kanter
            Color.clear
            #else
            RemoteImage(url: backdrop(it), placeholder: backdropPlaceholder(it))
                .dsBackdropFade(from: 0.35, mid: 0.75, midOpacity: 0.8)
            LinearGradient(colors: [Color.black.opacity(0.5), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.25))
            #endif
            VStack(alignment: compact ? .center : .leading, spacing: DS.Space.s) {
                if it.isEpisode, let show = it.show {
                    NavigationLink(value: Route.item(show)) {
                        HStack(spacing: 4) {
                            Text(it.showTitle ?? "")
                            Image(systemName: "chevron.right").font(.caption.weight(.bold))
                        }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                    }
                    #if os(iOS)
                    .buttonStyle(.plain)
                    #endif
                }
                titleView(it)
                if let t = it.tagline, !t.isEmpty, !it.isEpisode {
                    Text(t).font(.subheadline).italic().foregroundStyle(.secondary).lineLimit(2)
                        .multilineTextAlignment(compact ? .center : .leading)
                }
                metaLine(it)
                techBadges(it)
            }
            .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            .dsPageMargin()
            .padding(.bottom, DS.Space.s)
            .background(GeometryReader { g in
                Color.clear.preference(key: DetailTextKey.self, value: g.frame(in: .named("detail")).minY)
            })
        }
        // minWidth 0: en bred bakgrund (scaledToFill) får inte göra sidan bredare än skärmen
        .frame(minWidth: 0, maxWidth: .infinity)
        .frame(height: height)
        .clipped()
    }

    @MainActor private func backdrop(_ it: MediaItem) -> URL? { model.backdropURL(it) ?? model.imageURL(it, landscape: true) }
    private func backdropPlaceholder(_ it: MediaItem) -> Color {
        placeholderColor(it.backdrop ? it.phBackdrop : it.phThumb ?? it.ph, title: it.title)
    }

    /// Logotypen (genomskinlig PNG) i mörkt läge när den finns, annars titeln
    @MainActor @ViewBuilder private func titleView(_ it: MediaItem) -> some View {
        let name = it.isEpisode ? "\(it.episode.map { "\($0). " } ?? "")\(it.title)" : it.title
        if it.logo == true, scheme == .dark, !it.isEpisode, let tok = model.imageToken,
           let u = model.url("/api/image/\(it.id)/logo", [URLQueryItem(name: "t", value: tok)]) {
            RemoteImage(url: u, placeholder: .clear, contentMode: .fit)
                .frame(maxWidth: 380)
                .frame(height: compact ? 90 : 120)
                .accessibilityLabel(Text(it.title))
                .accessibilityAddTraits(.isHeader)
        } else {
            Text(name)
                .font(compact ? .system(.title, design: .default).weight(.heavy) : DS.Font.hero)
                .multilineTextAlignment(compact ? .center : .leading)
                .lineLimit(3)
                .minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
        }
    }

    /// "2012 · 1 h 52 min · [15] · ★ 7.4 · Action, Drama" (serier: säsonger och avsnitt i stället för längden)
    @MainActor @ViewBuilder private func metaLine(_ it: MediaItem) -> some View {
        VStack(alignment: compact ? .center : .leading, spacing: 4) {
            HStack(spacing: DS.Space.s) {
                if let y = it.year { Text(String(y)) }
                // Speltid före start (RuntimeCore): filmens eller avsnittets längd
                if !it.isShow, let l = RuntimeCore.amount(it.length, tr: L) { Text(l) }
                if let c = it.cert ?? it.age.map(String.init), !c.isEmpty { MetaBadge(text: c) }
                if let r = it.rating, r > 0 {
                    HStack(spacing: 2) { Image(systemName: "star.fill").font(.caption).foregroundStyle(.yellow); Text(String(format: "%.1f", r)) }
                }
            }
            .font(DS.Font.meta)
            .foregroundStyle(.secondary)
            if it.isShow {
                // "3 säsonger · 24 avsnitt · ca 45 min per avsnitt"
                if let line = showLine(it) { Text(line).font(DS.Font.meta).foregroundStyle(.secondary) }
            }
            if let g = it.genres, !g.isEmpty {
                Text(g.prefix(3).joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }

    /// Bild och ljud: 4K, HDR10, 5.1, CC
    @ViewBuilder private func techBadges(_ it: MediaItem) -> some View {
        let res = BrowseCore.resolution(width: it.width, height: it.height)
        let hdr = BrowseCore.hdrLabel(it.hdr)
        let snd = BrowseCore.audioLabel(channels: (it.audio ?? []).compactMap(\.channels), names: (it.audio ?? []).compactMap(\.title))
        let cc = !(it.subtitles ?? []).isEmpty
        if res != nil || hdr != nil || snd != nil || cc {
            HStack(spacing: 6) {
                if let r = res { MetaBadge(text: r) }
                if let h = hdr { MetaBadge(text: h) }
                if let s = snd { MetaBadge(text: s) }
                if cc { MetaBadge(text: "CC") }
            }
        }
    }

    /// Seriens omfång: säsonger och avsnitt ur avsnittslistan som webben (utan specialavsnitt när det finns vanliga
    /// säsonger), annars serverns seasons och episodes; avsnittslängden är serverns median (episodeRuntime)
    private func showLine(_ it: MediaItem) -> String? {
        let c = RuntimeCore.counts(seasonsOf: (it.children ?? []).map { $0.season })
        return RuntimeCore.show(seasons: c?.seasons ?? it.seasons, episodes: c?.episodes ?? it.episodes,
                                episodeRuntime: it.episodeRuntime.map(Double.init), tr: L)
    }

    @MainActor @ViewBuilder func content(_ it: MediaItem, headerH: CGFloat, top: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.xl) {
            header(it, height: headerH)
            Group {
                if it.isShow { showContent(it) } else { mediaContent(it) }
            }
            .frame(maxWidth: compact ? .infinity : 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            extras(it)
        }
    }

    private func selectedSubtitle(_ it: MediaItem) -> SubtitleTrack? { it.subtitles?.first { $0.id == subtitle } }

    // MARK: Film och avsnitt

    @MainActor @ViewBuilder func mediaContent(_ it: MediaItem) -> some View {
        // Stor text på smal skärm: Fortsätt och Börja om under varandra, så att texten inte kortas av
        let stacked = compact && typeSize >= .xLarge
        let buttons = stacked ? AnyLayout(VStackLayout(spacing: DS.Space.s)) : AnyLayout(HStackLayout(spacing: DS.Space.m))
        VStack(alignment: .leading, spacing: DS.Space.l) {
            buttons {
                if let p = it.position, p > 30 {
                    Button { play = PlayRequest(itemId: it.id, start: p, audio: playAudio, subtitle: selectedSubtitle(it)) } label: {
                        Label("Fortsätt från \(formatTime(p))", systemImage: "play.fill").frame(maxWidth: compact ? .infinity : nil)
                    }
                    .dsPrimaryButton()
                    .warmOnFocus(it.id, start: p, audio: playAudio, subtitle: selectedSubtitle(it))
                    Button { play = PlayRequest(itemId: it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it)) } label: {
                        Label("Börja om", systemImage: "arrow.counterclockwise").frame(maxWidth: stacked ? .infinity : nil)
                    }
                    .dsSecondaryButton()
                    .warmOnFocus(it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it))
                } else {
                    Button { play = PlayRequest(itemId: it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it)) } label: {
                        Label("Spela", systemImage: "play.fill").frame(maxWidth: compact ? .infinity : nil)
                    }
                    .dsPrimaryButton()
                    .warmOnFocus(it.id, start: 0, audio: playAudio, subtitle: selectedSubtitle(it))
                }
            }
            // "38 min kvar · slutar 21:47" när titeln är påbörjad; sluttiden följer klockan medan sidan är öppen
            TimelineView(.everyMinute) { ctx in
                if let line = RuntimeCore.progressLine(RuntimeCore.movie(runtime: it.length, position: it.position, watched: it.watched, now: ctx.date, tr: L)) {
                    VStack(alignment: .leading, spacing: 6) {
                        ProgressLine(value: it.progress, height: 3).clipShape(Capsule())
                        Text(line).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            versionRow(it)
            // Samma val som i Fortsätt titta (ListenMenu.swift), utom Ta bort: här gör den samma sak som ej påbörjad.
            // Titeln laddas om efteråt, Ångra visas ovanför flikarna och fel visas i stället för att sväljas.
            HStack(alignment: .top, spacing: DS.Space.s) {
                let pos = it.position ?? 0
                let seen = it.watched == true
                ForEach(ListenMenuCore.choices(position: pos, done: seen, inShelf: false, kind: .item).filter { $0 != .remove }, id: \.self) { c in
                    IconAction(title: ListenActions.title(c, .item, done: seen), symbol: ListenActions.symbol(c)) {
                        Task { await ListenActions.shared.run(c, kind: .item, id: it.id, model: model, before: ListenPrev.item(position: pos, watched: seen)) }
                    }
                }
                watchlistButton(it)
                #if os(iOS)
                // Konton utan rätt att ladda ner (rättigheter per användare) får 403 – visa inte knappen alls
                if model.user?.canDownload != false { DownloadButton(item: it) }
                #endif
                IconAction(title: L("Ljud och text"), symbol: "captions.bubble") { showTracks = true }
                // Fel titel? (bara administratörer, inte avsnitt): välj rätt film i ett ark (Match.swift)
                MatchButton(item: it) { await load() }
            }
            .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            trackRow(it)
            if let o = it.overview, !o.isEmpty { ExpandableText(text: o) }
        }
        .dsPageMargin()
    }

    /// Ljud och undertext som ett tydligt menyval: "Ljud: Svenska · Undertext: Inga ›"
    @MainActor private func trackRow(_ it: MediaItem) -> some View {
        let a = (it.audio ?? []).first { $0.index == audio }
        let audioName = a.map(trackName) ?? L("Förvalt")
        let subName = selectedSubtitle(it)?.label ?? L("Inga")
        return Button { showTracks = true } label: {
            HStack(spacing: DS.Space.m) {
                Image(systemName: "speaker.wave.2").foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(String(format: L("Ljud: %@"), audioName)).lineLimit(1)
                    Text(String(format: L("Undertext: %@"), subName)).lineLimit(1).foregroundStyle(.secondary)
                }
                .font(.subheadline)
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .padding(DS.Space.m)
            .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
            .contentShape(Rectangle())
        }
        #if os(iOS)
        .buttonStyle(.plain)
        #endif
    }

    // MARK: Serie

    @MainActor @ViewBuilder func showContent(_ it: MediaItem) -> some View {
        let eps = it.children ?? []
        let seasons = Array(Set(eps.compactMap { $0.season })).sorted()
        VStack(alignment: .leading, spacing: DS.Space.l) {
            if let n = it.next {
                Button {
                    play = PlayRequest(itemId: n.id, start: n.position ?? 0, audio: epChoice.picks[n.id]?.audio, subtitle: epChoice.picks[n.id]?.subtitle)
                } label: {
                    Label(String(format: L((n.position ?? 0) > 0 ? "Fortsätt S%dE%d" : "Spela S%dE%d"), n.season ?? 0, n.episode ?? 0), systemImage: "play.fill")
                        .frame(maxWidth: compact ? .infinity : nil)
                }
                .dsPrimaryButton()
                .warmOnFocus(n.id, start: n.position ?? 0, audio: epChoice.picks[n.id]?.audio, subtitle: epChoice.picks[n.id]?.subtitle)
                episodeTrackRow(n)
            }
            HStack(alignment: .top, spacing: DS.Space.s) {
                watchlistButton(it)
                MatchButton(item: it) { await load() }
            }
            .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            if let o = it.overview, !o.isEmpty { ExpandableText(text: o) }
            seasonPicker(seasons, eps: eps)
                .padding(.top, DS.Space.s)
            LazyVStack(alignment: .leading, spacing: DS.Space.l) {
                ForEach(eps.filter { $0.season == season }) { e in
                    Button {
                        play = PlayRequest(itemId: e.id, start: (e.position ?? 0) > 30 ? (e.position ?? 0) : 0, audio: epChoice.picks[e.id]?.audio, subtitle: epChoice.picks[e.id]?.subtitle)
                    } label: {
                        EpisodeListRow(episode: e, compact: compact)
                    }
                    .cardButton()
                    .warmOnFocus(e.id, start: (e.position ?? 0) > 30 ? (e.position ?? 0) : 0, audio: epChoice.picks[e.id]?.audio, subtitle: epChoice.picks[e.id]?.subtitle)
                    // Håll inne: ljud och undertext för just det avsnittet, med Sök undertext…
                    .contextMenu {
                        Button { epChoice.sheet = EpisodeSheetId(id: e.id) } label: { Label(L("Ljud och undertext…"), systemImage: "captions.bubble") }
                    }
                }
            }
        }
        .dsPageMargin()
    }

    /// Säsongsväljaren: en meny på iPhone/iPad, knappar i rad på Apple TV
    @ViewBuilder private func seasonPicker(_ seasons: [Int], eps: [MediaItem]) -> some View {
        let name: (Int) -> String = { $0 == 0 ? L("Special") : String(format: L("Säsong %d"), $0) }
        let count = eps.filter { $0.season == season }.count
        #if os(tvOS)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack {
                ForEach(seasons, id: \.self) { s in
                    Button(name(s)) { season = s }
                        .buttonStyle(.bordered)
                        .tint(s == season ? accent : Color.secondary)
                }
            }
            .padding(.vertical, 20)
        }
        #else
        HStack(alignment: .firstTextBaseline) {
            if seasons.count > 1 {
                Menu {
                    ForEach(seasons, id: \.self) { s in
                        Button { season = s } label: {
                            if s == season { Label(name(s), systemImage: "checkmark") } else { Text(name(s)) }
                        }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text(name(season)).font(DS.Font.section)
                        Image(systemName: "chevron.down").font(.subheadline.weight(.bold))
                    }
                    .foregroundStyle(.primary)
                }
            } else {
                Text(name(season)).font(DS.Font.section)
            }
            Spacer()
            if count > 0 { Text(count == 1 ? L("1 avsnitt") : String(format: L("%d avsnitt"), count)).font(.subheadline).foregroundStyle(.secondary) }
        }
        #endif
    }

    // MARK: Skådespelare, liknande och uppgifter

    @MainActor @ViewBuilder private func extras(_ it: MediaItem) -> some View {
        if let cast = it.cast, !cast.isEmpty {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                SectionHeader(title: L("Skådespelare och team"))
                ShelfRow {
                    ForEach(Array(cast.prefix(30).enumerated()), id: \.offset) { _, c in
                        NavigationLink(value: Route.person(c.id, c.name)) {
                            PersonBubble(id: c.id, name: c.name, detail: castDetail(c), image: c.image ?? true)
                        }
                        .cardButton()
                    }
                }
            }
        }
        // Omdömen om filmen eller serien (inte avsnitt): snittet, allas omdömen och trådarna (Reviews.swift)
        if !it.isEpisode { ReviewsSection(itemId: it.id) }
        if let s = it.similar, !s.isEmpty {
            Shelf(title: L("Liknande"), items: s)
        }
        infoSection(it)
    }

    private func castDetail(_ c: CastMember) -> String? {
        switch c.role ?? "cast" {
        case "cast": return c.character
        case "director": return L("Regi")
        case "creator": return L("Skapare")
        case "writer": return L("Manus")
        default: return c.character
        }
    }

    private func infoRows(_ it: MediaItem) -> [(String, String)] {
        var rows: [(String, String)] = []
        if let o = it.originalTitle, !o.isEmpty, o != it.title { rows.append((L("Originaltitel"), o)) }
        let genres = (it.genres ?? []).joined(separator: ", ")
        if !genres.isEmpty { rows.append((L("Genrer"), genres)) }
        if let s = it.studio, !s.isEmpty { rows.append((L("Studio"), s)) }
        let audio = (it.audio ?? []).map(trackName).joined(separator: ", ")
        if !audio.isEmpty { rows.append((L("Ljud"), audio)) }
        let subs = (it.subtitles ?? []).map { $0.label }.joined(separator: ", ")
        if !subs.isEmpty { rows.append((L("Undertexter"), subs)) }
        var video: [String] = []
        if let r = BrowseCore.resolution(width: it.width, height: it.height) { video.append(r) }
        if let v = it.vcodec { video.append(v.uppercased()) }
        if let h = BrowseCore.hdrLabel(it.hdr) { video.append(h) }
        if !video.isEmpty { rows.append((L("Bild"), video.joined(separator: " · "))) }
        return rows
    }

    /// Uppgifter längst ned: originaltitel, studio, genrer, ljud, undertexter och filen
    @ViewBuilder private func infoSection(_ it: MediaItem) -> some View {
        let rows = infoRows(it)
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                Text("Information").font(DS.Font.section)
                VStack(alignment: .leading, spacing: DS.Space.s) {
                    ForEach(rows, id: \.0) { r in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.0).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Text(r.1).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .frame(maxWidth: 760, alignment: .leading)
            .dsPageMargin()
        }
    }

    private func skeleton(_ h: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.l) {
            SkeletonBlock(height: h, radius: 0)
            SkeletonBlock(height: 48, radius: DS.Radius.small).dsPageMargin()
            SkeletonBlock(width: 240, height: 14, radius: 4).dsPageMargin()
            SkeletonBlock(height: 60, radius: 4).dsPageMargin()
            Spacer()
        }
    }
}

/// Spårets namn med vanliga ord: språket i klartext och ljudtypen ("Engelska · 5.1", "Svenska · Kommentar").
/// Kodek, kanalantal och serverns tekniska etikett ("ENG · AAC · 2ch") visas bara i spelarens informationspanel.
func trackName(_ a: AudioStream) -> String {
    var name = L("Ljud")
    if let l = a.lang, let n = appLocale.localizedString(forLanguageCode: l), !n.isEmpty {
        name = n.prefix(1).uppercased() + n.dropFirst()
    } else if a.lang == nil || a.lang?.isEmpty == true {
        name = "\(L("Ljud")) \(a.index + 1)"
    }
    let t = (a.title ?? "").lowercased()
    if t.contains("comment") || t.contains("kommentar") { return "\(name) · \(L("Kommentar"))" }
    if t.contains("syntolk") || t.contains("descri") { return "\(name) · \(L("Syntolkning"))" }
    if let kind = BrowseCore.audioLabel(channels: a.channels.map { [$0] } ?? [], names: [a.title ?? ""]), kind != "Stereo", kind != "Mono" {
        return "\(name) · \(kind)"
    }
    return name
}

private struct DetailScrollKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// Var texten under bilden (titel, metadata) börjar, i sidans koordinater
private struct DetailTextKey: PreferenceKey {
    static var defaultValue: CGFloat = .infinity
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = min(value, nextValue()) }
}

/// Ett avsnitt i listan: stillbild med förlopp, nummer och namn, längd och beskrivning
struct EpisodeListRow: View {
    @EnvironmentObject var model: AppModel
    let episode: MediaItem
    var compact = true

    private var thumbWidth: CGFloat {
        #if os(tvOS)
        return 320
        #else
        return compact ? 148 : 220
        #endif
    }

    var body: some View {
        let e = episode
        HStack(alignment: .top, spacing: DS.Space.m) {
            Artwork(url: model.imageURL(e, landscape: true), title: e.title, ratio: 16.0 / 9.0,
                    placeholderHex: e.thumb ? e.phThumb : e.ph, progress: e.progress, watched: e.watched == true,
                    symbol: "play.rectangle")
                .overlay {
                    Image(systemName: "play.fill").font(.title3).foregroundStyle(.white)
                        .padding(10).background(.black.opacity(0.35), in: Circle())
                }
                .frame(width: thumbWidth)
            VStack(alignment: .leading, spacing: 4) {
                Text("\(e.episode ?? 0). \(e.title)").font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(2)
                // Avsnittets längd, tid kvar om det är påbörjat, eller Sedd (RuntimeCore)
                let line = RuntimeCore.episode(runtime: e.length, position: e.position, watched: e.watched, tr: L)
                if !line.isEmpty { Text(line).font(.caption).foregroundStyle(.secondary) }
                if let o = e.overview, !o.isEmpty { Text(o).font(.caption).foregroundStyle(.secondary).lineLimit(compact ? 3 : 4) }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        #if os(tvOS)
        .padding(12)
        #endif
    }
}

/// Ljud och undertext i ett ark: två listor med det valda markerat, och Sök undertext… (SubSearch.swift) för filen som
/// spelas. onGot får svaret efter en nedladdning (titeln laddas om och den nya undertexten förväljs).
struct TrackSheet: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject var model: AppModel
    let audioTracks: [AudioStream]
    let subtitles: [SubtitleTrack]
    @Binding var audio: Int
    @Binding var subtitle: String
    var search: SubSearchTarget? = nil
    var heading: String? = nil
    var onGot: ((SubDownloadReply) async -> Void)? = nil
    @State private var searching = false

    var body: some View {
        NavigationStack {
            List {
                if audioTracks.count > 1 {
                    Section("Ljud") {
                        ForEach(audioTracks) { a in
                            row(trackName(a), detail: nil, on: a.index == audio) { audio = a.index }
                        }
                    }
                }
                if !subtitles.isEmpty || search != nil {
                    Section("Undertext") {
                        row(L("Inga"), detail: nil, on: subtitle == "none" || subtitle.isEmpty) { subtitle = "none" }
                        ForEach(subtitles) { s in
                            row(s.label, detail: s.forced == true ? L("Tvingad") : nil, on: s.id == subtitle) { subtitle = s.id }
                        }
                        if search != nil {
                            Button { searching = true } label: {
                                Label(L("Sök undertext…"), systemImage: "magnifyingglass").foregroundStyle(DS.accent)
                            }
                        }
                    }
                }
            }
            .navigationTitle(heading ?? L("Ljud och undertext"))
            .navigationDestination(isPresented: $searching) {
                if let t = search {
                    ScrollView {
                        SubSearchView(target: t, download: { h in
                            let r = try await SubSearchCalls.download(model, id: t.id, h)
                            await onGot?(r)
                        }, done: { searching = false })
                        .padding()
                    }
                    .navigationTitle(L("Sök undertext"))
                }
            }
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Klar") { dismiss() } } }
            #endif
        }
        #if os(iOS)
        .presentationDetents([.medium, .large])
        #endif
    }

    private func row(_ title: String, detail: String?, on: Bool, _ pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(.primary)
                    if let d = detail, d != title { Text(d).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(DS.accent).fontWeight(.semibold) }
            }
            .contentShape(Rectangle())
        }
    }
}

#if os(iOS)
/// Ladda ner (ikonknapp på titelsidan): kvalitet väljs i en fråga, förloppet visas som en ring
struct DownloadButton: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var dl = Downloads.shared
    let item: MediaItem
    @State private var ask = false
    @State private var askRemove = false
    var body: some View {
        if dl.isDownloaded(item.id) {
            Button { askRemove = true } label: { IconActionLabel(title: L("Nedladdad"), symbol: "checkmark.circle.fill", active: true) }
                .buttonStyle(.plain)
                .confirmationDialog("Ta bort nedladdning", isPresented: $askRemove) {
                    Button("Ta bort nedladdning", role: .destructive) { dl.remove(item.id) }
                }
        } else if let p = dl.active[item.id] {
            VStack(spacing: 6) {
                ZStack {
                    Circle().stroke(DS.surfaceStrong, lineWidth: 3)
                    Circle().trim(from: 0, to: max(0.03, p)).stroke(DS.accent, style: StrokeStyle(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90))
                }
                .frame(width: 24, height: 24)
                .frame(height: 28)
                Text(p < 0.5 ? L("Förbereder…") : L("Laddar ner…")).font(.caption2.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(minWidth: 64, maxWidth: 96)
            .animation(.linear, value: p)
        } else {
            Button { ask = true } label: { IconActionLabel(title: L("Ladda ner"), symbol: "arrow.down.circle") }
                .buttonStyle(.plain)
                .confirmationDialog("Kvalitet", isPresented: $ask) {
                    Button("Hög (1080p)") { dl.download(item, quality: "1080", model: model) }
                    Button("Mellan (720p)") { dl.download(item, quality: "720", model: model) }
                    Button("Låg (480p, sparar utrymme)") { dl.download(item, quality: "480", model: model) }
                }
        }
    }
}
#endif

// MARK: - Min lista

// (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)
extension ItemDetailView {
    /// Lägg till/ta bort i Min lista – bara filmer och serier, och bara när servern skickar inWatchlist
    @MainActor @ViewBuilder func watchlistButton(_ it: MediaItem) -> some View {
        if !it.isEpisode, let on = inList ?? it.inWatchlist {
            IconAction(title: on ? L("I Min lista") : L("Min lista"), symbol: on ? "checkmark" : "plus", active: on) {
                Task {
                    do { try await model.setWatchlist(it.id, !on); inList = !on } catch {}
                }
            }
        }
    }
}

// MARK: - Version

// (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)
extension ItemDetailView {
    /// Flera versioner av filmen (t.ex. en hel fil och samma film i två delar): "Version: 1080p · 1 h 32 min ›" och en
    /// dialog med Automatiskt och varje version. Valet sparas för profilen (PUT /api/items/:id/version) och uppspelningen
    /// använder det av sig själv. På Apple TV syns knappen under Spela.
    @MainActor @ViewBuilder func versionRow(_ it: MediaItem) -> some View {
        if let title = VersionCore.button(versions, tr: L) {
            VStack(alignment: .leading, spacing: 4) {
                Button { showVersions = true } label: {
                    HStack(spacing: DS.Space.m) {
                        Image(systemName: "film.stack").foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title).lineLimit(1)
                            if let place = VersionCore.current(versions).flatMap(VersionCore.place) {
                                Text(place).lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
                            }
                        }
                        .font(.subheadline)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(DS.Space.m)
                    .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
                    .contentShape(Rectangle())
                }
                #if os(iOS)
                .buttonStyle(.plain)
                #endif
                .accessibilityHint(Text(L("Välj vilken fil som spelas. Valet sparas för din profil.")))
                if let e = versionError { Text(e).font(.footnote).foregroundStyle(.red) }
            }
            .confirmationDialog(L("Version"), isPresented: $showVersions, titleVisibility: .visible) {
                Button((VersionCore.isPicked(nil, versions) ? "✓ " : "") + L("Automatiskt")) { pickVersion(it, nil) }
                ForEach(VersionCore.choices(versions)) { v in
                    Button((VersionCore.isPicked(v.id, versions) ? "✓ " : "") + VersionCore.text(v, tr: L)) { pickVersion(it, v.id) }
                }
                Button(L("Avbryt"), role: .cancel) {}
            } message: {
                Text(L("Välj vilken fil som spelas. Valet sparas för din profil."))
            }
        }
    }

    /// Spara valet och ladda om titeln: längden, ljudspåren och undertexterna gäller den valda filen
    @MainActor func pickVersion(_ it: MediaItem, _ pick: Int?) {
        Task {
            do {
                try await model.put(VersionCore.path(it.id), VersionCore.body(pick))
                versionError = nil
                audio = -1; subtitle = ""
                await load()
            } catch { versionError = L("Valet kunde inte sparas. Försök igen.") }
        }
    }
}

// MARK: - Sök undertext… på titelsidan

// (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)
extension ItemDetailView {
    /// Filen som undertexten söks och hämtas för: versionen som visas och spelas (VersionCore), annars titeln
    @MainActor func subSearchFile(_ it: MediaItem) -> Int { versions?.version ?? it.id }

    /// Vad Sök undertext… söker för: filen och titeln som fritexten förifylls med (för avsnitt seriens)
    @MainActor func subSearchTarget(_ it: MediaItem) -> SubSearchTarget {
        SubSearchTarget(id: subSearchFile(it), title: SubSearchCore.prefill(title: it.title, showTitle: it.showTitle, episode: it.isEpisode))
    }

    /// Efter en nedladdning: titeln laddas om och den nya undertexten förväljs, så att den används när filmen startar
    @MainActor func gotSubtitle(_ r: SubDownloadReply) async {
        await load()
        guard let it = item else { return }
        let ids = (it.subtitles ?? []).map(\.id)
        let keys = r.id == nil ? await SubSearchCalls.keys(model, id: subSearchFile(it)) : [:]
        if let id = SubSearchCore.preselect(reply: r, ids: ids, keys: keys) { subtitle = id }
    }

    /// Seriesidan under Spela: "Undertext: Automatisk ›" för avsnittet som Spela-knappen spelar
    @MainActor func episodeTrackRow(_ e: MediaItem) -> some View {
        let pick = epChoice.picks[e.id]
        return Button { epChoice.sheet = EpisodeSheetId(id: e.id) } label: {
            HStack(spacing: DS.Space.m) {
                Image(systemName: "captions.bubble").foregroundStyle(.secondary)
                Text(String(format: L("Undertext: %@"), pick?.subtitle?.label ?? L("Automatisk"))).lineLimit(1).font(.subheadline)
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .padding(DS.Space.m)
            .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
            .contentShape(Rectangle())
        }
        #if os(iOS)
        .buttonStyle(.plain)
        #endif
        .accessibilityHint(Text(L("Välj undertext för avsnittet, eller sök en på nätet")))
    }
}
