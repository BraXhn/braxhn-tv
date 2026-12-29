import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// Önska filmer och serier som saknas, som webbens Önskningar (web/js/views/requests.js): sök (film eller serie, medan
// man skriver), se om titeln redan finns, redan är önskad eller finns på en tjänst ni har, och önska den. Innan man
// sökt visas veckans populära titlar som förslag. Träffarna är affischkort med en bricka (Önska, Önskad, Laddas ner
// 45 %, Finns – titta); ett tryck öppnar ett detaljark med bakgrundsbild och en stor Önska-knapp. Under Mina
// önskemål syns hur det går, i grupper (Pågår, Väntar på svar, Klara, Nekade), med nedladdningen från Radarr/Sonarr;
// en väntande egen önskan går att ta bort. Administratören hemma ser allas och kan godkänna, skicka igen och neka. Nås från Sök (när det man letar efter saknas), från Mer på iPhone och
// iPad och från Inställningar på Apple TV – bara när profilen får önska (canRequest). En push om en egen önskan
// (PushCore.Target.request) öppnar sidan med raden markerad. Reglerna: RequestsCore.swift.

extension AppModel {
    /// Får profilen önska? (barnprofiler aldrig; servern säger canRequest)
    func canRequest() async -> Bool {
        guard isLoggedIn, user?.kid != true else { return false }
        return (try? await requestsOverview())?.canRequest ?? false
    }

    func requestsOverview() async throws -> RequestsCore.Overview {
        try await get("/api/requests")
    }

    func searchRequests(kind: String, query: String) async throws -> [RequestsCore.Hit] {
        let list: [RequestsCore.Failable<RequestsCore.Hit>] = try await get("/api/requests/search", [URLQueryItem(name: "kind", value: kind), URLQueryItem(name: "q", value: query)])
        return RequestsCore.cleanHits(list)
    }

    /// Förslagen innan man sökt: veckans populära (äldre servrar svarar 404, då visas inga förslag)
    func popularRequests(kind: String) async throws -> [RequestsCore.Hit] {
        let list: [RequestsCore.Failable<RequestsCore.Hit>] = try await get("/api/requests/popular", [URLQueryItem(name: "kind", value: kind)])
        return RequestsCore.cleanHits(list)
    }

    func createRequest(_ hit: RequestsCore.Hit) async throws -> RequestsCore.Request {
        let data = try await post("/api/requests", RequestsCore.body(for: hit, kind: hit.kind))
        return (try? JSONDecoder().decode(RequestsCore.Request.self, from: data)) ?? RequestsCore.Request(id: 0)
    }

    /// Nedladdningsstatus för önskningarna (tomt när servern inte svarar – vyn visar då bara statusen)
    func requestProgress(_ ids: [Int]) async -> [Int: RequestsCore.Download] {
        guard !ids.isEmpty else { return [:] }
        let r: RequestsCore.ProgressReply? = try? await get("/api/requests/progress", [URLQueryItem(name: "ids", value: ids.map(String.init).joined(separator: ","))])
        return r?.items ?? [:]
    }

    func deleteRequest(_ id: Int) async throws {
        try await delete("/api/requests/\(id)")
    }

    func approveRequest(_ id: Int) async throws {
        try await post("/api/requests/\(id)/approve")
    }

    func declineRequest(_ id: Int, note: String) async throws {
        try await post("/api/requests/\(id)/decline", ["note": note])
    }
}

/// Önskan som en notis vill öppna (sheet(item:) i BraXhnTVApp.swift)
struct RequestOpen: Identifiable, Equatable {
    let id: Int
}

/// Ett tryck på en push om en egen önskan (Push.swift och SupportNotificationReceiver i SupportWatch.swift)
@MainActor
final class RequestsWatch: ObservableObject {
    static let shared = RequestsWatch()
    @Published var opening: RequestOpen?

    func show(request id: Int) { opening = RequestOpen(id: id) }
}

/// Ett tryck på en notis om ett nytt svar på ett omdöme: titeln som ska öppnas (BraXhnTVApp.swift)
@MainActor
final class ReviewsWatch: ObservableObject {
    static let shared = ReviewsWatch()
    @Published var opening: RequestOpen?

    func show(item id: Int) { opening = RequestOpen(id: id) }
}

func requestTone(_ t: RequestsCore.Tone) -> Color {
    switch t {
    case .ok: return Color(red: 0.30, green: 0.76, blue: 0.54)
    case .warn: return Color(red: 1.0, green: 0.78, blue: 0.34)
    case .err: return Color(red: 1.0, green: 0.36, blue: 0.42)
    }
}

