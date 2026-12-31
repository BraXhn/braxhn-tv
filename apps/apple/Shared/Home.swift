import SwiftUI

// MARK: - Modeller för startsidans nya hyllor, profiler och bio-läge
// Alla fält i /api/home som de här typerna läser är valfria: äldre servrar saknar dem (HomeResponse i Models.swift).

/// Egen samling med "Visa på startsidan"
struct CustomShelf: Decodable, Identifiable {
    let id: Int
    let name: String
    let items: [MediaItem]
}

/// Kommande avsnitt (kalendern) – showId saknas för serier som bara finns i Sonarr
struct UpcomingEntry: Decodable, Identifiable {
    let date: String
    let time: String?
    let showId: Int?
    let show: String?
    let season: Int?
    let episode: Int?
    let name: String?
    let poster: Bool?
    let itemId: Int?
    var id: String { "\(showId ?? 0)-\(show ?? "")-\(season ?? 0)-\(episode ?? 0)-\(date)" }
}

struct BecauseSeed: Decodable {
    let id: Int
    let title: String
}

/// "Eftersom du såg …": titlar som liknar en titel man nyss sett
struct BecauseShelf: Decodable, Identifiable {
    let seed: BecauseSeed
    let items: [MediaItem]
    var id: Int { seed.id }
}

struct GenreShelf: Decodable {
    let genre: String
    let items: [MediaItem]
}

/// Fortsätt lyssna: påbörjad ljudbok (type "book") eller poddavsnitt (type "podcast")
struct ListeningEntry: Decodable {
    let type: String
    let id: Int
    let title: String?
    let author: String?
    let cover: Bool?
    let podcast: Int?
    let podcastTitle: String?
    let image: Bool?
    let duration: Double?
    let position: Double?
    var key: String { "\(type)-\(id)" }
}

/// Användarens ordning, dolda hyllor och Utvalt (Anpassa startsidan: HomeCustomize.swift och webben)
struct HomeLayout: Decodable {
    let order: [String]?
    let hidden: [String]?
    /// "auto" | "on" | "off" (saknas hos äldre servrar); appen döljer Utvalt bara med "off"
    let hero: String?
}

/// Bio-läge: en trailer eller förfilm som spelas före filmen (Playback.preroll)
struct PrerollEntry: Decodable, Hashable {
    let kind: String?
    let itemId: Int?
    let title: String?
    let url: String
    let mime: String?
    let duration: Double?
}

struct Profile: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    let owner: Bool?
    let kid: Bool?
    let hasPin: Bool?
}

struct ProfileList: Decodable {
    let current: Int
    let profiles: [Profile]
}

struct ProfileSwitchResponse: Decodable {
    let token: String?
    let user: UserInfo?
}

// MARK: - Startsidans hyllor i användarens ordning

struct HomeShelves: View {
    @EnvironmentObject var model: AppModel
    let home: HomeResponse

    /// Fortsätt lyssna utan poddavsnitt för barnprofiler (poddar finns inte för barn)
    private var listening: [ListeningEntry] {
        let l = home.listening ?? []
        return model.user?.kid == true ? l.filter { $0.type == "book" } : l
    }

    /// Hyllornas ordning utan de dolda; en sparad ordning kompletteras med nya hyllor som på servern (HomeLayoutCore.swift)
    private var order: [String] {
        HomeLayoutCore.visibleOrder(order: home.homeLayout?.order, hidden: home.homeLayout?.hidden)
    }

    var body: some View {
        ForEach(order, id: \.self) { key in shelf(key) }
    }

