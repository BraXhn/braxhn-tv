#if os(iOS)
import SwiftUI
import AVKit
import MediaPlayer

// Spelarens reglage på iPhone/iPad, som i Plex och Apple TV-appen: ett rent överlägg som tonar bort när filmen spelar,
// titeln överst, stor spela/paus med ±10 s, tidslinjen med förhandsbilder och kapitelmarkeringar, tiden kvar, och
// knapparna för ljud och undertexter, hastighet, sovtimer, kapitel, nästa avsnitt, fyll skärmen och information.
// Dubbeltryck till vänster/höger hoppar 10 s, svep upp/ned till vänster ändrar ljusstyrkan och till höger volymen, och
// nyp fyller skärmen. Reglerna står i PlayerCore.swift, uppspelningen i PlayerController (Player.swift). Apple TV
// använder AVPlayerViewController (PlayerVC i Player.swift).

/// Bilden: ett AVPlayerLayer utan systemets reglage. Bild-i-bild kopplas till lagret (PlayerController.attachSurface).
final class PlayerSurfaceView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
}

struct VideoSurface: UIViewRepresentable {
    let ctrl: PlayerController
    let fill: Bool

    func makeUIView(context: Context) -> PlayerSurfaceView {
        let v = PlayerSurfaceView()
        v.backgroundColor = .black
        v.playerLayer.player = ctrl.player
        v.playerLayer.videoGravity = fill ? .resizeAspectFill : .resizeAspect
        ctrl.attachSurface(v.playerLayer)
        return v
    }

    func updateUIView(_ v: PlayerSurfaceView, context: Context) {
        let g: AVLayerVideoGravity = fill ? .resizeAspectFill : .resizeAspect
        if v.playerLayer.videoGravity != g { v.playerLayer.videoGravity = g }
    }
}

/// AirPlay: systemets knapp (väljer Apple TV eller högtalare)
struct AirPlayButton: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = .white
        v.activeTintColor = UIColor(Color.accentColor)
        v.prioritizesVideoDevices = true
        v.backgroundColor = .clear
        return v
    }

    func updateUIView(_ v: AVRoutePickerView, context: Context) {}
}

/// Systemets volym för svepet till höger: reglaget i en MPVolumeView som inte syns (då visas inte heller systemets
/// volymruta ovanpå filmen)
@MainActor
final class SystemVolume {
    static let shared = SystemVolume()
    weak var slider: UISlider?
    var value: Double { Double(AVAudioSession.sharedInstance().outputVolume) }
    func set(_ v: Double) { slider?.value = Float(min(1, max(0, v))) }
}

struct VolumeHost: UIViewRepresentable {
    func makeUIView(context: Context) -> MPVolumeView {
        let v = MPVolumeView(frame: CGRect(x: 0, y: 0, width: 2, height: 2))
        v.alpha = 0.01
        v.isUserInteractionEnabled = false
        return v
    }

    func updateUIView(_ v: MPVolumeView, context: Context) {
        DispatchQueue.main.async {
            if SystemVolume.shared.slider == nil { SystemVolume.shared.slider = v.subviews.compactMap { $0 as? UISlider }.first }
        }
    }
}

/// Panelerna i reglagen
enum PlayerPanel: String, Identifiable {
    case tracks, chapters, info, search
    var id: String { rawValue }
}