private func badgeTone(_ t: RequestsCore.BadgeTone) -> Color {
    switch t {
    case .action: return DS.accent
    case .ok: return requestTone(.ok)
    case .warn: return requestTone(.warn)
    case .err: return requestTone(.err)
    case .info: return Color(red: 0.56, green: 0.72, blue: 1.0)
    }
}

/// Felet i ord för steget (RequestsCore.errorText), nätverksfel som AppModel beskrev dem
func requestError(_ e: Error, _ step: RequestsCore.Step) -> String {
    if let a = e as? APIError { return RequestsCore.errorText(status: a.status, message: a.message, step: step, tr: L) }
    return e.localizedDescription
}

/// Kort skakning i handen när en önskan gick iväg (eller inte gick) – bara iPhone
@MainActor func requestHaptic(_ ok: Bool) {
    #if os(iOS)
    UINotificationFeedbackGenerator().notificationOccurred(ok ? .success : .error)
    #endif
}

/// "2021 · Film"
private func yearKind(_ year: Int?, _ kind: String) -> String {
    [year.flatMap { $0 > 0 ? String($0) : nil }, RequestsCore.kindName(kind, tr: L)].compactMap { $0 }.joined(separator: " · ")
}

// MARK: - Önskningar

struct RequestsView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Sökningen att göra direkt (från Sök, när titeln inte fanns)
    var initialQuery: String = ""
    /// Önskan att markera och rulla till (från en notis), 0 = ingen
    var focus: Int = 0

    @State private var overview: RequestsCore.Overview?
    @State private var failure: String?
    @State private var reload = 0
    @State private var started = false
    @AppStorage("requestKind") private var kind = "movie"
    @State private var query = ""
    @State private var hits: [RequestsCore.Hit]?
    /// Sökningen som träffarna gäller ("film|matrix"), så att samma sökning inte görs två gånger
    @State private var searchedKey = ""
    @State private var searching = false
    /// Räknas upp för varje sökning: svaret på en äldre sökning (man har skrivit vidare) används inte
    @State private var searchGen = 0
    @State private var searchError: String?
    /// Förslagen (veckans populära hos TMDB) per typ; tom lista = inga förslag (äldre server, ingen TMDB-nyckel)
    @State private var popular: [String: [RequestsCore.Hit]] = [:]
    @State private var hitDownloads: [Int: RequestsCore.Download] = [:]
    @State private var hitErrors: [Int: String] = [:]
    @State private var sending: Set<Int> = []
    /// Kortet vars detaljark är öppet
    @State private var selected: RequestsCore.Hit?
    @State private var downloads: [Int: RequestsCore.Download] = [:]
    @State private var working: Set<Int> = []
    @State private var actionError: String?
    @State private var declining: RequestsCore.Request?
    @State private var removing: RequestsCore.Request?

    /// Platsen i listan som notisen rullar till
    static func anchor(_ id: Int) -> String { "request-\(id)" }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                content
                    .padding(.top, DS.Space.s)
                    .padding(.bottom, 60)
            }
            .onChange(of: overview?.items.count ?? -1) { _ in
                guard focus > 0, overview?.items.contains(where: { $0.id == focus }) == true else { return }
                DispatchQueue.main.async { withAnimation { proxy.scrollTo(Self.anchor(focus), anchor: .top) } }
            }
        }
        .navigationTitle("Önskningar")
        .listPageBar()
        .task(id: reload) { await load() }
        // Nedladdningen följs medan sidan är öppen (var 20:e sekund, som webben), tills allt är klart
        .task(id: liveKey) { await follow() }
        // Sökningen medan man skriver: en kort stund efter sista tangenten (och när man byter Film/Serie)
        .task(id: "\(kind)|\(query)") { await searchWhileTyping() }
        .task(id: overview?.canRequest == true ? kind : "") { await loadPopular() }
        #if os(iOS)
        .refreshable { await load(); await refreshHits() }
        #endif
        .sheet(item: $selected) { h in
            let live = current(h)
            RequestDetailSheet(hit: live, download: live.requestId.flatMap { hitDownloads[$0] }, sending: sending.contains(live.id),
                               error: hitErrors[live.id], autoApprove: overview?.autoApprove == true) {
                await send(live)
            }
            .environmentObject(model)
        }
        .sheet(item: $declining) { r in
            DeclineSheet(request: r) { note in await decline(r, note: note) }
        }
        .confirmationDialog("Ta bort önskan?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { r in
            Button("Ta bort", role: .destructive) { Task { await remove(r) } }
            Button("Avbryt", role: .cancel) {}
        } message: { r in
            Text(r.title)
        }
    }

    @ViewBuilder private var content: some View {
        if let o = overview {
            if o.canRequest {
                VStack(alignment: .leading, spacing: DS.shelfGap) {
                    header(o)
                    // Från en notis: önskan först, sökningen under
                    if focus > 0 {
                        mine(o)
                        results
                    } else {
                        results
                        mine(o)
                    }
                }
            } else {
                EmptyState(symbol: "hand.raised.slash", title: L("Önskemål är avstängda"),
                           message: L("Den som sköter servern kan slå på dem under Administration → Inställningar."))
                    .tvFocusable()
            }
        } else if let f = failure {
            ErrorState(message: f) { failure = nil; reload += 1 }
        } else {
            VStack(alignment: .leading, spacing: DS.Space.l) {
                SkeletonBlock(width: 240, height: 28, radius: 6).dsPageMargin()
                SkeletonBlock(height: 50, radius: DS.Radius.large).dsPageMargin()
                SkeletonGrid()
            }
        }
    }

    // MARK: Överst: rubrik, Film/Serie och sökrutan

    private func header(_ o: RequestsCore.Overview) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            VStack(alignment: .leading, spacing: DS.Space.xs) {
                Text("Önska film, serie, podd eller musik")
                    .font(DS.Font.title)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(RequestsCore.intro(o, tr: L))
                    .font(DS.Font.meta)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let auto = RequestsCore.autoText(o, tr: L) {
                Label { Text(auto) } icon: { Image(systemName: "checkmark.seal.fill").foregroundStyle(requestTone(.ok)) }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, DS.Space.m).padding(.vertical, DS.Space.s)
                    .background(requestTone(.ok).opacity(0.16), in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
                    .tvFocusable()
            }
            Picker("Typ", selection: $kind) {
                Text("Filmer").tag("movie")
                Text("Serier").tag("show")
                // Poddar och musik: förslagen från /api/requests/suggest (RequestSuggest.swift)
                Text("Poddar").tag("podcast")
                Text("Musik").tag("music")
            }
            .pickerStyle(.segmented)
            .accessibilityLabel(Text("Vad vill du önska?"))
            searchField
        }
        .frame(maxWidth: 720, alignment: .leading)
        .dsPageMargin()
    }

    private var prompt: String {
        switch kind {
        case "show": return L("Sök efter en serie")
        case "podcast": return L("Sök efter en podd")
        case "music": return L("Sök efter en artist, ett album eller en låt")
        default: return L("Sök efter en film")
        }
    }
    /// Poddar och musik söks med förslagen (RequestSuggestions), inte med TMDB-sökningen
    private var mediaSection: RequestSuggestCore.Section? { kind == "podcast" ? .podcasts : kind == "music" ? .music : nil }

    @ViewBuilder private var searchField: some View {
        #if os(tvOS)
        HStack(spacing: DS.Space.l) {
            TextField(prompt, text: $query)
                .autocorrectionDisabled()
                .onSubmit { Task { await search(force: true) } }
            if searching { ProgressView() }
        }
        #else
        HStack(spacing: DS.Space.s) {
            Image(systemName: "magnifyingglass")
                .font(.body.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField(prompt, text: $query)
                .font(.body)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .onSubmit { Task { await search(force: true) } }
            if searching {
                ProgressView()
            } else if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.body).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Rensa"))
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 50)
        .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous).stroke(DS.hairline, lineWidth: 0.5))
        #endif
    }

    // MARK: Träffar och förslag

    private var columns: [GridItem] {
        #if os(tvOS)
        return [GridItem(.adaptive(minimum: 220), spacing: 40, alignment: .top)]
        #else
        let big = typeSize >= .accessibility1
        let min: CGFloat = sizeClass == .regular ? (big ? 200 : 150) : (big ? 150 : 104)
        return [GridItem(.adaptive(minimum: min), spacing: sizeClass == .regular ? 18 : 12, alignment: .top)]
        #endif
    }

    private var rowSpacing: CGFloat {
        #if os(tvOS)
        return 50
        #else
        return 20
        #endif
    }

    @ViewBuilder private var results: some View {
        if let s = mediaSection {
            if RequestsCore.shouldSearch(query) {
                RequestSuggestions(query: query.trimmingCharacters(in: .whitespacesAndNewlines), only: s, showPrompt: false)
            } else {
                EmptyState(symbol: s == .podcasts ? "mic" : "music.note", title: L("Sök efter det som saknas"),
                           message: s == .podcasts ? L("Skriv namnet på en podd. Den läggs till med alla avsnitt.")
                                                   : L("Skriv namnet på en artist, ett album eller en låt. Söker du på en låt önskas albumet den finns på."))
                    .tvFocusable()
            }
        } else if RequestsCore.shouldSearch(query) {
            if let e = searchError {
                EmptyState(symbol: "exclamationmark.triangle", title: L("Sökningen gick inte"), message: e,
                           actionTitle: L("Försök igen")) { Task { await search(force: true) } }
                    .tvFocusable()
            } else if let list = hits {
                if list.isEmpty {
                    EmptyState(symbol: "magnifyingglass", title: L("Inga träffar"), message: L("Prova en annan stavning eller originaltiteln."))
                        .tvFocusable()
                } else {
                    VStack(alignment: .leading, spacing: DS.Space.m) {
                        SectionHeader(title: L("Träffar"))
                        hitGrid(list)
                    }
                }
            } else {
                SkeletonGrid()
            }
        } else if popular[kind] == nil {
            SkeletonGrid()
        } else if let list = popular[kind], !list.isEmpty {
            VStack(alignment: .leading, spacing: DS.Space.m) {
                SectionHeader(title: kind == "show" ? L("Populära serier just nu") : L("Populära filmer just nu"))
                hitGrid(list)
            }
        } else {
            EmptyState(symbol: "text.magnifyingglass", title: L("Sök efter det som saknas"),
                       message: L("Skriv namnet på en film eller serie. Finns den redan i biblioteket kan du titta direkt."))
        }
    }

    private func hitGrid(_ list: [RequestsCore.Hit]) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: rowSpacing) {
            ForEach(list) { h in hitCard(h) }
        }
        .dsPageMargin()
    }

    @ViewBuilder private func hitCard(_ h: RequestsCore.Hit) -> some View {
        let badge = RequestsCore.badge(for: h, download: h.requestId.flatMap { hitDownloads[$0] }, tr: L)
        let card = RequestHitCard(hit: h, badge: badge, sending: sending.contains(h.id))
        if let id = h.inLibrary {
            NavigationLink(value: Route.item(id)) { card }
                .cardButton()
        } else {
            Button { selected = h } label: { card }
                .cardButton()
                .accessibilityHint(Text("Visar mer om titeln och knappen Önska"))
                #if os(iOS)
                .contextMenu {
                    if case .request = RequestsCore.action(for: h) {
                        Button { Task { await send(h) } } label: { Label("Önska", systemImage: "plus") }
                    }
                }
                #endif
        }
    }

    // MARK: Mina önskemål

    /// Korten är högst så breda (som texten på titelsidan); iPhone hela bredden
    private var mineWidth: CGFloat {
        #if os(tvOS)
        return 1100
        #else
        return 760
        #endif
    }

    private func mine(_ o: RequestsCore.Overview) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.l) {
            SectionHeader(title: RequestsCore.listTitle(o, tr: L))
            if let e = actionError {
                Label(e, systemImage: "exclamationmark.triangle.fill")
                    .font(.subheadline)
                    .foregroundStyle(requestTone(.err))
                    .fixedSize(horizontal: false, vertical: true)
                    .dsPageMargin()
                    .tvFocusable()
            }
            if o.items.isEmpty {
                VStack(alignment: .leading, spacing: DS.Space.xs) {
                    Text("Inga önskemål ännu").font(.headline)
                    Text("Sök efter en film eller serie ovan och tryck på Önska. Här ser du sedan hur det går.")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(DS.Space.l)
                .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
                .dsPageMargin()
                .tvFocusable()
            }
            ForEach(RequestsCore.grouped(o.items, admin: o.all)) { g in
                VStack(alignment: .leading, spacing: DS.Space.s) {
                    HStack(spacing: DS.Space.s) {
                        Text(RequestsCore.groupTitle(g.group, tr: L)).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                        Text(verbatim: "\(g.items.count)")
                            .font(DS.Font.badge).monospacedDigit()
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(DS.surfaceStrong, in: Capsule())
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    .dsPageMargin()
                    // Id:t är platsen som notisen rullar till (ScrollViewReader hittar den även när raden inte ritats än)
                    LazyVStack(alignment: .leading, spacing: DS.Space.m) {
                        ForEach(g.items, id: \.anchor) { r in requestCard(r, o) }
                    }
                    .frame(maxWidth: mineWidth, alignment: .leading)
                    .dsPageMargin()
                }
            }
        }
    }

    private func requestCard(_ r: RequestsCore.Request, _ o: RequestsCore.Overview) -> some View {
        let date = r.created.map { FeedbackCore.date($0, locale: appLocale, timeZone: .current) }
        return RequestCard(request: r, download: downloads[r.id],
                           meta: RequestsCore.metaLine(r, date: date, showUser: o.all, tr: L),
                           actions: RequestsCore.actions(for: r, admin: o.all, me: model.user?.id, tr: L),
                           marked: r.id == focus, busy: working.contains(r.id),
                           onApprove: { Task { await approve(r) } },
                           onDecline: { declining = r },
                           onDelete: { removing = r })
    }

    // MARK: Anrop

    /// Önskningarna som följs, som nyckel till uppföljningen ("" = inga)
    private var liveKey: String {
        guard let o = overview, o.downloads else { return "" }
        return RequestsCore.liveIds(o.items).map(String.init).joined(separator: ",")
    }

    /// Träffen som den ser ut nu (efter en önskan), för detaljarket
    private func current(_ h: RequestsCore.Hit) -> RequestsCore.Hit {
        hits?.first(where: { $0.id == h.id && $0.kind == h.kind }) ?? popular[h.kind]?.first(where: { $0.id == h.id }) ?? h
    }

    private func load() async {
        do {
            overview = try await model.requestsOverview()
            failure = nil
            if !started {
                started = true
                let q = initialQuery.trimmingCharacters(in: .whitespacesAndNewlines)
                if !q.isEmpty, overview?.canRequest == true { query = q }
            }
        } catch {
            if !isCancellation(error) && overview == nil { failure = requestError(error, .load) }
        }
    }

    /// Listan igen efter en ändring (felet står kvar tills nästa åtgärd)
    private func refreshList() async {
        if let o = try? await model.requestsOverview() { overview = o }
    }

    private func follow() async {
        guard let o = overview, o.downloads else { return }
        let ids = RequestsCore.liveIds(o.items)
        guard !ids.isEmpty else { return }
        while !Task.isCancelled {
            let got = await model.requestProgress(ids)
            if Task.isCancelled { return }
            downloads.merge(got) { _, new in new }
            if !RequestsCore.keepPolling(got) { return }
            try? await Task.sleep(nanoseconds: 20_000_000_000)
        }
    }

    private func loadPopular() async {
        guard overview?.canRequest == true, mediaSection == nil, popular[kind] == nil else { return }
        let k = kind
        guard let list = try? await model.popularRequests(kind: k) else {
            if !Task.isCancelled { popular[k] = [] }
            return
        }
        popular[k] = list
        let got = await model.requestProgress(RequestsCore.progressIds(list))
        hitDownloads.merge(got) { _, new in new }
    }

    private func searchWhileTyping() async {
        guard mediaSection == nil, RequestsCore.shouldSearch(query) else {
            searchGen += 1
            hits = nil; searchError = nil; searchedKey = ""; searching = false
            return
        }
        try? await Task.sleep(nanoseconds: UInt64(RequestsCore.searchDelay * 1_000_000_000))
        if Task.isCancelled { return }
        await search()
    }

    /// Söker (force: även om samma sökning redan gjorts, t.ex. Försök igen)
    private func search(force: Bool = false) async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard mediaSection == nil, RequestsCore.shouldSearch(q) else { return }
        let k = kind
        let key = "\(k)|\(q.lowercased())"
        if !force && key == searchedKey && hits != nil { searching = false; return }
        searchGen += 1
        let gen = searchGen
        searching = true
        searchError = nil
        if key != searchedKey { hits = nil }
        hitErrors = [:]
        defer { if gen == searchGen { searching = false } }
        do {
            let list = try await model.searchRequests(kind: k, query: q)
            guard gen == searchGen else { return }
            hits = list
            searchedKey = key
            let got = await model.requestProgress(RequestsCore.progressIds(list))
            hitDownloads.merge(got) { _, new in new }
        } catch {
            if gen == searchGen && !isCancellation(error) { searchError = requestError(error, .search) }
        }
    }

    /// Dra nedåt: sökningen och förslagen igen
    private func refreshHits() async {
        popular[kind] = nil
        await loadPopular()
        if RequestsCore.shouldSearch(query) { await search(force: true) }
    }

    private func send(_ h: RequestsCore.Hit) async {
        guard !sending.contains(h.id) else { return }
        sending.insert(h.id)
        hitErrors[h.id] = nil
        defer { sending.remove(h.id) }
        do {
            let r = try await model.createRequest(h)
            withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) {
                if let i = hits?.firstIndex(where: { $0.id == h.id && $0.kind == h.kind }) { hits?[i] = RequestsCore.applying(r, to: h) }
                if let i = popular[h.kind]?.firstIndex(where: { $0.id == h.id }) { popular[h.kind]?[i] = RequestsCore.applying(r, to: h) }
            }
            requestHaptic(true)
        } catch {
            if !isCancellation(error) { hitErrors[h.id] = requestError(error, .request); requestHaptic(false) }
        }
        await refreshList()
    }

    private func approve(_ r: RequestsCore.Request) async {
        await act(r, .approve) { try await model.approveRequest(r.id) }
    }

    private func decline(_ r: RequestsCore.Request, note: String) async {
        await act(r, .decline) { try await model.declineRequest(r.id, note: note) }
    }

    private func remove(_ r: RequestsCore.Request) async {
        await act(r, .delete) { try await model.deleteRequest(r.id) }
    }

    private func act(_ r: RequestsCore.Request, _ step: RequestsCore.Step, _ call: () async throws -> Void) async {
        working.insert(r.id)
        actionError = nil
        do { try await call() } catch {
            if !isCancellation(error) { actionError = requestError(error, step) }
        }
        working.remove(r.id)
        await refreshList()
    }
}

