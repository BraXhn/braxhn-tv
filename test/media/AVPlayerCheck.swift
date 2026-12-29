// Spelar HLS-strömmar från servern med AVFoundation – samma avkodare och HLS-spelare som iPhone, iPad och
// Apple TV (och Safari). Används av macOS-jobbet i .github/workflows/conformance.yml via test/media/apple-check.mjs.
//
//   swiftc -O test/media/AVPlayerCheck.swift -o avcheck && ./avcheck fall.json resultat.json
//   ./avcheck --maskin   → {"hdr": AVPlayer.eligibleForHDRPlayback, "hevcHw": …}
//
// fall.json: [{ "name": "...", "url": "http://127.0.0.1:…/master.m3u8?…&t=…", "required": true }]
// Först skrivs en rad "[maskin] …" (HDR-uppspelning, HEVC i hårdvara, macOS-version) som apple-check.mjs visar.
// För varje ström: vänta på readyToPlay, spela minst 4 s och hämta avkodade bilder (AVPlayerItemVideoOutput),
// spola till mitten och spela vidare. Fel från AVPlayerItem (error och errorLog) räknas som misslyckande.
//
// Fall med startposition (Fortsätt titta) har "api" i stället för "url": programmet frågar själv servern
// (/playback med start=, Bearer-token) precis som appen och Safari, och spelar strömmen från positionen:
//   flow "app":    iOS/tvOS-appen – SeekCore.withStart (xs → EXT-X-START); player.seek bara om needsSeek (startMain)
//   flow "oldapp": appen före needsSeek – xs och alltid player.seek (seeken flyttade starten till nyckelbilden före)
//   flow "safari": webbspelaren i Safari – adressen som servern gav (servern lägger till xs vid nhls=1), ingen seek
//   flow "plain":  kontroll – xs tas bort och ingen seek: spelaren ska börja på 0 (visar att mätningen märker det)
// restartAt: spolning i en omkodning – appens och Safaris omstart vid målet (/playback med start= och prev=pid).
// seekTo: spolning med reglaget. AVPlayers egen seek i samma ström (som AVPlayerViewController), utom när servern
//   svarat med gop (remux med öppen GOP) och målet ligger utanför bufferten: då startar flow "app" (SeekCore.gopRestart)
//   och "safari" (video.js, force=transcode) om strömmen vid målet. flow "oldapp" = appen före det (alltid AVPlayers
//   seek). seekEarly = spola så snart bilden kommit. seekBuffered true = vänta tills målet är buffrat först; forwardBuffer = preferredForwardBufferDuration (håller
//   bufferten kort, så att målet ligger utanför den). Mäter tiden till första bilden efter spolningen.
// Vilka segment spelaren hämtar loggas av apple-check.mjs (en mellanhand framför servern), inte här.
import AVFoundation
import Foundation
import VideoToolbox

struct Case: Decodable {
    let name: String
    let url: String?
    let required: Bool?
    let api: String?
    let bearer: String?
    let start: Double?
    let restartAt: Double?
    let flow: String?
    let seekTo: Double?
    let seekBuffered: Bool?
    let seekEarly: Bool?
    let forwardBuffer: Double?
    /// Mastern har en I-frame-spellista (förhandsbilder): kontrollera canPlayFastForward och snabbspola (rate 8)
    let iframes: Bool?
}

