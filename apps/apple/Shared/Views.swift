import SwiftUI

enum Route: Hashable {
    case item(Int)
    case library(Library)
    case watchlist
    case photos(PhotoLib)
    /// Hela listan bakom "Visa alla" på en hylla (Browse.swift ItemListView)
    case items(String, [MediaItem])
    /// Personsidan: skådespelare, regi (Browse.swift PersonView)
    case person(Int, String)
    /// En samling filmer i biblioteket och Sök i biblioteket (Browse.swift CollectionView, LibrarySearchView)
    case collection(Int, String), librarySearch(Library)
}

extension View {
    func withRoutes() -> some View {
        // Sidor som öppnas i en flik får också plats ovanför minispelarna (miniPlayerInset på fliken når inte dit)
        navigationDestination(for: Route.self) { r in
            Group {
            switch r {
            case .item(let id): ItemDetailView(id: id).feedbackPage("Titelsidan")
            case .library(let l): LibraryView(library: l).listPageBar().feedbackPage("Bibliotek")
            case .watchlist: WatchlistView().listPageBar().feedbackPage("Min lista")
            case .photos(let l): PhotoLibraryView(lib: l).feedbackPage("Foton")
            case .items(let t, let list): ItemListView(title: t, items: list).listPageBar().feedbackPage("Bibliotek")
            case .person(let id, let name): PersonView(id: id, name: name).feedbackPage("Titelsidan")
            case .collection(let id, let name): CollectionView(id: id, name: name).listPageBar().feedbackPage("Bibliotek")
            case .librarySearch(let l): LibrarySearchView(library: l).feedbackPage("Sök")
            }
            }
            .miniPlayerInset()
        }
    }