// MARK: - Korten

extension RequestsCore.Request {
    /// Platsen i Mina önskemål som en notis rullar till (RequestsView.anchor)
    fileprivate var anchor: String { RequestsView.anchor(id) }
}

/// Brickan på affischen: "Önska" i accentfärgen, annars statusen på mörkt glas
struct RequestBadgeView: View {
    let badge: RequestsCore.Badge
    var sending = false
    var body: some View {
        let action = badge.tone == .action
        HStack(spacing: 4) {
            if sending {
                ProgressView().tint(action ? .black : .white).scaleEffect(0.7).frame(width: 14, height: 14)
            } else {
                Image(systemName: badge.symbol).font(.caption2.weight(.heavy))
                    .foregroundStyle(action ? Color.black : badgeTone(badge.tone))
            }
            Text(sending ? L("Skickar…") : badge.text)
                .font(.caption2.weight(.bold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .foregroundStyle(action ? Color.black : Color.white)
        }
        .padding(.horizontal, 8).padding(.vertical, 5)
        .background {
            if action { Capsule().fill(DS.accent) }
            else { Capsule().fill(.ultraThinMaterial).environment(\.colorScheme, .dark).overlay(Capsule().fill(Color.black.opacity(0.25))) }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityHidden(true)
    }
}

/// Ett affischkort bland träffarna och förslagen
struct RequestHitCard: View {
    let hit: RequestsCore.Hit
    let badge: RequestsCore.Badge
    var sending = false

    #if os(tvOS)
    private let large = true
    #else
    private let large = false
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Artwork(url: RequestsCore.posterURL(hit.poster, large: large), title: hit.title, symbol: hit.kind == "show" ? "tv" : "film")
                .overlay(alignment: .bottomLeading) {
                    RequestBadgeView(badge: badge, sending: sending)
                        .padding(6)
                        .id(badge.text)
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(hit.title).font(DS.Font.cardTitle).foregroundStyle(.primary).lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(yearKind(hit.year, hit.kind)).font(DS.Font.cardSubtitle).foregroundStyle(.secondary).lineLimit(1)
            }
            #if os(tvOS)
            .padding(.horizontal, 6).padding(.bottom, 6)
            #endif
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(RequestsCore.cardLabel(hit, badge: badge, tr: L)))
    }
}

/// Status i en liten färgad bricka (Mina önskemål)
private struct StatusPill: View {
    let text: String
    let color: Color
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(text).font(.footnote.weight(.semibold)).foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 10).padding(.vertical, 4)
        .background(color.opacity(0.16), in: Capsule())
    }
}

