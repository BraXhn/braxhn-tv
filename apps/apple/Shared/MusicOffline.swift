import SwiftUI

// Nedladdad musik (iPhone/iPad) runt kärnan i MusicOfflineCore.swift: lyssningar utan nät som lämnas in när servern
// svarar, låtarna i ett nedladdat album som musikspelarens kö och raden under Musik i Nedladdat. Albumen laddas ner av
// AudioDownloads (OfflineAudio.swift) och spelas av MusicPlayer (Music.swift), som tar filen före strömmen.

extension MTrack {
    /// En låt i ett nedladdat album (MusicDownload.tracks)
    init(_ t: OfflineTrack) {
        self.init(id: t.id, title: t.title, track: t.track, duration: t.duration, albumId: t.albumId, album: t.album,
                  cover: t.cover, artist: t.artist, gain: t.gain, peak: t.peak)
    }
}

/// Lyssningar på nedladdad musik som inte kom fram (/played utan svar): sparas per server och profil (UserDefaults
/// "listens.<server>-<profil>") och lämnas in med POST /api/music/plays på samma ställen som positionerna
/// (PendingPositions.flush: nätet kommer tillbaka, förgrunden, profilen blir känd) och efter nästa lyckade /played.
/// Reglerna: ListenLog i MusicOfflineCore.swift.
@MainActor
final class PendingListens {
    static let shared = PendingListens()
    private var sending = false
    private init() {}

    private func scope(_ model: AppModel) -> String? { LoginPrint.scope(server: model.server, token: model.token) }
    private func load(_ sc: String) -> [MusicListen] {
        guard let d = UserDefaults.standard.data(forKey: "listens." + sc) else { return [] }
        return (try? JSONDecoder().decode([MusicListen].self, from: d)) ?? []
    }
    private func save(_ sc: String, _ list: [MusicListen]) {
        if list.isEmpty { UserDefaults.standard.removeObject(forKey: "listens." + sc) }
        else if let d = try? JSONEncoder().encode(list) { UserDefaults.standard.set(d, forKey: "listens." + sc) }
    }

    /// En nedladdad låt startade utan kontakt med servern: lämnas in med sin starttid senare
    func add(_ model: AppModel, id: Int, at: Date) {
        guard let sc = scope(model) else { return }
        save(sc, ListenLog.add(load(sc), id: id, at: Int64(at.timeIntervalSince1970)))
    }

    /// Skickar kön i bakgrunden (om något väntar)
    func flush(_ model: AppModel) {
        guard !sending, let sc = scope(model), !load(sc).isEmpty else { return }
        Task { await flushNow(model) }
    }

    /// Skickar kön nu, högst ListenLog.sendMax åt gången; stannar när ett anrop inte tog bort något (inget nät, en
    /// äldre server utan vägen)
    func flushNow(_ model: AppModel) async {
        guard !sending, let sc = scope(model) else { return }
        sending = true
        defer { sending = false }
        for _ in 0..<20 {
            let list = ListenLog.prune(load(sc), now: Int64(Date().timeIntervalSince1970))
            save(sc, list)
            let sent = ListenLog.next(list)
            guard !sent.isEmpty else { return }
            let status: Int
            do { _ = try await model.post("/api/music/plays", ListenLog.body(sent)); status = 200 }
            catch { status = (error as? APIError)?.status ?? 0 }
            guard scope(model) == sc else { return } // profilen eller servern byttes under tiden
            let before = load(sc)
            let left = ListenLog.ack(before, sent: sent, status: status)
            save(sc, left)
            if left.count >= before.count { return }
        }
    }
}

#if os(iOS)
/// Ett nedladdat album under Musik i Nedladdat: spelas i musikspelarens kö från filerna, även utan nät. progress = albumet
/// laddas ner fortfarande (låtarna som är klara spelas från filen, resten strömmas när servern svarar). Ett delvis nedladdat
/// album (AlbumFetch.partial: några låtar gick inte att hämta) säger det och har Försök igen (onRetry).
struct AlbumDownloadRow: View {
    @EnvironmentObject var model: AppModel
    let record: AudioRecord
    var progress: Double? = nil
    var onRetry: (() -> Void)? = nil

    var body: some View {
        let tracks = MusicDownload.tracks(record).map { MTrack($0) }
        let partial = progress == nil && AlbumFetch.partial(record)
        HStack(spacing: 12) {
            Button { if !tracks.isEmpty { MusicPlayer.shared.play(tracks, at: 0, model: model) } } label: {
                HStack(spacing: 12) {
                    coverView(model, albumId: record.id, has: record.art, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(record.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                        if partial {
                            Text("Delvis nedladdat: \(AlbumFetch.doneCount(record)) av \(tracks.count) låtar").font(.caption).foregroundStyle(.orange)
                        } else {
                            Text("\(tracks.count) låtar").font(.caption).foregroundStyle(.secondary)
                        }
                        Text([record.author, progress == nil ? ByteCountFormatter.string(fromByteCount: record.size, countStyle: .file) : nil]
                            .compactMap { $0 }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        if let p = progress { ProgressView(value: p) }
                    }
                    Spacer()
                    Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(accent)
                }
            }
            .buttonStyle(.plain)
            // Egen knapp bredvid raden (borderless: trycket går inte till raden)
            if partial, let onRetry {
                Button("Försök igen", action: onRetry).buttonStyle(.borderless).font(.caption)
            }
        }
    }
}
#endif