    /// Listsidor efter startsidan (som döljer navigeringsraden): visa raden uttryckligen, annars kan den stora
    /// rubriken hamna ovanpå rutnätet
    @ViewBuilder func listPageBar() -> some View {
        #if os(iOS)
        // Liten rubrik i raden: den stora lade sig ovanpå första raden i rutnätet på iPad (flikraden överst)
        toolbar(.visible, for: .navigationBar)
            .navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    @ViewBuilder func cardButton() -> some View {
        #if os(tvOS)
        buttonStyle(.card)
        #else
        buttonStyle(.plain)
        #endif
    }
}

/// Accentfärgen (designsystemet: DS.accent i Design.swift)
let accent = DS.accent

// MARK: - Rot

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) private var phase
    /// Apple TV: Vem tittar? när appen öppnas (ProfileGate.swift)
    @ObservedObject private var gate = ProfileGate.shared
    var body: some View {
        Group {
            if !model.isLoggedIn { LoginView() }
            else if gate.locked { ProfileGateView() }
            else { MainTabs() }
        }
        .onChange(of: phase) { p in if p == .background { gate.lock() } }
        // Ny inloggning (lösenord, inbjudan, SSO): ingen Vem tittar? förrän nästa gång appen öppnas
        .onChange(of: model.isLoggedIn) { v in if v { gate.unlock() } }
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
    /// Vald flik, och hur många gånger varje flik valts igen: väljer man fliken man redan står i (t.ex. Hem inne på en
    /// film) börjar fliken om från sin första sida, som i Apples egna appar och Plex
    @State private var tab = 0
    @State private var restarts: [Int: Int] = [:]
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
        TabView(selection: Binding(get: { tab }, set: { v in if v == tab { restart(v, tvOS: false) }; tab = v })) {
            NavigationStack { HomeView().withRoutes().feedbackPage("Hem") }.id(restarts[0, default: 0]).miniPlayerInset()
                .tabItem { Label("Hem", systemImage: "house") }.tag(0)
            NavigationStack { SearchView().withRoutes().feedbackPage("Sök") }.id(restarts[1, default: 0]).miniPlayerInset()
                .tabItem { Label("Sök", systemImage: "magnifyingglass") }.tag(1)
            #if os(iOS)
            // iPhone och iPad: fem flikar. Systemets Mer-lista (fler än fem flikar på iPhone) lade sin navigeringsrad
            // ovanpå flikens egen, med två tillbakaknappar, och iPadens flikrad överst rymde inte Inställningar;
            // appens egen Mer har Live-TV, Nedladdat och Inställningar
            NavigationStack { MusicView().feedbackPage("Musik") }.id(restarts[2, default: 0]).miniPlayerInset()
                .tabItem { Label("Musik", systemImage: "music.note") }.tag(2)
            NavigationStack { ListenView().feedbackPage("Lyssna") }.id(restarts[3, default: 0]).miniPlayerInset()
                .tabItem { Label("Lyssna", systemImage: "headphones") }.tag(3)
            NavigationStack { MoreView() }.id(restarts[4, default: 0]).miniPlayerInset()
                .tabItem { Label("Mer", systemImage: "ellipsis") }.tag(4).supportBadge() // olästa feedbackärenden (SupportWatch.swift)
            #else
            NavigationStack { LiveView().feedbackPage("Live-TV") }.id(restarts[2, default: 0]).miniPlayerInset()
                .tabItem { Label("Live-TV", systemImage: "antenna.radiowaves.left.and.right") }.tag(2)
            NavigationStack { MusicView().feedbackPage("Musik") }.id(restarts[3, default: 0]).miniPlayerInset()
                .tabItem { Label("Musik", systemImage: "music.note") }.tag(3)
            NavigationStack { ListenView().feedbackPage("Lyssna") }.id(restarts[4, default: 0]).miniPlayerInset()
                .tabItem { Label("Lyssna", systemImage: "headphones") }.tag(4)
            NavigationStack { SettingsView() }.id(restarts[5, default: 0]).miniPlayerInset()
                .tabItem { Label("Inställningar", systemImage: "gearshape") }.tag(5)
            #endif
        }
        #if os(tvOS)
        // Apple TV väljer flik med fokus, så att välja samma flik igen syns inte i valet: ett klick på fliken som redan
        // är vald (TabReselect.swift) börjar om fliken i stället
        .background(TabReselectHook { restart(tab, tvOS: true) })
        #endif
    }

    /// Fliken börjar om från sin första sida. På Apple TV bara via klicket (ett nytt val av samma flik kan där komma
    /// bara av att fokus går upp till flikraden, och då ska man inte tappa platsen).
    private func restart(_ t: Int, tvOS: Bool) {
        #if os(tvOS)
        guard tvOS else { return }
        #endif
        restarts[t, default: 0] += 1
    }
}

