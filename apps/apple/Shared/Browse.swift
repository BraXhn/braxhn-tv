import SwiftUI

// Bläddrandet: korten och hyllorna, rutnätet, biblioteket (sortering, filter, bokstavsregister), sökningen,
// listorna bakom "Visa alla" och personsidan. Utseendet kommer från designsystemet (Design.swift), logiken från
// BrowseCore.swift.

// MARK: - Kort och hyllor

struct PosterCard: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) private var size
    let item: MediaItem
    var landscape = false
    /// I ett rutnät: kortet fyller kolumnens bredd
    var fill = false

    private var title: String { landscape && item.isEpisode ? (item.showTitle ?? item.title) : item.title }

    private var subtitle: String {
        if landscape && item.isEpisode { return [item.sxe, item.title].filter { !$0.isEmpty }.joined(separator: " · ") }
        // Påbörjad film i Fortsätt titta: tid kvar
        if landscape, !item.isShow, let rest = RuntimeCore.remaining(runtime: item.length, position: item.position, watched: item.watched),
           let a = RuntimeCore.amount(rest, tr: L) { return String(format: L("%@ kvar"), a) }
        return item.subtitleLine
    }

    private var unwatched: Int? {
        guard item.isShow, let n = item.episodes, let w = item.watchedEpisodes, w > 0 else { return nil }
        return n - w > 0 ? n - w : nil
    }

    private var placeholder: String? {
        landscape ? (item.thumb ? item.phThumb : item.phBackdrop ?? item.ph) : item.ph
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Artwork(url: model.imageURL(item, landscape: landscape), title: item.showTitle ?? item.title,
                    ratio: landscape ? 16.0 / 9.0 : 2.0 / 3.0, placeholderHex: placeholder,
                    progress: item.progress, watched: item.watched == true, unwatchedCount: unwatched,
                    symbol: item.isShow ? "tv" : item.isEpisode ? "play.rectangle" : "film")
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(DS.Font.cardTitle).foregroundStyle(.primary).lineLimit(1)
                Text(subtitle).font(DS.Font.cardSubtitle).foregroundStyle(.secondary).lineLimit(1)
            }
            #if os(tvOS)
            .padding(.horizontal, 6).padding(.bottom, 6)
            #endif
        }
        .frame(width: fill ? nil : DS.cardWidth(landscape: landscape, size))
        .frame(maxWidth: fill ? .infinity : nil, alignment: .leading)
        .contentShape(Rectangle())
    }
}

func hueFor(_ s: String) -> Double {
    var h = 0
    for c in s.unicodeScalars { h = (h * 31 + Int(c.value)) % 360 }
    return Double(h) / 360
}

/// En horisontell hylla med rubrik och "Visa alla"
struct Shelf: View {
    let title: String
    let items: [MediaItem]
    var landscape = false
    /// Sidan med hela listan (nil = en sida med de här titlarna när de är fler än som syns)
    var route: Route? = nil

    private var seeAll: Route? {
        if let r = route { return r }
        return items.count > 6 ? .items(title, items) : nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: title, route: seeAll)
            ShelfRow {
                ForEach(items) { it in
                    NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: landscape) }
                        .cardButton()
                }
            }
        }
    }
}

/// Raden i en hylla: rullar i sidled, med sidans marginal och plats för fokus (Apple TV)
struct ShelfRow<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: shelfSpacing) { content }
                .dsPageMargin()
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
        }
    }
    private var shelfSpacing: CGFloat {
        #if os(tvOS)
        return 40
        #else
        return 12
        #endif
    }
}

/// Liten flik för ett bibliotek (startsidans rad med Filmer, Serier, Min lista, Foton)
struct LibraryChip: View {
    let title: String
    let symbol: String
    var body: some View {
        #if os(tvOS)
        Label(title, systemImage: symbol).padding(.horizontal, 8)
        #else
        Label(title, systemImage: symbol)
            .font(.subheadline.weight(.semibold))
            .labelStyle(.titleOnly)
            .lineLimit(1)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .foregroundStyle(.primary)
            .background(DS.surface, in: Capsule())
            .overlay(Capsule().stroke(DS.hairline, lineWidth: 0.5))
        #endif
    }
}

extension View {
    /// Knappstil för LibraryChip
    @ViewBuilder func chipButton() -> some View {
        #if os(tvOS)
        buttonStyle(.bordered).tint(DS.neutralTint)
        #else
        buttonStyle(.plain)
        #endif
    }
}

// MARK: - Rutnät

