import SwiftUI
import UIKit

// Bildundertexter från Blu-ray (PGS) som appen ritar själv ovanpå bilden, i stället för att servern bränner in dem
// (då måste en 4K HDR-film kodas om och tonmappas, och starten tar lång tid). Servern tolkar spåret till bilder med
// tider (server/pgs.js); spelaren (Player.swift, PlayerController) väljer spåret och talar om tiden, BitmapSubPlayer
// hämtar tidslistan och bilderna och BitmapSubOverlay ritar dem på rätt plats i bilden. Reglerna (tolkning,
// tidsuppslag, placering) står i BitmapSubCore.swift.

/// En bild i visningen som syns just nu
struct BitmapSubShown: Identifiable {
    let piece: BitmapSubCore.Piece
    let image: UIImage
    var id: Int { piece.n }
}

@MainActor
final class BitmapSubPlayer: ObservableObject {
    /// Bilderna som syns just nu (tom = ingen undertext just nu)
    @Published private(set) var shown: [BitmapSubShown] = []
    /// Undertextens yta (bildpunkterna som bildernas läge räknas i) och bildens storlek i strömmen
    @Published private(set) var area = (w: 0.0, h: 0.0)
    @Published private(set) var video = CGSize.zero

    private var track: BitmapSubCore.Track?
    private var index: BitmapSubCore.Index?
    private weak var model: AppModel?
    private var onError: ((String) -> Void)?
    private var poll: Task<Void, Never>?
    /// Visningen som syns (index i tidslistan) och den senaste tiden från spelaren
    private var cue: Int?
    private var lastT: Double = 0
    /// Hämtade bilder (de senaste 40) och de som hämtas just nu
    private var images: [Int: UIImage] = [:]
    private var order: [Int] = []
    private var loading: Set<Int> = []

    /// Börjar rita spåret t från position pos (s). Samma spår igen: fortsätter som förut.
    func start(_ t: BitmapSubCore.Track, model: AppModel, at pos: Double, onError: @escaping (String) -> Void) {
        self.onError = onError
        if track == t { return }
        stop()
        track = t
        self.model = model
        lastT = pos
        refresh()
    }

    func stop() {
        poll?.cancel()
        poll = nil
        track = nil
        index = nil
        cue = nil
        images = [:]
        order = []
        loading = []
        if !shown.isEmpty { shown = [] }
    }

    /// Spelarens tid t (s, undertextens förskjutning redan dragen) och bildens storlek. Anropas var 0,25 s under
    /// uppspelningen och vid varje spolning, även pausad.
    func tick(_ t: Double, video size: CGSize) {
        guard track != nil, t.isFinite else { return }
        if size.width > 0, size.height > 0, size != video { video = size }
        let jumped = abs(t - lastT) > 20
        lastT = t
        guard let ix = index else { return }
        // Spolning långt bort medan servern fortfarande läser spåret: fråga direkt (servern läser där tittaren är)
        if jumped, !ix.done { refresh() }
        let k = BitmapSubCore.find(ix.cues, at: t)
        if k != cue { cue = k; draw() }
    }

    /// Hämtar tidslistan nu och sedan med jämna mellanrum tills servern läst hela spåret
    private func refresh() {
        guard let t = track else { return }
        poll?.cancel()
        poll = Task { @MainActor [weak self] in
            var fails = 0
            while !Task.isCancelled {
                guard let self = self, self.track == t else { return }
                let data = await self.fetch(BitmapSubCore.indexURL(t.url, pos: self.lastT))
                guard !Task.isCancelled, self.track == t else { return }
                var wait = BitmapSubCore.pollSeconds
                if let d = data, let ix = BitmapSubCore.parse(d) {
                    fails = 0
                    self.index = ix
                    if ix.w > 0, ix.h > 0 { self.area = (w: ix.w, h: ix.h) }
                    self.cue = BitmapSubCore.find(ix.cues, at: self.lastT)
                    self.draw()
                    if ix.error != nil { self.onError?(L("Undertexten kunde inte läsas")); return }
                    if ix.done { return }
                } else {
                    fails += 1
                    if fails >= 6 { self.onError?(L("Undertexten kunde inte läsas")); return }
                    wait = BitmapSubCore.retrySeconds
                }
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            }
        }
    }

    /// Visar visningens bilder när alla är hämtade; hämtar dem som saknas och de närmaste visningarnas bilder
    private func draw() {
        guard let ix = index, let k = cue, k < ix.cues.count else {
            if !shown.isEmpty { shown = [] }
            if let all = index { prefetch(BitmapSubCore.upcoming(all.cues, after: nextBefore(all))) }
            return
        }
        let c = ix.cues[k]
        let have = c.pieces.compactMap { p in images[p.n].map { BitmapSubShown(piece: p, image: $0) } }
        if have.count == c.pieces.count { shown = have } else if !shown.isEmpty { shown = [] }
        prefetch(c.pieces.map(\.n) + BitmapSubCore.upcoming(ix.cues, after: k))
    }

    /// Visningen före tiden just nu (för att hämta nästa visnings bilder i förväg mellan replikerna)
    private func nextBefore(_ ix: BitmapSubCore.Index) -> Int? {
        ix.cues.lastIndex { $0.start <= lastT }
    }

    private func prefetch(_ ns: [Int]) {
        guard let t = track else { return }
        for n in ns where images[n] == nil && !loading.contains(n) {
            loading.insert(n)
            Task { @MainActor [weak self] in
                guard let self = self else { return }
                let data = await self.fetch(BitmapSubCore.imageURL(t.url, n: n))
                guard self.track == t else { return }
                self.loading.remove(n)
                guard let d = data, let img = UIImage(data: d) else { return }
                self.images[n] = img
                self.order.append(n)
                if self.order.count > 40 { self.images[self.order.removeFirst()] = nil }
                if let k = self.cue, let ix = self.index, k < ix.cues.count, ix.cues[k].pieces.contains(where: { $0.n == n }) { self.draw() }
            }
        }
    }

    /// Adresserna från /playback har strömmens token (t=) och hämtas utan inloggningen, som undertextfilerna
    private func fetch(_ path: String) async -> Data? {
        guard let model = model else { return nil }
        if path.contains("t="), let url = model.absolute(path) {
            guard let res = try? await URLSession.shared.data(from: url), (res.1 as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            return res.0
        }
        return try? await model.data(path)
    }
}

/// Ritar bildundertexten på sin plats i bilden: bildens yta i vyn räknas ut som spelarens (hela bilden med svarta
/// kanter, eller fylld på iPhone/iPad), scale = vald textstorlek, minBottom = plats som hålls fri nedtill (reglagen)
struct BitmapSubOverlay: View {
    @ObservedObject var subs: BitmapSubPlayer
    let fill: Bool
    let scale: Double
    let minBottom: Double

    var body: some View {
        GeometryReader { geo in
            ForEach(subs.shown) { s in
                if let r = BitmapSubCore.place(s.piece, area: subs.area, container: (w: Double(geo.size.width), h: Double(geo.size.height)),
                                               video: (w: Double(subs.video.width), h: Double(subs.video.height)),
                                               fill: fill, scale: scale, minBottom: minBottom) {
                    Image(uiImage: s.image)
                        .resizable()
                        .interpolation(.high)
                        .frame(width: r.w, height: r.h)
                        .position(x: r.x + r.w / 2, y: r.y + r.h / 2)
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: minBottom)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
