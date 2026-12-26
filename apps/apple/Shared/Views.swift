import SwiftUI

enum Route: Hashable {
    case item(Int)
    case library(Library)
    case watchlist
    case photos(PhotoLib)
}

extension View {
    func withRoutes() -> some View {
        navigationDestination(for: Route.self) { r in
            switch r {
            case .item(let id): ItemDetailView(id: id).feedbackPage("Titelsidan")
            case .library(let l): LibraryView(library: l).feedbackPage("Bibliotek")
            case .watchlist: WatchlistView().feedbackPage("Min lista")
            case .photos(let l): PhotoLibraryView(lib: l).feedbackPage("Foton")
            }
        }
    }

    @ViewBuilder func cardButton() -> some View {
        #if os(tvOS)
        buttonStyle(.card)
        #else
        buttonStyle(.plain)
        #endif
    }
}

let accent = Color(red: 1.0, green: 0.42, blue: 0.29)

// MARK: - Rot

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) private var phase
    var body: some View {
        Group {
            if model.isLoggedIn { MainTabs() } else { LoginView() }
        }
        .tint(accent)
        .task { await model.restore() }
        // Hemma via den publika adressen (Hemma.swift): när servern öppnas och när appen kommer tillbaka
        .task(id: model.isLoggedIn) { if model.isLoggedIn { model.checkHome(force: true) } }
        // Musikkön från webben eller förra gången (pausad), och musiken slutar vid profilbyte och utloggning
        .task(id: model.user?.id) { await MusicPlayer.shared.restore(model: model) }
        .onChange(of: phase) { p in if p == .active && model.isLoggedIn { model.checkHome() } }
    }
}

struct MainTabs: View {
    @EnvironmentObject var model: AppModel
    /// Profilbyte bygger om alla flikar (ingen vy från förra profilen ligger kvar)
    @ObservedObject private var profiles = ProfileEvents.shared
    private var miniPlayerPadding: CGFloat {
        #if os(tvOS)
        return 20
        #else
        return 56
        #endif
    }
    var body: some View {
        ZStack(alignment: .bottom) {
            tabs.id(profiles.generation)
            // Ångra efter ett val i Fortsätt lyssna (ListenMenu.swift) ovanför minispelarna
            VStack(spacing: 6) { ListenUndoBar(); MiniPlayer(); SpokenMiniPlayer() }.padding(.bottom, miniPlayerPadding)
        }
        // T.ex. skärmtiden pausade en ljudbok (ProgressReply.stop)
        .alert(Text(model.notice ?? ""), isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }
    private var tabs: some View {
        TabView {
            NavigationStack { HomeView().withRoutes().feedbackPage("Hem") }
                .tabItem { Label("Hem", systemImage: "house") }
            NavigationStack { SearchView().withRoutes().feedbackPage("Sök") }
                .tabItem { Label("Sök", systemImage: "magnifyingglass") }
            NavigationStack { LiveView().feedbackPage("Live-TV") }
                .tabItem { Label("Live-TV", systemImage: "antenna.radiowaves.left.and.right") }
            NavigationStack { MusicView().feedbackPage("Musik") }
                .tabItem { Label("Musik", systemImage: "music.note") }
            NavigationStack { ListenView().feedbackPage("Lyssna") }
                .tabItem { Label("Lyssna", systemImage: "headphones") }
            #if os(iOS)
            NavigationStack { DownloadsView().feedbackPage("Nedladdat") }
                .tabItem { Label("Nedladdat", systemImage: "arrow.down.circle") }
            #endif
            NavigationStack { SettingsView() }
                .tabItem { Label("Inställningar", systemImage: "gearshape") }
        }
    }
}

// MARK: - Inloggning

struct LoginView: View {
    @EnvironmentObject var model: AppModel
    @State private var server = UserDefaults.standard.string(forKey: "server") ?? ""
    @State private var name = ""
    @State private var password = ""
    @State private var code = ""
    @State private var needCode = false
    @State private var error: String?
    @State private var busy = false
    @State private var showCode = false
    /// Enkel inloggning (bara iPhone/iPad, Sso.swift): knapparna för adressen som skrivits
    @State private var ssoList: [SsoProvider] = []

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "play.rectangle.fill").font(.system(size: 64)).foregroundStyle(accent)
            Text("BraXhn TV").font(.largeTitle.bold())
            Text("Ange adressen till din server, t.ex. 192.168.1.10:8420 eller https://tv.dindomän.se")
                .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Group {
                TextField("Serveradress", text: $server)
                    .textContentType(.URL)
                TextField("Användarnamn", text: $name)
                    .textContentType(.username)
                SecureField("Lösenord", text: $password)
                    .textContentType(.password)
                if needCode {
                    TextField("Kod från autentiseringsappen", text: $code)
                        .textContentType(.oneTimeCode)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                }
            }
            #if os(iOS)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .padding(12)
            .background(Color.secondary.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
            #endif
            #if os(iOS)
            ForEach(ssoList) { p in
                Button {
                    Task { await sso(p) }
                } label: {
                    Text(String(format: L("Logga in med %@"), p.name)).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy)
            }
            if !ssoList.isEmpty { Text("eller med användarnamn och lösenord").font(.footnote).foregroundStyle(.secondary) }
            #endif
            if let e = error { Text(e).foregroundStyle(.red).font(.footnote) }
            Button {
                Task {
                    busy = true; error = nil
                    do { try await model.login(server: server, name: name, password: password, code: needCode ? code : nil) }
                    catch let e as APIError where e.need2fa {
                        // Servern kräver tvåstegskod – visa fältet (felmeddelande bara om en kod redan skickats)
                        if needCode { self.error = e.message }
                        needCode = true
                    }
                    catch { if !isCancellation(error) { self.error = error.localizedDescription } }
                    busy = false
                }
            } label: {
                HStack { if busy { ProgressView() }; Text("Logga in") }.frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(busy || server.isEmpty || name.isEmpty)
            Button {
                showCode = true
            } label: {
                Text("Logga in med kod").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(busy || server.isEmpty)
        }
        .padding(32)
        .frame(maxWidth: 520)
        .sheet(isPresented: $showCode) {
            QuickConnectView(server: server).environmentObject(model)
        }
        #if os(iOS)
        .task(id: server) {
            ssoList = []
            guard !server.trimmingCharacters(in: .whitespaces).isEmpty else { return }
            try? await Task.sleep(nanoseconds: 600_000_000)
            if Task.isCancelled { return }
            let list = await model.ssoProviders(server: server)
            if !Task.isCancelled { ssoList = list }
        }
        #endif
    }

    #if os(iOS)
    /// Inloggning hos leverantören i systemets inloggningsflik; koden löses in med nyckeln som bara appen har
    @MainActor private func sso(_ p: SsoProvider) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            let b = try await model.ssoBegin(server: server, provider: p.id)
            guard let u = URL(string: b.url), let back = try await SsoBrowser.shared.open(u) else { return } // stängd av användaren
            switch SsoCore.result(back.absoluteString, state: b.state) {
            case .code(let c)?: try await model.ssoRedeem(code: c, secret: b.secret)
            case .failed(let e)?: error = ssoErrorText(SsoCore.errorCode(e))
            case nil: error = ssoErrorText("state")
            }
        } catch {
            if !isCancellation(error) { self.error = error.localizedDescription }
        }
    }
    #endif
}