struct Outcome: Encodable {
    var name: String
    var required: Bool
    var ok = false
    var status = "unknown"
    var error: String?
    var errorLog: [String] = []
    var frames = 0
    var played = 0.0
    var seekPlayed = 0.0
    var duration = 0.0
    var size = ""
    var codecs: [String] = []
    // Startposition (bara fall med api)
    var url: String?
    var mode: String?
    var startAsked: Double?
    var readyPos: Double?
    var startPos: Double?
    var startWait: Double?
    var wallStart: Double?
    var restartAsked: Double?
    var restartUrl: String?
    var restartMode: String?
    var gop: String?
    /// Spolningen (seekTo) blev en omstart av strömmen (appen, Safari) i stället för AVPlayers seek, och dess läge
    var seekRestart: String?
    var seekUrl: String?
    var restartPos: Double?
    var restartWait: Double?
    var restartPlayed: Double?
    var wallRestart: Double?
    // Spolning i samma ström (seekTo): bufferten vid spolningen, positionen när bilden kom, sekunder dit
    var seekAsked: Double?
    var seekBufferedAt: String?
    var seekPos: Double?
    var seekWait: Double?
    var seekFrameAt: Double?
    // Förloppet fram till första bilden: ändringar i läge, tid och buffert (felsökning)
    var timeline: [String] = []
    var firstFrameAt: Double?
    // I-frame-spellistan (iframes): AVPlayerItem.canPlayFastForward/-Reverse och snabbspolning med rate 8 (från → till)
    var fastForward: Bool?
    var fastReverse: Bool?
    var ffFrom: Double?
    var ffTo: Double?
}

