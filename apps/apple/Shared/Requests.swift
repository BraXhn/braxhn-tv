import SwiftUI

// Önska filmer och serier som saknas, som webbens Önskningar (web/js/views/requests.js): sök (film eller serie), se
// om titeln redan finns, redan är önskad eller finns på en tjänst ni har, och önska den. Under Mina önskemål syns hur
// det går, med nedladdningen från Radarr/Sonarr; en väntande egen önskan går att ta bort. Administratören hemma ser
// allas och kan godkänna, skicka igen och neka. Nås från Sök (när det man letar efter saknas), från Mer på iPhone och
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

private func requestTone(_ t: RequestsCore.Tone) -> Color {
    switch t {
    case .ok: return Color(red: 0.30, green: 0.76, blue: 0.54)
    case .warn: return Color(red: 1.0, green: 0.78, blue: 0.34)
    case .err: return Color(red: 1.0, green: 0.36, blue: 0.42)
    }
}

/// Felet i ord för steget (RequestsCore.errorText), nätverksfel som AppModel beskrev dem
private func requestError(_ e: Error, _ step: RequestsCore.Step) -> String {
    if let a = e as? APIError { return RequestsCore.errorText(status: a.status, message: a.message, step: step, tr: L) }
    return e.localizedDescription
}

// MARK: - Önskningar

struct RequestsView: View {
    @EnvironmentObject var model: AppModel
    /// Sökningen att göra direkt (från Sök, när titeln inte fanns)
    var initialQuery: String = ""
    /// Önskan att markera och rulla till (från en notis), 0 = ingen
    var focus: Int = 0

    #if os(tvOS)
    static let posterWidth: CGFloat = 110
    static let largePosters = true
    #else
    static let posterWidth: CGFloat = 60
    static let largePosters = false
    #endif

    @State private var overview: RequestsCore.Overview?
    @State private var failure: String?
    @State private var reload = 0
    @State private var started = false
    @AppStorage("requestKind") private var kind = "movie"
    @State private var query = ""
    @State private var hits: [RequestsCore.Hit]?
    @State private var searching = false
    @State private var searchError: String?
    @State private var hitDownloads: [Int: RequestsCore.Download] = [:]
    @State private var hitErrors: [Int: String] = [:]
    @State private var sending: Set<Int> = []
    @State private var downloads: [Int: RequestsCore.Download] = [:]
    @State private var working: Set<Int> = []
    @State private var actionError: String?
    @State private var declining: RequestsCore.Request?
    @State private var removing: RequestsCore.Request?

    /// Platsen i listan som notisen rullar till
    static func anchor(_ id: Int) -> String { "request-\(id)" }

    var body: some View {
        ScrollViewReader { proxy in
            list
                .onChange(of: overview?.items.count ?? -1) { _ in
                    guard focus > 0, overview?.items.contains(where: { $0.id == focus }) == true else { return }
                    DispatchQueue.main.async { proxy.scrollTo(Self.anchor(focus), anchor: .top) }
                }
        }
        .navigationTitle("Önskningar")
        .task(id: reload) { await load() }
        // Nedladdningen följs medan sidan är öppen (var 20:e sekund, som webben), tills allt är klart
        .task(id: liveKey) { await follow() }
        #if os(iOS)
        .refreshable { await load() }
        #endif
        .onChange(of: kind) { _ in if hits != nil || searchError != nil { Task { await search() } } }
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

    private var list: some View {
        List {
            if let o = overview {
                if o.canRequest {
                    searchSection(o)
                    resultsSection
                    mineSection(o)
                } else {
                    Section {
                        Text("Önskemål är avstängda.").font(.headline)
                        Text("Den som sköter servern kan slå på dem under Administration → Inställningar.").foregroundStyle(.secondary)
                    }
                    .tvFocusable()
                }
            } else if let f = failure {
                Section {
                    Text(f).foregroundStyle(.secondary)
                    Button("Försök igen") { failure = nil; reload += 1 }
                }
            } else {
                Section { ProgressView() }
            }
        }
    }

    // MARK: Sök

    private func searchSection(_ o: RequestsCore.Overview) -> some View {
        Section {
            Picker("Typ", selection: $kind) {
                Text("Film").tag("movie")
                Text("Serie").tag("show")
            }
            .pickerStyle(.segmented)
            TextField("Titel…", text: $query)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { Task { await search() } }
            Button(searching ? L("Söker…") : L("Sök")) { Task { await search() } }
                .disabled(searching || query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if let auto = RequestsCore.autoText(o, tr: L) {
                Label(auto, systemImage: "checkmark.seal").font(.subheadline).foregroundStyle(requestTone(.ok)).tvFocusable()
            }
        } header: {
            Text("Sök efter något som saknas")
        } footer: {
            Text(RequestsCore.intro(o, tr: L))
        }
    }

    @ViewBuilder private var resultsSection: some View {
        if searching && hits == nil {
            Section { ProgressView() }
        } else if let e = searchError {
            Section { Text(e).foregroundStyle(requestTone(.err)).tvFocusable() }
        } else if let list = hits {
            Section {
                if list.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Inga träffar").font(.headline)
                        Text("Prova en annan stavning eller originaltiteln.").foregroundStyle(.secondary)
                    }
                    .tvFocusable()
                }
                ForEach(list) { h in hitRow(h) }
            } header: {
                Text("Träffar")
            }
        }
    }