/// Rutnät som fyller bredden: tre kolumner på iPhone, fler på iPad och liggande
/// Kolumnerna i rutnäten (ItemGrid, LibraryGrid)
func gridColumns(landscape: Bool, _ size: UserInterfaceSizeClass?) -> [GridItem] {
    #if os(tvOS)
    return [GridItem(.adaptive(minimum: landscape ? 400 : 230), spacing: 40, alignment: .top)]
    #else
    let min: CGFloat = landscape ? (size == .regular ? 260 : 220) : (size == .regular ? 140 : 100)
    return [GridItem(.adaptive(minimum: min), spacing: size == .regular ? 18 : 10, alignment: .top)]
    #endif
}

/// Avståndet mellan raderna i rutnäten (Apple TV: plats för det förstorade kortet med fokus)
var gridRowSpacing: CGFloat {
    #if os(tvOS)
    return 50
    #else
    return 18
    #endif
}

struct ItemGrid: View {
    let items: [MediaItem]
    var landscape = false
    /// Sista kortet syntes (hämta nästa sida)
    var onLast: (() -> Void)? = nil
    @Environment(\.horizontalSizeClass) private var size

    var body: some View {
        LazyVGrid(columns: gridColumns(landscape: landscape, size), alignment: .leading, spacing: gridRowSpacing) {
            ForEach(items) { it in
                NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: landscape, fill: true) }
                    .cardButton()
                    .id(it.id)
                    .onAppear { if it.id == items.last?.id { onLast?() } }
            }
        }
        .dsPageMargin()
    }
}

/// Grått rutnät medan första sidan laddas
struct SkeletonGrid: View {
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: size == .regular ? 140 : 100), spacing: 10)], spacing: 18) {
            ForEach(0..<12, id: \.self) { _ in
                VStack(alignment: .leading, spacing: 6) {
                    Color.clear.aspectRatio(2.0 / 3.0, contentMode: .fit).overlay(SkeletonBlock())
                    SkeletonBlock(width: 70, height: 10, radius: 3)
                }
            }
        }
        .dsPageMargin()
        .accessibilityLabel(Text("Laddar"))
    }
}

/// Hela listan bakom "Visa alla" (titlarna finns redan)
struct ItemListView: View {
    let title: String
    let items: [MediaItem]
    private var landscape: Bool { items.allSatisfy { $0.isEpisode } }
    var body: some View {
        ScrollView { ItemGrid(items: items, landscape: landscape).padding(.vertical) }
            .navigationTitle(title)
    }
}

// MARK: - Biblioteket

/// Värdena som filtret kan erbjuda (/api/libraries/:id/facets; saknas hos äldre servrar)
struct LibraryFacets: Decodable {
    struct Genre: Decodable { let name: String; let count: Int? }
    struct Years: Decodable { let min: Int?; let max: Int? }
    let genres: [Genre]?
    let years: Years?
}

struct LibraryView: View {
    @EnvironmentObject var model: AppModel
    let library: Library
    @State private var entries: [LibraryEntry] = []
    @State private var total: Int?
    @State private var filter = BrowseCore.LibraryFilter()
    @State private var facets: LibraryFacets?
    @State private var loading = true
    @State private var loadingMore = false
    @State private var error: String?
    @State private var generation = 0
    /// Hämtat en gång: när man backar från en titel ligger listan kvar (och platsen i den) i stället för att hämtas om
    @State private var loadedOnce = false
    /// Filmer i samma samling som ett kort (ett val per bibliotek, på från början som i webben)
    @AppStorage private var collectionsOn: Bool
    /// Kortet som har fokus: Apple TV flyttar dit när man väljer en bokstav
    @FocusState private var focused: String?
    #if os(tvOS)
    @State private var showOptions = false
    #endif
    private let page = 120

    init(library: Library) {
        self.library = library
        _collectionsOn = AppStorage(wrappedValue: true, BrowseCore.collectionsKey(library.id))
    }

    private var sortNames: [String: String] {
        ["title": L("Titel"), "added": L("Senast tillagda"), "year": L("År"), "rating": L("Betyg"),
         "lastwatched": L("Senast sedda"), "duration": L("Längd")]
    }

    private var countLine: String? {
        guard let t = total ?? (loading ? nil : entries.count), t > 0 else { return nil }
        return t == 1 ? L("1 titel") : String(format: L("%d titlar"), t)
    }

    private var collections: Bool { BrowseCore.groupsCollections(libraryType: library.type, setting: collectionsOn) }
    private var letterIndex: [String: Int] { BrowseCore.letterIndex(entries.map(\.title)) }
    /// Hela listan är hämtad (då vet registret vilka bokstäver som saknas)
    private var complete: Bool { !loading && entries.count >= (total ?? entries.count) }
    private var showsLetters: Bool {
        !entries.isEmpty && BrowseCore.showsLetters(sort: filter.sort, order: filter.order, count: total ?? entries.count)
    }

