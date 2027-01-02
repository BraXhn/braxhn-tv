import SwiftUI

// MARK: - Anpassa startsidan

/// "Anpassa startsidan": visa eller dölj hyllorna, ändra ordningen och välj om Utvalt ska visas överst. Samma inställning
/// som webbens dialog (web/js/views/homecustom.js): den sparas på servern per användare (PUT /api/me/home-layout) direkt
/// vid varje ändring och följer med till alla enheter. iPhone/iPad: dra i raderna (List med onMove i redigeringsläge).
/// Apple TV: välj en hylla för att visa eller dölja den och flytta den med pilknapparna. Reglerna (ordningen, webbens
/// hyllor som står kvar, Utvalt) finns i HomeLayoutCore.swift. Öppnas från startsidan (HomeView i Views.swift), som
/// laddas om när bladet stängs om något sparats.
struct HomeCustomizeSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    /// Anropas när en ändring sparats på servern
    let onSaved: () -> Void

    /// Hela ordningen (alla serverns hyllor, även de som bara visas i webben)
    @State private var order: [String] = []
    @State private var hidden: [String] = []
    @State private var hero = "auto"
    /// Värdet Utvalt får när reglaget slås på igen ("on" eller "auto", som det var)
    @State private var heroOn = "auto"
    /// Vad som får stå i Utvalt (nil = servern är för gammal för valet, då visas det inte)
    @State private var heroKids: Bool?
    @State private var heroHide: [Int] = []
    @State private var heroLibs: [HeroLibrary] = []
    @State private var shelves: [HomeShelfName]?
    /// Bladets rader: appens hyllor i ordning
    @State private var rows: [HomeShelfRow] = []
    @State private var loaded = false
    @State private var loadError: String?
    @State private var saveError: String?
    /// Ändringarna skickas en i taget, i den ordning de gjordes
    @State private var saving: Task<Void, Never>?
    @State private var askReset = false
    #if os(iOS)
    @State private var editMode: EditMode = .active
    #endif

    init(onSaved: @escaping () -> Void) {
        self.onSaved = onSaved
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(L("Anpassa startsidan"))
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button(L("Klar")) { dismiss() } }
                }
                #endif
        }
        .task { await load() }
    }

    @ViewBuilder private var content: some View {
        if let e = loadError {
            ScrollView { ErrorState(message: e) { Task { await load() } } }
        } else if !loaded {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            list
        }
    }

    private var list: some View {
        List {
            if let e = saveError {
                Section {
                    Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
                }
            }
            Section {
                Toggle(isOn: heroBinding) { Text(L("Utvalt överst")) }
                if HomeLayoutCore.showsHero(hero), let kids = heroKids {
                    Toggle(isOn: Binding(get: { kids }, set: { heroKids = $0; save(HomeLayoutCore.heroKidsBody($0)) })) {
                        Text(L("Visa barn- och familjetitlar i Utvalt"))
                    }
                }
            } footer: {
                Text(L("Den stora bilden med tips överst på startsidan."))
            }
            if HomeLayoutCore.showsHero(hero), heroKids != nil, heroLibs.count > 1 {
                Section {
                    ForEach(heroLibs) { l in
                        Toggle(isOn: Binding(get: { !heroHide.contains(l.id) }, set: { on in
                            heroHide = HomeLayoutCore.heroHide(heroHide, id: l.id, shown: on)
                            save(HomeLayoutCore.heroHideBody(heroHide))
                        })) { Text(l.name) }
                    }
                } header: {
                    Text(L("Visa titlar i Utvalt från"))
                }
            }
            Section {
                ForEach(rows) { r in row(r) }
                    #if os(iOS)
                    .onMove { move($0, $1) }
                    #endif
            } header: {
                Text(L("Hyllor"))
            } footer: {
                Text(helpText)
            }
            Section {
                Button(role: .destructive) { askReset = true } label: { Text(L("Återställ standard")) }
                #if os(tvOS)
                Button(L("Klar")) { dismiss() }
                #endif
            }
        }
        #if os(iOS)
        .environment(\.editMode, $editMode)
        #endif
        .confirmationDialog(L("Återställa startsidan?"), isPresented: $askReset, titleVisibility: .visible) {
            Button(L("Återställ standard"), role: .destructive) { reset() }
            Button(L("Avbryt"), role: .cancel) {}
        } message: {
            Text(L("Alla hyllor visas igen i standardordningen, på alla dina enheter."))
        }
    }

    private var helpText: String {
        #if os(tvOS)
        return L("Gäller ditt konto på alla enheter. Välj en hylla för att visa eller dölja den, och flytta den med pilarna. Hyllor som bara finns i webben ändras där.")
        #else
        return L("Gäller ditt konto på alla enheter. Slå av hyllor du inte vill se och dra i raderna för att ändra ordningen. Hyllor som bara finns i webben ändras där.")
        #endif
    }

    @ViewBuilder private func row(_ r: HomeShelfRow) -> some View {
        #if os(tvOS)
        HStack(spacing: 20) {
            Button { setShown(r.id, !r.shown) } label: {
                HStack(spacing: 16) {
                    Image(systemName: r.shown ? "checkmark.circle.fill" : "circle")
                    Text(r.name).lineLimit(1)
                    Spacer(minLength: 0)
                }
            }
            .accessibilityValue(Text(r.shown ? L("Visas") : L("Dold")))
            Button { step(r.id, -1) } label: { Image(systemName: "chevron.up") }
                .disabled(rows.first?.id == r.id)
                .accessibilityLabel(Text(String(format: L("Flytta upp %@"), r.name)))
            Button { step(r.id, 1) } label: { Image(systemName: "chevron.down") }
                .disabled(rows.last?.id == r.id)
                .accessibilityLabel(Text(String(format: L("Flytta ned %@"), r.name)))
        }
        #else
        Toggle(isOn: Binding(get: { r.shown }, set: { setShown(r.id, $0) })) {
            Text(r.name).foregroundStyle(r.shown ? Color.primary : Color.secondary)
        }
        #endif
    }

    private var heroBinding: Binding<Bool> {
        Binding(get: { HomeLayoutCore.showsHero(hero) }, set: { on in
            if !on && hero != "off" { heroOn = hero }
            hero = HomeLayoutCore.heroValue(show: on, previous: heroOn)
            save(HomeLayoutCore.heroBody(hero))
        })
    }

    // MARK: Ändringar

    private func setShown(_ id: String, _ on: Bool) {
        hidden = HomeLayoutCore.hidden(hidden, id: id, shown: on)
        refreshRows()
        save(HomeLayoutCore.hiddenBody(hidden))
    }

    /// iPhone/iPad: raderna har dragits (List.onMove)
    private func move(_ from: IndexSet, _ to: Int) {
        reorder(HomeLayoutCore.move(rows.map(\.id), from: Array(from), to: to))
    }

    /// Apple TV: pilknapparna flyttar hyllan ett steg
    private func step(_ id: String, _ d: Int) {
        guard let i = rows.firstIndex(where: { $0.id == id }) else { return }
        reorder(HomeLayoutCore.step(rows.map(\.id), at: i, by: d))
    }

    private func reorder(_ ids: [String]) {
        let body = HomeLayoutCore.orderBody(ids, into: order)
        order = HomeLayoutCore.merge(ids, into: order)
        refreshRows()
        save(body)
    }

    private func refreshRows() {
        rows = HomeLayoutCore.rows(order: order, hidden: Set(hidden), shelves: shelves)
    }

    private func apply(_ r: HomeLayoutReply) {
        order = HomeLayoutCore.fullOrder(r.order)
        hidden = r.hidden ?? []
        hero = HomeLayoutCore.hero(r.hero)
        heroOn = HomeLayoutCore.heroValue(show: true, previous: r.hero)
        heroKids = r.heroKids
        heroHide = r.heroHide ?? []
        if let l = r.heroLibs { heroLibs = l }
        if let s = r.shelves { shelves = s }
        refreshRows()
    }

    // MARK: Servern

    @MainActor private func load() async {
        loadError = nil
        do {
            let r: HomeLayoutReply = try await model.get("/api/me/home-layout")
            apply(r)
            loaded = true
        } catch {
            if !isCancellation(error) { loadError = Self.message(error, saving: false) }
        }
    }

    /// Skickar ändringen efter de som redan är på väg (en i taget, så att den sista ändringen alltid gäller)
    private func save(_ body: [String: Any]) {
        let prev = saving
        saving = Task { @MainActor in
            await prev?.value
            do {
                try await model.put("/api/me/home-layout", body)
                saveError = nil
                onSaved()
            } catch {
                if !isCancellation(error) { saveError = Self.message(error, saving: true) }
            }
        }
    }

    private func reset() {
        let prev = saving
        saving = Task { @MainActor in
            await prev?.value
            do {
                let data = try await model.put("/api/me/home-layout", HomeLayoutCore.resetBody)
                if let r = try? JSONDecoder().decode(HomeLayoutReply.self, from: data) { apply(r) } else { await load() }
                saveError = nil
                onSaved()
            } catch {
                if !isCancellation(error) { saveError = Self.message(error, saving: true) }
            }
        }
    }

    /// Felet på svenska med vad man kan göra. 404: servern är för gammal för inställningen.
    private static func message(_ error: Error, saving: Bool) -> String {
        if let e = error as? APIError, e.status == 404 {
            return L("Servern kan inte spara hur startsidan ser ut. Uppdatera BraXhn TV på servern och försök igen.")
        }
        if !saving { return error.localizedDescription }
        return L("Ändringen kunde inte sparas. Kontrollera anslutningen och försök igen.") + "\n" + error.localizedDescription
    }
}