/// Knapparna på korten: liten fylld (Godkänn, Titta), tonad (Neka) eller röd (Ta bort)
private struct CardButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, destructive }
    var kind: Kind = .secondary
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .frame(minHeight: 36)
            .foregroundStyle(kind == .primary ? Color.black : kind == .destructive ? requestTone(.err) : Color.primary)
            .background(Capsule().fill(kind == .primary ? DS.accent : kind == .destructive ? requestTone(.err).opacity(0.14) : DS.surfaceStrong))
            .opacity(configuration.isPressed ? 0.75 : 1)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

extension View {
    /// Knappstilen på önskningskorten. Apple TV: systemets knappar, så att fokus syns.
    @ViewBuilder fileprivate func requestCardButton(_ kind: CardButtonStyle.Kind) -> some View {
        #if os(tvOS)
        if kind == .primary { buttonStyle(.borderedProminent) } else { buttonStyle(.bordered).tint(kind == .destructive ? requestTone(.err) : DS.neutralTint) }
        #else
        buttonStyle(CardButtonStyle(kind: kind))
        #endif
    }
}

/// En önskan i Mina önskemål: affisch, status, nedladdningen och knapparna
private struct RequestCard: View {
    let request: RequestsCore.Request
    let download: RequestsCore.Download?
    let meta: String
    let actions: [RequestsCore.Action]
    let marked: Bool
    let busy: Bool
    let onApprove: () -> Void
    let onDecline: () -> Void
    let onDelete: () -> Void
    #if os(tvOS)
    @FocusState private var focused: Bool
    private let posterWidth: CGFloat = 120
    #else
    private let focused = false
    private let posterWidth: CGFloat = 72
    #endif

