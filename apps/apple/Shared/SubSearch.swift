import SwiftUI
import AVKit

// Sök undertext… som i Plex, delad mellan iPhone/iPad och Apple TV (logiken i SubSearchCore.swift):
// - SubSearchView: språkval överst (profilens och appens språk förvalda, snabbval, Fler språk och Alla språk), fältet
//   "Sök med annan titel" (förifyllt med titeln, för avsnitt seriens), träffarna (✓ exakt först, sedan nedladdningar) med
//   källa, För hörselskadade, Tvingad och bildfrekvens, och vid inga träffar eller fel: sök på fler språk eller med en
//   annan titel. Fel på vanlig svenska (ingen källa påslagen, tjänsterna svarar inte, dagens gräns).
// - Spelaren: panelen Ljud och undertexter på iPhone/iPad (PlayerControls.swift) och undertextmenyn på Apple TV
//   (PlayerVC i Player.swift → SubSearchCover). Den hämtade undertexten slås på direkt utan omstart.
// - Titelsidan (DetailView.swift): TrackSheet har Sök undertext…, och den hämtade undertexten förväljs vid start.
//   För en serie: Spela-knappens avsnitt och varje avsnitt (håll inne) i EpisodeTrackSheet.

/// Vad som söks: filens id (versionen som spelas) och titeln som fritexten förifylls med
struct SubSearchTarget: Hashable {
    let id: Int
    let title: String
}

/// Ljud och undertext som valts för ett avsnitt på seriesidan (används när avsnittet spelas)
struct EpisodePick: Equatable {
    var audio: Int?
    var subtitle: SubtitleTrack?
}

/// Seriesidans val per avsnitt och arket som är öppet (avsnittets id)
struct EpisodeChoices {
    var picks: [Int: EpisodePick] = [:]
    var sheet: EpisodeSheetId?
}
struct EpisodeSheetId: Identifiable, Hashable { let id: Int }

/// Anropen (POST /subdownload och /subfetch för undertextens id hos äldre servrar)
enum SubSearchCalls {
    private struct KeysReply: Decodable { let subtitles: [PlaybackSubtitle]? }

    @MainActor static func download(_ model: AppModel, id: Int, _ h: SubHit) async throws -> SubDownloadReply {
        let data = try await model.post("/api/items/\(id)/subdownload", h.downloadBody)
        return (try? JSONDecoder().decode(SubDownloadReply.self, from: data)) ?? SubDownloadReply(file: nil, remaining: nil, syncing: nil, id: nil)
    }

    /// key ("downloaded:<fil>") → undertextens id, för servrar som inte skickar id i svaret
    @MainActor static func keys(_ model: AppModel, id: Int) async -> [String: String] {
        guard let r: KeysReply = try? await model.get("/api/items/\(id)/subfetch") else { return [:] }
        var out: [String: String] = [:]
        for s in r.subtitles ?? [] { if let k = s.key { out[k] = s.id } }
        return out
    }

    /// Beskedet efter en nedladdning
    static func note(_ r: SubDownloadReply) -> String {
        var t = r.syncing == true ? L("Undertexten är tillagd – den synkas mot ljudet") : L("Undertexten är tillagd")
        if let n = r.remaining { t += " · " + String(format: L("%d nedladdningar kvar idag"), n) }
        return t
    }

    /// Profilens undertextspråk (Mitt konto → Uppspelning), om servern svarar
    private struct Prefs: Decodable { let subLangs: [String]? }
    @MainActor static func profileLangs(_ model: AppModel) async -> [String] {
        let p: Prefs? = try? await model.get("/api/me/playback-prefs")
        return (p?.subLangs ?? []) + (model.subtitleLang.isEmpty ? [] : [model.subtitleLang])
    }
}

/// Sökningen: språk, fritext och träffarna. download hämtar träffen (och slår på den); done stänger.
struct SubSearchView: View {
    @EnvironmentObject var model: AppModel
    let target: SubSearchTarget
    let download: (SubHit) async throws -> Void
    let done: () -> Void