    var body: some View {
        ScrollViewReader { proxy in
            #if os(tvOS)
            // Registret ligger bredvid rutnätet (inte ovanpå): svep åt höger från rutnätets högra kant för att nå det
            HStack(spacing: 0) {
                grid
                if showsLetters {
                    TVLetterRail(selectable: BrowseCore.selectableLetters(letterIndex, complete: complete),
                                 preview: { l in preview(l, proxy: proxy) },
                                 pick: { l in jump(to: l, proxy: proxy, focus: true) })
                }
            }
            #else
            ZStack(alignment: .trailing) {
                grid
                if showsLetters { LetterRail { l in jump(to: l, proxy: proxy) } }
            }
            #endif
        }
        #if os(iOS)
        // Apple TV har ingen rubrik här: den låg kvar ovanpå affischerna. Namnet står i raden överst i rutnätet i stället.
        .navigationTitle(library.name)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                NavigationLink(value: Route.librarySearch(library)) {
                    Image(systemName: "magnifyingglass").accessibilityLabel(Text("Sök i biblioteket"))
                }
                optionsMenu
            }
        }
        #endif
        // Första gången: hämta. Tillbaka från en titel: uppdatera det som redan visas på samma plats (sedd, förlopp),
        // utan att listan byts ut – annars hamnade man överst tills man rörde fjärrkontrollen.
        .task {
            if loadedOnce { await refreshInPlace() } else { loadedOnce = true; await reload() }
        }
        .task { facets = try? await model.get("/api/libraries/\(library.id)/facets") }
        .refreshable { await reload() }
    }

    private var grid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                header
                if let e = error, entries.isEmpty {
                    ErrorState(message: e) { Task { await reload() } }
                } else if loading && entries.isEmpty {
                    SkeletonGrid()
                } else if entries.isEmpty {
                    EmptyState(symbol: "line.3.horizontal.decrease.circle", title: L("Inga titlar"),
                               message: filter.active ? L("Inget i biblioteket passar filtret.") : nil,
                               actionTitle: filter.active ? L("Rensa filter") : nil) { clearFilter() }
                } else {
                    LibraryGrid(entries: entries, focused: $focused, onLast: { Task { await loadMore() } })
                    if loadingMore { ProgressView().frame(maxWidth: .infinity).padding() }
                }
            }
            .padding(.bottom, 80)
        }
    }

    #if os(tvOS)
    /// Apple TV: bibliotekets namn och verktygen (Sök, Sortera och filtrera) överst i rutnätets innehåll. Raden är det
    /// första i samma ScrollView som rutnätet, inte en flytande rubrik: fokus kommer hit bara med uppåt från översta
    /// raden. Rullar man uppåt längre ner går fokus rad för rad och hoppar aldrig hit förbi rutnätet.
    private var header: some View {
        HStack(alignment: .center, spacing: DS.Space.m) {
            VStack(alignment: .leading, spacing: DS.Space.xxs) {
                Text(library.name).font(DS.Font.title).lineLimit(1)
                if let c = countLine { Text(c).font(.subheadline).foregroundStyle(.secondary) }
            }
            Spacer(minLength: DS.Space.m)
            NavigationLink(value: Route.librarySearch(library)) { Label("Sök", systemImage: "magnifyingglass") }
            Button { showOptions = true } label: {
                Label(filter.active ? String(format: L("Filter (%d)"), filter.activeCount) : L("Sortera och filtrera"),
                      systemImage: "line.3.horizontal.decrease.circle")
            }
            if filter.active {
                Button { clearFilter() } label: { Label("Rensa filter", systemImage: "xmark.circle") }
            }
        }
        .focusSection()
        .dsPageMargin()
        .padding(.top, DS.Space.s)
        .sheet(isPresented: $showOptions) { NavigationStack { optionsList } }
    }
    #else
    private var header: some View {
        HStack(spacing: DS.Space.s) {
            if let c = countLine { Text(c).font(.subheadline).foregroundStyle(.secondary) }
            if filter.active {
                Button { clearFilter() } label: {
                    Label(String(format: L("Filter (%d)"), filter.activeCount), systemImage: "xmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                }
                .tint(DS.accent)
                .buttonStyle(.plain)
                .foregroundStyle(DS.accent)
            }
            Spacer()
        }
        .dsPageMargin()
        .padding(.top, DS.Space.xs)
    }
    #endif

    private var collectionsBinding: Binding<Bool> {
        Binding(get: { collectionsOn }, set: { collectionsOn = $0; Task { await reload() } })
    }

    #if os(iOS)
    private var optionsMenu: some View {
        Menu {
            Section("Sortera") {
                ForEach(BrowseCore.sorts, id: \.self) { s in
                    Button { setSort(s) } label: {
                        if filter.sort == s { Label(sortNames[s] ?? s, systemImage: filter.order == "asc" ? "chevron.up" : "chevron.down") }
                        else { Text(sortNames[s] ?? s) }
                    }
                }
            }
            Section("Visa") {
                Toggle(L("Bara osedda"), isOn: binding(\.unwatched))
                Toggle(L("Påbörjade"), isOn: binding(\.inProgress))
                if library.type == "movie" { Toggle(L("Visa samlingar"), isOn: collectionsBinding) }
            }
            if let g = facets?.genres, !g.isEmpty {
                Menu {
                    Button { set(\.genre, nil) } label: { check(L("Alla genrer"), filter.genre == nil) }
                    ForEach(g, id: \.name) { x in
                        Button { set(\.genre, x.name) } label: { check(x.name, filter.genre == x.name) }
                    }
                } label: { Label(filter.genre ?? L("Genre"), systemImage: "theatermasks") }
            }
            let decades = BrowseCore.decades(min: facets?.years?.min, max: facets?.years?.max)
            if decades.count > 1 {
                Menu {
                    Button { set(\.decade, nil) } label: { check(L("Alla år"), filter.decade == nil) }
                    ForEach(decades, id: \.self) { d in
                        Button { set(\.decade, d) } label: { check(String(format: L("%d-talet"), d), filter.decade == d) }
                    }
                } label: { Label(filter.decade.map { String(format: L("%d-talet"), $0) } ?? L("År"), systemImage: "calendar") }
            }
            if filter.active {
                Button(role: .destructive) { clearFilter() } label: { Label("Rensa filter", systemImage: "xmark") }
            }
        } label: {
            Image(systemName: filter.active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                .font(.title3)
                .accessibilityLabel(Text("Sortera och filtrera"))
        }
    }

    @ViewBuilder private func check(_ title: String, _ on: Bool) -> some View {
        if on { Label(title, systemImage: "checkmark") } else { Text(title) }
    }
    #endif

    /// Apple TV: samma val i en lista (Menu finns inte på tvOS 16)
    private var optionsList: some View {
        List {
            Section("Sortera") {
                ForEach(BrowseCore.sorts, id: \.self) { s in
                    Button { setSort(s) } label: {
                        HStack { Text(sortNames[s] ?? s); Spacer(); if filter.sort == s { Image(systemName: filter.order == "asc" ? "chevron.up" : "chevron.down") } }
                    }
                }
            }
            Section("Visa") {
                Button { set(\.unwatched, !filter.unwatched) } label: { HStack { Text("Bara osedda"); Spacer(); if filter.unwatched { Image(systemName: "checkmark") } } }
                Button { set(\.inProgress, !filter.inProgress) } label: { HStack { Text("Påbörjade"); Spacer(); if filter.inProgress { Image(systemName: "checkmark") } } }
                if library.type == "movie" {
                    Button { collectionsBinding.wrappedValue = !collectionsOn } label: { HStack { Text("Visa samlingar"); Spacer(); if collectionsOn { Image(systemName: "checkmark") } } }
                }
            }
            if let g = facets?.genres, !g.isEmpty {
                Section("Genre") {
                    Button { set(\.genre, nil) } label: { HStack { Text("Alla genrer"); Spacer(); if filter.genre == nil { Image(systemName: "checkmark") } } }
                    ForEach(g, id: \.name) { x in
                        Button { set(\.genre, x.name) } label: { HStack { Text(x.name); Spacer(); if filter.genre == x.name { Image(systemName: "checkmark") } } }
                    }
                }
            }
        }
        .navigationTitle(library.name)
    }

    private func binding(_ kp: WritableKeyPath<BrowseCore.LibraryFilter, Bool>) -> Binding<Bool> {
        Binding(get: { filter[keyPath: kp] }, set: { set(kp, $0) })
    }

    private func set<V>(_ kp: WritableKeyPath<BrowseCore.LibraryFilter, V>, _ v: V) {
        filter[keyPath: kp] = v
        if (kp as AnyKeyPath) == (\BrowseCore.LibraryFilter.unwatched as AnyKeyPath), filter.unwatched { filter.inProgress = false }
        if (kp as AnyKeyPath) == (\BrowseCore.LibraryFilter.inProgress as AnyKeyPath), filter.inProgress { filter.unwatched = false }
        Task { await reload() }
    }

    private func setSort(_ s: String) {
        if filter.sort == s { filter.order = filter.order == "asc" ? "desc" : "asc" }
        else { filter.sort = s; filter.order = BrowseCore.defaultOrder(s) }
        Task { await reload() }
    }

    private func clearFilter() {
        filter.genre = nil; filter.decade = nil; filter.unwatched = false; filter.inProgress = false
        Task { await reload() }
    }

    @MainActor func reload() async {
        generation += 1
        let gen = generation
        loading = true
        do {
            let r: LibraryItems = try await model.get("/api/libraries/\(library.id)/items",
                                                      BrowseCore.libraryQuery(filter, limit: page, offset: 0, collections: collections))
            guard gen == generation else { return }
            withAnimation(.easeOut(duration: 0.2)) { entries = r.items }
            total = r.total
            error = nil
        } catch {
            if gen == generation && !isCancellation(error) { self.error = error.localizedDescription }
        }
        if gen == generation { loading = false }
    }

    /// Samma titlar som redan visas, hämtade på nytt: byts bara ut när ordningen är densamma, så att platsen står kvar
    @MainActor func refreshInPlace() async {
        guard !entries.isEmpty, !loading else { return }
        let gen = generation
        guard let r: LibraryItems = try? await model.get("/api/libraries/\(library.id)/items",
                                                         BrowseCore.libraryQuery(filter, limit: entries.count, offset: 0, collections: collections)),
              gen == generation, r.items.map(\.id) == entries.map(\.id) else { return }
        entries = r.items
        total = r.total
    }

    @MainActor func loadMore() async {
        guard !loading, !loadingMore, let t = total, entries.count < t else { return }
        loadingMore = true
        defer { loadingMore = false }
        let gen = generation
        guard let r: LibraryItems = try? await model.get("/api/libraries/\(library.id)/items",
                                                         BrowseCore.libraryQuery(filter, limit: page, offset: entries.count, collections: collections)),
              gen == generation else { return }
        let have = Set(entries.map(\.id))
        entries += r.items.filter { !have.contains($0.id) }
        if r.items.isEmpty { total = entries.count }
    }

    /// Bokstavsregistret: hämtar resten av biblioteket om bokstaven inte är laddad än och rullar dit. focus = flytta
    /// fokus till första kortet på bokstaven (Apple TV, efter ett klick i registret)
    @MainActor private func jump(to letter: String, proxy: ScrollViewProxy, focus: Bool = false) {
        Task {
            var idx = letterIndex
            while idx[letter] == nil, let t = total, entries.count < t {
                let before = entries.count
                await loadMore()
                if entries.count == before { break }
                idx = letterIndex
            }
            guard let l = BrowseCore.nearestLetter(letter, in: idx), let i = idx[l], i < entries.count else { return }
            let id = entries[i].id
            proxy.scrollTo(id, anchor: .top)
            guard focus else { return }
            // Kortet ritas först när rutnätet rullat dit
            try? await Task.sleep(nanoseconds: 200_000_000)
            focused = id
        }
    }

    /// Apple TV: när fokus går över en bokstav i registret rullar rutnätet dit, om bokstaven redan är hämtad (inget
    /// hämtas förrän man klickar)
    private func preview(_ letter: String, proxy: ScrollViewProxy) {
        guard let i = letterIndex[letter], i < entries.count else { return }
        proxy.scrollTo(entries[i].id, anchor: .top)
    }
}

/// Bibliotekets rutnät: titlar och samlingar, samma kolumner som ItemGrid
struct LibraryGrid: View {
    let entries: [LibraryEntry]
    var focused: FocusState<String?>.Binding
    /// Sista kortet syntes (hämta nästa sida)
    var onLast: (() -> Void)? = nil
    @Environment(\.horizontalSizeClass) private var size

    var body: some View {
        LazyVGrid(columns: gridColumns(landscape: false, size), alignment: .leading, spacing: gridRowSpacing) {
            ForEach(entries) { e in
                Group {
                    switch e {
                    case .item(let it):
                        NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, fill: true) }
                    case .collection(let c):
                        NavigationLink(value: Route.collection(c.id, c.name)) { CollectionPoster(collection: c) }
                    }
                }
                .cardButton()
                .focused(focused, equals: e.id)
                .id(e.id)
                .onAppear { if e.id == entries.last?.id { onLast?() } }
            }
        }
        .dsPageMargin()
    }
}

