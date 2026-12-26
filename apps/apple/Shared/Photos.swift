import SwiftUI

// Fotobiblioteket: tidslinjen per månad (nyast först), albumen (bibliotekets mappar) och fotot i helskärm med svep
// mellan fotona. Samma API som webben (server/routes/photos.js); vad profilen får se bestämmer servern (en barnprofil
// ser ett fotobibliotek bara när administratören slagit på det). Appar ser inte fotobiblioteken i /api/libraries, så
// de hämtas från /api/photos/libraries. Reglerna (månader, bildstorlekar, mappar, bläddring) står i PhotoCore.swift,
// samma som Expo- och Android-appen. Videoklipp spelas i den vanliga spelaren.

// MARK: - Modeller (matchar server/routes/photos.js, kontraktet i test/contracts/apps.json)

struct PhotoLib: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
    let count: Int?
}

/// Ett foto i rutnätet (serverns kompakta form): t = tagen (väggklockan som UTC-sekunder), v = videoklipp
/// (d = längd i sekunder, item = titeln som spelas), fav = favorit
struct PhotoItem: Decodable, Identifiable, Hashable {
    let id: Int
    let t: Double?
    let w: Int?
    let h: Int?
    let v: Int?
    let d: Int?
    let item: Int?
    let fav: Int?
}

/// En dag i tidslinjen: ["2026-12-24", 3]. Ett trasigt värde blir en tom dag (hoppas över av PhotoCore.months).
struct PhotoDay: Decodable {
    let day: String
    let count: Int
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        day = (try? c.decode(String.self)) ?? ""
        count = (try? c.decode(Int.self)) ?? 0
    }
}

struct PhotoTimeline: Decodable {
    let days: [PhotoDay]
    let total: Int?
}

struct PhotoMonth: Decodable {
    let photos: [PhotoItem]
}

struct PhotoCover: Decodable, Hashable {
    let id: Int
}

struct PhotoFolder: Decodable, Identifiable, Hashable {
    let name: String
    let path: String
    let count: Int?
    let cover: PhotoCover?
    var id: String { path }
}

struct PhotoAlbum: Decodable {
    let name: String?
    let folders: [PhotoFolder]
    let photos: [PhotoItem]
}

/// Fotona som helskärmsvisningen bläddrar i (månaden eller mappen) och var den börjar
struct PhotoViewRequest: Identifiable {
    let id = UUID()
    let photos: [PhotoItem]
    let index: Int
}

// Tiden är bildens väggklocka räknad som UTC (server/photos.js) – visas därför med tidszonen UTC, som webben
private let utc = TimeZone(identifier: "UTC") ?? .current
private let monthFormat: DateFormatter = {
    let f = DateFormatter()
    f.locale = appLocale
    f.timeZone = utc
    f.setLocalizedDateFormatFromTemplate("LLLLyyyy")
    return f
}()
private let whenFormat: DateFormatter = {
    let f = DateFormatter()
    f.locale = appLocale
    f.timeZone = utc
    f.dateStyle = .long
    f.timeStyle = .short
    return f
}()
private let ymParse: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = utc
    f.dateFormat = "yyyy-MM"
    return f
}()
func photoMonthName(_ ym: String) -> String { ymParse.date(from: ym).map { monthFormat.string(from: $0) } ?? ym }
func photoWhen(_ p: PhotoItem) -> String { p.t.map { whenFormat.string(from: Date(timeIntervalSince1970: $0)) } ?? "" }
func photoCount(_ n: Int) -> String { n == 1 ? L("1 foto") : String(format: L("%d foton"), n) }

private var thumbMin: CGFloat {
    #if os(tvOS)
    return 240
    #else
    return 110
    #endif
}

// MARK: - Startsidan