#if os(iOS)
/// iPhone och iPad: fliken Mer med Live-TV, Nedladdat och Inställningar (sidorna öppnas i flikens egen navigering)
struct MoreView: View {
    @EnvironmentObject var model: AppModel
    /// Önska film eller serie (Requests.swift) bara när profilen får önska
    @State private var canRequest = false
    var body: some View {
        List {
            NavigationLink { LiveView().feedbackPage("Live-TV") } label: {
                Label("Live-TV", systemImage: "antenna.radiowaves.left.and.right")
            }
            NavigationLink { DownloadsView().feedbackPage("Nedladdat") } label: {
                Label("Nedladdat", systemImage: "arrow.down.circle")
            }
            if canRequest { RequestsRow() }
            NavigationLink { SettingsView() } label: {
                Label("Inställningar", systemImage: "gearshape")
            }
        }
        .navigationTitle("Mer")
        .task(id: model.user?.id ?? 0) { canRequest = await model.canRequest() }
    }
}
#endif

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
    /// Nästa-knappen på tangentbordet flyttar till nästa fält, Gå på lösenordet loggar in
    private enum Field { case server, name, password }
    @FocusState private var field: Field?

    var body: some View {
        #if os(iOS)
        // Rullbar och centrerad: på liggande iPhone och med stor text ryms inte allt (logotypen hamnade under
        // statusraden och fälten under tangentbordet)
        GeometryReader { geo in
            ScrollView {
                form.frame(maxWidth: .infinity, minHeight: geo.size.height)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        #else
        form
        #endif
    }

    private var form: some View {
        VStack(spacing: 18) {
            Image(systemName: "play.rectangle.fill").font(.system(size: 64)).foregroundStyle(accent)
            Text("BraXhn TV").font(.largeTitle.bold())
            Text("Ange adressen till din server, t.ex. 192.168.1.10:8420 eller https://tv.dindomän.se")
                .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Group {
                TextField("Serveradress", text: $server)
                    .textContentType(.URL)
                    .focused($field, equals: .server)
                    .submitLabel(.next)
                    .onSubmit { field = .name }
                TextField("Användarnamn", text: $name)
                    .textContentType(.username)
                    .focused($field, equals: .name)
                    .submitLabel(.next)
                    .onSubmit { field = .password }
                SecureField("Lösenord", text: $password)
                    .textContentType(.password)
                    .focused($field, equals: .password)
                    .submitLabel(.go)
                    .onSubmit { if !busy && !server.isEmpty && !name.isEmpty { signIn() } }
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
                signIn()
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

    private func signIn() {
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

// MARK: - Hem

/// Startsidan: stor hjälte med de nyaste titlarna, flikar till biblioteken och hyllorna i användarens ordning
/// (Home.swift). Korten, rutnätet, biblioteket och sökningen finns i Browse.swift, utseendet i Design.swift.
struct HomeView: View {
    @EnvironmentObject var model: AppModel
    /// Fortsätt lyssna: efter ett val i menyn eller Ångra (ListenMenu.swift) laddas startsidan om
    @ObservedObject private var listenGen = ListenActions.shared
    @State private var home: HomeResponse?
    @State private var libs: [Library] = []
    @State private var error: String?
    @State private var play: PlayRequest?
    /// Sidan har rullats förbi hjälten: statusraden får en mjuk bakgrund
    @State private var scrolled = false
    /// Anpassa startsidan (HomeCustomize.swift) är öppet, och något har sparats där (startsidan laddas om när bladet stängs)
    @State private var customize = false
    @State private var layoutChanged = false

    var body: some View {
        GeometryReader { geo in
            let heroH = HomeHero.height(geo.size, top: geo.safeAreaInsets.top)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: DS.shelfGap) {
                    if let h = home {
                        let picks = heroItems(h)
                        if picks.isEmpty {
                            Color.clear.frame(height: geo.safeAreaInsets.top + DS.Space.s)
                        } else {
                            HomeHero(items: picks, size: CGSize(width: geo.size.width, height: heroH), play: $play)
                        }
                        libraryTabs
                        if h.continueWatching.isEmpty && h.rows.allSatisfy({ $0.items.isEmpty }) && (h.forYou ?? []).isEmpty {
                            EmptyState(symbol: "film.stack", title: L("Här är det tomt än så länge"),
                                       message: L("När filmer och serier har lagts till på servern visas de här."))
                        }
                        // Hyllorna i användarens ordning (Home.swift); äldre servrar ger bara Nytt för dig, Fortsätt titta och biblioteken
                        HomeShelves(home: h)
                        // Anpassa startsidan längst ned, som i webben (också i flikraden överst)
                        Button { customize = true } label: { Label(L("Anpassa startsidan"), systemImage: "slider.horizontal.3") }
                            .dsSecondaryButton()
                            .frame(maxWidth: .infinity)
                            .padding(.top, DS.Space.l)
                    } else if let e = error {
                        Color.clear.frame(height: geo.safeAreaInsets.top + 40)
                        ErrorState(message: e) { Task { await load() } }
                    } else {
                        SkeletonBlock(height: heroH, radius: 0)
                        SkeletonShelf(landscape: true)
                        SkeletonShelf()
                        SkeletonShelf()
                    }
                }
                .padding(.bottom, 100)
                .background(GeometryReader { g in
                    Color.clear.preference(key: HomeScrollKey.self, value: g.frame(in: .named("home")).minY)
                })
            }
            .coordinateSpace(name: "home")
            #if os(tvOS)
            .background(alignment: .top) {
                if let h = home, let it = heroItems(h).first {
                    TVBackdrop(url: model.backdropURL(it) ?? model.imageURL(it, landscape: true),
                               placeholder: placeholderColor(it.phBackdrop, title: it.title),
                               height: heroH + geo.safeAreaInsets.top + 40, dimmed: scrolled)
                }
            }
            #endif
            // Äldre system: läget ur inställningsvärdet (på 18 och senare gäller bara ScrollOffsetReader, så att de inte tävlar)
            .onPreferenceChange(HomeScrollKey.self) { y in
                if #unavailable(iOS 18.0, tvOS 18.0) { updateScrolled(y, heroH: heroH, top: geo.safeAreaInsets.top) }
            }
            // iOS 18 och senare: rullningen direkt från ScrollView (inställningsvärdet ovan uppdaterades inte alltid
            // under rullningen, och då låg hyllornas rubriker synliga under klockan)
            .modifier(ScrollOffsetReader { y in updateScrolled(y, heroH: heroH, top: geo.safeAreaInsets.top) })
            .ignoresSafeArea(edges: .top)
            #if os(iOS)
            .overlay(alignment: .top) {
                // Alltid en mörk toning bakom statusraden (som Netflix och Plex): klockan hamnade annars ovanpå
                // hyllornas rubriker. Över hjälten syns den som bildens egen toning; när sidan rullats blir den tät
                // Över hela statusraden är toningen tät när sidan rullats (rubrikerna syntes annars igenom under klockan),
                // och mjuknar först nedanför den
                let top = geo.safeAreaInsets.top, fade: CGFloat = 24
                LinearGradient(stops: [.init(color: DS.background.opacity(scrolled ? 1 : 0.8), location: 0),
                                       .init(color: DS.background.opacity(scrolled ? 1 : 0.6), location: top / (top + fade)),
                                       .init(color: DS.background.opacity(0), location: 1)],
                               startPoint: .top, endPoint: .bottom)
                    .frame(height: top + fade)
                    .ignoresSafeArea(edges: .top)
                    .allowsHitTesting(false)
            }
            #endif
        }
        #if os(iOS)
        // Titeln syns inte (raden är dold) men blir tillbakaknappens text på sidorna efter startsidan
        .navigationTitle("BraXhn TV")
        .toolbar(.hidden, for: .navigationBar)
        #endif
        .onAppear { Task { await model.refreshImageToken(); await load() } }
        .refreshable { await load() }
        .onChange(of: listenGen.generation) { _ in Task { await load() } }
        .fullScreenCover(item: $play, onDismiss: { Task { await load() } }) { req in
            PlayerScreen(request: req).environmentObject(model)
        }
        .sheet(isPresented: $customize, onDismiss: {
            guard layoutChanged else { return }
            layoutChanged = false
            Task { await load() }
        }) {
            HomeCustomizeSheet { layoutChanged = true }.environmentObject(model)
        }
    }

    /// Sidan har rullats förbi hjälten (y = innehållets överkant, 0 i vila och negativ när man rullar nedåt)
    private func updateScrolled(_ y: CGFloat, heroH: CGFloat, top: CGFloat) {
        #if os(tvOS)
        let s = y < -(heroH - top - 60)
        #else
        // Statusraden får bakgrund innan hjältens titel och knappar når den (annars hamnar klockan på titeln)
        let s = y < -max(40, heroH - top - 320)
        #endif
        if s != scrolled { withAnimation(.easeInOut(duration: 0.2)) { scrolled = s } }
    }

    /// Flikarna till biblioteken (Filmer, Serier …), Min lista och fotona – i stället för stora knappar
    @ViewBuilder private var libraryTabs: some View {
        if !libs.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: DS.Space.s) {
                    ForEach(libs) { l in
                        NavigationLink(value: Route.library(l)) {
                            LibraryChip(title: l.name, symbol: l.type == "show" ? "tv" : "film")
                        }
                        .chipButton()
                    }
                    NavigationLink(value: Route.watchlist) { LibraryChip(title: L("Min lista"), symbol: "bookmark") }
                        .chipButton()
                    // Fotobiblioteken (Photos.swift) – bara de profilen får se
                    PhotosEntry()
                    Button { customize = true } label: { LibraryChip(title: L("Anpassa"), symbol: "slider.horizontal.3") }
                        .chipButton()
                        .accessibilityLabel(Text(L("Anpassa startsidan")))
                }
                .dsPageMargin()
                #if os(tvOS)
                .padding(.vertical, 20)
                #endif
            }
        }
    }

    /// Hjältens titlar: de nyaste i varje bibliotek turvis, sedan rekommenderat – bara med bakgrundsbild. Inga när
    /// användaren slagit av Utvalt under Anpassa startsidan (hero "off"), och aldrig titlar som valts bort där (heroSkip).
    /// Serverns förslag (featured) fyller på när något valts bort.
    private func heroItems(_ h: HomeResponse) -> [MediaItem] {
        guard HomeLayoutCore.showsHero(h.homeLayout?.hero) else { return [] }
        let skip = Set(h.heroSkip ?? [])
        let lists = h.rows.map(\.items) + [h.recommended ?? [], h.topRated ?? []] + (skip.isEmpty ? [] : [h.featured ?? []])
        return BrowseCore.heroPicks(lists, id: { $0.id }, ok: { $0.backdrop && !$0.isEpisode && !skip.contains($0.id) }, max: 6)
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
        } catch { if !isCancellation(error) && home == nil { self.error = error.localizedDescription } }
    }
}