/// Samlingskortet: samlingens affisch (annars namnet), antalet filmer i hörnet, namnet och åren
struct CollectionPoster: View {
    @EnvironmentObject var model: AppModel
    let collection: CollectionCard

    private var line: String {
        [String(format: L("%d filmer"), collection.count), BrowseCore.yearSpan(collection.years)]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Artwork(url: collection.poster ? model.collectionImageURL(collection.id) : nil, title: collection.name,
                    unwatchedCount: collection.count, symbol: "square.stack")
            VStack(alignment: .leading, spacing: 1) {
                Text(collection.name).font(DS.Font.cardTitle).foregroundStyle(.primary).lineLimit(1)
                Text(line).font(DS.Font.cardSubtitle).foregroundStyle(.secondary).lineLimit(1)
            }
            #if os(tvOS)
            .padding(.horizontal, 6).padding(.bottom, 6)
            #endif
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// En samling (t.ex. Dumma mej 1–4): filmerna i utgivningsordning (/api/collections/:id sorterar på år)
struct CollectionView: View {
    @EnvironmentObject var model: AppModel
    let id: Int
    let name: String
    @State private var detail: CollectionDetail?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                VStack(alignment: .leading, spacing: DS.Space.xs) {
                    #if os(tvOS)
                    Text(detail?.name ?? name).font(DS.Font.title).lineLimit(1)
                    #endif
                    if let d = detail {
                        Text(d.items.count == 1 ? L("1 film") : String(format: L("%d filmer"), d.items.count))
                            .font(.subheadline).foregroundStyle(.secondary)
                        if let o = d.overview, !o.isEmpty {
                            Text(o).font(.callout).foregroundStyle(.secondary).lineLimit(4).frame(maxWidth: 900, alignment: .leading)
                        }
                    }
                }
                .dsPageMargin()
                .padding(.top, DS.Space.s)
                if let d = detail {
                    ItemGrid(items: d.items)
                } else if let e = error {
                    ErrorState(message: e) { Task { await load() } }
                } else {
                    SkeletonGrid()
                }
            }
            .padding(.bottom, 80)
        }
        #if os(iOS)
        .navigationTitle(detail?.name ?? name)
        #endif
        .task { await load() }
    }

    @MainActor private func load() async {
        do {
            let d: CollectionDetail = try await model.get("/api/collections/\(id)")
            detail = d
            error = nil
        } catch {
            if !isCancellation(error) { self.error = error.localizedDescription }
        }
    }
}