    @State private var langs: [String] = []
    @State private var all = false
    @State private var showMore = false
    @State private var text = ""
    @State private var hits: [SubHit]?
    @State private var problem: SubSearchProblem?
    @State private var searching = false
    @State private var busy: String?
    @State private var gen = 0
    @State private var started = false
    @FocusState private var fieldFocus: Bool

    private var admin: Bool { model.user?.is_admin == 1 }
    private var decimal: String { appLocale.decimalSeparator ?? "," }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            languages
            freeText
            results
        }
        .task {
            guard !started else { return }
            started = true
            text = target.title
            let profile = await SubSearchCalls.profileLangs(model)
            langs = SubSearchCore.defaultLangs(profile: profile, app: Bundle.main.preferredLocalizations.first)
            await run()
        }
    }

    // MARK: Språk

    private var languages: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(String(format: L("Språk (högst %d)"), SubSearchCore.maxLangs)).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: chipWidth), spacing: 10)], alignment: .leading, spacing: 10) {
                ForEach(SubSearchCore.choices(selected: langs, showMore: showMore), id: \.self) { l in
                    let on = !all && langs.contains(l)
                    Button { pick(l) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? DS.accent : Color.secondary)
                            Text(verbatim: langName(l)).lineLimit(1).minimumScaleFactor(0.8)
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, rowPad).padding(.horizontal, 10)
                        .background(DS.surface, in: RoundedRectangle(cornerRadius: 10))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(all || (!on && langs.count >= SubSearchCore.maxLangs))
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            HStack(spacing: 14) {
                Button(showMore ? L("Färre språk") : L("Fler språk")) { showMore.toggle() }
                Button { all.toggle(); restart() } label: {
                    Label(L("Alla språk"), systemImage: all ? "checkmark.circle.fill" : "circle")
                }
                .accessibilityAddTraits(all ? .isSelected : [])
            }
            .font(.subheadline)
            .buttonStyle(.bordered)
        }
    }

    // MARK: Fritext

    private var freeText: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Sök med annan titel").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            HStack(spacing: 10) {
                TextField(L("Sök med annan titel"), text: $text)
                    .focused($fieldFocus)
                    .submitLabel(.search)
                    .onSubmit { restart() }
                    #if os(iOS)
                    .textFieldStyle(.roundedBorder)
                    .autocorrectionDisabled()
                    #endif
                Button(L("Sök")) { restart() }.buttonStyle(.borderedProminent)
            }
        }
    }

    // MARK: Träffarna

    @ViewBuilder private var results: some View {
        if searching {
            HStack(spacing: 10) {
                ProgressView()
                Text("Söker undertexter…").foregroundStyle(.secondary)
            }
        } else if let p = problem {
            VStack(alignment: .leading, spacing: 12) {
                Text(verbatim: SubSearchCore.text(p, admin: admin, tr: L)).font(.subheadline).foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
                if SubSearchCore.canRetry(p) { retry }
            }
        } else if let h = hits {
            if h.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Inga träffar.").foregroundStyle(.secondary)
                    retry
                }
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text("✓ = passar din fil exakt").font(.caption).foregroundStyle(.secondary)
                    ForEach(h) { x in row(x) }
                }
            }
        }
    }

    /// Inga träffar eller fel: fler språk (snabbvalen, sedan alla) och en annan titel
    private var retry: some View {
        HStack(spacing: 12) {
            if !all {
                Button(L("Sök på fler språk")) {
                    if let w = SubSearchCore.widen(langs) { langs = w } else { all = true }
                    restart()
                }
            }
            Button(L("Sök med annan titel")) { fieldFocus = true }
        }
        .font(.subheadline)
        .buttonStyle(.bordered)
    }

    private func row(_ x: SubHit) -> some View {
        Button { Task { await get(x) } } label: {
            HStack(alignment: .top, spacing: 12) {
                Text(verbatim: (x.hashMatch == true ? "✓ " : "") + (x.lang ?? "").uppercased())
                    .font(.subheadline.weight(.bold)).foregroundStyle(x.hashMatch == true ? DS.accent : Color.primary)
                    .frame(width: langWidth, alignment: .leading)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: x.name ?? langName(x.lang ?? "")).font(.subheadline).foregroundStyle(.primary).lineLimit(2)
                    Text(verbatim: SubSearchCore.details(x, decimal: decimal, tr: L)).font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                if busy == x.id { ProgressView() }
                else { Image(systemName: "arrow.down.circle").foregroundStyle(DS.accent) }
            }
            .padding(.vertical, rowPad).padding(.horizontal, 8)
            .contentShape(Rectangle())
        }
        #if os(iOS)
        .buttonStyle(.plain)
        #endif
        .disabled(busy != nil)
        .accessibilityLabel(Text(verbatim: "\(x.hashMatch == true ? L("Passar filen exakt") + ", " : "")\(langName(x.lang ?? "")), \(x.name ?? ""), \(SubSearchCore.details(x, decimal: decimal, tr: L))"))
        .accessibilityHint(Text(L("Hämtar undertexten och slår på den")))
    }

    // MARK: Mått

    private var chipWidth: CGFloat {
        #if os(tvOS)
        return 260
        #else
        return 118
        #endif
    }
    private var langWidth: CGFloat {
        #if os(tvOS)
        return 110
        #else
        return 52
        #endif
    }
    private var rowPad: CGFloat {
        #if os(tvOS)
        return 14
        #else
        return 8
        #endif
    }

    private func langName(_ code: String) -> String {
        appLocale.localizedString(forIdentifier: code) ?? appLocale.localizedString(forLanguageCode: code) ?? code.uppercased()
    }

    // MARK: Sökningen

    @MainActor private func pick(_ l: String) {
        langs = SubSearchCore.toggle(langs, l)
        restart(delay: 0.8)
    }

    /// Ny sökning (en ändring av språken väntar en stund, så att flera tryck blir en sökning)
    @MainActor private func restart(delay: Double = 0) {
        Task {
            if delay > 0 {
                gen += 1
                let g = gen
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                guard g == gen else { return }
            }
            await run()
        }
    }

    @MainActor private func run() async {
        gen += 1
        let g = gen
        searching = true
        problem = nil
        let q = SubSearchCore.query(langs: langs, all: all, text: text, prefilled: target.title)
        do {
            let r: SubHitList = try await model.get("/api/items/\(target.id)/subsearch", q)
            guard g == gen else { return }
            hits = SubSearchCore.sorted(r.hits, langs: all ? [] : langs)
        } catch {
            guard g == gen, !isCancellation(error) else { return }
            hits = nil
            problem = Self.problem(error)
        }
        searching = false
    }

    static func problem(_ error: Error) -> SubSearchProblem {
        if let e = error as? APIError { return SubSearchCore.problem(status: e.status, code: e.code, message: e.message) }
        return .other(error.localizedDescription)
    }

    @MainActor private func get(_ x: SubHit) async {
        busy = x.id
        problem = nil
        do {
            try await download(x)
            busy = nil
            done()
        } catch {
            busy = nil
            if !isCancellation(error) { problem = Self.problem(error) }
        }
    }
}

