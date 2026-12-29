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
struct ItemGrid: View {
    let items: [MediaItem]
    var landscape = false
    /// Sista kortet syntes (hämta nästa sida)
    var onLast: (() -> Void)? = nil
    @Environment(\.horizontalSizeClass) private var size

    private var columns: [GridItem] {
        #if os(tvOS)
        return [GridItem(.adaptive(minimum: landscape ? 400 : 230), spacing: 40, alignment: .top)]
        #else
        let min: CGFloat = landscape ? (size == .regular ? 260 : 220) : (size == .regular ? 140 : 100)
        return [GridItem(.adaptive(minimum: min), spacing: size == .regular ? 18 : 10, alignment: .top)]
        #endif
    }

    var body: some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: gridRowSpacing) {
            ForEach(items) { it in
                NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: landscape, fill: true) }
                    .cardButton()
                    .id(it.id)
                    .onAppear { if it.id == items.last?.id { onLast?() } }
            }
        }
        .dsPageMargin()
    }

    private var gridRowSpacing: CGFloat {
        #if os(tvOS)
        return 50
        #else
        return 18
        #endif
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
    @State private var items: [MediaItem] = []
    @State private var total: Int?
    @State private var filter = BrowseCore.LibraryFilter()
    @State private var facets: LibraryFacets?
    @State private var loading = true
    @State private var loadingMore = false
    @State private var error: String?
    @State private var generation = 0
    #if os(tvOS)
    @State private var showOptions = false
    #endif
    private let page = 120

    private var sortNames: [String: String] {
        ["title": L("Titel"), "added": L("Senast tillagda"), "year": L("År"), "rating": L("Betyg"),
         "lastwatched": L("Senast sedda"), "duration": L("Längd")]
    }

    private var countLine: String? {
        guard let t = total ?? (loading ? nil : items.count), t > 0 else { return nil }
        return t == 1 ? L("1 titel") : String(format: L("%d titlar"), t)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ZStack(alignment: .trailing) {
                ScrollView {
                    VStack(alignment: .leading, spacing: DS.Space.m) {
                        header
                        if let e = error, items.isEmpty {
                            ErrorState(message: e) { Task { await reload() } }
                        } else if loading && items.isEmpty {
                            SkeletonGrid()
                        } else if items.isEmpty {
                            EmptyState(symbol: "line.3.horizontal.decrease.circle", title: L("Inga titlar"),
                                       message: filter.active ? L("Inget i biblioteket passar filtret.") : nil,
                                       actionTitle: filter.active ? L("Rensa filter") : nil) { clearFilter() }
                        } else {
                            ItemGrid(items: items, onLast: { Task { await loadMore() } })
                            if loadingMore { ProgressView().frame(maxWidth: .infinity).padding() }
                        }
                    }
                    .padding(.bottom, 80)
                }
                #if os(iOS)
                if filter.sort == "title" && filter.order == "asc" && items.count > 40 {
                    LetterRail { l in jump(to: l, proxy: proxy) }
                }
                #endif
            }
        }
        .navigationTitle(library.name)
        #if os(iOS)
        .toolbar { ToolbarItem(placement: .primaryAction) { optionsMenu } }
        #endif
        .task { await reload() }
        .task { facets = try? await model.get("/api/libraries/\(library.id)/facets") }
        .refreshable { await reload() }
    }

    @ViewBuilder private var header: some View {
        HStack(spacing: DS.Space.s) {
            if let c = countLine { Text(c).font(.subheadline).foregroundStyle(.secondary) }
            if filter.active {
                Button { clearFilter() } label: {
                    Label(String(format: L("Filter (%d)"), filter.activeCount), systemImage: "xmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                }
                .tint(DS.accent)
                #if os(iOS)
                .buttonStyle(.plain)
                .foregroundStyle(DS.accent)
                #endif
            }
            Spacer()
            #if os(tvOS)
            Button { showOptions = true } label: { Label("Sortera och filtrera", systemImage: "line.3.horizontal.decrease.circle") }
                .sheet(isPresented: $showOptions) { NavigationStack { optionsList } }
            #endif
        }
        .dsPageMargin()
        .padding(.top, DS.Space.xs)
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
            let r: LibraryItems = try await model.get("/api/libraries/\(library.id)/items", BrowseCore.libraryQuery(filter, limit: page, offset: 0))
            guard gen == generation else { return }
            withAnimation(.easeOut(duration: 0.2)) { items = r.items }
            total = r.total
            error = nil
        } catch {
            if gen == generation && !isCancellation(error) { self.error = error.localizedDescription }
        }
        if gen == generation { loading = false }
    }

    @MainActor func loadMore() async {
        guard !loading, !loadingMore, let t = total, items.count < t else { return }
        loadingMore = true
        defer { loadingMore = false }
        let gen = generation
        guard let r: LibraryItems = try? await model.get("/api/libraries/\(library.id)/items", BrowseCore.libraryQuery(filter, limit: page, offset: items.count)),
              gen == generation else { return }
        let have = Set(items.map(\.id))
        items += r.items.filter { !have.contains($0.id) }
        if r.items.isEmpty { total = items.count }
    }

    /// Bokstavsregistret: hämtar resten av biblioteket om bokstaven inte är laddad än, och rullar dit
    @MainActor private func jump(to letter: String, proxy: ScrollViewProxy) {
        Task {
            var idx = BrowseCore.letterIndex(items.map(\.title))
            while idx[letter] == nil, let t = total, items.count < t {
                let before = items.count
                await loadMore()
                if items.count == before { break }
                idx = BrowseCore.letterIndex(items.map(\.title))
            }
            guard let l = BrowseCore.nearestLetter(letter, in: idx), let i = idx[l], i < items.count else { return }
            proxy.scrollTo(items[i].id, anchor: .top)
        }
    }
}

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
                if canRequest { RequestsShortcut() }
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