    @ViewBuilder private func shelf(_ key: String) -> some View {
        switch key {
        case "foryou":
            if let f = home.forYou, !f.isEmpty { Shelf(title: L("Nytt för dig"), items: f, landscape: true) }
        case "continue":
            if !home.continueWatching.isEmpty { ContinueShelf(items: home.continueWatching) }
        case "listening":
            if !listening.isEmpty { ListeningShelf(entries: listening) }
        case "watchlist":
            if let w = home.watchlist, !w.isEmpty { Shelf(title: L("Min lista"), items: w, route: .watchlist) }
        case "upcoming":
            if let u = home.upcoming, !u.isEmpty { UpcomingShelf(entries: u) }
        case "because":
            if let b = home.because {
                ForEach(b) { s in
                    if !s.items.isEmpty { Shelf(title: String(format: L("Eftersom du såg %@"), s.seed.title), items: s.items) }
                }
            }
        case "recommended":
            if let r = home.recommended, !r.isEmpty { Shelf(title: L("Rekommenderat för dig"), items: r) }
        case "custom":
            if let c = home.customCollections {
                ForEach(c) { s in
                    if !s.items.isEmpty { Shelf(title: s.name, items: s.items) }
                }
            }
        case "recent":
            ForEach(home.rows) { r in
                if !r.items.isEmpty { Shelf(title: r.title, items: r.items, route: .library(r.library)) }
            }
        case "short":
            if let s = home.shortTonight, !s.isEmpty { Shelf(title: L("Kort film ikväll"), items: s) }
        case "toprated":
            if let t = home.topRated, !t.isEmpty { Shelf(title: L("Topprankat i biblioteket"), items: t) }
        case "onthisday":
            if let d = home.onThisDay, !d.isEmpty { Shelf(title: L("Den här dagen"), items: d) }
        case "genre":
            if let g = home.genreOfDay, !g.items.isEmpty { Shelf(title: String(format: L("Dagens genre: %@"), g.genre), items: g.items) }
        case "gems":
            if let g = home.hiddenGems, !g.isEmpty { Shelf(title: L("Glömda guldkorn"), items: g) }
        default:
            EmptyView()
        }
    }
}

/// Kommer snart: kommande avsnitt av serier i biblioteket (kortet leder till avsnittet eller serien)
struct UpcomingShelf: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) private var size
    let entries: [UpcomingEntry]

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: L("Kommer snart"))
            ShelfRow {
                ForEach(entries) { e in
                    if let id = e.itemId ?? e.showId {
                        NavigationLink(value: Route.item(id)) { card(e) }.cardButton()
                    } else {
                        card(e)
                    }
                }
            }
        }
    }

    @MainActor private func card(_ e: UpcomingEntry) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Artwork(url: posterURL(e), title: e.show ?? e.name ?? "", symbol: "calendar")
            VStack(alignment: .leading, spacing: 1) {
                Text(e.show ?? e.name ?? "").font(DS.Font.cardTitle).foregroundStyle(.primary).lineLimit(1)
                Text([dateLabel(e.date), sxe(e)].compactMap { $0 }.joined(separator: " · ")).font(DS.Font.cardSubtitle).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(width: DS.cardWidth(landscape: false, size))
    }

    @MainActor private func posterURL(_ e: UpcomingEntry) -> URL? {
        guard e.poster == true, let s = e.showId, let t = model.imageToken else { return nil }
        return model.url("/api/image/\(s)/poster", [URLQueryItem(name: "t", value: t)])
    }

    private func sxe(_ e: UpcomingEntry) -> String? {
        guard let s = e.season, let n = e.episode else { return nil }
        return String(format: "S%02dE%02d", s, n)
    }

    /// "Idag", "Imorgon" eller t.ex. "ons 28 okt" ur "YYYY-MM-DD"
    private func dateLabel(_ ymd: String) -> String? {
        let p = DateFormatter()
        p.locale = Locale(identifier: "en_US_POSIX")
        p.dateFormat = "yyyy-MM-dd"
        guard let d = p.date(from: ymd) else { return ymd }
        let cal = Calendar.current
        if cal.isDateInToday(d) { return L("Idag") }
        if cal.isDateInTomorrow(d) { return L("Imorgon") }
        let f = DateFormatter()
        f.locale = appLocale
        f.dateFormat = "EEE d MMM"
        return f.string(from: d)
    }
}

/// Fortsätt lyssna: ljudböcker och poddavsnitt spelas direkt i ljudspelaren. Håll inne kortet (Apple TV: håll inne
/// Välj) för Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna (ListenMenu.swift).
struct ListeningShelf: View {
    @EnvironmentObject var model: AppModel
    let entries: [ListeningEntry]
    /// Kort som tagits bort med menyn innan startsidan laddats om (ny data från servern rensar listan)
    @State private var removed: Set<String> = []

    private var shown: [ListeningEntry] { entries.filter { !removed.contains($0.key) } }

    private var size: CGFloat {
        #if os(tvOS)
        return 240
        #else
        return 130
        #endif
    }