// MARK: - Kort och hyllor

struct PosterCard: View {
    @EnvironmentObject var model: AppModel
    let item: MediaItem
    var landscape = false

    private var width: CGFloat {
        #if os(tvOS)
        return landscape ? 420 : 240
        #else
        return landscape ? 250 : 130
        #endif
    }
    private var height: CGFloat { landscape ? width * 9 / 16 : width * 1.5 }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .bottomLeading) {
                AsyncImage(url: model.imageURL(item, landscape: landscape)) { phase in
                    if let img = phase.image { img.resizable().scaledToFill() }
                    else if phase.error != nil {
                        // Bilden gick inte att ladda: kanske bildtoken som inte gäller längre (AppModel.imageFailed)
                        placeholder.onAppear { model.imageFailed(model.imageURL(item, landscape: landscape)) }
                    } else { placeholder }
                }
                .frame(width: width, height: height)
                .clipped()
                if item.progress > 0 && item.watched != true {
                    Rectangle().fill(Color.black.opacity(0.5)).frame(width: width, height: 5)
                    Rectangle().fill(accent).frame(width: width * item.progress, height: 5)
                }
            }
            .overlay(alignment: .topTrailing) { badge.padding(6) }
            .clipShape(RoundedRectangle(cornerRadius: 10))
            Text(landscape && item.isEpisode ? (item.showTitle ?? item.title) : item.title)
                .font(.subheadline.weight(.semibold)).lineLimit(1)
            Text(landscape && item.isEpisode ? "\(item.sxe) · \(item.title)" : item.subtitleLine)
                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(width: width)
    }

    private var placeholder: some View {
        ZStack {
            LinearGradient(colors: [Color(hue: hueFor(item.title), saturation: 0.5, brightness: 0.4),
                                    Color(hue: hueFor(item.title), saturation: 0.6, brightness: 0.18)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            Text(item.showTitle ?? item.title).font(.headline).multilineTextAlignment(.center).padding(8)
        }
    }

    @ViewBuilder private var badge: some View {
        if item.watched == true {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(.white, .green).font(.title3)
        } else if item.isShow, let n = item.episodes, let w = item.watchedEpisodes, w > 0, n - w > 0 {
            Text("\(n - w)").font(.caption.bold()).padding(.horizontal, 7).padding(.vertical, 3)
                .background(accent, in: Capsule()).foregroundStyle(.black)
        }
    }
}

func hueFor(_ s: String) -> Double {
    var h = 0
    for c in s.unicodeScalars { h = (h * 31 + Int(c.value)) % 360 }
    return Double(h) / 360
}

struct Shelf: View {
    let title: String
    let items: [MediaItem]
    var landscape = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.title3.bold()).padding(.horizontal)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 16) {
                    ForEach(items) { it in
                        NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: landscape) }
                            .cardButton()
                    }
                }
                .padding(.horizontal)
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
    }
}

