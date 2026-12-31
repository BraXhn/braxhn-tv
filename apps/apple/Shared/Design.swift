import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// MARK: - Designsystemet
//
// Det gemensamma utseendet för alla skärmar (iPhone, iPad och Apple TV). Använd det här i stället för egna värden:
// - Färger: DS.accent, DS.background, DS.surface, DS.surfaceStrong, DS.hairline, DS.scrim
// - Avstånd: DS.Space.xs … xxl, sidans marginal DS.edge(sizeClass) (eller .dsPageMargin())
// - Hörn: DS.Radius.small / card / large
// - Typografi: DS.Font.hero, title, section, cardTitle, cardSubtitle, meta, badge
// - Knappar: .dsPrimaryButton() (stor, fylld), .dsSecondaryButton() (tonad), IconAction (ikon med text under)
// - Bilder: RemoteImage (gemensam bildcache i minne och på disk, rätt storlek från serverns ?w=), Artwork (kort med
//   platshållare), ProgressLine (förloppet på kort)
// - Rubrik med "Visa alla": SectionHeader
// - Laddning, tomt och fel: SkeletonShelf / SkeletonBlock / .shimmering(), EmptyState, ErrorState (med Försök igen)
// - Små etiketter: MetaBadge (4K, HDR, 5.1, åldersgräns), ExpandableText (beskrivning som går att fälla ut)

enum DS {
    /// Appens accentfärg (samma som webben)
    static let accent = Color(red: 1.0, green: 0.42, blue: 0.29)
    /// Sidans bakgrund (svart i mörkt läge, vit i ljust)
    static var background: Color {
        #if os(tvOS)
        return Color.black
        #else
        return Color(uiColor: .systemBackground)
        #endif
    }
    /// Ytor och linjer som fungerar i både mörkt och ljust läge
    static let surface = Color.primary.opacity(0.07)
    static let surfaceStrong = Color.primary.opacity(0.14)
    static let hairline = Color.primary.opacity(0.12)
    /// Mörk toning bakom text på bilder
    static let scrim = Color.black.opacity(0.55)
    /// Apple TV: tonade knappar (Mer info, ikonknapparna, biblioteken) i vitt som systemets egna, inte i accentfärgen –
    /// orange text på orange botten gick inte att läsa. Spela behåller accentfärgen.
    static let neutralTint = Color.white

    enum Space {
        static let xxs: CGFloat = 2
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 12
        static let l: CGFloat = 16
        static let xl: CGFloat = 24
        static let xxl: CGFloat = 32
    }

    enum Radius {
        static let small: CGFloat = 6
        #if os(tvOS)
        static let card: CGFloat = 12
        #else
        static let card: CGFloat = 8
        #endif
        static let large: CGFloat = 14
    }

    /// Sidans marginal till vänster och höger
    static func edge(_ size: UserInterfaceSizeClass?) -> CGFloat {
        #if os(tvOS)
        return 20
        #else
        return size == .regular ? 28 : 16
        #endif
    }

    /// Avståndet mellan hyllorna på startsidan och titelsidan
    static var shelfGap: CGFloat {
        #if os(tvOS)
        return 36
        #else
        return 26
        #endif
    }

    enum Font {
        static let hero = SwiftUI.Font.system(.largeTitle, design: .default).weight(.heavy)
        static let title = SwiftUI.Font.title.weight(.bold)
        #if os(tvOS)
        static let section = SwiftUI.Font.title3.weight(.semibold)
        #else
        static let section = SwiftUI.Font.title3.weight(.bold)
        #endif
        static let cardTitle = SwiftUI.Font.subheadline.weight(.semibold)
        static let cardSubtitle = SwiftUI.Font.caption
        static let meta = SwiftUI.Font.subheadline
        static let badge = SwiftUI.Font.caption2.weight(.bold)
    }

    /// Kortens bredd i hyllorna (affisch 2:3 eller liggande 16:9)
    static func cardWidth(landscape: Bool, _ size: UserInterfaceSizeClass?) -> CGFloat {
        #if os(tvOS)
        return landscape ? 420 : 240
        #else
        if size == .regular { return landscape ? 300 : 150 }
        return landscape ? 250 : 116
        #endif
    }
}