// MARK: - Apple TV: Sök undertext… i spelaren

#if os(tvOS)
/// Undertextmenyn i spelarens menyrad (PlayerVC) får Sök undertext…, som öppnar sökningen över filmen. Filmen pausas
/// medan man söker och fortsätter när sökningen stängs.
struct SubSearchCover: ViewModifier {
    static let openNote = Notification.Name("braxhn.subsearch.open")
    @EnvironmentObject var model: AppModel
    @ObservedObject var ctrl: PlayerController
    @State private var shown = false
    @State private var resume = false

    /// Raden i undertextmenyn (tom när titeln inte spelas från servern)
    @MainActor static func menu(_ ctrl: PlayerController) -> [UIMenuElement] {
        guard ctrl.subSearchId != nil else { return [] }
        let a = UIAction(title: L("Sök undertext…"), image: UIImage(systemName: "magnifyingglass")) { [weak ctrl] _ in
            NotificationCenter.default.post(name: SubSearchCover.openNote, object: ctrl)
        }
        return [UIMenu(title: "", options: .displayInline, children: [a])]
    }

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: Self.openNote)) { n in
                guard (n.object as AnyObject?) === ctrl, !shown else { return }
                resume = ctrl.player.rate > 0
                ctrl.player.pause()
                shown = true
            }
            .fullScreenCover(isPresented: $shown, onDismiss: { if resume { ctrl.player.play() } }) {
                if let id = ctrl.subSearchId {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 24) {
                            Text("Sök undertext").font(.title2.weight(.semibold))
                            SubSearchView(target: SubSearchTarget(id: id, title: ctrl.subSearchTitle),
                                          download: { try await ctrl.downloadSubtitle($0) }, done: { shown = false })
                        }
                        .padding(.horizontal, 90).padding(.vertical, 60)
                        .frame(maxWidth: 1400, alignment: .leading)
                    }
                    .environmentObject(model)
                }
            }
    }
}
#endif