/// Rullningens läge från ScrollView på iOS/tvOS 18 och senare (0 i vila, negativ nedåt); äldre system: inget
private struct ScrollOffsetReader: ViewModifier {
    let onChange: (CGFloat) -> Void
    func body(content: Content) -> some View {
        if #available(iOS 18.0, tvOS 18.0, *) {
            content.onScrollGeometryChange(for: CGFloat.self, of: { -($0.contentOffset.y + $0.contentInsets.top) }) { _, y in onChange(y) }
        } else {
            content
        }
    }
}

private struct HomeScrollKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// Hjälten överst på startsidan: bakgrundsbild med mjuk toning, logotyp eller titel, kort beskrivning och knapparna
/// Spela/Fortsätt och Mer info. iPhone/iPad: bläddra i sidled (byter själv var 9:e sekund). Apple TV: den första.
struct HomeHero: View {
    @EnvironmentObject var model: AppModel
    let items: [MediaItem]
    let size: CGSize
    @Binding var play: PlayRequest?
    @State private var index = 0
    /// Titelsidornas uppgifter (logotyp, nästa avsnitt) för hjältens titlar
    @State private var details: [Int: MediaItem] = [:]

    /// Hjältens höjd: hög på stående telefon, lägre på liggande och iPad
    static func height(_ s: CGSize, top: CGFloat) -> CGFloat {
        #if os(tvOS)
        return s.height * 0.78
        #else
        if s.width < s.height { return min(max(s.width * 1.22, 420), 640) + top * 0.3 }
        return max(min(s.height * 0.78, s.width * 0.5), 300)
        #endif
    }