/// Knapparna till fotobiblioteken på startsidan (bara de profilen får se; inga knappar utan fotobibliotek)
struct PhotosEntry: View {
    @EnvironmentObject var model: AppModel
    @State private var libs: [PhotoLib] = []
    var body: some View {
        // En egen HStack: .task direkt på en tom ForEach körs aldrig (modifieraren hamnar på varje knapp)
        HStack(spacing: 12) {
            ForEach(libs) { l in
                NavigationLink(value: Route.photos(l)) {
                    Label(l.name, systemImage: "photo.on.rectangle")
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
                .buttonStyle(.bordered)
            }
        }
        .task(id: model.user?.id) {
            // Äldre server utan fotobibliotek (404) eller inget nät: inga knappar
            let l: [PhotoLib]? = try? await model.get("/api/photos/libraries")
            libs = l ?? []
        }
    }
}

// MARK: - Bibliotek

struct PhotoLibraryView: View {
    @EnvironmentObject var model: AppModel
    let lib: PhotoLib
    @State private var tab = 0
    @State private var months: [PhotoCore.Month]?
    @State private var error: String?
    @State private var viewer: PhotoViewRequest?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                Picker("Visa", selection: $tab) {
                    Text("Tidslinje").tag(0)
                    Text("Album").tag(1)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                if tab == 1 {
                    PhotoAlbumContent(lib: lib, folder: "")
                } else if let e = error {
                    Text(e).foregroundStyle(.secondary).padding()
                } else if let m = months {
                    if m.isEmpty {
                        Text("Inga foton har lagts in i biblioteket än.").foregroundStyle(.secondary).padding()
                    }
                    ForEach(m, id: \.ym) { month in
                        PhotoMonthSection(lib: lib, month: month) { photos, i in viewer = PhotoViewRequest(photos: photos, index: i) }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(60)
                }
            }
            .padding(.vertical)
        }
        .navigationTitle(lib.name)
        .task { await model.refreshImageToken(); await load() }
        .refreshable { await load() }
        .fullScreenCover(item: $viewer) { r in PhotoViewer(request: r).environmentObject(model) }
    }

    @MainActor func load() async {
        do {
            let t: PhotoTimeline = try await model.get("/api/photos/lib/\(lib.id)/timeline")
            months = PhotoCore.months(t.days.map { (day: $0.day, count: $0.count) })
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

/// En månad i tidslinjen: fotona hämtas när månaden kommer i bild (LazyVStack ritar bara det som syns)
struct PhotoMonthSection: View {
    @EnvironmentObject var model: AppModel
    let lib: PhotoLib
    let month: PhotoCore.Month
    let open: ([PhotoItem], Int) -> Void
    @State private var photos: [PhotoItem]?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(photoMonthName(month.ym)).font(.title3.bold())
                Text(photoCount(month.count)).font(.footnote).foregroundStyle(.secondary)
            }
            .padding(.horizontal)
            if let e = error {
                Button { Task { await load() } } label: { Text(e).font(.footnote) }.padding(.horizontal)
            } else if let p = photos {
                PhotoGrid(photos: p) { i in open(p, i) }
            } else {
                Color.clear.frame(height: 120)
            }
        }
        .task { if photos == nil { await load() } }
    }

    @MainActor func load() async {
        do {
            let r: PhotoMonth = try await model.get("/api/photos/lib/\(lib.id)/month/\(month.ym)")
            photos = r.photos; error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

/// Rutnätet: kvadratiska miniatyrer
struct PhotoGrid: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.displayScale) private var scale
    let photos: [PhotoItem]
    let open: (Int) -> Void

    var body: some View {
        // Rutorna blir upp till dubbelt så breda som minsta storleken
        let w = PhotoCore.width(Double(thumbMin * 2 * scale))
        LazyVGrid(columns: [GridItem(.adaptive(minimum: thumbMin), spacing: 3)], spacing: 3) {
            ForEach(Array(photos.enumerated()), id: \.element.id) { i, p in
                Button { open(i) } label: {
                    Color.secondary.opacity(0.15)
                        .aspectRatio(1, contentMode: .fit)
                        .overlay(PhotoImage(id: p.id, width: w, fill: true))
                        .overlay(alignment: .bottomTrailing) {
                            if p.v != nil { Image(systemName: "play.fill").font(.caption).padding(4).background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 4)).padding(4) }
                        }
                        .clipped()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(photoWhen(p))
            }
        }
        .padding(.horizontal, 3)
    }
}

/// En bild ur fotobiblioteket i bredden width, med bildtoken (en bild som inte laddas kan bero på en gammal token)
struct PhotoImage: View {
    @EnvironmentObject var model: AppModel
    let id: Int
    let width: Int
    var fill = false

    var body: some View {
        if let t = model.imageToken, let u = model.url("/api/photos/\(id)/img", [URLQueryItem(name: "w", value: String(width)), URLQueryItem(name: "t", value: t)]) {
            AsyncImage(url: u) { ph in
                if let img = ph.image {
                    if fill { img.resizable().scaledToFill() } else { img.resizable().scaledToFit() }
                } else if ph.error != nil {
                    Image(systemName: "photo").foregroundStyle(.secondary).onAppear { model.imageFailed(u) }
                } else {
                    ProgressView()
                }
            }
        }
    }
}

// MARK: - Album