// MARK: - Seriesidan: ljud och undertext för ett avsnitt

/// Ljud och undertext för ett avsnitt (Spela-knappens avsnitt eller det man håller inne på): avsnittets spår hämtas,
/// och Sök undertext… söker för just det avsnittet. Valet används när avsnittet spelas från seriesidan.
struct EpisodeTrackSheet: View {
    @EnvironmentObject var model: AppModel
    let episodeId: Int
    let initial: EpisodePick?
    let onPick: (EpisodePick) -> Void
    @State private var item: MediaItem?
    @State private var versions: VersionsReply?
    @State private var error: String?
    @State private var audio = -1
    @State private var preset: Int?
    @State private var subtitle = ""

    var body: some View {
        Group {
            if let it = item {
                TrackSheet(audioTracks: it.audio ?? [], subtitles: it.subtitles ?? [], audio: $audio, subtitle: $subtitle,
                           search: SubSearchTarget(id: versions?.version ?? it.id,
                                                   title: SubSearchCore.prefill(title: it.title, showTitle: it.showTitle, episode: it.isEpisode)),
                           heading: it.isEpisode ? "\(it.sxe) · \(it.title)" : it.title,
                           onGot: { r in await got(r) })
            } else if let e = error {
                ErrorState(message: e) { Task { await load() } }
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 200)
            }
        }
        .task { if item == nil { await load() } }
        .onChange(of: audio) { _ in report() }
        .onChange(of: subtitle) { _ in report() }
    }

    @MainActor private func load() async {
        do {
            let it: MediaItem = try await model.get("/api/items/\(episodeId)")
            versions = try? await model.get("/api/items/\(episodeId)")
            preset = StartCore.titleAudio(defaultAudio: it.defaultAudio, tracks: it.audio, index: { $0.index }, isDefault: { $0.default == true })
            if audio < 0 { audio = initial?.audio ?? preset ?? -1 }
            if subtitle.isEmpty { subtitle = initial?.subtitle?.id ?? "" }
            item = it
            error = nil
        } catch { if !isCancellation(error) { self.error = error.localizedDescription } }
    }

    @MainActor private func got(_ r: SubDownloadReply) async {
        await load()
        let ids = (item?.subtitles ?? []).map(\.id)
        var keys: [String: String] = [:]
        if r.id == nil, let it = item { keys = await SubSearchCalls.keys(model, id: versions?.version ?? it.id) }
        if let id = SubSearchCore.preselect(reply: r, ids: ids, keys: keys) { subtitle = id }
    }

    private func report() {
        guard let it = item else { return }
        onPick(EpisodePick(audio: StartCore.playAudio(chosen: audio >= 0 ? audio : nil, preset: preset),
                           subtitle: it.subtitles?.first { $0.id == subtitle }))
    }
}