extension View {
    /// Sidans marginal (DS.edge) till vänster och höger
    func dsPageMargin() -> some View { modifier(PageMargin()) }
}

private struct PageMargin: ViewModifier {
    @Environment(\.horizontalSizeClass) private var size
    func body(content: Content) -> some View { content.padding(.horizontal, DS.edge(size)) }
}

extension Color {
    /// "#rrggbb" (serverns platshållarfärger, ph) → färg; nil för annat
    init?(hex: String?) {
        guard var s = hex?.trimmingCharacters(in: .whitespaces), s.hasPrefix("#") else { return nil }
        s.removeFirst()
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}

/// Platshållarens färg för en titel: serverns färg ur bilden, annars en lugn färg ur titeln
func placeholderColor(_ hex: String?, title: String) -> Color {
    Color(hex: hex) ?? Color(hue: hueFor(title), saturation: 0.35, brightness: 0.32)
}

// MARK: - Knappar

#if os(iOS)
/// Stor fylld knapp (Spela, Fortsätt): accentfärg, svart text, rundade hörn
struct DSFilledButtonStyle: ButtonStyle {
    var fill: Color = DS.accent
    var foreground: Color = .black
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 20)
            .frame(minHeight: 48)
            .foregroundStyle(foreground)
            .background(fill.opacity(configuration.isPressed ? 0.75 : 1), in: RoundedRectangle(cornerRadius: DS.Radius.small + 2, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

/// Tonad knapp (Mer info, Börja om): genomskinlig yta som syns på bilder och i båda lägena
struct DSTonedButtonStyle: ButtonStyle {
    var onImage = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 18)
            .frame(minHeight: 48)
            .foregroundStyle(onImage ? Color.white : Color.primary)
            .background {
                let shape = RoundedRectangle(cornerRadius: DS.Radius.small + 2, style: .continuous)
                if onImage { shape.fill(.ultraThinMaterial).environment(\.colorScheme, .dark).opacity(configuration.isPressed ? 0.7 : 1) }
                else { shape.fill(DS.surfaceStrong).opacity(configuration.isPressed ? 0.7 : 1) }
            }
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

#endif

extension View {
    /// Stor fylld knapp (Spela). Apple TV: systemets knapp, så att fokus syns.
    @ViewBuilder func dsPrimaryButton() -> some View {
        #if os(tvOS)
        buttonStyle(.borderedProminent)
        #else
        buttonStyle(DSFilledButtonStyle())
        #endif
    }

    /// Tonad knapp (Mer info). onImage: på en bild (vit text på glas).
    @ViewBuilder func dsSecondaryButton(onImage: Bool = false) -> some View {
        #if os(tvOS)
        buttonStyle(.bordered).tint(DS.neutralTint)
        #else
        buttonStyle(DSTonedButtonStyle(onImage: onImage))
        #endif
    }
}

/// Diskret ikonknapp med text under (Sedd, Min lista, Ladda ner, Mer …) – raden under Spela på titelsidan
struct IconAction: View {
    let title: String
    let symbol: String
    var active = false
    let action: () -> Void
    var body: some View {
        Button(action: action) { IconActionLabel(title: title, symbol: symbol, active: active) }
            #if os(tvOS)
            .buttonStyle(.bordered)
            .tint(DS.neutralTint)
            #else
            .buttonStyle(.plain)
            #endif
    }
}

/// Utseendet för IconAction (används också i Menu-knappar)
struct IconActionLabel: View {
    let title: String
    let symbol: String
    var active = false
    var body: some View {
        #if os(tvOS)
        // Apple TV: knappens stil sätter färgen (vit, mörk med fokus); texten får plats på två rader utan att kortas av
        VStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.title3.weight(.medium))
                .foregroundStyle(active ? AnyShapeStyle(DS.accent) : AnyShapeStyle(HierarchicalShapeStyle.primary))
                .frame(height: 36)
            Text(title)
                .font(.caption.weight(.semibold))
                .lineLimit(2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(width: 170)
        .padding(.vertical, 4)
        #else
        VStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.title2.weight(.regular))
                .foregroundStyle(active ? DS.accent : Color.primary)
                .frame(height: 28)
            Text(title)
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .multilineTextAlignment(.center)
                .minimumScaleFactor(0.85)
        }
        .frame(minWidth: 64, maxWidth: 96)
        .contentShape(Rectangle())
        #endif
    }
}

// MARK: - Rubriker och etiketter

/// Hyllans rubrik, med "Visa alla" när det finns en sida med hela listan
struct SectionHeader: View {
    let title: String
    var route: Route? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(DS.Font.section).lineLimit(1).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            #if os(iOS)
            if let r = route {
                NavigationLink(value: r) {
                    HStack(spacing: 2) {
                        Text("Visa alla")
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                    }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(DS.accent)
                }
                .buttonStyle(.plain)
            }
            #endif
        }
        .dsPageMargin()
    }
}