    private var tone: Color { requestTone(RequestsCore.statusTone(request.status)) }

    var body: some View {
        let r = request
        VStack(alignment: .leading, spacing: DS.Space.m) {
            HStack(alignment: .top, spacing: DS.Space.m) {
                Artwork(url: RequestsCore.posterURL(r.poster, large: posterWidth > 100), title: r.title, symbol: r.kind == "show" ? "tv" : "film")
                    .frame(width: posterWidth)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(r.title).font(.headline).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                        if let y = r.year, y > 0 { Text(verbatim: String(y)).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    Text(meta).font(.footnote).foregroundStyle(.secondary).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                    StatusPill(text: RequestsCore.statusText(r.status, tr: L), color: tone)
                    if let d = download { downloadInfo(d) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            #if os(tvOS)
            .focusable()
            .focused($focused)
            .scaleEffect(focused ? 1.02 : 1, anchor: .leading)
            .animation(.easeOut(duration: 0.15), value: focused)
            #endif
            if !actions.isEmpty || download?.libraryId != nil { buttons }
        }
        .padding(DS.Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous).fill(marked ? DS.accent.opacity(0.14) : DS.surface))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous)
            .stroke(marked || focused ? DS.accent : DS.hairline, lineWidth: marked || focused ? 2 : 0.5))
        #if os(iOS)
        .contextMenu {
            if actions.contains(.delete) {
                Button(role: .destructive, action: onDelete) { Label("Ta bort", systemImage: "trash") }
            }
        }
        #endif
    }