    var body: some View {
        Group {
            #if os(tvOS)
            page(items[0])
            #else
            TabView(selection: $index) {
                ForEach(Array(items.enumerated()), id: \.element.id) { i, it in page(it).tag(i) }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .overlay(alignment: .bottom) { if items.count > 1 { dots.padding(.bottom, 2) } }
            #endif
        }
        .frame(width: size.width, height: size.height)
        .task(id: index) {
            // Bläddra vidare av sig själv (inte när man valt läget Minska rörelse)
            guard items.count > 1, !UIAccessibility.isReduceMotionEnabled else { return }
            try? await Task.sleep(nanoseconds: 9_000_000_000)
            if !Task.isCancelled { withAnimation(.easeInOut(duration: 0.6)) { index = (index + 1) % items.count } }
        }
        .task(id: items.map(\.id)) { await loadDetails() }
    }

    private var dots: some View {
        HStack(spacing: 6) {
            ForEach(items.indices, id: \.self) { i in
                Capsule().fill(i == index ? Color.primary : Color.primary.opacity(0.3))
                    .frame(width: i == index ? 16 : 6, height: 6)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: index)
        .accessibilityHidden(true)
    }

    @ViewBuilder private func page(_ it: MediaItem) -> some View {
        HeroPage(item: it, detail: details[it.id], size: size, onPlay: { Task { await start(it) } })
    }

    @MainActor private func loadDetails() async {
        // Bakgrunderna i förväg, så att bläddringen inte visar tomma ytor
        ImageStore.shared.prefetch(items.compactMap { model.backdropURL($0) }.map { ImageStore.sized($0, pixels: size.width * 3) })
        await withTaskGroup(of: (Int, MediaItem?).self) { g in
            for it in items where details[it.id] == nil {
                g.addTask { @MainActor in
                    let d: MediaItem? = try? await model.get("/api/items/\(it.id)")
                    return (it.id, d)
                }
            }
            for await (id, d) in g { if let d { details[id] = d } }
        }
    }

    /// Spela: filmen (från där man slutade) eller seriens nästa avsnitt
    @MainActor private func start(_ it: MediaItem) async {
        var d = details[it.id]
        if d == nil { d = try? await model.get("/api/items/\(it.id)") }
        if it.isShow {
            guard let n = d?.next else { return }
            play = PlayRequest(itemId: n.id, start: n.position ?? 0, audio: nil, subtitle: nil)
        } else {
            let p = d?.position ?? it.position ?? 0
            play = PlayRequest(itemId: it.id, start: p > 30 ? p : 0, audio: nil, subtitle: nil)
        }
    }
}

private struct HeroPage: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.colorScheme) private var scheme
    @Environment(\.horizontalSizeClass) private var sizeClass
    let item: MediaItem
    let detail: MediaItem?
    let size: CGSize
    let onPlay: () -> Void