/// Liten etikett med ram: 4K, HDR, 5.1, åldersgräns
struct MetaBadge: View {
    let text: String
    var filled = false
    var body: some View {
        Text(text)
            .font(DS.Font.badge)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 5).padding(.vertical, 2)
            .foregroundStyle(filled ? Color.black : Color.secondary)
            .background {
                if filled { RoundedRectangle(cornerRadius: 4).fill(Color.secondary) }
                else { RoundedRectangle(cornerRadius: 4).stroke(Color.secondary.opacity(0.7), lineWidth: 1) }
            }
    }
}

/// Förloppet längst ned på ett kort
struct ProgressLine: View {
    let value: Double
    var height: CGFloat = 4
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Rectangle().fill(Color.white.opacity(0.28))
                Rectangle().fill(DS.accent).frame(width: g.size.width * max(0, min(1, value)))
            }
        }
        .frame(height: height)
    }
}

/// Beskrivning som visar några rader och går att fälla ut
struct ExpandableText: View {
    let text: String
    var lines = 3
    @State private var open = false
    var body: some View {
        #if os(tvOS)
        Text(text).font(.callout).foregroundStyle(.secondary).lineLimit(open ? nil : lines)
        #else
        VStack(alignment: .leading, spacing: 4) {
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(open ? nil : lines)
                .fixedSize(horizontal: false, vertical: true)
            if text.count > 140 {
                (open ? Text("Visa mindre") : Text("Visa mer"))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } }
        .accessibilityAddTraits(.isButton)
        #endif
    }
}

// MARK: - Laddning, tomt läge och fel

/// Skimrande yta medan något laddas
struct ShimmerModifier: ViewModifier {
    @State private var phase: CGFloat = -1
    @Environment(\.accessibilityReduceMotion) private var reduce
    func body(content: Content) -> some View {
        content
            .overlay {
                if !reduce {
                    GeometryReader { g in
                        LinearGradient(colors: [.clear, Color.white.opacity(0.12), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: g.size.width * 0.6)
                            .offset(x: phase * g.size.width * 1.6)
                    }
                    .clipped()
                    .allowsHitTesting(false)
                }
            }
            .onAppear { withAnimation(.linear(duration: 1.3).repeatForever(autoreverses: false)) { phase = 1 } }
    }
}

extension View {
    /// Bakgrundsbilden tonar ut nedåt i sidans bakgrund. iPhone/iPad: en toning till bakgrundsfärgen. Apple TV har en
    /// systembakgrund som inte är en enda färg, så där tonas själva bilden ut (mask) och sidan syns igenom
    @ViewBuilder func dsBackdropFade(from start: CGFloat, mid: CGFloat, midOpacity: Double) -> some View {
        #if os(tvOS)
        self.mask(LinearGradient(stops: [.init(color: .white, location: start),
                                         .init(color: .white.opacity(1 - midOpacity), location: mid),
                                         .init(color: .clear, location: 1)],
                                 startPoint: .top, endPoint: .bottom))
        #else
        self.overlay(LinearGradient(stops: [.init(color: DS.background.opacity(0), location: start),
                                            .init(color: DS.background.opacity(midOpacity), location: mid),
                                            .init(color: DS.background, location: 1)],
                                    startPoint: .top, endPoint: .bottom))
        #endif
    }

