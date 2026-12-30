import SwiftUI

/// Fel titel? Ett ark där en administratör väljer rätt film eller serie (iPhone, iPad och Apple TV). Logiken står i
/// MatchCore.swift; knappen på titelsidan är matchButton i DetailView.swift. Titelsidan laddas om när arket stängs.
struct MatchSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let item: MediaItem
    @State private var q = ""
    @State private var year = ""
    @State private var reply: MatchReply?
    /// Felet från sökningen (visas i stället för träffarna)
    @State private var error: String?
    /// Felet när ett val eller Lås upp inte gick (träffarna står kvar)
    @State private var actionError: String?
    @State private var searching = false
    /// Träffen som sparas just nu
    @State private var picking: Int?
    @State private var unlocking = false
    @State private var unlocked = false

    #if os(tvOS)
    private let posterWidth: CGFloat = 110
    #else
    private let posterWidth: CGFloat = 60
    #endif

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField(L("Titel"), text: $q)
                        .autocorrectionDisabled()
                        .onSubmit { Task { await search() } }
                    TextField(L("År (valfritt)"), text: $year)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                        .onSubmit { Task { await search() } }
                    Button { Task { await search() } } label: {
                        HStack {
                            Label(L("Sök"), systemImage: "magnifyingglass")
                            if searching { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(searching || !MatchCore.canSearch(q))
                } footer: {
                    Text(L("Välj den titel som filen egentligen är. Bilder, beskrivning och skådespelare hämtas om."))
                }
                if let lock = unlocked ? nil : MatchCore.lockText(reply, tr: L) {
                    Section {
                        Text(lock).font(.subheadline).foregroundStyle(.secondary)
                        Button { Task { await unlock() } } label: {
                            HStack {
                                Label(L("Lås upp (automatisk matchning)"), systemImage: "lock.open")
                                if unlocking { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(unlocking || picking != nil)
                    }
                }
                if unlocked {
                    Section { Text(L("Upplåst. Titeln matchas automatiskt vid nästa skanning.")).font(.subheadline) }
                }
                if let e = actionError {
                    Section { Text(e).font(.subheadline).foregroundStyle(.red) }
                }
                Section {
                    results
                } header: {
                    Text(L("Träffar"))
                }
            }
            .navigationTitle(MatchCore.title(isShow: item.isShow, tr: L))
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(L("Avbryt")) { dismiss() } } }
            #endif
        }
        .task { await search(first: true) }
    }

    @ViewBuilder private var results: some View {
        if let e = error {
            VStack(alignment: .leading, spacing: DS.Space.s) {
                Text(e).font(.subheadline).foregroundStyle(.red)
            }
            Button(L("Försök igen")) { Task { await search(first: reply == nil) } }
        } else if reply == nil {
            HStack(spacing: DS.Space.m) { ProgressView(); Text(L("Söker…")).foregroundStyle(.secondary) }
        } else if let hits = reply?.results, !hits.isEmpty {
            ForEach(hits) { hit in
                let current = MatchCore.isCurrent(hit, reply)
                Button { Task { await pick(hit) } } label: { row(hit, current: current) }
                    .disabled(picking != nil || unlocking)
                    .accessibilityLabel(Text(MatchCore.accessibilityLabel(hit, current: current, tr: L)))
            }
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(L("Inga träffar")).font(.headline)
                Text(L("Prova en annan stavning eller originaltiteln.")).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }

    private func row(_ hit: MatchHit, current: Bool) -> some View {
        HStack(alignment: .top, spacing: DS.Space.m) {
            Artwork(url: MatchCore.posterURL(hit.poster, large: posterWidth > 100), title: hit.title, symbol: item.isShow ? "tv" : "film")
                .frame(width: posterWidth)
            VStack(alignment: .leading, spacing: 4) {
                Text(hit.title).font(.headline).foregroundStyle(.primary).lineLimit(2)
                let d = MatchCore.detail(hit)
                if !d.isEmpty { Text(d).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                if current {
                    Label(L("Vald nu"), systemImage: "checkmark.circle.fill").font(.caption.weight(.semibold)).foregroundStyle(DS.accent)
                }
                if let o = MatchCore.overview(hit) { Text(o).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
            }
            Spacer(minLength: 0)
            if picking == hit.id { ProgressView() }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }

    @MainActor private func search(first: Bool = false) async {
        if !first && !MatchCore.canSearch(q) { return }
        searching = true
        defer { searching = false }
        do {
            let query = MatchCore.query(q, year: year, first: first).map { URLQueryItem(name: $0.name, value: $0.value) }
            let r: MatchReply = try await model.get(MatchCore.path(item.id), query)
            if first {
                let f = MatchCore.fields(r, title: item.title, year: item.year)
                q = f.q; year = f.year
            }
            reply = r
            error = nil
        } catch {
            if isCancellation(error) { return }
            self.error = error.localizedDescription
        }
    }

    @MainActor private func pick(_ hit: MatchHit) async {
        picking = hit.id
        actionError = nil
        do {
            try await model.post(MatchCore.path(item.id), MatchCore.pickBody(hit.id))
            picking = nil
            dismiss()
        } catch {
            picking = nil
            if !isCancellation(error) { actionError = error.localizedDescription }
        }
    }

    @MainActor private func unlock() async {
        unlocking = true
        actionError = nil
        do {
            try await model.post(MatchCore.path(item.id), MatchCore.unlockBody())
            unlocked = true
        } catch {
            if !isCancellation(error) { actionError = error.localizedDescription }
        }
        unlocking = false
    }
}

/// Knappen på titelsidan (bara administratörer, bara filmer och serier) med arket; titelsidan laddas om när arket stängs
struct MatchButton: View {
    @EnvironmentObject var model: AppModel
    let item: MediaItem
    let onClose: () async -> Void
    @State private var show = false

    var body: some View {
        if MatchCore.canMatch(isAdmin: model.isAdmin, isEpisode: item.isEpisode) {
            IconAction(title: MatchCore.buttonTitle(tr: L), symbol: "wand.and.stars") { show = true }
                .accessibilityHint(Text(MatchCore.title(isShow: item.isShow, tr: L)))
                .sheet(isPresented: $show, onDismiss: { Task { await onClose() } }) {
                    MatchSheet(item: item).environmentObject(model)
                }
        }
    }
}