/// Sök i biblioteket: bara bibliotekets filmer och serier (/api/search?library=; en äldre server söker i allt)
struct LibrarySearchView: View {
    @EnvironmentObject var model: AppModel
    let library: Library
    @State private var query = ""
    @State private var results: [MediaItem]?

    private var prompt: String { String(format: L("Sök i %@"), library.name) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                if query.trimmingCharacters(in: .whitespaces).count < 2 {
                    EmptyState(symbol: "magnifyingglass", title: prompt, message: L("Skriv en del av titeln."))
                } else if let r = results {
                    if r.isEmpty {
                        EmptyState(symbol: "magnifyingglass", title: L("Inga träffar"), message: L("Prova ett annat ord eller en del av titeln."))
                    } else {
                        ItemGrid(items: r)
                    }
                } else {
                    SkeletonGrid()
                }
            }
            .padding(.vertical)
            .padding(.bottom, 60)
        }
        #if os(iOS)
        .navigationTitle(prompt)
        #endif
        .searchable(text: $query, prompt: Text(prompt))
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard q.count >= 2 else { results = nil; return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            if Task.isCancelled { return }
            let r: [MediaItem]? = try? await model.get("/api/search", [URLQueryItem(name: "q", value: q), URLQueryItem(name: "library", value: String(library.id))])
            if Task.isCancelled { return }
            results = (r ?? []).filter { !$0.isEpisode }
        }
    }
}