    func shimmering() -> some View { modifier(ShimmerModifier()) }
}

#if os(tvOS)
/// Apple TV: bakgrundsbilden över hela skärmen, även utanför sidans marginaler (tvOS säkra yta), fast bakom sidan som
/// i Apple TV-appen. Tonas ut nedåt i systembakgrunden och dämpas när sidan rullats ned till hyllorna.
struct TVBackdrop: View {
    let url: URL?
    let placeholder: Color
    let height: CGFloat
    var dimmed = false
    var body: some View {
        RemoteImage(url: url, placeholder: placeholder)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .clipped()
            .overlay(LinearGradient(colors: [Color.black.opacity(0.55), .clear], startPoint: .leading, endPoint: UnitPoint(x: 0.6, y: 0.5)))
            .dsBackdropFade(from: 0.5, mid: 0.8, midOpacity: 0.7)
            .opacity(dimmed ? 0.3 : 1)
            .animation(.easeInOut(duration: 0.35), value: dimmed)
            .frame(maxHeight: .infinity, alignment: .top)
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
#endif

/// Grå platshållare i form av ett kort eller en textrad
struct SkeletonBlock: View {
    var width: CGFloat? = nil
    var height: CGFloat? = nil
    var radius: CGFloat = DS.Radius.card
    var body: some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(DS.surface)
            .frame(width: width, height: height)
            .shimmering()
            .accessibilityHidden(true)
    }
}

/// En hylla som laddas: rubrik och några kort
struct SkeletonShelf: View {
    var landscape = false
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        let w = DS.cardWidth(landscape: landscape, size)
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SkeletonBlock(width: 160, height: 18, radius: 4).dsPageMargin()
            HStack(spacing: DS.Space.m) {
                ForEach(0..<6, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: 6) {
                        SkeletonBlock(width: w, height: landscape ? w * 9 / 16 : w * 1.5)
                        SkeletonBlock(width: w * 0.7, height: 10, radius: 3)
                    }
                }
            }
            .dsPageMargin()
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipped()
        }
        .accessibilityLabel(Text("Laddar"))
    }
}

/// Tomt läge: ikon, rubrik, förklaring och ev. en knapp
struct EmptyState: View {
    let symbol: String
    let title: String
    var message: String? = nil
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil
    var body: some View {
        VStack(spacing: DS.Space.m) {
            Image(systemName: symbol).font(.system(size: 44, weight: .light)).foregroundStyle(.secondary)
            Text(title).font(.headline).multilineTextAlignment(.center)
            if let m = message { Text(m).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            if let t = actionTitle, let a = action {
                Button(t, action: a).dsSecondaryButton().padding(.top, DS.Space.xs)
            }
        }
        .frame(maxWidth: 420)
        .padding(DS.Space.xxl)
        .frame(maxWidth: .infinity)
    }
}

/// Fel: vad som hände och en knapp Försök igen
struct ErrorState: View {
    let message: String
    let retry: () -> Void
    var body: some View {
        EmptyState(symbol: "wifi.exclamationmark", title: L("Det gick inte att hämta innehållet"), message: message,
                   actionTitle: L("Försök igen"), action: retry)
    }
}

// MARK: - Bildcache

/// Bilderna i en gemensam cache: i minnet (NSCache, töms av systemet vid minnesbrist) och på disk (Caches, rensas
/// efter 30 dagar och när den blir större än 300 MB). Samma bild hämtas bara en gång även om flera kort ber om den.
/// Nyckeln är adressen utan bildtoken (?t=), så att en ny token inte gör cachen ogiltig.
final class ImageStore: @unchecked Sendable {
    static let shared = ImageStore()
    static let maxAge: TimeInterval = 30 * 86400
    static let maxBytes = 300 * 1024 * 1024