struct PlayerControls: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var ctrl: PlayerController
    @ObservedObject var clock: PlayerClock
    let close: () -> Void
    @Binding var fill: Bool
    @Environment(\.horizontalSizeClass) private var sizeClass

    /// Väntan på att reglagen tonar bort
    @State private var hideTask: Task<Void, Never>?
    /// Tiden medan man drar i tidslinjen
    @State private var scrub: Double?
    @State private var panel: PlayerPanel?
    @State private var taps = PlayerCore.TapSeek()
    /// Dubbeltryckets besked: sekunderna (med tecken) och när det försvinner
    @State private var flash: Double?
    @State private var flashTask: Task<Void, Never>?
    /// Svepet som pågår: ljusstyrka (vänster) eller volym (höger), värdet när det började och nu
    @State private var swipe: (bright: Bool, start: Double, value: Double)?

    private var shown: Bool { ctrl.controlsVisible }
    private var loading: Bool { (ctrl.preparing || clock.waiting) && ctrl.error == nil }
    private var decimal: String { appLocale.decimalSeparator ?? "," }

    var body: some View {
        GeometryReader { geo in
            let portrait = geo.size.height > geo.size.width
            ZStack {
                gestures
                // Mörkare kanter uppe och nere så att texten syns mot ljus bild
                VStack(spacing: 0) {
                    LinearGradient(colors: [.black.opacity(0.75), .clear], startPoint: .top, endPoint: .bottom).frame(height: 150)
                    Spacer()
                    LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .top, endPoint: .bottom).frame(height: 220)
                }
                .ignoresSafeArea()
                .allowsHitTesting(false)
                .opacity(shown ? 1 : 0)
                // Reglagen
                VStack(spacing: 0) {
                    topBar
                    Spacer(minLength: 0)
                    centerButtons(portrait: portrait)
                    Spacer(minLength: 0)
                    bottomBlock(width: geo.size.width, portrait: portrait)
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 8)
                .opacity(shown ? 1 : 0)
                .allowsHitTesting(shown)
                .accessibilityHidden(!shown)
                // Hoppa över intro m.fl. syns även när reglagen är dolda
                skipArea
                    .padding(.trailing, 16)
                    .padding(.bottom, shown ? 128 : 20)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                // Medan filmen laddar finns alltid Stäng uppe till vänster, även när reglagen är dolda: en start som
                // dröjer ska gå att avbryta direkt, utan att först leta fram reglagen
                if loading && !shown {
                    VStack {
                        HStack {
                            PlayerIconButton(system: "xmark", label: L("Stäng")) { close() }
                            Spacer()
                        }
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 6)
                }
                flashView
                swipeView
                if ctrl.pipActive { pipNote }
                if let p = panel { panelView(p, size: geo.size, portrait: portrait) }
            }
            .animation(.easeInOut(duration: 0.25), value: shown)
            .animation(.easeInOut(duration: 0.25), value: panel)
        }
        .background(VolumeHost().frame(width: 2, height: 2).opacity(0.01).allowsHitTesting(false))
        .onAppear { bump() }
        .onChange(of: ctrl.paused) { _ in bump() }
        .onChange(of: ctrl.preparing) { _ in bump() }
        .onChange(of: panel) { _ in bump() }
        .onDisappear { hideTask?.cancel(); flashTask?.cancel() }
    }

    // MARK: Tryck, dubbeltryck, svep och nyp på bilden

    private var gestures: some View {
        GeometryReader { g in
            Color.clear
                .contentShape(Rectangle())
                .gesture(
                    SpatialTapGesture(count: 2)
                        .onEnded { v in doubleTap(x: v.location.x, width: g.size.width) }
                        .exclusively(before: TapGesture().onEnded { toggle() })
                )
                .simultaneousGesture(
                    DragGesture(minimumDistance: 24)
                        .onChanged { v in swiped(v, size: g.size) }
                        .onEnded { _ in endSwipe() }
                )
                .simultaneousGesture(
                    MagnificationGesture().onEnded { s in
                        let f = PlayerCore.fill(scale: Double(s), was: fill)
                        if f != fill { withAnimation(.easeInOut(duration: 0.25)) { fill = f } }
                    }
                )
        }
        .ignoresSafeArea()
        .accessibilityElement()
        .accessibilityLabel(L("Visa eller dölj reglagen"))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { toggle() }
    }

    private func toggle() {
        ctrl.noteActivity()
        withAnimation(.easeInOut(duration: 0.25)) { ctrl.controlsVisible.toggle() }
        bump()
    }

    /// Reglagen tonar bort efter en stund när filmen spelar (PlayerCore.autoHide); varje tryck börjar om väntan
    private func bump() {
        hideTask?.cancel()
        guard ctrl.controlsVisible,
              PlayerCore.autoHide(playing: !ctrl.paused && !ctrl.preparing, scrubbing: scrub != nil, panel: panel != nil,
                                  voiceOver: UIAccessibility.isVoiceOverRunning) else { return }
        hideTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(PlayerCore.hideAfter * 1_000_000_000))
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.4)) { ctrl.controlsVisible = false }
        }
    }

    /// Ett tryck på en knapp: gör det och börja om väntan
    private func act(_ f: () -> Void) {
        f()
        bump()
    }

    private func doubleTap(x: Double, width: Double) {
        let z = PlayerCore.zone(x: x, width: width)
        guard z != 0 else {
            // Mitten: fyll skärmen eller visa hela bilden
            withAnimation(.easeInOut(duration: 0.25)) { fill.toggle() }
            return
        }
        let shown = taps.tap(side: z, at: ProcessInfo.processInfo.systemUptime)
        ctrl.seekBy(PlayerCore.step * Double(z))
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        flash = shown
        flashTask?.cancel()
        flashTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(PlayerCore.TapSeek.window * 1_000_000_000))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.2)) { flash = nil }
        }
        bump()
    }

    private func swiped(_ v: DragGesture.Value, size: CGSize) {
        if swipe == nil {
            // Bara lodräta svep, och inte vid kanterna (där systemet har sina egna)
            let dx = v.translation.width, dy = v.translation.height
            guard abs(dy) > abs(dx) * 1.5, v.startLocation.y > size.height * 0.12, v.startLocation.y < size.height * 0.88 else { return }
            let bright = v.startLocation.x < size.width / 2
            let start = bright ? Double(currentScreen?.brightness ?? 0.5) : SystemVolume.shared.value
            swipe = (bright, start, start)
            ctrl.noteActivity()
        }
        guard let s = swipe else { return }
        let value = PlayerCore.adjust(s.start, dy: v.translation.height, height: size.height)
        swipe = (s.bright, s.start, value)
        if s.bright { currentScreen?.brightness = CGFloat(value) } else { SystemVolume.shared.set(value) }
    }

    private func endSwipe() {
        guard swipe != nil else { return }
        withAnimation(.easeOut(duration: 0.3)) { swipe = nil }
    }

    private var currentScreen: UIScreen? {
        (UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive } as? UIWindowScene)?.screen
    }

    // MARK: Överst: Stäng, titeln, tiden kvar idag, AirPlay och bild-i-bild

    private var topBar: some View {
        HStack(alignment: .center, spacing: 12) {
            PlayerIconButton(system: "xmark", label: L("Stäng")) { close() }
            VStack(alignment: .leading, spacing: 2) {
                Text(ctrl.headline)
                    .font(.headline).foregroundStyle(.white).lineLimit(1)
                if let s = ctrl.subline {
                    Text(s).font(.subheadline).foregroundStyle(.white.opacity(0.75)).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            // Skärmtiden kvar idag (kort text på en smal skärm, som webben på telefonen)
            if let l = ctrl.screenLeft, ctrl.stopNotice == nil {
                leftPill(ScreenLeftCore.texts(l, compact: sizeClass == .compact, tr: L).pill, low: l.warn)
            }
            AirPlayButton()
                .frame(width: 44, height: 44)
                .accessibilityLabel(L("AirPlay"))
            if ctrl.pipPossible || ctrl.pipActive {
                PlayerIconButton(system: ctrl.pipActive ? "pip.exit" : "pip.enter", label: L("Bild-i-bild")) { act { ctrl.togglePiP() } }
            }
        }
    }

    /// Tiden kvar idag i spelarens överkant (i varningens färg de sista fem minuterna)
    private func leftPill(_ text: String, low: Bool) -> some View {
        Text(text)
            .font(.caption.weight(.semibold)).lineLimit(1)
            .foregroundStyle(low ? PlayerContent.lowTime : .white)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(Color.black.opacity(0.5), in: Capsule())
    }

    // MARK: Mitten: −10 s, spela/paus, +10 s

    private func centerButtons(portrait: Bool) -> some View {
        let big: CGFloat = sizeClass == .regular ? 84 : 72
        return HStack(spacing: portrait ? 44 : 72) {
            Button { act { ctrl.seekBy(-PlayerCore.step) } } label: {
                Image(systemName: "gobackward.10").font(.system(size: big * 0.42, weight: .medium))
                    .frame(width: big * 0.8, height: big * 0.8).contentShape(Circle())
            }
            .accessibilityLabel(L("Tillbaka 10 sekunder"))
            ZStack {
                if loading {
                    ProgressView().progressViewStyle(.circular).tint(.white).scaleEffect(1.8)
                } else {
                    Button { act { ctrl.togglePlay() } } label: {
                        Image(systemName: ctrl.paused ? "play.fill" : "pause.fill")
                            .font(.system(size: big * 0.55, weight: .semibold))
                            .frame(width: big, height: big)
                            .contentShape(Circle())
                    }
                    .accessibilityLabel(ctrl.paused ? L("Spela") : L("Pausa"))
                }
            }
            .frame(width: big, height: big)
            Button { act { ctrl.seekBy(PlayerCore.step) } } label: {
                Image(systemName: "goforward.10").font(.system(size: big * 0.42, weight: .medium))
                    .frame(width: big * 0.8, height: big * 0.8).contentShape(Circle())
            }
            .accessibilityLabel(L("Framåt 10 sekunder"))
        }
        .foregroundStyle(.white)
        .shadow(color: .black.opacity(0.4), radius: 6)
        .buttonStyle(PlayerPressStyle())
    }

    // MARK: Nederst: tidslinjen, tiderna och knapparna

    private func bottomBlock(width: CGFloat, portrait: Bool) -> some View {
        let t = scrub ?? clock.pos
        return VStack(spacing: 4) {
            ScrubBar(ctrl: ctrl, clock: clock, scrub: $scrub, onActive: { bump() })
            HStack {
                Text(verbatim: PlayerCore.clock(t))
                Spacer()
                if let c = ctrl.chapterTitle(at: t), !portrait || sizeClass == .regular {
                    Text(c).lineLimit(1).foregroundStyle(.white.opacity(0.7))
                    Spacer()
                }
                Text(verbatim: PlayerCore.remaining(t, duration: clock.length))
            }
            .font(.caption.monospacedDigit().weight(.medium))
            .foregroundStyle(.white.opacity(0.9))
            .accessibilityHidden(true)
            HStack(spacing: portrait && sizeClass == .compact ? 6 : 14) {
                Spacer(minLength: 0)
                // Hastigheten
                Menu {
                    ForEach(PlayerCore.speeds, id: \.self) { r in
                        Button { act { ctrl.setSpeed(r) } } label: {
                            if r == ctrl.speed { Label(PlayerCore.speedText(r, decimal: decimal), systemImage: "checkmark") }
                            else { Text(verbatim: PlayerCore.speedText(r, decimal: decimal)) }
                        }
                    }
                } label: {
                    Text(verbatim: PlayerCore.speedText(ctrl.speed, decimal: decimal))
                        .font(.subheadline.weight(.semibold)).monospacedDigit()
                        .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityLabel(L("Uppspelningshastighet"))
                // Sovtimern (månen): 15–60 minuter, när avsnittet/filmen tar slut, eller av (SleepCore)
                Menu { SleepChoices(ctrl: ctrl) } label: {
                    HStack(spacing: 4) {
                        Image(systemName: SleepCore.on(ctrl.sleep) ? "moon.zzz.fill" : "moon.zzz").font(.title3)
                        if let s = ctrl.sleepShort { Text(s).font(.caption.weight(.semibold)).monospacedDigit().lineLimit(1) }
                    }
                    .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityLabel(ctrl.sleepTitle)
                PlayerIconButton(system: "captions.bubble", label: L("Ljud och undertexter"), plain: true) { act { panel = .tracks } }
                if !ctrl.chapters.isEmpty {
                    PlayerIconButton(system: "list.bullet", label: L("Kapitel"), plain: true) { act { panel = .chapters } }
                }
                if ctrl.hasNext {
                    PlayerIconButton(system: "forward.end.fill", label: L("Nästa avsnitt"), plain: true) { ctrl.playNext() }
                }
                PlayerIconButton(system: fill ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
                           label: fill ? L("Visa hela bilden") : L("Fyll skärmen"), plain: true) {
                    act { withAnimation(.easeInOut(duration: 0.25)) { fill.toggle() } }
                }
                PlayerIconButton(system: "info.circle", label: L("Information"), plain: true) { act { panel = .info } }
            }
            .foregroundStyle(.white)
        }
    }

    // MARK: Hoppa över intro m.fl.

    private var skipArea: some View {
        Group {
            if let s = ctrl.skipTitle, ctrl.nextIn == nil {
                HStack(spacing: 10) {
                    if let pt = ctrl.prerollTitle {
                        Text(pt).font(.caption).lineLimit(1).foregroundStyle(.white)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(.ultraThinMaterial, in: Capsule())
                        Button { ctrl.skipAllPreroll() } label: {
                            Text("Hoppa över alla").font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                .padding(.horizontal, 16).padding(.vertical, 11)
                                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))
                        }
                    }
                    // Kontots val: "Hoppar över intro… 3" med Avbryt (SkipCore)
                    if let n = ctrl.skipNotice {
                        HStack(spacing: 10) {
                            Text(n).font(.subheadline.weight(.semibold)).monospacedDigit().lineLimit(1)
                            Button("Avbryt") { ctrl.cancelSkip() }.font(.subheadline.weight(.semibold))
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14).padding(.vertical, 11)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))
                    }
                    Button { ctrl.skip() } label: {
                        Label(L(s), systemImage: "forward.end.fill")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 18).padding(.vertical, 11)
                            .background(Color.white, in: RoundedRectangle(cornerRadius: 10))
                            .shadow(color: .black.opacity(0.3), radius: 8, y: 2)
                    }
                    .buttonStyle(PlayerPressStyle())
                }
                .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.25), value: ctrl.skipTitle)
    }

    // MARK: Beskeden: dubbeltryck, svep och bild-i-bild

    @ViewBuilder private var flashView: some View {
        if let f = flash {
            HStack {
                if f > 0 { Spacer() }
                VStack(spacing: 6) {
                    Image(systemName: f < 0 ? "gobackward" : "goforward").font(.system(size: 30, weight: .semibold))
                    Text(verbatim: String(format: L("%d s"), Int(abs(f)))).font(.headline.monospacedDigit())
                }
                .foregroundStyle(.white)
                .frame(width: 120, height: 120)
                .background(Color.black.opacity(0.35), in: Circle())
                if f < 0 { Spacer() }
            }
            .padding(.horizontal, 48)
            .allowsHitTesting(false)
            .transition(.opacity)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private var swipeView: some View {
        if let s = swipe {
            HStack(spacing: 10) {
                Image(systemName: s.bright ? "sun.max.fill" : (s.value < 0.01 ? "speaker.slash.fill" : "speaker.wave.2.fill"))
                    .frame(width: 24)
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.25))
                        Capsule().fill(Color.white).frame(width: g.size.width * s.value)
                    }
                }
                .frame(width: 140, height: 6)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(.ultraThinMaterial, in: Capsule())
            .frame(maxHeight: .infinity, alignment: .top)
            .padding(.top, 24)
            .allowsHitTesting(false)
            .transition(.opacity)
            .accessibilityHidden(true)
        }
    }

    private var pipNote: some View {
        VStack(spacing: 10) {
            Image(systemName: "pip").font(.system(size: 40))
            Text("Spelas i bild-i-bild").font(.headline)
        }
        .foregroundStyle(.white.opacity(0.8))
        .allowsHitTesting(false)
    }

    // MARK: Panelerna (från höger i liggande läge, nerifrån i stående)

    private func panelView(_ p: PlayerPanel, size: CGSize, portrait: Bool) -> some View {
        ZStack(alignment: portrait ? .bottom : .trailing) {
            Color.black.opacity(0.4)
                .ignoresSafeArea()
                .onTapGesture { panel = nil }
                .accessibilityLabel(L("Stäng"))
                .accessibilityAddTraits(.isButton)
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text(panelTitle(p)).font(.headline).foregroundStyle(.white)
                    Spacer()
                    Button { panel = p == .search ? .tracks : nil } label: {
                        Image(systemName: p == .search ? "chevron.backward.circle.fill" : "xmark.circle.fill")
                            .font(.title2).symbolRenderingMode(.hierarchical).foregroundStyle(.white)
                    }
                    .accessibilityLabel(p == .search ? L("Tillbaka") : L("Stäng"))
                }
                .padding(.horizontal, 20).padding(.vertical, 14)
                Divider().overlay(Color.white.opacity(0.15))
                ScrollView {
                    Group {
                        switch p {
                        case .tracks: TracksPanel(ctrl: ctrl, wide: !portrait && size.width > 1000, search: { panel = .search })
                        case .chapters: ChaptersPanel(ctrl: ctrl, clock: clock) { panel = nil }
                        case .info: InfoPanel(ctrl: ctrl)
                        case .search: SubSearchPanel(ctrl: ctrl) { panel = nil }
                        }
                    }
                    .padding(20)
                }
            }
            .frame(width: portrait ? nil : min(max(size.width * 0.46, 340), 520))
            .frame(maxWidth: portrait ? .infinity : nil, maxHeight: portrait ? size.height * 0.66 : .infinity)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(portrait ? 0 : 10)
            .transition(.move(edge: portrait ? .bottom : .trailing))
        }
    }

    private func panelTitle(_ p: PlayerPanel) -> String {
        switch p {
        case .tracks: return L("Ljud och undertexter")
        case .chapters: return L("Kapitel")
        case .info: return L("Information")
        case .search: return L("Sök undertext")
        }
    }
}