#if os(tvOS)
/// Apple TV: bokstäverna längst till höger. Svep åt höger från rutnätets högra kant för att komma hit. Upp och ner går
/// mellan bokstäverna (rutnätet rullar med när bokstaven redan är hämtad); ett klick hoppar dit och lämnar fokus på
/// första titeln. Bokstäver utan titlar (när hela listan är hämtad) är nedtonade och hoppas över.
struct TVLetterRail: View {
    let selectable: Set<String>
    let preview: (String) -> Void
    let pick: (String) -> Void
    @FocusState private var focused: String?
    /// Bokstaven som hade fokus förut (nil = fokus var utanför registret)
    @State private var current: String?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(BrowseCore.letters, id: \.self) { l in
                Button { pick(l) } label: { Text(l) }
                    .buttonStyle(LetterButtonStyle())
                    .disabled(!selectable.contains(l))
                    .focused($focused, equals: l)
            }
        }
        .padding(.horizontal, 10)
        .focusSection()
        .onChange(of: focused) { l in
            // Bokstaven man landar på när man sveper in i registret rullar inte rutnätet, bara när man går upp och ner
            if let l, current != nil { preview(l) }
            current = l
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("Hoppa till bokstav"))
    }
}

/// En bokstav i registret: liten text, en rund markering när den har fokus
struct LetterButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { LetterButtonLabel(configuration: configuration) }
}