    @ViewBuilder private func downloadInfo(_ d: RequestsCore.Download) -> some View {
        let main = RequestsCore.downloadText(d, tr: L)
        if !main.isEmpty {
            Text(main).font(.subheadline.weight(.medium)).foregroundStyle(requestTone(RequestsCore.downloadTone(d.state)))
                .fixedSize(horizontal: false, vertical: true)
        }
        if let b = d.bar {
            ProgressView(value: b)
                .tint(d.state == "paused" ? requestTone(.warn) : DS.accent)
                .accessibilityLabel(Text(main))
        }
        if let e = RequestsCore.episodeText(d, tr: L) { Text(e).font(.footnote).fixedSize(horizontal: false, vertical: true) }
        if let s = RequestsCore.seasonsText(d, tr: L) { Text(s).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
        if d.state == "downloading", let w = d.warning { Text(w).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
    }

    private var buttons: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: DS.Space.s) { buttonList }
            VStack(alignment: .leading, spacing: DS.Space.s) { buttonList }
        }
        .disabled(busy)
    }

    @ViewBuilder private var buttonList: some View {
        if let d = download, let id = d.libraryId, let w = RequestsCore.watchLabel(d, tr: L) {
            NavigationLink(value: Route.item(id)) { Label(w, systemImage: "play.fill") }
                .requestCardButton(.primary)
        }
        ForEach(Array(actions.enumerated()), id: \.offset) { _, a in
            switch a {
            case .approve(let title):
                Button(action: onApprove) { Label(title, systemImage: "checkmark") }.requestCardButton(.primary)
            case .decline:
                Button(action: onDecline) { Label("Neka", systemImage: "xmark") }.requestCardButton(.secondary)
            case .delete:
                Button(action: onDelete) { Label("Ta bort", systemImage: "trash") }.requestCardButton(.destructive)
            }
        }
        if busy { ProgressView() }
    }
}