    private let memory = NSCache<NSString, UIImage>()
    private let dir: URL
    private let lock = NSLock()
    private var inflight: [String: Task<(UIImage?, Int), Never>] = [:]
    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.urlCache = nil
        c.timeoutIntervalForRequest = 30
        c.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: c)
    }()

    private init() {
        memory.totalCostLimit = 120 * 1024 * 1024
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        dir = base.appendingPathComponent("Bilder", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        DispatchQueue.global(qos: .background).asyncAfter(deadline: .now() + 8) { [dir] in ImageStore.prune(dir) }
    }

    /// Adressen med ?w= (inte för logotyper, som servern inte skalar)
    static func sized(_ url: URL, pixels: CGFloat) -> URL {
        guard pixels > 0, !url.path.hasSuffix("/logo"), var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        var q = (c.queryItems ?? []).filter { $0.name != "w" }
        q.append(URLQueryItem(name: "w", value: String(BrowseCore.imageVariant(forPixels: Double(pixels)))))
        c.queryItems = q
        return c.url ?? url
    }

    /// Cachens nyckel: värd, sökväg och frågan utan bildtoken
    static func key(_ url: URL) -> String {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url.absoluteString }
        let items = (c.queryItems ?? []).filter { $0.name != "t" }.sorted { $0.name < $1.name }
        let query = items.map { "\($0.name)=\($0.value ?? "")" }.joined(separator: "&")
        let host = c.host ?? "", port = c.port ?? 0, path = c.path
        return "\(host):\(port)\(path)?\(query)"
    }

    func cached(_ url: URL) -> UIImage? { memory.object(forKey: Self.key(url) as NSString) }

    /// Bilden ur minnet, från disken eller från servern, och HTTP-status (200, eller 0 = inget svar)
    func image(_ url: URL) async -> (UIImage?, Int) {
        let key = Self.key(url)
        if let m = memory.object(forKey: key as NSString) { return (m, 200) }
        let file = dir.appendingPathComponent(Self.fileName(key))
        let session = self.session
        let task: Task<(UIImage?, Int), Never> = lock.withLock {
            if let t = inflight[key] { return t }
            let t = Task.detached(priority: .userInitiated) { [weak self] () -> (UIImage?, Int) in
                if let data = try? Data(contentsOf: file), let img = ImageStore.decode(data) {
                    // Senast använd: rensningen tar bort de äldsta först
                    try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: file.path)
                    self?.store(img, key: key, bytes: data.count)
                    return (img, 200)
                }
                guard let (data, resp) = try? await session.data(from: url) else { return (nil, 0) }
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 200, let img = ImageStore.decode(data) else { return (nil, code) }
                try? data.write(to: file, options: .atomic)
                self?.store(img, key: key, bytes: data.count)
                return (img, 200)
            }
            inflight[key] = t
            return t
        }
        let r = await task.value
        lock.withLock { inflight[key] = nil }
        return r
    }

    /// Hämtar bilder i förväg (t.ex. nästa bakgrund i hjälten)
    func prefetch(_ urls: [URL]) {
        for u in urls where cached(u) == nil { Task.detached(priority: .utility) { _ = await self.image(u) } }
    }

    /// Tömmer cachen i minnet och på disken (Radera mitt konto, AccountDelete.swift)
    func removeAll() {
        memory.removeAllObjects()
        let fm = FileManager.default
        for f in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] { try? fm.removeItem(at: f) }
    }

    private func store(_ img: UIImage, key: String, bytes: Int) {
        let cost = Int(img.size.width * img.size.height * img.scale * img.scale * 4)
        memory.setObject(img, forKey: key as NSString, cost: max(cost, bytes))
    }

    /// Avkodar bilden direkt (inte först när den ritas), så att rullningen inte hackar
    private static func decode(_ data: Data) -> UIImage? {
        guard let img = UIImage(data: data) else { return nil }
        return img.preparingForDisplay() ?? img
    }

    private static func fileName(_ key: String) -> String {
        // FNV-1a, 64 bitar: kort och stabilt filnamn
        var h: UInt64 = 0xcbf29ce484222325
        for b in key.utf8 { h ^= UInt64(b); h = h &* 0x100000001b3 }
        return String(h, radix: 16) + ".img"
    }

    /// Tar bort bilder äldre än 30 dagar och de äldsta när cachen är större än 300 MB
    private static func prune(_ dir: URL) {
        let fm = FileManager.default
        guard let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey]) else { return }
        let now = Date()
        var rest: [(URL, Date, Int)] = []
        for f in files {
            let v = try? f.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
            let d = v?.contentModificationDate ?? .distantPast
            if now.timeIntervalSince(d) > maxAge { try? fm.removeItem(at: f) } else { rest.append((f, d, v?.fileSize ?? 0)) }
        }
        var total = rest.reduce(0) { $0 + $1.2 }
        for (f, _, size) in rest.sorted(by: { $0.1 < $1.1 }) where total > maxBytes {
            try? fm.removeItem(at: f)
            total -= size
        }
    }
}