/// Kör huvudtrådens körslinga tills villkoret är uppfyllt eller tiden gått ut
func spin(_ seconds: Double, _ cond: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end {
        if cond() { return true }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    return cond()
}

func fourcc(_ v: FourCharCode) -> String {
    let bytes = [24, 16, 8, 0].map { UInt8((v >> UInt32($0)) & 0xff) }
    return String(bytes: bytes, encoding: .ascii) ?? "?"
}

func run(_ c: Case) -> Outcome {
    var r = Outcome(name: c.name, required: c.required ?? true)
    guard let s = c.url, let url = URL(string: s) else { r.error = "ogiltig URL"; return r }
    let item = AVPlayerItem(url: url)
    let output = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    item.add(output)
    let player = AVPlayer(playerItem: item)
    player.isMuted = true
    player.automaticallyWaitsToMinimizeStalling = false

    func collect() {
        if let e = item.error as NSError? {
            let under = (e.userInfo[NSUnderlyingErrorKey] as? NSError).map { " (\($0.domain) \($0.code))" } ?? ""
            r.error = "\(e.domain) \(e.code): \(e.localizedDescription)\(under)"
        }
        r.errorLog = (item.errorLog()?.events ?? []).map { "\($0.errorDomain) \($0.errorStatusCode): \($0.errorComment ?? "")" }
        r.size = "\(Int(item.presentationSize.width))x\(Int(item.presentationSize.height))"
        var codecs: [String] = []
        for t in item.tracks {
            guard let a = t.assetTrack else { continue }
            for f in a.formatDescriptions {
                let desc = f as! CMFormatDescription
                codecs.append("\(a.mediaType.rawValue):\(fourcc(CMFormatDescriptionGetMediaSubType(desc)))")
            }
        }
        r.codecs = codecs
    }
    func pull() {
        let t = item.currentTime()
        if output.hasNewPixelBuffer(forItemTime: t), output.copyPixelBuffer(forItemTime: t, itemTimeForDisplay: nil) != nil { r.frames += 1 }
    }

    _ = spin(90) { item.status != .unknown }
    r.status = item.status == .readyToPlay ? "readyToPlay" : item.status == .failed ? "failed" : "unknown"
    guard item.status == .readyToPlay else { collect(); return r }
    r.duration = item.duration.seconds.isFinite ? item.duration.seconds : 0
    player.play()
    _ = spin(90) { pull(); return player.currentTime().seconds >= 4 || item.status == .failed }
    r.played = player.currentTime().seconds

    if r.duration > 10 && item.status == .readyToPlay {
        // Utan completion handler (den är @Sendable i nyare SDK:er) – vänta tills tiden hamnat vid målet
        let target = r.duration / 2
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        _ = spin(60) { abs(player.currentTime().seconds - target) < 1 || item.status == .failed }
        let from = player.currentTime().seconds
        player.play()
        _ = spin(90) { pull(); return player.currentTime().seconds >= from + 2 || item.status == .failed }
        r.seekPlayed = player.currentTime().seconds - from
    }
    // I-frame-spellistan: AVPlayer kan snabbspola (och visar förhandsbilder i AVPlayerViewController) bara med den.
    // canPlayFastForward sätts när spellistan lästs; rate 8 spelar I-bilderna – tiden ska gå fram utan fel.
    var ffOk = true
    if c.iframes != nil, item.status == .readyToPlay {
        _ = spin(15) { item.canPlayFastForward }
        r.fastForward = item.canPlayFastForward
        r.fastReverse = item.canPlayFastReverse
        player.seek(to: CMTime(seconds: 2, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        _ = spin(30) { abs(player.currentTime().seconds - 2) < 1 || item.status == .failed }
        r.ffFrom = player.currentTime().seconds
        player.rate = 8
        _ = spin(8) { item.status == .failed || player.currentTime().seconds > (r.ffFrom ?? 0) + 30 }
        r.ffTo = player.currentTime().seconds
        player.rate = 0
        ffOk = c.iframes == false || (r.fastForward == true && (r.ffTo ?? 0) - (r.ffFrom ?? 0) >= 10)
    }
    player.pause()
    collect()
    r.status = item.status == .readyToPlay ? "readyToPlay" : item.status == .failed ? "failed" : "unknown"
    r.ok = item.status == .readyToPlay && r.error == nil && r.played >= 3 && r.frames >= 5 && (r.duration <= 10 || r.seekPlayed >= 1.5) && ffOk
    return r
}

// ---------------- startposition (Fortsätt titta) ----------------

/// Samma som SeekCore.withStart i apps/apple/Shared/SeekCore.swift: xs=<hela sekunder> sist i adressen
func withStart(_ url: String, at start: Double) -> String {
    guard url.contains("/hls/master.m3u8") else { return url }
    var parts = url.components(separatedBy: "?")
    let path = parts.removeFirst()
    var items = parts.joined(separator: "?").split(separator: "&").map(String.init).filter { !$0.hasPrefix("xs=") }
    if start.isFinite, start >= 1 { items.append("xs=\(Int(start))") }
    return items.isEmpty ? path : path + "?" + items.joined(separator: "&")
}

/// Samma som SeekCore.needsSeek: appen spolar själv bara när spellistan inte börjar vid start (xs → EXT-X-START)
func needsSeek(_ url: String, at start: Double, duration: Double) -> Bool {
    guard start.isFinite, start > 1 else { return false }
    guard url.contains("/hls/master.m3u8"), let r = url.range(of: "[?&]xs=[0-9]+(&|$)", options: .regularExpression) else { return true }
    guard let xs = Int(url[r].drop(while: { $0 != "=" }).dropFirst().prefix(while: { $0.isNumber })) else { return true }
    if duration > 0, Double(xs) >= duration - 1 { return true }
    return xs != Int(start)
}

/// Seek klar (completion handler, som await player.seek i appen)
final class Flag: @unchecked Sendable { var done = false }

/// Samma som SeekCore.pidOf: pid i strömmens adress
func pidOf(_ u: String) -> String? {
    guard let r = u.range(of: "[?&]pid=[0-9a-f]{8}(&|$)", options: .regularExpression) else { return nil }
    return String(u[r].drop(while: { $0 != "=" }).dropFirst().prefix(8))
}

/// GET med Bearer-token. URLSession svarar på sin egen kö, så huvudtråden kan vänta på semaforen.
final class Reply: @unchecked Sendable {
    var data: Data?
    var status = 0
    var error: String?
}
func getJSON(_ url: URL, bearer: String?) -> (status: Int, json: [String: Any]?, error: String?) {
    var req = URLRequest(url: url)
    req.timeoutInterval = 120
    if let b = bearer { req.setValue("Bearer " + b, forHTTPHeaderField: "Authorization") }
    let reply = Reply()
    let sem = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: req) { d, resp, e in
        reply.data = d
        reply.status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        reply.error = e?.localizedDescription
        sem.signal()
    }.resume()
    if sem.wait(timeout: .now() + 150) == .timedOut { return (0, nil, "inget svar på 150 s") }
    let json = reply.data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    return (reply.status, json, reply.error)
}

/// /playback för positionen (start=, och prev= vid en omstart) → strömmens adress som spelaren använder den, läget
/// och gop (remux med öppen GOP: spolning utanför bufferten startas om, se seekTo i runStart). extra: mer i frågan.
struct Opened {
    var url: String?
    var mode = ""
    var error: String?
    var gop: String?
    var gopIdr = 0.0
}
func openStream(_ c: Case, at t: Double, prev: String?, extra: String = "") -> Opened {
    var q = (c.api ?? "") + "&start=\(Int(t))" + extra
    if let p = prev { q += "&prev=\(p)" }
    guard let api = URL(string: q) else { return Opened(error: "ogiltig api-adress") }
    let r = getJSON(api, bearer: c.bearer)
    guard r.status == 200, let path = r.json?["url"] as? String else {
        return Opened(error: "playback \(r.status)\(r.error.map { " " + $0 } ?? "")")
    }
    var o = Opened(mode: r.json?["mode"] as? String ?? "")
    o.gop = r.json?["gop"] as? String
    o.gopIdr = (r.json?["gopIdr"] as? NSNumber)?.doubleValue ?? 0
    guard let abs = URL(string: path, relativeTo: api)?.absoluteURL.absoluteString else { o.error = "ogiltig ström-URL"; return o }
    switch c.flow ?? "app" {
    case "app", "oldapp": o.url = o.mode == "direct" ? abs : withStart(abs, at: t)
    case "plain": o.url = withStart(abs, at: 0)
    default: o.url = abs
    }
    return o
}

/// Samma som SeekCore.gopRestart: spolning i en TS-remux med öppen GOP startas om vid målet, utom inom bufferten
/// (pos–buf före spolningen) och i filens första GOP (före gopIdr, där nyckelbilden är IDR)
func gopRestart(pos: Double, buf: Double, t: Double, idr: Double) -> Bool {
    guard t.isFinite else { return false }
    if t < idr - 0.05 { return false }
    if t >= pos - 0.1 && t < buf { return false }
    return true
}

/// Spelar fallet med startposition: start vid c.start, sedan (restartAt) en omstart vid målet som i appen och Safari
func runStart(_ c: Case) -> Outcome {
    var r = Outcome(name: c.name, required: c.required ?? true)
    let start = c.start ?? 0
    r.startAsked = start
    let player = AVPlayer()
    player.isMuted = true
    player.automaticallyWaitsToMinimizeStalling = false
    var item: AVPlayerItem?
    var output: AVPlayerItemVideoOutput?
    var gotFrame = false

    func failed() -> Bool { item?.status == .failed }
    func pull() {
        guard let it = item, let o = output else { return }
        let t = it.currentTime()
        var shown = CMTime.invalid
        if o.hasNewPixelBuffer(forItemTime: t), o.copyPixelBuffer(forItemTime: t, itemTimeForDisplay: &shown) != nil {
            r.frames += 1
            if !gotFrame, r.firstFrameAt == nil { r.firstFrameAt = shown.isValid ? shown.seconds : t.seconds }
            else if !gotFrame, r.seekAsked != nil, r.seekFrameAt == nil { r.seekFrameAt = shown.isValid ? shown.seconds : t.seconds }
            gotFrame = true
        }
    }
    /// En rad i förloppet när något ändrats: väggtid, spelarens tid, läge, orsak till väntan, buffrat och bild
    var lastLine = ""
    func note(_ since: Date) {
        guard let it = item, r.timeline.count < 80 else { return }
        let st: String
        switch player.timeControlStatus {
        case .playing: st = "spelar"
        case .paused: st = "paus"
        default: st = "väntar(" + (player.reasonForWaitingToPlay?.rawValue ?? "") + ")"
        }
        let ranges = it.loadedTimeRanges.map { v -> String in
            let x = v.timeRangeValue
            return String(format: "%.1f–%.1f", x.start.seconds, (x.start + x.duration).seconds)
        }.joined(separator: ",")
        let key = "\(st) [\(ranges)] bild=\(gotFrame) lik=\(it.isPlaybackLikelyToKeepUp)"
        let cur = player.currentTime().seconds
        if key != lastLine {
            lastLine = key
            r.timeline.append(String(format: "%.2f s: tid %.2f ", Date().timeIntervalSince(since), cur) + key)
        }
    }
    func collect() {
        guard let it = item else { return }
        if let e = it.error as NSError? {
            let under = (e.userInfo[NSUnderlyingErrorKey] as? NSError).map { " (\($0.domain) \($0.code))" } ?? ""
            r.error = "\(e.domain) \(e.code): \(e.localizedDescription)\(under)"
        }
        r.errorLog += (it.errorLog()?.events ?? []).map { "\($0.errorDomain) \($0.errorStatusCode): \($0.errorComment ?? "")" }
        r.size = "\(Int(it.presentationSize.width))x\(Int(it.presentationSize.height))"
    }
    /// Ny post i spelaren (som startMain i Player.swift): replaceCurrentItem, i appen seek till positionen, sedan play.
    /// Ger (läget vid readyToPlay, positionen när första bilden visas och spelaren spelar, sekunder dit) eller nil.
    func begin(_ url: String, at t: Double, since t0: Date) -> (ready: Double, pos: Double, wait: Double)? {
        guard let u = URL(string: url) else { r.error = "ogiltig URL"; return nil }
        let it = AVPlayerItem(url: u)
        if let fb = c.forwardBuffer { it.preferredForwardBufferDuration = fb }
        let o = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        it.add(o)
        item = it; output = o; gotFrame = false
        player.replaceCurrentItem(with: it)
        // Appen (startMain) spolar bara när spellistan inte själv börjar vid t (needsSeek) och väntar på seek innan play.
        // oldapp: appen före needsSeek – seek alltid (den hamnade på nyckelbilden före t)
        let flow = c.flow ?? "app"
        let appSeek = (flow == "app" && needsSeek(url, at: t, duration: 0)) || (flow == "oldapp" && t > 1)
        let seekDone = Flag()
        if appSeek { player.seek(to: CMTime(seconds: t, preferredTimescale: 600)) { _ in seekDone.done = true } }
        _ = spin(90) { note(t0); return it.status != .unknown }
        guard it.status == .readyToPlay else { return nil }
        if appSeek { _ = spin(60) { note(t0); return seekDone.done || failed() } }
        let ready = player.currentTime().seconds
        player.play()
        // Första bilden: en avkodad bild och spelaren spelar (tiden går)
        _ = spin(90) { pull(); note(t0); return (gotFrame && player.timeControlStatus == .playing) || failed() }
        note(t0)
        guard gotFrame, !failed() else { return nil }
        return (ready, player.currentTime().seconds, Date().timeIntervalSince(t0))
    }

    // ---- start vid positionen ----
    let t0 = Date()
    r.wallStart = t0.timeIntervalSince1970 * 1000
    let s = openStream(c, at: start, prev: nil)
    r.mode = s.mode
    r.url = s.url
    r.gop = s.gop
    guard let url = s.url else { r.error = s.error; return r }
    guard let b = begin(url, at: start, since: t0) else {
        collect(); r.status = item?.status == .failed ? "failed" : item?.status == .readyToPlay ? "readyToPlay" : "unknown"; return r
    }
    r.status = "readyToPlay"
    r.readyPos = b.ready; r.startPos = b.pos; r.startWait = b.wait
    // seekEarly: spolningen direkt när bilden kommit (bufferten är då som vanligt kort), annars efter 3 s
    if c.seekEarly != true { _ = spin(60) { pull(); return player.currentTime().seconds >= b.pos + 3 || failed() } }
    r.played = player.currentTime().seconds - b.pos

    // ---- spolning i samma ström (AVPlayers egen seek, som i en remux) ----
    if let target = c.seekTo, !failed(), let it = item {
        if c.seekBuffered == true {
            _ = spin(60) { pull(); return it.loadedTimeRanges.contains { (v: NSValue) -> Bool in
                let x = v.timeRangeValue
                return x.start.seconds <= target && (x.start + x.duration).seconds >= target + 4 } || failed() }
        }
        r.seekAsked = target
        r.seekBufferedAt = it.loadedTimeRanges.map { v -> String in
            let x = v.timeRangeValue
            return String(format: "%.1f–%.1f", x.start.seconds, (x.start + x.duration).seconds)
        }.joined(separator: ",")
        let t1 = Date()
        let pos = player.currentTime().seconds
        r.timeline.append(String(format: "spolning till %.1f s från %.2f s", target, pos) + ", buffrat [" + (r.seekBufferedAt ?? "") + "]")
        // Bufferten där positionen ligger (som bufferedEnd i Player.swift)
        var bufEnd = pos
        for v in it.loadedTimeRanges {
            let x = v.timeRangeValue
            if pos >= x.start.seconds - 0.1, pos <= (x.start + x.duration).seconds { bufEnd = (x.start + x.duration).seconds }
        }
        let flow = c.flow ?? "app"
        // Appen (SeekCore.gopRestart) och Safari (video.js, pb.gop 'tc'): remux med öppen GOP och målet utanför
        // bufferten → ny ström vid målet. Safari laddar om med force=transcode, appen frågar med start= och prev=.
        if let g = s.gop, (flow == "app" || flow == "safari"), gopRestart(pos: pos, buf: bufEnd, t: target, idr: s.gopIdr) {
            player.pause()
            let n = openStream(c, at: target, prev: pidOf(url), extra: flow == "safari" && g == "tc" ? "&force=transcode" : "")
            r.seekRestart = n.mode
            if let nu = n.url, let b2 = begin(nu, at: target, since: t1) {
                r.seekUrl = nu
                r.seekPos = b2.pos; r.seekWait = b2.wait
            } else if let e = n.error { r.error = e }
        } else {
            gotFrame = false
            lastLine = ""
            let done = Flag()
            player.seek(to: CMTime(seconds: target, preferredTimescale: 600)) { _ in done.done = true }
            _ = spin(60) { note(t1); return done.done || failed() }
            player.play()
            // Första bilden efter spolningen: en ny avkodad bild och spelaren spelar
            _ = spin(90) { pull(); note(t1); return (gotFrame && player.timeControlStatus == .playing) || failed() }
            note(t1)
            if gotFrame {
                r.seekPos = player.currentTime().seconds
                r.seekWait = Date().timeIntervalSince(t1)
            }
        }
    }

    // ---- omstart vid målet (spolning i en omkodning) ----
    if let target = c.restartAt, !failed() {
        r.restartAsked = target
        collect()
        // Som seekRestart i Player.swift och load(t) i video.js: den gamla strömmen står still, ny /playback med prev
        player.pause()
        let t1 = Date()
        r.wallRestart = t1.timeIntervalSince1970 * 1000
        let n = openStream(c, at: target, prev: pidOf(r.seekUrl ?? url))
        r.restartUrl = n.url
        r.restartMode = n.mode
        if let nu = n.url, let b2 = begin(nu, at: target, since: t1) {
            r.restartPos = b2.pos; r.restartWait = b2.wait
            _ = spin(60) { pull(); return player.currentTime().seconds >= b2.pos + 2 || failed() }
            r.restartPlayed = player.currentTime().seconds - b2.pos
        } else if let e = n.error { r.error = e }
    }
    player.pause()
    collect()
    r.status = item?.status == .readyToPlay ? "readyToPlay" : item?.status == .failed ? "failed" : "unknown"
    r.duration = item.map { $0.duration.seconds.isFinite ? $0.duration.seconds : 0 } ?? 0
    // Positionen kontrolleras här; att segment 0 inte hämtades först kontrollerar apple-check.mjs ur loggen.
    // Kontrollen (plain) ska börja från början.
    let near = { (pos: Double?, want: Double) -> Bool in pos.map { abs($0 - want) <= 2 } ?? false }
    let startOk = (c.flow == "plain") ? (r.startPos.map { $0 < 2 } ?? false) : near(r.startPos, start)
    let restartOk = c.restartAt.map { near(r.restartPos, $0) && (r.restartPlayed ?? 0) >= 1.5 } ?? true
    // Spolning: bilden inom 2 s från målet och högst 3 s väntan
    // (AVPlayers seek med standardtolerans landar på nyckelbilden före målet: högst 4,5 s före)
    let seekOk = c.seekTo.map { t in r.seekPos.map { $0 >= t - 4.5 && $0 <= t + 2 } == true && (r.seekWait ?? 99) <= 3 } ?? true
    r.ok = r.status == "readyToPlay" && r.error == nil && (r.played >= 2 || c.seekEarly == true) && startOk && restartOk && seekOk
    return r
}

let args = CommandLine.arguments
// avcheck --maskin: bara maskinens förmåga som JSON (apple-check.mjs frågar som appen: hdr=1 bara om HDR går)
if args.count >= 2, args[1] == "--maskin" {
    print("{\"hdr\": \(AVPlayer.eligibleForHDRPlayback), \"hevcHw\": \(VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC))}")
    exit(0)
}
guard args.count >= 3, let data = FileManager.default.contents(atPath: args[1]) else {
    FileHandle.standardError.write("användning: avcheck fall.json resultat.json\n".data(using: .utf8)!)
    exit(2)
}
let cases = try JSONDecoder().decode([Case].self, from: data)
// Maskinen: kan den spela HDR (HDR-skärm/avkodare) och avkoda HEVC i hårdvara? GitHubs macOS-maskiner är virtuella.
print("[maskin] AVPlayer.eligibleForHDRPlayback \(AVPlayer.eligibleForHDRPlayback), HEVC i hårdvara \(VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC)), \(ProcessInfo.processInfo.operatingSystemVersionString)")
var results: [Outcome] = []
for c in cases {
    let r = c.api != nil ? runStart(c) : run(c)
    results.append(r)
    let mark = r.ok ? "ok " : (r.required ? "FEL" : "obs")
    let f1 = { (v: Double?) -> String in v.map { String(format: "%.1f", $0) } ?? "–" }
    if c.api != nil {
        var line = "[\(mark)] \(r.name): \(r.status) \(r.mode ?? ""), start \(f1(r.startAsked)) s → spelar vid \(f1(r.startPos)) s"
        line += " efter \(f1(r.startWait)) s (vid readyToPlay \(f1(r.readyPos)) s)"
        if r.seekAsked != nil { line += " · spolning \(f1(r.seekAsked)) s → bild vid \(f1(r.seekPos)) s efter \(f1(r.seekWait)) s (bildens tid \(f1(r.seekFrameAt)) s, buffrat \(r.seekBufferedAt ?? "–"), \(r.seekRestart.map { "omstart: " + $0 } ?? "AVPlayers seek"), gop \(r.gop ?? "–"))" }
        if r.restartAsked != nil { line += " · omstart \(f1(r.restartAsked)) s → \(f1(r.restartPos)) s efter \(f1(r.restartWait)) s" }
        line += ", \(r.frames) bilder, första bildens tid \(f1(r.firstFrameAt)) s"
        if let e = r.error { line += " – " + e }
        print(line)
        for e in r.errorLog { print("      errorLog: \(e)") }
        for e in r.timeline { print("      förlopp: \(e)") }
        continue
    }
    print("[\(mark)] \(r.name): \(r.status), spelat \(String(format: "%.1f", r.played)) s, efter spolning \(String(format: "%.1f", r.seekPlayed)) s, \(r.frames) bilder, \(r.size) \(r.codecs.joined(separator: ","))\(r.error.map { " – " + $0 } ?? "")")
    for e in r.errorLog { print("      errorLog: \(e)") }
}
let enc = JSONEncoder()
enc.outputFormatting = [.prettyPrinted, .sortedKeys]
try enc.encode(results).write(to: URL(fileURLWithPath: args[2]))
exit(results.contains { !$0.ok && $0.required } ? 1 : 0)
