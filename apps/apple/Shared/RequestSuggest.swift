import SwiftUI

// Önska från Sök (iPhone, iPad och Apple TV): under träffarna i biblioteket visas förslag att önska, en rad per typ –
// filmer och serier (samma kort, brickor och detaljark som sidan Önskningar i Requests.swift), poddar (läggs till
// hela, med avsnitten) och musik (album; söker man på en låt föreslås albumet den finns på, som reserv en singel eller
// EP). Bara för profiler som får önska (SearchView visar raden bara när canRequest). Överst i Sök på Apple TV finns
// knappen Önska till hela sidan Önskningar. Reglerna: RequestSuggestCore.swift.

extension AppModel {
    func requestSuggestions(_ query: String, only: RequestSuggestCore.Section? = nil) async throws -> RequestSuggestCore.Reply {
        try await get("/api/requests/suggest", [URLQueryItem(name: "q", value: query)] + (only.map { [URLQueryItem(name: "only", value: $0.rawValue)] } ?? []))
    }

    /// Önska ett album eller en artist (Lidarr) → önskans status
    func requestMusic(_ m: RequestSuggestCore.Music) async throws -> String {
        let data = try await post("/api/music-requests", RequestSuggestCore.body(for: m))
        return ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["status"] as? String ?? "pending"
    }

    /// Lägg till en podd (hela flödet, servern hämtar avsnitten) → poddens id
    func addPodcast(_ p: RequestSuggestCore.Podcast) async throws -> Int {
        let data = try await post("/api/podcasts", ["url": p.feed])
        return ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["id"] as? Int ?? 0
    }
}

/// Knappen överst i Sök på Apple TV: hela sidan Önskningar, med det som skrivits i sökrutan
struct RequestsShortcut: View {
    var query: String = ""
    var body: some View {
        NavigationLink { RequestsView(initialQuery: query).feedbackPage("Önskningar") } label: {
            Label("Önska film, serie, podd eller musik", systemImage: "hand.raised")
        }
        .dsSecondaryButton()
        .dsPageMargin()
        .accessibilityHint(Text("Öppnar Önskningar, där du kan söka efter det som saknas och se dina önskemål"))
    }
}

/// Förslagen att önska under träffarna i Sök, och längst ner vägen till sidan Önskningar
struct RequestSuggestions: View {
    @EnvironmentObject var model: AppModel
    let query: String
    /// Bara en sorts förslag (Poddar eller Musik på sidan Önskningar); nil = alla
    var only: RequestSuggestCore.Section? = nil
    /// Raden "Saknas det du letar efter?" längst ner (i Sök, inte på sidan Önskningar)
    var showPrompt = true

    @State private var reply: RequestSuggestCore.Reply?
    @State private var loading = false
    @State private var autoApprove = false
    @State private var selectedHit: RequestsCore.Hit?
    @State private var selectedMusic: RequestSuggestCore.Music?
    @State private var selectedPodcast: RequestSuggestCore.Podcast?
    @State private var sending: Set<String> = []
    @State private var errors: [String: String] = [:]
    /// Sökningen gick inte (visas när bara en sort söks, t.ex. Poddar på sidan Önskningar)
    @State private var failure: String?
    @State private var retry = 0