    private func hitRow(_ h: RequestsCore.Hit) -> some View {
        let a = RequestsCore.action(for: h, download: h.requestId.flatMap { hitDownloads[$0] }, tr: L)
        let streams: String? = {
            if case .request(let s) = a { return RequestsCore.streamingText(s, tr: L) }
            return nil
        }()
        return VStack(alignment: .leading, spacing: DS.Space.s) {
            HStack(alignment: .top, spacing: DS.Space.m) {
                Artwork(url: RequestsCore.posterURL(h.poster, large: Self.largePosters), title: h.title, symbol: h.kind == "show" ? "tv" : "film")
                    .frame(width: Self.posterWidth)
                VStack(alignment: .leading, spacing: 4) {
                    titleLine(h.title, year: h.year)
                    if let s = streams { Text(s).font(.footnote).foregroundStyle(requestTone(.ok)) }
                    if !h.overview.isEmpty { Text(h.overview).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
                    if let e = hitErrors[h.id] { Text(e).font(.footnote).foregroundStyle(requestTone(.err)) }
                }
            }
            hitAction(h, a)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func hitAction(_ h: RequestsCore.Hit, _ a: RequestsCore.HitAction) -> some View {
        switch a {
        case .open(let id):
            NavigationLink(value: Route.item(id)) {
                Label(RequestsCore.label(a, tr: L), systemImage: "play.fill")
            }
        case .status(let s, let t):
            Label(s, systemImage: "clock")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(requestTone(t))
                .tvFocusable()
        case .request:
            Button { Task { await send(h) } } label: {
                Label(sending.contains(h.id) ? L("Skickar…") : RequestsCore.label(a, tr: L), systemImage: "plus.circle")
            }
            .disabled(sending.contains(h.id))
        }
    }

    private func titleLine(_ title: String, year: Int?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(title).font(.headline)
            if let y = year { Text(verbatim: "(\(y))").foregroundStyle(.secondary) }
        }
    }

    // MARK: Mina önskemål

    private func mineSection(_ o: RequestsCore.Overview) -> some View {
        Section {
            if let e = actionError { Text(e).foregroundStyle(requestTone(.err)).tvFocusable() }
            if o.items.isEmpty { Text("Inga önskemål ännu.").foregroundStyle(.secondary).tvFocusable() }
            ForEach(o.items) { r in
                let marked: Color? = r.id == focus ? DS.accent.opacity(0.18) : nil
                requestRow(r, o)
                    .id(Self.anchor(r.id))
                    .listRowBackground(marked)
            }
        } header: {
            Text(RequestsCore.listTitle(o, tr: L))
        }
    }

    private func requestRow(_ r: RequestsCore.Request, _ o: RequestsCore.Overview) -> some View {
        let d = downloads[r.id]
        let acts = RequestsCore.actions(for: r, admin: o.all, me: model.user?.id, tr: L)
        let date = r.created.map { FeedbackCore.date($0, locale: appLocale, timeZone: .current) }
        return VStack(alignment: .leading, spacing: DS.Space.s) {
            HStack(alignment: .top, spacing: DS.Space.m) {
                Artwork(url: RequestsCore.posterURL(r.poster, large: Self.largePosters), title: r.title, symbol: r.kind == "show" ? "tv" : "film")
                    .frame(width: Self.posterWidth)
                VStack(alignment: .leading, spacing: 4) {
                    titleLine(r.title, year: r.year)
                    Text(RequestsCore.metaLine(r, date: date, showUser: o.all, tr: L)).font(.footnote).foregroundStyle(.secondary)
                    Text(RequestsCore.statusText(r.status, tr: L))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(requestTone(RequestsCore.statusTone(r.status)))
                    if let d { downloadInfo(d) }
                }
            }
            .tvFocusable()
            if !acts.isEmpty || d?.libraryId != nil { actionsRow(r, acts, d) }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func downloadInfo(_ d: RequestsCore.Download) -> some View {
        let main = RequestsCore.downloadText(d, tr: L)
        if !main.isEmpty { Text(main).font(.subheadline).foregroundStyle(requestTone(RequestsCore.downloadTone(d.state))) }
        if let b = d.bar { ProgressView(value: b).tint(DS.accent) }
        if let e = RequestsCore.episodeText(d, tr: L) { Text(e).font(.footnote) }
        if let s = RequestsCore.seasonsText(d, tr: L) { Text(s).font(.footnote).foregroundStyle(.secondary) }
        if d.state == "downloading", let w = d.warning { Text(w).font(.footnote).foregroundStyle(.secondary) }
    }

    private func actionsRow(_ r: RequestsCore.Request, _ acts: [RequestsCore.Action], _ d: RequestsCore.Download?) -> some View {
        HStack(spacing: DS.Space.m) {
            if let d, let id = d.libraryId, let w = RequestsCore.watchLabel(d, tr: L) {
                NavigationLink(value: Route.item(id)) { Text(w) }
            }
            ForEach(Array(acts.enumerated()), id: \.offset) { _, a in actionButton(r, a) }
            if working.contains(r.id) { ProgressView() }
        }
        .disabled(working.contains(r.id))
        #if os(tvOS)
        .buttonStyle(.bordered)
        #else
        .buttonStyle(.borderless)
        #endif
    }

    @ViewBuilder private func actionButton(_ r: RequestsCore.Request, _ a: RequestsCore.Action) -> some View {
        switch a {
        case .approve(let title):
            Button(title) { Task { await approve(r) } }.tint(DS.accent)
        case .decline:
            Button("Neka") { declining = r }
        case .delete:
            Button("Ta bort", role: .destructive) { removing = r }
        }
    }

    // MARK: Anrop

    /// Önskningarna som följs, som nyckel till uppföljningen ("" = inga)
    private var liveKey: String {
        guard let o = overview, o.downloads else { return "" }
        return RequestsCore.liveIds(o.items).map(String.init).joined(separator: ",")
    }

    private func load() async {
        do {
            overview = try await model.requestsOverview()
            failure = nil
            if !started {
                started = true
                let q = initialQuery.trimmingCharacters(in: .whitespacesAndNewlines)
                if !q.isEmpty, overview?.canRequest == true { query = q; await search() }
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

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !searching else { return }
        searching = true
        searchError = nil
        hits = nil
        hitErrors = [:]
        defer { searching = false }
        do {
            let list = try await model.searchRequests(kind: kind, query: q)
            hits = list
            hitDownloads = await model.requestProgress(RequestsCore.progressIds(list))
        } catch {
            if !isCancellation(error) { searchError = requestError(error, .search) }
        }
    }

    private func send(_ h: RequestsCore.Hit) async {
        sending.insert(h.id)
        hitErrors[h.id] = nil
        defer { sending.remove(h.id) }
        do {
            let r = try await model.createRequest(h)
            if let i = hits?.firstIndex(where: { $0.id == h.id }) { hits?[i] = RequestsCore.applying(r, to: h) }
        } catch {
            if !isCancellation(error) { hitErrors[h.id] = requestError(error, .request) }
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