// MARK: - Detaljarket

/// Ett tryck på en träff: bakgrundsbild, affisch, beskrivning och en stor Önska-knapp (eller hur det går)
struct RequestDetailSheet: View {
    let hit: RequestsCore.Hit
    let download: RequestsCore.Download?
    let sending: Bool
    let error: String?
    let autoApprove: Bool
    let onRequest: () async -> Void
    @Environment(\.dismiss) private var dismiss

    #if os(tvOS)
    private let backdropHeight: CGFloat = 420
    private let posterWidth: CGFloat = 220
    #else
    private let backdropHeight: CGFloat = 230
    private let posterWidth: CGFloat = 108
    #endif

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: DS.Space.l) {
                    RemoteImage(url: RequestsCore.backdropURL(hit), placeholder: placeholderColor(nil, title: hit.title))
                        .frame(height: backdropHeight)
                        .frame(maxWidth: .infinity)
                        .clipped()
                        .dsBackdropFade(from: 0.35, mid: 0.75, midOpacity: 0.8)
                        #if os(iOS)
                        // Stäng-knappen syns på ljusa bilder
                        .overlay(alignment: .top) {
                            LinearGradient(colors: [Color.black.opacity(0.45), .clear], startPoint: .top, endPoint: .bottom).frame(height: 100)
                        }
                        #endif
                        .accessibilityHidden(true)
                    HStack(alignment: .bottom, spacing: DS.Space.l) {
                        Artwork(url: RequestsCore.posterURL(hit.poster, large: true), title: hit.title, symbol: hit.kind == "show" ? "tv" : "film")
                            .frame(width: posterWidth)
                            .shadow(color: .black.opacity(0.4), radius: 12, y: 6)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: DS.Space.xs) {
                            Text(hit.title).font(DS.Font.title).lineLimit(4).minimumScaleFactor(0.8)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityAddTraits(.isHeader)
                            Text(yearKind(hit.year, hit.kind)).font(DS.Font.meta).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.top, -posterWidth * 0.75)
                    .dsPageMargin()
                    VStack(alignment: .leading, spacing: DS.Space.l) {
                        actionArea
                        if let s = RequestsCore.streamingText(hit.streaming, tr: L) {
                            Label(s, systemImage: "tv").font(.subheadline).foregroundStyle(badgeTone(.info))
                                .fixedSize(horizontal: false, vertical: true)
                                .tvFocusable()
                        }
                        if !hit.overview.isEmpty {
                            Text(hit.overview).font(.body).foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                                .tvFocusable()
                        }
                    }
                    .frame(maxWidth: 680, alignment: .leading)
                    .dsPageMargin()
                }
                .padding(.bottom, DS.Space.xxl)
            }
            .ignoresSafeArea(edges: .top)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
    }

    @ViewBuilder private var actionArea: some View {
        let a = RequestsCore.action(for: hit, download: download, tr: L)
        VStack(alignment: .leading, spacing: DS.Space.s) {
            switch a {
            case .request:
                Button { Task { await onRequest() } } label: {
                    HStack(spacing: DS.Space.s) {
                        if sending { ProgressView().tint(.black) } else { Image(systemName: "plus") }
                        Text(sending ? L("Skickar…") : (hit.kind == "show" ? L("Önska serien") : L("Önska filmen")))
                    }
                    .frame(maxWidth: .infinity)
                }
                .dsPrimaryButton()
                .disabled(sending)
                Text(autoApprove ? L("Godkänns direkt och börjar laddas ner.") : L("En administratör tittar på önskan. Du får en notis när något händer."))
                    .font(.footnote).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            case .status(let text, let t):
                HStack(spacing: DS.Space.s) {
                    Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(requestTone(t))
                    Text(text).font(.headline).fixedSize(horizontal: false, vertical: true)
                }
                .transition(.scale(scale: 0.85).combined(with: .opacity))
                .tvFocusable()
                if let b = download?.bar { ProgressView(value: b).tint(DS.accent).accessibilityLabel(Text(text)) }
                Text("Du ser hur det går under Mina önskemål.").font(.footnote).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            case .open:
                Label("Finns redan i biblioteket", systemImage: "play.fill").font(.headline)
            }
            if let e = error {
                Label(e, systemImage: "exclamationmark.triangle.fill").font(.subheadline).foregroundStyle(requestTone(.err))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: hit.request)
    }
}