    private var cardWidth: CGFloat {
        #if os(tvOS)
        return 220
        #else
        return 118
        #endif
    }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.shelfGap) {
            if let r = reply {
                let list = RequestSuggestCore.sections(r).filter { only == nil || $0 == only }
                ForEach(list, id: \.self) { s in section(s, r) }
                if list.isEmpty && only == .music && r.music == nil {
                    // Servern har ingen musiktjänst inställd (eller profilen får inte önska musik)
                    EmptyState(symbol: "music.note", title: L("Musik går inte att önska här"),
                               message: L("Den som sköter servern kan slå på musikönskningar under Administration."))
                        .tvFocusable()
                } else if list.isEmpty && only != nil {
                    EmptyState(symbol: "magnifyingglass", title: L("Inga träffar"), message: L("Prova en annan stavning eller ett annat namn."))
                        .tvFocusable()
                }
            } else if only != nil, let f = failure {
                ErrorState(message: f) { retry += 1 }
            } else if loading {
                HStack(spacing: DS.Space.s) {
                    ProgressView()
                    Text("Letar efter förslag att önska…").font(.subheadline).foregroundStyle(.secondary)
                }
                .dsPageMargin()
            }
            if showPrompt { RequestsPrompt(query: query) }
        }
        .task(id: "\(query)|\(retry)") { await load() }
        .task { autoApprove = (try? await model.requestsOverview())?.autoApprove ?? false }
        .sheet(item: $selectedHit) { h in
            let live = currentHit(h)
            RequestDetailSheet(hit: live, download: nil, sending: sending.contains(hitKey(live)), error: errors[hitKey(live)], autoApprove: autoApprove) {
                await send(live)
            }
            .environmentObject(model)
        }
        .sheet(item: $selectedMusic) { m in
            MusicSuggestSheet(music: currentMusic(m), sending: sending.contains(m.id), error: errors[m.id], autoApprove: autoApprove) { await send(currentMusic(m)) }
                .environmentObject(model)
        }
        .sheet(item: $selectedPodcast) { p in
            PodcastSuggestSheet(podcast: currentPodcast(p), sending: sending.contains(p.id), error: errors[p.id]) { await add(currentPodcast(p)) }
                .environmentObject(model)
        }
    }

    // MARK: Raderna

    @ViewBuilder private func section(_ s: RequestSuggestCore.Section, _ r: RequestSuggestCore.Reply) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: RequestSuggestCore.title(s, tr: L))
            switch s {
            case .movies, .shows:
                ShelfRow {
                    ForEach(RequestSuggestCore.ordered((s == .movies ? r.movies : r.shows) ?? [])) { h in hitCard(h).frame(width: cardWidth) }
                }
            case .podcasts:
                ShelfRow {
                    ForEach(r.podcasts ?? []) { p in podcastCard(p).frame(width: cardWidth) }
                }
            case .music:
                if let note = RequestSuggestCore.noteText(r.musicNote, tr: L), (r.music ?? []).isEmpty {
                    Label(note, systemImage: "music.note")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 720, alignment: .leading)
                        .dsPageMargin()
                        .tvFocusable()
                } else {
                    ShelfRow {
                        ForEach(r.music ?? []) { m in musicCard(m).frame(width: cardWidth) }
                    }
                }
            }
        }
    }

    @ViewBuilder private func hitCard(_ h: RequestsCore.Hit) -> some View {
        let badge = RequestsCore.badge(for: h, tr: L)
        let card = RequestHitCard(hit: h, badge: badge, sending: sending.contains(hitKey(h)))
        if let id = h.inLibrary {
            NavigationLink(value: Route.item(id)) { card }.cardButton()
        } else {
            Button { selectedHit = h } label: { card }
                .cardButton()
                .accessibilityHint(Text("Visar mer om titeln och knappen Önska"))
        }
    }

    @ViewBuilder private func podcastCard(_ p: RequestSuggestCore.Podcast) -> some View {
        let badge = RequestSuggestCore.badge(for: p, tr: L)
        let card = SuggestCard(art: p.art, symbol: "mic", title: p.title, line: RequestSuggestCore.podcastLine(p, tr: L), badge: badge, sending: sending.contains(p.id))
        if let id = p.added {
            NavigationLink { PodcastView(podcastId: id).feedbackPage("Lyssna") } label: { card }.cardButton()
        } else {
            Button { selectedPodcast = p } label: { card }
                .cardButton()
                .accessibilityHint(Text("Visar mer om podden och knappen Lägg till"))
        }
    }

    private func musicCard(_ m: RequestSuggestCore.Music) -> some View {
        let badge = RequestSuggestCore.badge(for: m, tr: L)
        return Button { selectedMusic = m } label: {
            SuggestCard(art: m.poster, symbol: m.kind == "artist" ? "music.mic" : "opticaldisc", title: m.title, line: RequestSuggestCore.cardLine(m, tr: L),
                        badge: badge, sending: sending.contains(m.id))
        }
        .cardButton()
        .accessibilityHint(Text("Visar mer och knappen Önska"))
    }

    // MARK: Anrop

    private func hitKey(_ h: RequestsCore.Hit) -> String { "\(h.kind):\(h.id)" }

    private func currentHit(_ h: RequestsCore.Hit) -> RequestsCore.Hit {
        ((h.kind == "show" ? reply?.shows : reply?.movies) ?? []).first { $0.id == h.id } ?? h
    }
    private func currentMusic(_ m: RequestSuggestCore.Music) -> RequestSuggestCore.Music { reply?.music?.first { $0.id == m.id } ?? m }
    private func currentPodcast(_ p: RequestSuggestCore.Podcast) -> RequestSuggestCore.Podcast { reply?.podcasts?.first { $0.id == p.id } ?? p }

    private func load() async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        reply = nil
        errors = [:]
        failure = nil
        guard q.count >= 2 else { return }
        try? await Task.sleep(nanoseconds: UInt64(RequestSuggestCore.delay * 1_000_000_000))
        if Task.isCancelled { return }
        loading = true
        defer { loading = false }
        // I Sök ger ett fel bara inga förslag (vägen till Önskningar finns kvar); med en sort vald visas felet
        do {
            let r = try await model.requestSuggestions(q, only: only)
            if Task.isCancelled { return }
            reply = r
        } catch {
            if Task.isCancelled || isCancellation(error) { return }
            failure = requestError(error, .load)
        }
    }

    private func send(_ h: RequestsCore.Hit) async {
        let k = hitKey(h)
        guard !sending.contains(k) else { return }
        sending.insert(k); errors[k] = nil
        defer { sending.remove(k) }
        do {
            let req = try await model.createRequest(h)
            let next = RequestsCore.applying(req, to: h)
            withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) {
                if h.kind == "show", let i = reply?.shows?.firstIndex(where: { $0.id == h.id }) { reply?.shows?[i] = next }
                if h.kind != "show", let i = reply?.movies?.firstIndex(where: { $0.id == h.id }) { reply?.movies?[i] = next }
            }
            requestHaptic(true)
        } catch {
            if !isCancellation(error) { errors[k] = requestError(error, .request); requestHaptic(false) }
        }
    }

    private func send(_ m: RequestSuggestCore.Music) async {
        guard !sending.contains(m.id) else { return }
        sending.insert(m.id); errors[m.id] = nil
        defer { sending.remove(m.id) }
        do {
            let status = try await model.requestMusic(m)
            withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) {
                if let i = reply?.music?.firstIndex(where: { $0.id == m.id }) { reply?.music?[i] = RequestSuggestCore.applying(status: status, to: m) }
            }
            requestHaptic(true)
        } catch {
            if !isCancellation(error) { errors[m.id] = suggestError(error); requestHaptic(false) }
        }
    }

    private func add(_ p: RequestSuggestCore.Podcast) async {
        guard !sending.contains(p.id) else { return }
        sending.insert(p.id); errors[p.id] = nil
        defer { sending.remove(p.id) }
        do {
            let id = try await model.addPodcast(p)
            withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) {
                if let i = reply?.podcasts?.firstIndex(where: { $0.id == p.id }) { reply?.podcasts?[i] = RequestSuggestCore.applying(added: id, to: p) }
            }
            requestHaptic(true)
        } catch {
            if !isCancellation(error) { errors[p.id] = suggestError(error); requestHaptic(false) }
        }
    }
}