/// En bild från servern via den gemensamma cachen, i rätt storlek för platsen den ritas på. Visar platshållaren
/// (färgen) tills bilden finns och tonar in den. En bild som inte går att hämta med 401 ger en ny bildtoken.
struct RemoteImage: View {
    @EnvironmentObject var model: AppModel
    let url: URL?
    var placeholder: Color = DS.surface
    var contentMode: ContentMode = .fill
    @Environment(\.displayScale) private var scale

    var body: some View {
        GeometryReader { g in
            Loader(url: url, pixels: g.size.width * scale, placeholder: placeholder, contentMode: contentMode)
                .frame(width: g.size.width, height: g.size.height)
        }
    }

    private struct Loader: View {
        @EnvironmentObject var model: AppModel
        let url: URL?
        let pixels: CGFloat
        let placeholder: Color
        let contentMode: ContentMode
        @State private var image: UIImage?
        @State private var loadedKey: String?

        private var sized: URL? { url.map { ImageStore.sized($0, pixels: pixels) } }

        var body: some View {
            let s = sized
            ZStack {
                placeholder
                if let img = image ?? s.flatMap({ ImageStore.shared.cached($0) }) {
                    Image(uiImage: img).resizable().aspectRatio(contentMode: contentMode).transition(.opacity)
                }
            }
            .clipped()
            .task(id: s.map(ImageStore.key) ?? "") {
                guard let s, pixels > 0 else { image = nil; return }
                let key = ImageStore.key(s)
                if loadedKey != key { image = nil }
                if let c = ImageStore.shared.cached(s) { image = c; loadedKey = key; return }
                let (img, status) = await ImageStore.shared.image(s)
                if Task.isCancelled { return }
                withAnimation(.easeOut(duration: 0.2)) { image = img }
                loadedKey = key
                // Kanske en bildtoken som inte gäller längre (AppModel.imageFailed kontrollerar och hämtar en ny)
                if img == nil && (status == 401 || status == 0) { model.imageFailed(s) }
            }
        }
    }
}

/// Bilden på ett kort: rätt proportioner, platshållare med titeln och ev. förlopp och märke
struct Artwork: View {
    let url: URL?
    let title: String
    var ratio: CGFloat = 2.0 / 3.0
    var placeholderHex: String? = nil
    var progress: Double = 0
    var watched = false
    var unwatchedCount: Int? = nil
    var symbol: String? = nil

    var body: some View {
        Color.clear
            .aspectRatio(ratio, contentMode: .fit)
            .overlay {
                ZStack {
                    RemoteImage(url: url, placeholder: placeholderColor(placeholderHex, title: title))
                    if url == nil {
                        VStack(spacing: 6) {
                            if let s = symbol { Image(systemName: s).font(.title2) }
                            Text(title).font(.caption.weight(.semibold)).multilineTextAlignment(.center).lineLimit(3)
                        }
                        .foregroundStyle(.white.opacity(0.85))
                        .padding(8)
                    }
                }
            }
            .overlay(alignment: .bottom) {
                if progress > 0.005 && !watched { ProgressLine(value: progress) }
            }
            .overlay(alignment: .topTrailing) { badge.padding(6) }
            .clipShape(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).stroke(DS.hairline, lineWidth: 0.5))
    }

    @ViewBuilder private var badge: some View {
        if watched {
            Image(systemName: "checkmark.circle.fill")
                .symbolRenderingMode(.palette)
                .foregroundStyle(.black, DS.accent)
                .font(.title3)
                .shadow(radius: 2)
        } else if let n = unwatchedCount, n > 0 {
            Text("\(n)").font(.caption2.bold()).monospacedDigit()
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(DS.accent, in: Capsule()).foregroundStyle(.black)
        }
    }
}