/// Administratören nekar en önskan: anledningen (valfri) syns för den som önskade
private struct DeclineSheet: View {
    let request: RequestsCore.Request
    let onDecline: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Anledning (valfritt)", text: $note, axis: .vertical)
                        .lineLimit(2...5)
                        .onChange(of: note) { t in if t.count > 200 { note = String(t.prefix(200)) } }
                } header: {
                    Text(request.title)
                } footer: {
                    Text("Den som önskade ser anledningen i sin lista.")
                }
                Section {
                    Button(busy ? L("Nekar…") : L("Neka önskemålet"), role: .destructive) {
                        Task {
                            busy = true
                            await onDecline(note.trimmingCharacters(in: .whitespacesAndNewlines))
                            busy = false
                            dismiss()
                        }
                    }
                    .disabled(busy)
                }
            }
            .navigationTitle("Neka önskemålet")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }
    }
}

// MARK: - Vägarna dit

/// Under träffarna i Sök: saknas det man letar efter går det att önska (bara när profilen får önska)
struct RequestsPrompt: View {
    let query: String
    var body: some View {
        VStack(spacing: DS.Space.s) {
            Text("Saknas det du letar efter?").font(.headline).multilineTextAlignment(.center)
            Text("Önska filmen eller serien, så kan den läggas till i biblioteket.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            NavigationLink { RequestsView(initialQuery: query) } label: {
                Label("Önska den", systemImage: "hand.raised")
            }
            .dsSecondaryButton()
            .padding(.top, DS.Space.xs)
        }
        .frame(maxWidth: 420)
        .padding(DS.Space.xl)
        .frame(maxWidth: .infinity)
    }
}

/// Raden till Önskningar (Mer på iPhone och iPad, Inställningar på Apple TV). Sidan får egna vägar till titlarna,
/// eftersom de flikarna inte har dem.
struct RequestsRow: View {
    var body: some View {
        NavigationLink { RequestsView().withRoutes().feedbackPage("Önskningar") } label: {
            Label("Önska film eller serie", systemImage: "hand.raised")
        }
    }
}