/// Felet i ord för musik och poddar: serverns förklaring (den säger vad man ska göra), annars felet som AppModel beskrev det
private func suggestError(_ e: Error) -> String {
    if let a = e as? APIError {
        if a.status == 429 { return String(format: L("Du har redan %d önskemål som väntar på svar. Vänta tills några har godkänts, eller ta bort något du inte behöver längre."), RequestsCore.maxPending) }
        if !a.message.isEmpty { return a.message }
    }
    return e.localizedDescription
}

/// Ett kvadratiskt kort (podd eller musik): omslag med bricka, titel och en rad under
private struct SuggestCard: View {
    @EnvironmentObject var model: AppModel
    let art: String?
    let symbol: String
    let title: String
    let line: String
    let badge: RequestsCore.Badge
    var sending = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            artSquare(model, path: art, symbol: symbol, w: 400, corner: DS.Radius.card)
                .overlay(alignment: .bottomLeading) {
                    RequestBadgeView(badge: badge, sending: sending)
                        .padding(6)
                        .id(badge.text)
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(DS.Font.cardTitle).foregroundStyle(.primary).lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                if !line.isEmpty { Text(line).font(DS.Font.cardSubtitle).foregroundStyle(.secondary).lineLimit(2) }
            }
            #if os(tvOS)
            .padding(.horizontal, 6).padding(.bottom, 6)
            #endif
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(RequestSuggestCore.cardLabel(title, line, badge: badge)))
    }
}