// MARK: - Hem

struct HomeView: View {
    @EnvironmentObject var model: AppModel
    /// Fortsätt lyssna: efter ett val i menyn eller Ångra (ListenMenu.swift) laddas startsidan om
    @ObservedObject private var listenGen = ListenActions.shared
    @State private var home: HomeResponse?
    @State private var libs: [Library] = []
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 28) {
                if let e = error { Text(e).foregroundStyle(.secondary).padding() }
                if !libs.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 12) {
                            NavigationLink(value: Route.watchlist) {
                                Label("Min lista", systemImage: "bookmark")
                                    .padding(.horizontal, 16).padding(.vertical, 10)
                            }
                            .buttonStyle(.bordered)
                            ForEach(libs) { l in
                                NavigationLink(value: Route.library(l)) {
                                    Label(l.name, systemImage: l.type == "show" ? "tv" : "film")
                                        .padding(.horizontal, 16).padding(.vertical, 10)
                                }
                                .buttonStyle(.bordered)
                            }
                            // Fotobiblioteken (Photos.swift) – bara de profilen får se
                            PhotosEntry()
                        }
                        .padding(.horizontal)
                    }
                }
                if let h = home {
                    // Hyllorna i användarens ordning (Home.swift); äldre servrar ger bara Nytt för dig, Fortsätt titta och biblioteken
                    HomeShelves(home: h)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(60)
                }
            }
            .padding(.vertical)
        }
        .navigationTitle("BraXhn TV")
        .onAppear { Task { await model.refreshImageToken(); await load() } }
        .refreshable { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
    }

    @MainActor func load() async {
        do {
            async let h: HomeResponse = model.get("/api/home")
            async let l: [Library] = model.get("/api/libraries")
            let (hh, ll) = try await (h, l)
            home = hh
            // Musik och ljudböcker har egna vyer – i rutnätet för film/serier blir de tomma
            libs = ll.filter { $0.type == "movie" || $0.type == "show" }
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

// MARK: - Bibliotek och sök

struct ItemGrid: View {
    let items: [MediaItem]
    var landscape = false
    private var columns: [GridItem] {
        #if os(tvOS)
        return [GridItem(.adaptive(minimum: landscape ? 420 : 240), spacing: 40)]
        #else
        return [GridItem(.adaptive(minimum: landscape ? 250 : 130), spacing: 14)]
        #endif
    }
    var body: some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: 24) {
            ForEach(items) { it in
                NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: landscape) }.cardButton()
            }
        }
        .padding()
    }
}

struct LibraryView: View {
    @EnvironmentObject var model: AppModel
    let library: Library
    @State private var items: [MediaItem] = []
    @State private var sort = "title"
    @State private var loading = true
    @State private var error: String?
    private let sorts: [(key: String, name: String)] = [("title", "Titel"), ("added", "Senast tillagda"), ("year", "År")]

    var body: some View {
        ScrollView {
            HStack {
                ForEach(sorts, id: \.key) { o in
                    Button(L(o.name)) { sort = o.key; Task { await load() } }
                        .buttonStyle(.bordered)
                        .tint(sort == o.key ? accent : Color.secondary)
                }
                Spacer()
            }
            .padding(.horizontal)
            if loading { ProgressView().padding(40) }
            if let e = error { Text(e).foregroundStyle(.secondary).padding() }
            ItemGrid(items: items)
        }
        .navigationTitle(library.name)
        .task { await load() }
    }