/// Knappen i reglagen: en ikon i en rund, halvgenomskinlig platta (plain = bara ikonen, i knappraden nederst)
struct PlayerIconButton: View {
    let system: String
    let label: String
    var plain = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: system)
                .font(.system(size: plain ? 19 : 17, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .background(plain ? AnyShapeStyle(Color.clear) : AnyShapeStyle(Material.ultraThinMaterial), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(PlayerPressStyle())
        .accessibilityLabel(label)
    }
}

/// Knappen krymper lite när man trycker
struct PlayerPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.9 : 1)
            .opacity(configuration.isPressed ? 0.8 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

// MARK: - Tidslinjen

/// Tidslinjen: spelat, buffrat, kapitelmarkeringar och en knopp som växer när man drar. Medan man drar visas
/// förhandsbilden (TrickCore), tiden och kapitlet ovanför fingret; filmen spolas när man släpper.
struct ScrubBar: View {
    @ObservedObject var ctrl: PlayerController
    @ObservedObject var clock: PlayerClock
    @Binding var scrub: Double?
    let onActive: () -> Void
    @State private var lastChapter: Int?

    var body: some View {
        GeometryReader { g in
            let w = max(1, g.size.width)
            let len = clock.length
            let cur = scrub ?? clock.pos
            let f = PlayerCore.fraction(cur, duration: len)
            let h: CGFloat = scrub != nil ? 8 : 4
            let knob: CGFloat = scrub != nil ? 22 : 14
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.25)).frame(height: h)
                Capsule().fill(Color.white.opacity(0.45)).frame(width: w * PlayerCore.fraction(clock.buffered, duration: len), height: h)
                Capsule().fill(Color.accentColor).frame(width: w * f, height: h)
                ForEach(PlayerCore.marks(ctrl.chapters.map(\.start), duration: len), id: \.self) { m in
                    Rectangle().fill(Color.black.opacity(0.75)).frame(width: 2, height: h).offset(x: w * m - 1)
                }
                Circle().fill(Color.white).frame(width: knob, height: knob)
                    .shadow(color: .black.opacity(0.35), radius: 3)
                    .offset(x: w * f - knob / 2)
            }
            .frame(width: w, height: 44)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        guard len > 0 else { return }
                        let t = PlayerCore.time(atFraction: v.location.x / w, duration: len)
                        if scrub == nil { ctrl.noteActivity() }
                        withAnimation(.easeOut(duration: 0.12)) { scrub = t }
                        ctrl.scrubPreview(t)
                        let c = PlayerCore.chapter(ctrl.chapters.map(\.start), at: t)
                        if c != lastChapter, lastChapter != nil { UISelectionFeedbackGenerator().selectionChanged() }
                        lastChapter = c
                        onActive()
                    }
                    .onEnded { v in
                        guard len > 0 else { return }
                        let t = PlayerCore.time(atFraction: v.location.x / w, duration: len)
                        ctrl.seek(to: t)
                        withAnimation(.easeOut(duration: 0.15)) { scrub = nil }
                        ctrl.scrubPreview(nil)
                        lastChapter = nil
                        onActive()
                    }
            )
            .overlay(alignment: .topLeading) {
                if let s = scrub { bubble(s, x: w * f, width: w) }
            }
        }
        .frame(height: 44)
        .animation(.easeOut(duration: 0.15), value: scrub != nil)
        .accessibilityElement()
        .accessibilityLabel(L("Tidslinje"))
        .accessibilityValue("\(PlayerCore.clock(clock.pos)) / \(PlayerCore.clock(clock.length))")
        .accessibilityAdjustableAction { dir in
            switch dir {
            case .increment: ctrl.seekBy(PlayerCore.step)
            case .decrement: ctrl.seekBy(-PlayerCore.step)
            @unknown default: break
            }
        }
    }

    /// Förhandsbilden, tiden och kapitlet ovanför fingret (inom tidslinjens bredd)
    private func bubble(_ t: Double, x: CGFloat, width: CGFloat) -> some View {
        let bw: CGFloat = UIDevice.current.userInterfaceIdiom == .pad ? 240 : 168
        let img = ctrl.scrubImage
        let ih: CGFloat = img.map { bw * $0.size.height / max(1, $0.size.width) } ?? 0
        let total = ih + 44
        let left = min(max(0, x - bw / 2), max(0, width - bw))
        return VStack(spacing: 4) {
            if let img {
                Image(uiImage: img).resizable().aspectRatio(contentMode: .fill)
                    .frame(width: bw, height: ih).clipped()
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Color.white.opacity(0.9), lineWidth: 1.5))
            }
            VStack(spacing: 0) {
                Text(verbatim: PlayerCore.clock(t)).font(.subheadline.monospacedDigit().weight(.semibold))
                if let c = ctrl.chapterTitle(at: t) { Text(c).font(.caption2).lineLimit(1).foregroundStyle(.white.opacity(0.8)) }
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(Color.black.opacity(0.6), in: Capsule())
            .frame(maxWidth: bw)
        }
        .frame(width: bw, height: total, alignment: .bottom)
        .offset(x: left, y: -total)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