/// Knappen och statusen i detaljarken för musik och poddar
private struct SuggestActionArea: View {
    let action: RequestSuggestCore.Action
    let title: String
    let hint: String
    let sending: Bool
    let error: String?
    let onTap: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s) {
            switch action {
            case .request:
                Button { Task { await onTap() } } label: {
                    HStack(spacing: DS.Space.s) {
                        if sending { ProgressView().tint(.black) } else { Image(systemName: "plus") }
                        Text(sending ? L("Skickar…") : title)
                    }
                    .frame(maxWidth: .infinity)
                }
                .dsPrimaryButton()
                .disabled(sending)
                Text(hint).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            case .status(let text):
                HStack(spacing: DS.Space.s) {
                    Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(requestTone(.ok))
                    Text(text).font(.headline).fixedSize(horizontal: false, vertical: true)
                }
                .transition(.scale(scale: 0.85).combined(with: .opacity))
                .tvFocusable()
            }
            if let e = error {
                Label(e, systemImage: "exclamationmark.triangle.fill").font(.subheadline).foregroundStyle(requestTone(.err))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: action)
    }
}

/// Sidan i detaljarket: omslag, titel, raden under och innehållet
private struct SuggestSheetPage<Content: View>: View {
    @EnvironmentObject var model: AppModel
    let art: String?
    let symbol: String
    let title: String
    let line: String
    @ViewBuilder let content: Content
    @Environment(\.dismiss) private var dismiss

    #if os(tvOS)
    private let side: CGFloat = 300
    #else
    private let side: CGFloat = 150
    #endif

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: DS.Space.l) {
                    HStack(alignment: .bottom, spacing: DS.Space.l) {
                        artSquare(model, path: art, symbol: symbol, w: 600, corner: DS.Radius.large)
                            .frame(width: side)
                            .shadow(color: .black.opacity(0.4), radius: 12, y: 6)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: DS.Space.xs) {
                            Text(title).font(DS.Font.title).lineLimit(4).minimumScaleFactor(0.8)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityAddTraits(.isHeader)
                            if !line.isEmpty { Text(line).font(DS.Font.meta).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                        }
                    }
                    VStack(alignment: .leading, spacing: DS.Space.l) { content }
                        .frame(maxWidth: 680, alignment: .leading)
                }
                .dsPageMargin()
                .padding(.vertical, DS.Space.xl)
            }
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
    }
}

/// Ett tryck på ett album eller en artist: vad som önskas (hela albumet) och knappen
private struct MusicSuggestSheet: View {
    let music: RequestSuggestCore.Music
    let sending: Bool
    let error: String?
    let autoApprove: Bool
    let onRequest: () async -> Void

    var body: some View {
        SuggestSheetPage(art: music.poster, symbol: music.kind == "artist" ? "music.mic" : "opticaldisc", title: music.title, line: RequestSuggestCore.musicLine(music, tr: L)) {
            if let s = RequestSuggestCore.songLine(music, tr: L) {
                Label(s, systemImage: "music.note").font(.subheadline.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                    .tvFocusable()
            }
            SuggestActionArea(action: RequestSuggestCore.action(for: music, tr: L), title: RequestSuggestCore.buttonTitle(for: music, tr: L),
                              hint: RequestSuggestCore.buttonHint(for: music, autoApprove: autoApprove, tr: L), sending: sending, error: error, onTap: onRequest)
            if !music.overview.isEmpty {
                Text(music.overview).font(.body).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .tvFocusable()
            }
        }
    }
}

/// Ett tryck på en podd: författaren, antalet avsnitt och Lägg till (hela podden)
private struct PodcastSuggestSheet: View {
    let podcast: RequestSuggestCore.Podcast
    let sending: Bool
    let error: String?
    let onAdd: () async -> Void

    var body: some View {
        SuggestSheetPage(art: podcast.art, symbol: "mic", title: podcast.title, line: RequestSuggestCore.podcastLine(podcast, tr: L)) {
            SuggestActionArea(action: RequestSuggestCore.action(for: podcast, tr: L), title: L("Lägg till podden"),
                              hint: L("Hela podden läggs till, och nya avsnitt kommer av sig själva. De senaste avsnitten laddas ner."),
                              sending: sending, error: error, onTap: onAdd)
            if !podcast.genre.isEmpty {
                Text(podcast.genre).font(.subheadline).foregroundStyle(.secondary).tvFocusable()
            }
        }
    }
}
