import Foundation

// Synka undertext mot ljudet, som webben (web/js/player/subsync.js): servern räknar (server/subsync.js) och lägger
// själv på sparad synk när undertexten hämtas, så efter en ändring räcker det att hämta spåret igen. Här står de rena
// reglerna (bara Foundation): när spelaren synkar av sig själv, vad som görs efter serverns status, förloppet och
// resultatet i ord ("flyttad +1,8 s · takt 25 → 23,976 bilder/s") och vad Spara skickar. Anropen och panelen:
// PlayerController i Player.swift och TracksPanel i PlayerControls.swift. Testas i Tests/SubSyncCoreTests.swift.
//
// Svaren avkodas tolerant: ett fält som saknas eller har fel typ blir standardvärdet, så att en äldre eller nyare
// server aldrig får uppspelningen att fallera.

enum SubSyncCore {
    /// Förskjutning i sekunder (positiv = texten kommer senare) och takt (t' = t · ratio + offset)
    struct Adjust: Decodable, Hashable {
        var offset: Double
        var ratio: Double

        static let zero = Adjust(offset: 0, ratio: 1)

        init(offset: Double, ratio: Double) {
            self.offset = offset
            self.ratio = ratio
        }

        init(from decoder: Decoder) throws {
            let c = try? decoder.container(keyedBy: Keys.self)
            offset = (try? c?.decodeIfPresent(Double.self, forKey: .offset)) ?? 0
            let r = (try? c?.decodeIfPresent(Double.self, forKey: .ratio)) ?? 1
            ratio = r.isFinite && r > 0 ? r : 1
        }

        private enum Keys: String, CodingKey { case offset, ratio }

        /// Ingen justering alls
        var isNone: Bool { abs(offset) < 1e-9 && abs(ratio - 1) < 1e-9 }
    }

    /// Bildfrekvensbytet som servern hittade ({ from, to })
    struct Fps: Decodable, Hashable {
        let from: Double
        let to: Double
    }

    /// Resultatet av en automatisk synk (job.result)
    struct Result: Decodable, Hashable {
        var offset: Double = 0
        var ratio: Double = 1
        var fps: Fps?

        init(offset: Double, ratio: Double, fps: Fps? = nil) {
            self.offset = offset
            self.ratio = ratio
            self.fps = fps
        }

        /// Inget objekt = inget resultat (job.result avkodas med try?); fälten tolerant
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            offset = (try? c.decodeIfPresent(Double.self, forKey: .offset)) ?? 0
            ratio = (try? c.decodeIfPresent(Double.self, forKey: .ratio)) ?? 1
            fps = (try? c.decodeIfPresent(Fps.self, forKey: .fps)) ?? nil
        }