    @MainActor func load() async {
        loading = true
        do {
            let r: LibraryItems = try await model.get("/api/libraries/\(library.id)/items", [URLQueryItem(name: "sort", value: sort)])
            items = r.items
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
        loading = false
    }
}

struct SearchView: View {
    @EnvironmentObject var model: AppModel
    @State private var query = ""
    @State private var results: [MediaItem] = []

    var body: some View {
        ScrollView {
            if results.isEmpty && query.count >= 2 { Text("Inga träffar").foregroundStyle(.secondary).padding(40) }
            ItemGrid(items: results.filter { !$0.isEpisode })
            let eps = results.filter { $0.isEpisode }
            if !eps.isEmpty {
                Text("Avsnitt").font(.title3.bold()).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal)
                ItemGrid(items: eps, landscape: true)
            }
        }
        .navigationTitle("Sök")
        .searchable(text: $query, prompt: "Filmer och serier")
        .task(id: query) {
            guard query.count >= 2 else { results = []; return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            if let r: [MediaItem] = try? await model.get("/api/search", [URLQueryItem(name: "q", value: query)]) { results = r }
        }
    }
}

// MARK: - Inställningar

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @AppStorage("nightMode") private var nightMode = false
    @AppStorage("clearDialog") private var clearDialog = false
    @State private var askLogout = false
    private let qualities: [(key: String, name: String)] = [("auto", "Automatisk"), ("orig", "Original"), ("1080", "1080p"), ("720", "720p"), ("480", "480p"), ("360", "360p")]
    private let langs: [(key: String, name: String)] = [("", "Inga"), ("sv", "Svenska"), ("en", "Engelska"), ("no", "Norska"), ("da", "Danska"), ("fi", "Finska")]

    var body: some View {
        List {
            Section {
                LabeledContent("Adress", value: model.server)
                if let h = model.home.via {
                    LabeledContent("Hemma", value: String(format: L("direkt via %@"), h))
                }
                LabeledContent("Inloggad som", value: model.user?.name ?? "–")
                if model.remote {
                    LabeledContent("Anslutning", value: L("Utanför hemmet"))
                }
                NavigationLink(destination: ProfilesView()) { Text("Byt profil") }
            } header: {
                Text("Server")
            } footer: {
                if model.remote { Text("Servern ser den här anslutningen som utanför hemmet (t.ex. via BraXhn Relay). Kvaliteten kan vara begränsad av administratören.") }
            }
            Section("Kvalitet") {
                ForEach(qualities, id: \.key) { o in
                    Button { model.quality = o.key } label: { HStack { Text(L(o.name)); Spacer(); if model.quality == o.key { Image(systemName: "checkmark") } } }
                }
            }
            Section("Undertexter som standard") {
                ForEach(langs, id: \.key) { o in
                    Button { model.subtitleLang = o.key } label: { HStack { Text(L(o.name)); Spacer(); if model.subtitleLang == o.key { Image(systemName: "checkmark") } } }
                }
            }
            Section {
                Button { nightMode.toggle() } label: { HStack { Text("Nattläge"); Spacer(); Text(nightMode ? "På" : "Av").foregroundStyle(.secondary) } }
                Button { clearDialog.toggle() } label: { HStack { Text("Tydligare dialog"); Spacer(); Text(clearDialog ? "På" : "Av").foregroundStyle(.secondary) } }
            } header: {
                Text("Ljud i filmer och serier")
            } footer: {
                Text("Nattläge jämnar ut ljudnivån så att explosioner inte väcker grannarna, tydligare dialog lyfter rösterna. Servern filtrerar ljudet (stereo). Kan också ändras i spelaren.")
            }
            ListenSettingsSection()
            // Feedback och Mina ärenden (FeedbackViews.swift)
            FeedbackSection()
            Section {
                Button("Logga ut", role: .destructive) {
                    if OfflineProfile.hasDownloads(model) { askLogout = true } else { Task { await OfflineProfile.signOut(model) } }
                }
                .confirmationDialog("Logga ut?", isPresented: $askLogout, titleVisibility: .visible) {
                    Button("Logga ut och ta bort", role: .destructive) { Task { await OfflineProfile.signOut(model) } }
                    Button("Avbryt", role: .cancel) {}
                } message: {
                    Text("Allt som laddats ner från den här servern tas bort från enheten. Du kan ladda ner det igen när du loggat in.")
                }
            }
            Section {
                NavigationLink(destination: AboutView()) { Label("Om BraXhn TV", systemImage: "info.circle") }
            } footer: {
                Text("BraXhn TV – fri mediaserver utan prenumeration")
            }
            #if DONATION_LINK && os(iOS)
            // Bara i egna byggen (Apples regel 3.2.1(vi) tillåter inte donationer i App Store-appar): flaggan
            // DONATION_LINK sätts inte som standard. Aldrig för barnprofiler, bara en diskret rad – ingen ruta.
            if let u = model.donateURL, model.user?.kid != true {
                Section { Link(destination: u) { Label("Stöd projektet", systemImage: "heart") }.font(.footnote) }
            }
            #endif
        }
        .navigationTitle("Inställningar")
    }
}