/// En mapp i albumen som egen sida
struct PhotoAlbumView: View {
    let lib: PhotoLib
    let folder: String
    var body: some View {
        ScrollView { PhotoAlbumContent(lib: lib, folder: folder).padding(.vertical) }
            .navigationTitle(PhotoCore.crumbs(folder).last?.name ?? lib.name)
    }
}

/// Undermapparna (omslag, namn och antal) och fotona direkt i mappen
struct PhotoAlbumContent: View {
    @EnvironmentObject var model: AppModel
    let lib: PhotoLib
    let folder: String
    @State private var album: PhotoAlbum?
    @State private var error: String?
    @State private var viewer: PhotoViewRequest?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let e = error {
                Text(e).foregroundStyle(.secondary).padding()
            } else if let a = album {
                if a.folders.isEmpty && a.photos.isEmpty {
                    Text("Album är mapparna i fotobiblioteket – lägg foton i undermappar så visas de här.").foregroundStyle(.secondary).padding()
                }
                ForEach(a.folders) { f in
                    NavigationLink(destination: PhotoAlbumView(lib: lib, folder: f.path)) {
                        HStack(spacing: 12) {
                            Color.secondary.opacity(0.15)
                                .frame(width: thumbMin * 0.6, height: thumbMin * 0.6)
                                .overlay { if let c = f.cover { PhotoImage(id: c.id, width: 240, fill: true) } else { Image(systemName: "folder") } }
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            VStack(alignment: .leading) {
                                Text(f.name).font(.headline).lineLimit(1)
                                if let n = f.count { Text(photoCount(n)).font(.footnote).foregroundStyle(.secondary) }
                            }
                            Spacer()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal)
                }
                if !a.photos.isEmpty {
                    PhotoGrid(photos: a.photos) { i in viewer = PhotoViewRequest(photos: a.photos, index: i) }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(60)
            }
        }
        .task(id: folder) { await model.refreshImageToken(); await load() }
        .fullScreenCover(item: $viewer) { r in PhotoViewer(request: r).environmentObject(model) }
    }

    @MainActor func load() async {
        do {
            album = try await model.get("/api/photos/lib/\(lib.id)/albums", [URLQueryItem(name: "folder", value: folder)])
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }
}

// MARK: - Helskärm

/// Fotot i helskärm: svep (eller pilarna) mellan fotona, datum och nummer överst. Ett videoklipp spelas i spelaren.
struct PhotoViewer: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.displayScale) private var scale
    let request: PhotoViewRequest
    @State private var index: Int
    @State private var play: PlayRequest?

    init(request: PhotoViewRequest) {
        self.request = request
        _index = State(initialValue: PhotoCore.step(request.index, count: request.photos.count, delta: 0) ?? 0)
    }

    var body: some View {
        let photos = request.photos
        let w = PhotoCore.width(Double(1280 * scale))
        ZStack {
            Color.black.ignoresSafeArea()
            TabView(selection: $index) {
                ForEach(Array(photos.enumerated()), id: \.element.id) { i, p in
                    ZStack {
                        PhotoImage(id: p.id, width: w)
                        if p.v != nil, let item = p.item {
                            Button { play = PlayRequest(itemId: item, start: 0, audio: nil, subtitle: nil) } label: {
                                Image(systemName: "play.circle.fill").font(.system(size: 64))
                            }
                            .accessibilityLabel(Text("Spela videoklippet"))
                        }
                    }
                    .tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea()
            VStack {
                HStack(spacing: 12) {
                    Button { dismiss() } label: { Image(systemName: "xmark").padding(10) }
                        .accessibilityLabel(Text("Stäng"))
                    if photos.indices.contains(index) { Text(photoWhen(photos[index])).font(.subheadline).lineLimit(1) }
                    Spacer()
                    Text(verbatim: "\(index + 1) / \(photos.count)").font(.footnote).foregroundStyle(.secondary)
                }
                .padding()
                .background(.black.opacity(0.45))
                Spacer()
                #if os(iOS)
                HStack {
                    if let p = PhotoCore.step(index, count: photos.count, delta: -1) {
                        Button { withAnimation { index = p } } label: { Image(systemName: "chevron.left").padding(14) }
                            .accessibilityLabel(Text("Föregående"))
                    }
                    Spacer()
                    if let n = PhotoCore.step(index, count: photos.count, delta: 1) {
                        Button { withAnimation { index = n } } label: { Image(systemName: "chevron.right").padding(14) }
                            .accessibilityLabel(Text("Nästa"))
                    }
                }
                .font(.title2)
                .padding()
                #endif
            }
            .foregroundStyle(.white)
        }
        .fullScreenCover(item: $play) { r in PlayerScreen(request: r).environmentObject(model) }
    }
}