// MARK: - Panelerna

/// En rad med bock i panelerna
private struct PlayerChoiceRow: View {
    let title: String
    var note: String? = nil
    var warn = false
    let on: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Color.accentColor)
                    .opacity(on ? 1 : 0).frame(width: 18)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title).foregroundStyle(.white).multilineTextAlignment(.leading)
                    if let n = note { Text(verbatim: n).font(.caption).foregroundStyle(warn ? PlayerContent.lowTime : .white.opacity(0.6)) }
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct PlayerPanelHeader: View {
    let text: String
    var body: some View {
        Text(verbatim: text).font(.footnote.weight(.semibold)).textCase(.uppercase).foregroundStyle(.white.opacity(0.55))
            .padding(.bottom, 2)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Ljud och undertexter, med Sök undertext…, tidsjusteringen och ljudlägena
struct TracksPanel: View {
    @ObservedObject var ctrl: PlayerController
    let wide: Bool
    let search: () -> Void

    var body: some View {
        if wide {
            HStack(alignment: .top, spacing: 28) {
                audio.frame(maxWidth: .infinity, alignment: .topLeading)
                subs.frame(maxWidth: .infinity, alignment: .topLeading)
            }
        } else {
            VStack(alignment: .leading, spacing: 22) { audio; subs }
        }
    }

    private var audio: some View {
        VStack(alignment: .leading, spacing: 0) {
            PlayerPanelHeader(text: L("Ljud"))
            if ctrl.audioTracks.isEmpty {
                PlayerChoiceRow(title: L("Filmens ljud"), on: true) {}
            }
            ForEach(ctrl.audioTracks) { a in
                PlayerChoiceRow(title: trackName(a), on: a.index == ctrl.selectedAudio) { ctrl.selectAudio(a.index) }
            }
            if ctrl.canComfort {
                PlayerPanelHeader(text: L("Ljudläge")).padding(.top, 16)
                PlayerChoiceRow(title: L("Nattläge"), note: L("Jämnare ljudnivå"), on: ctrl.night) { ctrl.toggleNight() }
                PlayerChoiceRow(title: L("Tydligare dialog"), on: ctrl.dialog) { ctrl.toggleDialog() }
            }
        }
    }

    private var subs: some View {
        VStack(alignment: .leading, spacing: 0) {
            PlayerPanelHeader(text: L("Undertexter"))
            PlayerChoiceRow(title: L("Inga"), on: ctrl.selectedSubtitle == "none") { ctrl.selectSubtitle("none") }
            ForEach(ctrl.subtitleTracks) { s in
                let f = ctrl.subFetched(s.id)
                let unsure = PlayerCore.maybeUnsynced(exact: f?.exact, sync: f?.sync)
                let syncing = PlayerCore.syncing(exact: f?.exact, sync: f?.sync)
                PlayerChoiceRow(title: s.label,
                          note: unsure ? L("Kanske inte synkad") : syncing ? L("Synkas mot ljudet …") : (s.forced == true ? L("Tvingad") : nil),
                          warn: unsure,
                          on: s.id == ctrl.selectedSubtitle) { ctrl.selectSubtitle(s.id) }
            }
            if ctrl.subSearchId != nil {
                Button(action: search) {
                    Label(L("Sök undertext…"), systemImage: "magnifyingglass")
                        .font(.body.weight(.semibold)).foregroundStyle(Color.accentColor)
                        .padding(.vertical, 10)
                }
                .buttonStyle(.plain)
            }
            if ctrl.selectedSubtitle != "none" {
                PlayerPanelHeader(text: L("Undertextens tid")).padding(.top, 16)
                HStack(spacing: 12) {
                    Button { ctrl.nudgeSubtitles(-0.5) } label: { Image(systemName: "minus").frame(width: 44, height: 36) }
                        .accessibilityLabel(L("Tidigare"))
                    Text(verbatim: offsetText).font(.body.monospacedDigit()).foregroundStyle(.white).frame(minWidth: 70)
                    Button { ctrl.nudgeSubtitles(0.5) } label: { Image(systemName: "plus").frame(width: 44, height: 36) }
                        .accessibilityLabel(L("Senare"))
                    if ctrl.subtitleOffset != 0 {
                        Button(L("Återställ")) { ctrl.nudgeSubtitles(-ctrl.subtitleOffset) }.font(.subheadline)
                    }
                }
                .buttonStyle(.bordered)
                .tint(.white)
                if ctrl.canSync { sync }
                PlayerPanelHeader(text: L("Textstorlek")).padding(.top, 16)
                ForEach(PlayerCore.subSizes, id: \.self) { z in
                    PlayerChoiceRow(title: L(PlayerCore.subSizeName(z)), on: z == ctrl.subScale) { ctrl.setSubScale(z) }
                }
            }
        }
    }

    /// Synka mot ljudet (undertextfiler, SubSyncCore): resultatet eller förloppet, Synka automatiskt, Ångra och Spara.
    /// Barnprofiler ser bara raden (servern låter dem inte ändra synken).
    private var sync: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let line = ctrl.syncLine {
                Text(verbatim: line).font(.caption).foregroundStyle(.white.opacity(0.7))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.updatesFrequently)
            }
            if ctrl.syncEditable {
                HStack(spacing: 10) {
                    Button(L("Synka automatiskt")) { ctrl.syncNow() }
                    if ctrl.syncUndo != nil { Button(L("Ångra")) { ctrl.syncRevert() } }
                }
                if let save = ctrl.syncSaveTitle {
                    Button(save) { ctrl.syncSave() }
                    Text("Sparar justeringen för den här undertexten – gäller alla som tittar.")
                        .font(.caption).foregroundStyle(.white.opacity(0.6))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .font(.subheadline)
        .buttonStyle(.bordered)
        .tint(.white)
        .disabled(ctrl.syncBusy)
        .padding(.top, 10)
    }

    private var offsetText: String {
        let o = ctrl.subtitleOffset
        let s = String(format: "%+.1f s", o).replacingOccurrences(of: ".", with: appLocale.decimalSeparator ?? ",")
        return o == 0 ? "0 s" : s
    }
}

/// Kapitlen: tryck för att gå dit
struct ChaptersPanel: View {
    @ObservedObject var ctrl: PlayerController
    @ObservedObject var clock: PlayerClock
    let done: () -> Void

    var body: some View {
        let cur = PlayerCore.chapter(ctrl.chapters.map(\.start), at: clock.pos)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(ctrl.chapters.enumerated()), id: \.offset) { i, c in
                Button { ctrl.seekChapter(i); done() } label: {
                    HStack(spacing: 12) {
                        Text(verbatim: "\(i + 1)").font(.subheadline.monospacedDigit()).foregroundStyle(.white.opacity(0.5)).frame(width: 26, alignment: .trailing)
                        Text(verbatim: c.title).foregroundStyle(.white).lineLimit(2)
                        Spacer(minLength: 8)
                        Text(verbatim: PlayerCore.clock(c.start)).font(.subheadline.monospacedDigit()).foregroundStyle(.white.opacity(0.6))
                    }
                    .padding(.vertical, 11).padding(.horizontal, 8)
                    .background(i == cur ? Color.white.opacity(0.12) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// Information om uppspelningen (med vanliga ord) och kvaliteten
struct InfoPanel: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var ctrl: PlayerController
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Etiketternas spalt växer med textstorleken, så att "Bithastighet" inte bryts mitt i ordet
    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 110

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            let rows = ctrl.infoRows
            if !rows.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                        // Mycket stor text: etiketten ovanför värdet i stället för i en egen spalt
                        if typeSize >= .xxLarge {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: r.0).foregroundStyle(.white.opacity(0.6))
                                Text(verbatim: r.1).foregroundStyle(.white)
                            }
                            .font(.subheadline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(verbatim: r.0).foregroundStyle(.white.opacity(0.6)).lineLimit(1).minimumScaleFactor(0.8)
                                    .frame(width: labelWidth, alignment: .leading)
                                Text(verbatim: r.1).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .font(.subheadline)
                        }
                    }
                }
            }
            if ctrl.subSearchId != nil {
                VStack(alignment: .leading, spacing: 0) {
                    PlayerPanelHeader(text: L("Kvalitet"))
                    ForEach(PlayerCore.qualities, id: \.self) { q in
                        PlayerChoiceRow(title: qualityName(q), on: ctrl.qualityNow == q) { ctrl.setQuality(q) }
                    }
                    Text("Gäller bara den här uppspelningen. Lägre kvalitet hackar mindre på en långsam uppkoppling.")
                        .font(.caption).foregroundStyle(.white.opacity(0.6)).padding(.top, 6)
                }
            }
        }
    }

    private func qualityName(_ q: String) -> String {
        switch q {
        case "auto": return L("Automatisk")
        case "orig": return L("Original")
        default: return q + "p"
        }
    }
}