    private var resume: Bool { !item.isShow && (detail?.position ?? item.position ?? 0) > 30 }
    private var showResume: Bool { item.isShow && (detail?.next?.position ?? 0) > 0 }

    private var meta: String {
        var p: [String] = []
        p.append(item.isShow ? L("Serie") : L("Film"))
        if let y = item.year { p.append(String(y)) }
        if let g = item.genres, !g.isEmpty { p.append(g.prefix(2).joined(separator: ", ")) }
        return p.joined(separator: " · ")
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            #if os(tvOS)
            // Apple TV: bilden ligger bakom hela startsidan (TVBackdrop i HomeView), ut till skärmens kanter
            Color.clear
            #else
            RemoteImage(url: model.backdropURL(item) ?? model.imageURL(item, landscape: true),
                        placeholder: placeholderColor(item.phBackdrop, title: item.title))
                .dsBackdropFade(from: 0.38, mid: 0.72, midOpacity: 0.75)
            // Statusraden syns på ljusa bilder, och bilden tonar ut i sidans bakgrund
            LinearGradient(colors: [Color.black.opacity(0.45), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.22))
            #endif
            VStack(spacing: DS.Space.m) {
                titleView
                Text(meta).font(.subheadline.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
                HStack(spacing: DS.Space.m) {
                    Button(action: onPlay) {
                        Label(resume || showResume ? L("Fortsätt") : L("Spela"), systemImage: "play.fill")
                            .frame(maxWidth: compact ? .infinity : nil)
                    }
                    .dsPrimaryButton()
                    NavigationLink(value: Route.item(item.id)) {
                        Label("Mer info", systemImage: "info.circle")
                            .frame(maxWidth: compact ? .infinity : nil)
                    }
                    .dsSecondaryButton()
                }
                .frame(maxWidth: compact ? 420 : nil)
            }
            .frame(maxWidth: compact ? .infinity : size.width * 0.5, alignment: compact ? .center : .leading)
            .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            .dsPageMargin()
            .padding(.bottom, 24)
        }
        .frame(width: size.width, height: size.height)
        .clipped()
        .contentShape(Rectangle())
    }