// MARK: - Om BraXhn TV

/// Version och erkännandet som TMDB:s villkor kräver: TMDB:s logotyp (Brand.xcassets, oförändrad, mindre än appens namn)
/// och meningen på engelska, oöversatt. På tvOS ryms allt utan att rulla och nås via raden i Inställningar.
struct AboutView: View {
    static let tmdbNotice = "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB."
    private var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "–"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return b.map { "\(v) (\($0))" } ?? v
    }
    private var logoHeight: CGFloat {
        #if os(tvOS)
        return 28
        #else
        return 16
        #endif
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(verbatim: "BraXhn TV").font(.largeTitle.bold())
                LabeledContent("Version", value: version)
                Text("Fri mediaserver utan prenumeration.").foregroundStyle(.secondary)
                Divider()
                Image("TMDB")
                    .resizable()
                    .scaledToFit()
                    .frame(height: logoHeight)
                    .accessibilityLabel(Text(verbatim: "TMDB"))
                Text(verbatim: AboutView.tmdbNotice)
                    .font(.footnote)
                Text("Titlar, beskrivningar, bilder och rollistor kommer från TMDB (The Movie Database).")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            #if os(tvOS)
            // Fjärrkontrollen behöver något att fokusera för att sidan ska kunna visas och lämnas med Menu-knappen
            .focusable()
            #endif
        }
        .navigationTitle("Om BraXhn TV")
    }
}

// MARK: - Inloggning med kod

/// Inloggning med kod: visar en sexsiffrig kod som godkänns på en inloggad telefon eller dator
/// (menyn → Godkänn inloggning på TV) och frågar servern var 3:e sekund tills den godkänts eller gått ut.
struct QuickConnectView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let server: String
    @State private var code: String?
    @State private var secret: String?
    @State private var message: String?
    @State private var attempt = 0

    private var spacedCode: String {
        guard let c = code, c.count == 6 else { return code ?? "" }
        return String(c.prefix(3)) + " " + String(c.suffix(3))
    }

    var body: some View {
        VStack(spacing: 24) {
            Text("Logga in med kod").font(.title.bold())
            if let c = code {
                Text("Öppna BraXhn TV på telefonen eller datorn, välj Godkänn inloggning på TV i menyn och ange koden:")
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
                Text(spacedCode)
                    .font(.system(size: 72, weight: .heavy, design: .rounded))
                    .accessibilityLabel(c.map { String($0) }.joined(separator: " "))
                Text(model.server + "/#/quickconnect").font(.footnote).foregroundStyle(.secondary)
                if let m = message { Text(m).foregroundStyle(.secondary) }
                else { ProgressView() }
            } else if let m = message {
                Text(m).foregroundStyle(.red).multilineTextAlignment(.center)
            } else {
                ProgressView()
            }
            HStack(spacing: 20) {
                if message != nil {
                    Button("Ny kod") { attempt += 1 }
                        .buttonStyle(.borderedProminent)
                }
                Button("Avbryt") { dismiss() }
                    .buttonStyle(.bordered)
            }
        }
        .padding(40)
        .frame(maxWidth: 700)
        .task(id: attempt) { await run() }
    }

    @MainActor private func run() async {
        code = nil; secret = nil; message = nil
        do {
            let r = try await model.startQuickConnect(server: server)
            code = r.code
            secret = r.secret
        } catch {
            if !isCancellation(error) { message = error.localizedDescription }
            return
        }
        guard let s = secret else { return }
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            if Task.isCancelled { return }
            do {
                let status = try await model.pollQuickConnect(secret: s)
                if status == "approved" { dismiss(); return }
                if status == "expired" { message = L("Koden har gått ut."); return }
            } catch let e as APIError {
                // Servern nekade (t.ex. kontot får bara användas hemma) – sluta fråga
                message = e.message
                return
            } catch {
                // Tillfälligt nätverksfel: försök igen vid nästa varv
            }
        }
    }
}