/// Sök undertext… på OpenSubtitles (via servern): träffarna, och Hämta lägger till och slår på undertexten
struct SubSearchPanel: View {
    @ObservedObject var ctrl: PlayerController
    let done: () -> Void
    @State private var hits: [SubHit]?
    @State private var error: String?
    @State private var busy: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let e = error {
                Text(verbatim: e).font(.subheadline).foregroundStyle(PlayerContent.lowTime)
            }
            if let h = hits {
                if h.isEmpty {
                    Text("Inga träffar.").foregroundStyle(.white.opacity(0.7))
                } else {
                    Text("✓ = passar din fil exakt").font(.caption).foregroundStyle(.white.opacity(0.6))
                }
                ForEach(h.prefix(40)) { x in
                    Button { Task { await get(x) } } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Text(verbatim: (x.hashMatch == true ? "✓ " : "") + (x.lang ?? "").uppercased())
                                .font(.subheadline.weight(.bold)).foregroundStyle(x.hashMatch == true ? Color.accentColor : .white)
                                .frame(width: 52, alignment: .leading)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: x.name ?? "").font(.subheadline).foregroundStyle(.white).lineLimit(2)
                                Text(verbatim: details(x)).font(.caption).foregroundStyle(.white.opacity(0.6))
                            }
                            Spacer(minLength: 4)
                            if busy == x.fileId { ProgressView().tint(.white) }
                            else { Image(systemName: "arrow.down.circle").foregroundStyle(Color.accentColor) }
                        }
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(busy != nil)
                }
            } else if error == nil {
                HStack(spacing: 10) {
                    ProgressView().tint(.white)
                    Text("Söker på OpenSubtitles…").foregroundStyle(.white.opacity(0.8))
                }
            }
        }
        .task {
            do { hits = try await ctrl.searchSubtitles() } catch { self.error = error.localizedDescription }
        }
    }

    private func details(_ x: SubHit) -> String {
        var p: [String] = []
        if let d = x.downloads { p.append(String(format: L("%d nedladdningar"), d)) }
        if x.hi == true { p.append(L("För hörselskadade")) }
        return p.joined(separator: " · ")
    }

    private func get(_ x: SubHit) async {
        busy = x.fileId
        error = nil
        do {
            try await ctrl.downloadSubtitle(x)
            busy = nil
            done()
        } catch {
            busy = nil
            self.error = error.localizedDescription
        }
    }
}
#endif