struct LetterButtonLabel: View {
    let configuration: ButtonStyleConfiguration
    @Environment(\.isFocused) private var focused
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        configuration.label
            .font(.system(size: 20, weight: .semibold))
            .foregroundStyle(focused ? Color.black : enabled ? Color.primary : Color.secondary.opacity(0.35))
            .frame(width: 44, height: 28)
            .background(Circle().fill(focused ? DS.accent : Color.clear).frame(width: 40, height: 40))
            .scaleEffect(focused ? 1.3 : configuration.isPressed ? 0.9 : 1)
            .animation(.easeOut(duration: 0.12), value: focused)
    }
}
#endif

#if os(iOS)
/// Bokstäverna längs högerkanten: tryck eller dra för att hoppa i en lång lista sorterad på titel
struct LetterRail: View {
    let jump: (String) -> Void
    @State private var current: String?
    var body: some View {
        GeometryReader { g in
            let letters = BrowseCore.letters
            let h = g.size.height / CGFloat(letters.count)
            VStack(spacing: 0) {
                ForEach(letters, id: \.self) { l in
                    Text(l).font(.system(size: min(11, h * 0.8), weight: .semibold))
                        .foregroundStyle(current == l ? DS.accent : Color.secondary)
                        .frame(width: 22, height: h)
                }
            }
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { v in
                let i = max(0, min(letters.count - 1, Int(v.location.y / max(h, 1))))
                let l = letters[i]
                if l != current {
                    current = l
                    UISelectionFeedbackGenerator().selectionChanged()
                    jump(l)
                }
            }.onEnded { _ in current = nil })
        }
        .frame(width: 22)
        .frame(maxHeight: 520)
        .padding(.vertical, 40)
        .padding(.trailing, 2)
        .accessibilityHidden(true)
    }
}
#endif

// MARK: - Sök

struct SearchView: View {
    @EnvironmentObject var model: AppModel
    @State private var query = ""
    @State private var results: [MediaItem]?
    @State private var people: [PersonHit] = []
    @State private var searching = false
    @AppStorage("recentSearches") private var recentRaw = ""
    /// Önska det som saknas (Requests.swift) bara när profilen får önska
    @State private var canRequest = false

    private var recent: [String] { recentRaw.split(separator: "\n").map(String.init) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.shelfGap) {
                #if os(tvOS)
                // Önska ligger i Sök på Apple TV (och kvar under Inställningar): knappen överst till sidan Önskningar
                if canRequest { RequestsShortcut(query: query.trimmingCharacters(in: .whitespaces)) }
                #endif
                if query.trimmingCharacters(in: .whitespaces).count < 2 {
                    recentList
                } else if let r = results {
                    let titles = r.filter { !$0.isEpisode }
                    let eps = r.filter { $0.isEpisode }
                    if titles.isEmpty && eps.isEmpty && people.isEmpty {
                        EmptyState(symbol: "magnifyingglass", title: L("Inga träffar"), message: canRequest ? L("Det finns inte i biblioteket än. Längre ner finns förslag att önska.") : L("Prova ett annat ord eller en del av titeln."))
                    }
                    if !titles.isEmpty {
                        VStack(alignment: .leading, spacing: DS.Space.m) {
                            SectionHeader(title: L("Filmer och serier"))
                            ItemGrid(items: titles)
                        }
                    }
                    if !people.isEmpty { peopleRow }
                    if !eps.isEmpty {
                        VStack(alignment: .leading, spacing: DS.Space.m) {
                            SectionHeader(title: L("Avsnitt"))
                            ItemGrid(items: eps, landscape: true)
                        }
                    }
                    // Saknas det man letar efter: förslag att önska (filmer, serier, poddar, musik) och vägen till Önskningar
                    if canRequest { RequestSuggestions(query: query.trimmingCharacters(in: .whitespaces)) }
                } else {
                    SkeletonGrid()
                }
            }
            .padding(.vertical)
            .padding(.bottom, 60)
        }
        .navigationTitle("Sök")
        .searchable(text: $query, prompt: "Filmer, serier och personer")
        .onSubmit(of: .search) { remember(query) }
        .task(id: model.user?.id ?? 0) { canRequest = await model.canRequest() }
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard q.count >= 2 else { results = nil; people = []; return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            if Task.isCancelled { return }
            async let r: [MediaItem]? = try? model.get("/api/search", [URLQueryItem(name: "q", value: q)])
            async let p: [PersonHit]? = try? model.get("/api/search/people", [URLQueryItem(name: "q", value: q)])
            let (rr, pp) = await (r, p)
            if Task.isCancelled { return }
            results = rr ?? []
            people = pp ?? []
            // En sökning som gav träffar sparas när man slutar skriva en stund
            if !(rr ?? []).isEmpty {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if !Task.isCancelled { remember(q) }
            }
        }
    }

    @ViewBuilder private var recentList: some View {
        if recent.isEmpty {
            EmptyState(symbol: "magnifyingglass", title: L("Sök i biblioteket"), message: L("Skriv namnet på en film, en serie eller en skådespelare."))
        } else {
            VStack(alignment: .leading, spacing: DS.Space.s) {
                HStack {
                    Text("Senaste sökningar").font(DS.Font.section)
                    Spacer()
                    Button("Rensa") { recentRaw = "" }.font(.subheadline).foregroundStyle(DS.accent)
                }
                .dsPageMargin()
                ForEach(recent, id: \.self) { q in
                    Button { query = q } label: {
                        HStack(spacing: DS.Space.m) {
                            Image(systemName: "clock.arrow.circlepath").foregroundStyle(.secondary)
                            Text(q).foregroundStyle(.primary)
                            Spacer()
                            Image(systemName: "arrow.up.left").font(.caption).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    #if os(iOS)
                    .buttonStyle(.plain)
                    #endif
                    .dsPageMargin()
                    Divider().padding(.leading, 48)
                }
            }
        }
    }

    private var peopleRow: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: L("Personer"))
            ShelfRow {
                ForEach(people) { p in
                    NavigationLink(value: Route.person(p.id, p.name)) {
                        PersonBubble(id: p.id, name: p.name, detail: p.titles.map { $0 == 1 ? L("1 titel") : String(format: L("%d titlar"), $0) }, image: p.image == true)
                    }
                    .cardButton()
                }
            }
        }
    }

    private func remember(_ q: String) {
        recentRaw = BrowseCore.recentSearches(adding: q, to: recent).joined(separator: "\n")
    }
}