    // Hyllan står kvar (utan kort) tills startsidan laddats om efter valet – då döljer HomeShelves en tom hylla
    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: L("Fortsätt lyssna"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(shown, id: \.key) { e in
                        Button { Task { await play(e) } } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                artView(model, path: artPath(e), size: size, symbol: e.type == "book" ? "book" : "mic")
                                if let d = e.duration, d > 0, let p = e.position, p > 0 { ProgressView(value: min(1, p / d)).tint(accent) }
                                Text(e.title ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text((e.type == "book" ? e.author : e.podcastTitle) ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                            .frame(width: size)
                        }
                        .cardButton()
                        .contextMenu {
                            ListenMenuItems(model: model, kind: e.type == "book" ? .book : .episode, id: e.id, position: e.position ?? 0, done: false, inShelf: true) { gone in
                                if gone { removed.insert(e.key) } else { removed.remove(e.key) }
                            }
                        }
                    }
                }
                .dsPageMargin()
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
        // Startsidan laddades om (efter valet eller Ångra): serverns lista gäller
        .onChange(of: entries.map(\.key)) { _ in removed.removeAll() }
    }

    private func artPath(_ e: ListeningEntry) -> String? {
        if e.type == "book" { return e.cover == true ? "/api/audiobooks/cover/\(e.id)" : nil }
        guard e.image == true, let p = e.podcast else { return nil }
        return "/api/podcasts/\(p)/image"
    }

    @MainActor private func play(_ e: ListeningEntry) async {
        if e.type == "book" {
            await SpokenPlayer.shared.play(book: e.id, model: model)
        } else if let p = e.podcast {
            let ep = Episode(id: e.id, podcast: p, podcastTitle: e.podcastTitle, title: e.title ?? "", description: nil, published: nil,
                             duration: e.duration, position: e.position ?? 0, played: false)
            await SpokenPlayer.shared.play(episode: ep, model: model)
        }
    }
}

// MARK: - Min lista

struct WatchlistView: View {
    @EnvironmentObject var model: AppModel
    @State private var items: [MediaItem]?
    @State private var error: String?

    var body: some View {
        ScrollView {
            if let it = items {
                if it.isEmpty {
                    EmptyState(symbol: "bookmark", title: L("Min lista är tom"), message: L("Lägg till filmer och serier från deras sidor."))
                }
                ItemGrid(items: it).padding(.vertical)
            } else if let e = error {
                ErrorState(message: e) { Task { await load() } }
            } else {
                SkeletonGrid().padding(.vertical)
            }
        }
        .navigationTitle("Min lista")
        .task { await load() }
        .refreshable { await load() }
    }