        private enum Keys: String, CodingKey { case offset, ratio, fps }
    }

    /// Jobbet på servern: queued, running, done, unsure eller error
    struct Job: Decodable, Hashable {
        var state: String = ""
        var progress: Double = 0
        var error: String?
        var result: Result?
        var previous: Adjust?

        init(state: String, progress: Double = 0, error: String? = nil, result: Result? = nil, previous: Adjust? = nil) {
            self.state = state
            self.progress = progress
            self.error = error
            self.result = result
            self.previous = previous
        }

        init(from decoder: Decoder) throws {
            let c = try? decoder.container(keyedBy: Keys.self)
            state = (try? c?.decodeIfPresent(String.self, forKey: .state)) ?? ""
            progress = (try? c?.decodeIfPresent(Double.self, forKey: .progress)) ?? 0
            error = (try? c?.decodeIfPresent(String.self, forKey: .error)) ?? nil
            result = (try? c?.decodeIfPresent(Result.self, forKey: .result)) ?? nil
            previous = (try? c?.decodeIfPresent(Adjust.self, forKey: .previous)) ?? nil
        }

        private enum Keys: String, CodingKey { case state, progress, error, result, previous }

        /// Väntar på tur eller räknar just nu
        var active: Bool { state == "queued" || state == "running" }
    }

    /// GET/POST/PUT /api/items/:id/subs/:sid/sync: sparad justering, senaste automatiska resultat och ev. jobb
    struct Status: Decodable, Hashable {
        var syncable = true
        var adjust = Adjust.zero
        /// Servern har redan ett automatiskt resultat för filen (då synkar spelaren inte av sig själv igen)
        var hasAuto = false
        var job: Job?

        init(adjust: Adjust = .zero, hasAuto: Bool = false, job: Job? = nil) {
            self.adjust = adjust
            self.hasAuto = hasAuto
            self.job = job
        }

        init(from decoder: Decoder) throws {
            let c = try? decoder.container(keyedBy: Keys.self)
            syncable = (try? c?.decodeIfPresent(Bool.self, forKey: .syncable)) ?? true
            adjust = (try? Adjust(from: decoder)) ?? .zero
            hasAuto = ((try? c?.decodeIfPresent(Adjust.self, forKey: .auto)) ?? nil) != nil
            job = (try? c?.decodeIfPresent(Job.self, forKey: .job)) ?? nil
        }

        private enum Keys: String, CodingKey { case syncable, auto, job }

        /// Justeringen som spåret har efter det här svaret (nil = ingen), som sync i /playback
        var sync: Adjust? { adjust.isNone ? nil : adjust }
    }

    // MARK: Automatiskt

    /// Spelaren synkar av sig själv: en nedladdad undertextfil utan sparad synk, när profilens val (subAutoSync i
    /// /playback) är på, inte för barnprofiler (servern svarar 403) och bara en gång per spår och uppspelning
    static func wantsAuto(source: String?, syncable: Bool?, synced: Bool, autoOn: Bool?, kid: Bool, tried: Bool) -> Bool {
        source == "downloaded" && syncable == true && !synced && autoOn == true && !kid && !tried
    }

    enum Next: Equatable { case follow, start, nothing }

    /// Efter serverns status när spåret slagits på: en synk som redan pågår (startad vid nedladdningen eller av den
    /// automatiska hämtningen) följs i stället för att startas om; annars startas den om spelaren vill och servern
    /// inte redan har ett automatiskt resultat för filen
    static func next(_ st: Status?, wantAuto: Bool) -> Next {
        guard let st else { return .nothing }
        if st.job?.active == true { return .follow }
        return wantAuto && !st.hasAuto && st.syncable ? .start : .nothing
    }

    // MARK: Förloppet och resultatet

    /// Hur ofta förloppet frågas (sekunder), och efter ett fel i anropet
    static let pollEvery: Double = 1
    static let pollRetry: Double = 5

    /// Raden medan jobbet pågår: "Väntar på tur …" eller "Synkar mot ljudet … 42 %"
    static func progressText(_ j: Job, tr: (String) -> String = { $0 }) -> String {
        if j.state == "queued" { return tr("Väntar på tur …") }
        let p = Int((max(0, min(1, j.progress.isFinite ? j.progress : 0)) * 100).rounded())
        return String(format: tr("Synkar mot ljudet … %d %%"), p)
    }

    enum Outcome: Equatable {
        /// Klar: resultatet och justeringen som Ångra lägger tillbaka
        case done(Result, undo: Adjust)
        case unsure
        case failed(String)
        case nothing
    }

    /// Utfallet när jobbet inte längre pågår
    static func outcome(_ j: Job?) -> Outcome {
        guard let j else { return .nothing }
        switch j.state {
        case "done": return j.result.map { .done($0, undo: j.previous ?? .zero) } ?? .nothing
        case "unsure": return .unsure
        case "error": return .failed(j.error ?? "")
        default: return .nothing
        }
    }

    /// Texten för ett utfall i panelen (och besked på bilden); nil = ingen
    static func outcomeText(_ o: Outcome, sep: String = ",", tr: (String) -> String = { $0 }) -> String? {
        switch o {
        case .done(let r, _): return String(format: tr("Klar – %@"), describe(r, sep: sep, tr: tr))
        case .unsure: return tr("Hittade ingen säker förskjutning – justera med − och +")
        case .failed(let e): return e.isEmpty ? tr("Synkningen misslyckades. Försök igen, eller justera med − och +.") : e
        case .nothing: return nil
        }
    }

    // MARK: Beskrivningen

    private static let ntsc = 24000.0 / 1001
    /// Samma par som FPS_PAIRS i server/subsync.js (och PAIRS i webbens subsync.js)
    static let fpsPairs: [(Double, Double)] = [(25, ntsc), (ntsc, 25), (25, 24), (24, 25), (24, ntsc), (ntsc, 24)]

    /// "+1,8 s" / "−0,5 s" (en decimal, minustecken som webben)
    static func sec(_ x: Double, sep: String = ",") -> String {
        let v = x.isFinite ? (abs(x) * 10).rounded() / 10 : 0
        let s = String(format: "%.1f", v).replacingOccurrences(of: ".", with: sep)
        return (x < 0 && v > 0 ? "−" : "+") + s + " s"
    }

    /// Högst tre decimaler utan nollor på slutet: 25, 23,976, 1,042
    static func num(_ x: Double, sep: String = ",") -> String {
        var s = String(format: "%.3f", x)
        while s.hasSuffix("0") { s.removeLast() }
        if s.hasSuffix(".") { s.removeLast() }
        if s == "-0" { s = "0" }
        return s.replacingOccurrences(of: ".", with: sep)
    }

    /// Bildfrekvensbytet för en takt (nil = inget av de kända)
    static func fpsOf(_ ratio: Double) -> Fps? {
        fpsPairs.first { abs($0.0 / $0.1 - ratio) < 1e-6 }.map { Fps(from: $0.0, to: $0.1) }
    }

    /// "flyttad +1,8 s · takt 25 → 23,976 bilder/s", samma text som webbens describe
    static func describe(offset: Double, ratio: Double, fps: Fps? = nil, sep: String = ",", tr: (String) -> String = { $0 }) -> String {
        var parts = [String(format: tr("flyttad %@"), sec(offset, sep: sep))]
        if let f = fps ?? fpsOf(ratio) {
            parts.append(String(format: tr("takt %@ → %@ bilder/s"), num(f.from, sep: sep), num(f.to, sep: sep)))
        } else if ratio.isFinite, abs(ratio - 1) > 1e-6 {
            parts.append(String(format: tr("takt × %@"), num(ratio, sep: sep)))
        }
        return parts.joined(separator: " · ")
    }

    static func describe(_ r: Result, sep: String = ",", tr: (String) -> String = { $0 }) -> String {
        describe(offset: r.offset, ratio: r.ratio, fps: r.fps, sep: sep, tr: tr)
    }

    static func describe(_ a: Adjust, sep: String = ",", tr: (String) -> String = { $0 }) -> String {
        describe(offset: a.offset, ratio: a.ratio, sep: sep, tr: tr)
    }

    /// Raden för spårets sparade synk: "Synkad: flyttad +1,8 s"; nil utan synk
    static func syncedText(_ a: Adjust?, sep: String = ",", tr: (String) -> String = { $0 }) -> String? {
        guard let a, !a.isNone else { return nil }
        return String(format: tr("Synkad: %@"), describe(a, sep: sep, tr: tr))
    }

    // MARK: Spara och fel

    /// Spara justeringen: spårets sparade synk plus spelarens egen tidsjustering (avrundad till millisekunder)
    static func saveBody(saved: Adjust?, extra: Double) -> Adjust {
        let was = saved ?? .zero
        return Adjust(offset: ((was.offset + (extra.isFinite ? extra : 0)) * 1000).rounded() / 1000, ratio: was.ratio)
    }

    /// Knappen Spara syns när spelarens egen tidsjustering inte är 0
    static func canSave(extra: Double) -> Bool { extra.isFinite && abs(extra) >= 0.05 }

    /// Felet när synken inte gick att starta eller spara: barnprofiler får 403 av servern; annars serverns eller nätets
    /// egen förklaring (redan på svenska), och annars ett allmänt fel med vad man kan göra
    static func failText(status: Int, message: String?, tr: (String) -> String = { $0 }) -> String {
        if status == 403 { return tr("Barnprofiler kan inte ändra undertextsynken. Be en vuxen att synka den.") }
        if let m = message, !m.isEmpty { return m }
        return tr("Synkningen gick inte att starta. Försök igen om en stund.")
    }

    /// Undertextens adress med en ny version (sv=), så att en sparad kopia i cachen inte används efter en ny synk
    static func versioned(_ url: String, _ v: Int) -> String {
        guard v > 0 else { return url }
        return url + (url.contains("?") ? "&" : "?") + "sv=\(v)"
    }
}