    private var compact: Bool {
        #if os(tvOS)
        return false
        #else
        return sizeClass != .regular
        #endif
    }

    /// Logotypen (genomskinlig PNG) i mörkt läge när den finns, annars titeln
    @ViewBuilder private var titleView: some View {
        if detail?.logo == true, scheme == .dark, let tok = model.imageToken,
           let u = model.url("/api/image/\(item.id)/logo", [URLQueryItem(name: "t", value: tok)]) {
            RemoteImage(url: u, placeholder: .clear, contentMode: .fit)
                .frame(maxWidth: min(size.width * 0.7, 420), maxHeight: compact ? 96 : 130)
                .frame(height: compact ? 96 : 130)
                .accessibilityLabel(Text(item.title))
        } else {
            Text(item.title)
                .font(compact ? .system(size: 34, weight: .heavy) : DS.Font.hero)
                .multilineTextAlignment(compact ? .center : .leading)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .shadow(color: .black.opacity(scheme == .dark ? 0.5 : 0), radius: 8)
        }
    }
}

// MARK: - Inställningar

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @AppStorage("nightMode") private var nightMode = false
    @AppStorage("clearDialog") private var clearDialog = false
    @State private var askLogout = false
    /// Apple TV: Önska film eller serie (Requests.swift) bara när profilen får önska
    @State private var canRequest = false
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
                    Button { model.quality = o.key } label: { HStack { Text(L(o.name)).settingsRowText(); Spacer(); if model.quality == o.key { Image(systemName: "checkmark").settingsRowText(accent: true) } } }
                }
            }
            Section("Undertexter som standard") {
                ForEach(langs, id: \.key) { o in
                    Button { model.subtitleLang = o.key } label: { HStack { Text(L(o.name)).settingsRowText(); Spacer(); if model.subtitleLang == o.key { Image(systemName: "checkmark").settingsRowText(accent: true) } } }
                }
            }
            Section {
                Button { nightMode.toggle() } label: { HStack { Text("Nattläge").settingsRowText(); Spacer(); Text(nightMode ? "På" : "Av").foregroundStyle(.secondary) } }
                Button { clearDialog.toggle() } label: { HStack { Text("Tydligare dialog").settingsRowText(); Spacer(); Text(clearDialog ? "På" : "Av").foregroundStyle(.secondary) } }
            } header: {
                Text("Ljud i filmer och serier")
            } footer: {
                Text("Nattläge jämnar ut ljudnivån så att explosioner inte väcker grannarna, tydligare dialog lyfter rösterna. Servern filtrerar ljudet (stereo). Kan också ändras i spelaren.")
            }
            ListenSettingsSection()
            #if os(tvOS)
            // Önskningar (iPhone och iPad: fliken Mer)
            if canRequest {
                Section {
                    RequestsRow()
                } header: {
                    Text("Önskemål")
                } footer: {
                    Text("Sök efter en film eller serie som saknas och önska den till biblioteket.")
                }
            }
            #endif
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
            // Radera mitt konto (AccountDelete.swift), direkt under Logga ut så att det är lätt att hitta
            AccountDeleteSection()
            Section {
                NavigationLink(destination: AboutView()) { Label("Om BraXhn TV", systemImage: "info.circle") }
            } footer: {
                Text("BraXhn TV, fri mediaserver utan prenumeration")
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
        #if os(tvOS)
        .task(id: model.user?.id ?? 0) { canRequest = await model.canRequest() }
        #endif
    }
}

extension View {
    /// Inställningarnas rader på iPhone/iPad: vit text och bock i accentfärgen (inte hela raden i accentfärgen, som
    /// knappar i en lista annars får). Apple TV: knappens egen färg, så att raden med fokus går att läsa.
    @ViewBuilder func settingsRowText(accent on: Bool = false) -> some View {
        #if os(iOS)
        // Color.primary, inte .primary: den hierarkiska stilen följer knappens färg (accentfärgen)
        foregroundStyle(on ? accent : Color.primary)
        #else
        self
        #endif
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