    @MainActor func load() async {
        do {
            items = try await model.get("/api/watchlist")
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

// MARK: - Profiler

struct ProfilesView: View {
    @EnvironmentObject var model: AppModel
    @State private var list: ProfileList?
    @State private var error: String?
    @State private var busy = false
    @State private var ask: SecretRequest?

    /// Profilen kräver PIN (eller huvudkontots lösenord från en barnprofil)
    struct SecretRequest: Identifiable {
        let profile: Profile
        let password: Bool
        var message: String?
        /// Nytt för varje fråga, även till samma profil: arket tömmer PIN:en och skakar vid fel (SecretSheet)
        var attempt = UUID()
        var id: Int { profile.id }
    }

    var body: some View {
        List {
            if let e = error { Text(e).foregroundStyle(.red) }
            if let l = list {
                Section {
                    ForEach(l.profiles) { p in
                        Button { choose(p, current: l.current) } label: {
                            HStack(spacing: 14) {
                                Image(systemName: p.kid == true ? "face.smiling" : "person.crop.circle.fill").font(.title2).foregroundStyle(Color(hue: hueFor(p.name), saturation: 0.6, brightness: 0.9))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(p.name)
                                    let tags: [String] = profileTags(p)
                                    if !tags.isEmpty { Text(tags.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
                                }
                                Spacer()
                                if p.id == l.current { Image(systemName: "checkmark") }
                            }
                        }
                        .disabled(busy)
                    }
                } footer: {
                    Text("Varje profil har egen tittarhistorik, Min lista och åldersgräns. Profiler skapas och ändras i webben.")
                }
            } else if error == nil {
                ProgressView()
            }
        }
        .navigationTitle("Byt profil")
        .task { await load() }
        .sheet(item: $ask) { req in
            SecretSheet(request: req) { secret in
                Task { await doSwitch(req.profile, pin: req.password ? nil : secret, password: req.password ? secret : nil) }
            }
        }
    }

    private func profileTags(_ p: Profile) -> [String] {
        var t: [String] = []
        if p.owner == true { t.append(L("Huvudkonto")) }
        if p.kid == true { t.append(L("Barnprofil")) }
        if p.hasPin == true { t.append("PIN") }
        return t
    }

    @MainActor func load() async {
        do {
            list = try await model.get("/api/profiles")
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    private func choose(_ p: Profile, current: Int) {
        guard p.id != current else { return }
        if p.hasPin == true { ask = SecretRequest(profile: p, password: false); return }
        Task { await doSwitch(p, pin: nil, password: nil) }
    }

    @MainActor func doSwitch(_ p: Profile, pin: String?, password: String?) async {
        busy = true
        defer { busy = false }
        do {
            try await model.switchProfile(id: p.id, pin: pin, password: password)
            ask = nil
        } catch let e as APIError where e.needPin || e.needPassword {
            // Fel eller saknad PIN/lösenord: fråga (igen) med serverns meddelande
            let retry = pin != nil || password != nil
            ask = SecretRequest(profile: p, password: e.needPassword, message: retry ? e.message : nil)
        } catch {
            ask = nil
            self.error = error.localizedDescription
        }
    }
}

/// Ark som frågar efter profilens PIN (egen knappsats, PinPad.swift) eller huvudkontots lösenord (vanligt fält)
struct SecretSheet: View {
    @Environment(\.dismiss) private var dismiss
    let request: ProfilesView.SecretRequest
    let submit: (String) -> Void
    @State private var secret = ""
    @State private var shakes = 0

    /// PIN: 4–8 siffror. Lösenord: inte tomt.
    private var ready: Bool { request.password ? !secret.isEmpty : PinPadCore.isValid(secret) }

    var body: some View {
        VStack(spacing: 20) {
            Text(request.profile.name).font(.title.bold())
            Text(request.password ? "Ange huvudkontots lösenord för att byta till den här profilen." : "Ange profilens PIN.")
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            if request.password {
                SecureField("Lösenord", text: $secret)
                    #if os(iOS)
                    .textContentType(UITextContentType.password)
                    .submitLabel(.go)
                    .padding(12)
                    .background(Color.secondary.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                    #endif
                    .onSubmit { if ready { submit(secret) } }
            } else {
                PinPad(pin: $secret, shakes: shakes)
            }
            if let m = request.message { Text(m).foregroundStyle(.red).font(.footnote).multilineTextAlignment(.center) }
            HStack(spacing: 20) {
                Button("Avbryt") { dismiss() }.buttonStyle(.bordered)
                Button("Byt profil") { submit(secret) }
                    .buttonStyle(.borderedProminent)
                    .disabled(!ready)
                    #if os(iOS)
                    // Retur på hårdvarutangentbordet
                    .keyboardShortcut(.defaultAction)
                    #endif
            }
        }
        .padding(32)
        .frame(maxWidth: 520)
        // Ny fråga efter fel PIN eller lösenord: töm punkterna och skaka raden (serverns meddelande står under)
        .onChange(of: request.attempt) { _ in
            secret = ""
            if request.message != nil { withAnimation(.linear(duration: 0.4)) { shakes += 1 } }
        }
    }
}

// MARK: - Fortsätt titta

/// Fortsätt titta: som de andra hyllorna, men håll inne kortet (Apple TV: håll inne Välj) för Markera som sedd,
/// Markera som osedd/ej påbörjad och Ta bort från Fortsätt titta (ListenMenu.swift, samma som webbens kortmeny).
/// (sist i filen så att radhänvisningarna i test/contracts/apps.json står kvar)
struct ContinueShelf: View {
    @EnvironmentObject var model: AppModel
    let items: [MediaItem]
    /// Kort som tagits bort med menyn innan startsidan laddats om (ny data från servern rensar listan)
    @State private var removed: Set<Int> = []

    private var shown: [MediaItem] { items.filter { !removed.contains($0.id) } }

    // Hyllan står kvar (utan kort) tills startsidan laddats om efter valet – då döljer HomeShelves en tom hylla
    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: L("Fortsätt titta"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(shown) { it in
                        NavigationLink(value: Route.item(it.id)) { PosterCard(item: it, landscape: true) }
                            .cardButton()
                            .contextMenu {
                                ListenMenuItems(model: model, kind: .item, id: it.id, position: it.position ?? 0, done: it.watched == true, inShelf: true) { gone in
                                    if gone { removed.insert(it.id) } else { removed.remove(it.id) }
                                }
                            }
                    }
                }
                .dsPageMargin()
                #if os(tvOS)
                .padding(.vertical, 30)
                #endif
            }
        }
        // Startsidan laddades om (efter valet eller Ångra): serverns lista gäller
        .onChange(of: items.map(\.id)) { _ in removed.removeAll() }
    }
}