/// Träff i /api/search/people
struct PersonHit: Decodable, Identifiable {
    let id: Int
    let name: String
    let image: Bool?
    let titles: Int?
}

/// Rund bild med namn under (skådespelare, regi, sökträffar)
struct PersonBubble: View {
    @EnvironmentObject var model: AppModel
    let id: Int
    let name: String
    var detail: String? = nil
    var image = true

    private var side: CGFloat {
        #if os(tvOS)
        return 150
        #else
        return 84
        #endif
    }

    var body: some View {
        VStack(spacing: 6) {
            ZStack {
                Circle().fill(placeholderColor(nil, title: name))
                Text(initials).font(.title3.weight(.semibold)).foregroundStyle(.white.opacity(0.9))
                if image, let u = model.personImageURL(id) {
                    RemoteImage(url: u, placeholder: .clear).clipShape(Circle())
                }
            }
            .frame(width: side, height: side)
            .overlay(Circle().stroke(DS.hairline, lineWidth: 0.5))
            Text(name).font(.caption.weight(.semibold)).foregroundStyle(.primary).lineLimit(2).multilineTextAlignment(.center)
            if let d = detail { Text(d).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
        }
        .frame(width: side + 12)
    }

    private var initials: String {
        name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined()
    }
}

extension AppModel {
    /// Personens bild (/api/people/:pid/image) med bildtoken
    func personImageURL(_ id: Int) -> URL? {
        guard let t = imageToken else { return nil }
        return url("/api/people/\(id)/image", [URLQueryItem(name: "t", value: t)])
    }
}

// MARK: - Personsidan

/// /api/people/:pid: namn, bild, biografi och titlarna i biblioteket
struct PersonDetail: Decodable {
    let id: Int
    let name: String
    let image: Bool?
    let bio: String?
    let birthday: String?
    let birthplace: String?
    let items: [MediaItem]
}

struct PersonView: View {
    @EnvironmentObject var model: AppModel
    let id: Int
    let name: String
    @State private var person: PersonDetail?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.Space.xl) {
                HStack(alignment: .center, spacing: DS.Space.l) {
                    PersonBubble(id: id, name: "", image: person?.image ?? true).frame(width: 100)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(person?.name ?? name).font(DS.Font.title)
                        if let b = person?.birthplace { Text(b).font(.subheadline).foregroundStyle(.secondary) }
                    }
                }
                .dsPageMargin()
                if let bio = person?.bio, !bio.isEmpty { ExpandableText(text: bio, lines: 4).dsPageMargin() }
                if let p = person {
                    ItemGrid(items: p.items)
                } else if let e = error {
                    ErrorState(message: e) { Task { await load() } }
                } else {
                    SkeletonGrid()
                }
            }
            .padding(.vertical)
        }
        .navigationTitle(person?.name ?? name)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
    }

    @MainActor private func load() async {
        do { person = try await model.get("/api/people/\(id)"); error = nil }
        catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}
