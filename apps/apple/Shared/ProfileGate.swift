import SwiftUI

// Apple TV: "Vem tittar?" varje gång appen öppnas (start och tillbaka från bakgrunden), så att ett barn inte av misstag
// hamnar i en vuxen profil. Bara när hushållet har flera profiler. En profil med PIN kräver alltid PIN, även när
// den redan är inloggad (servern kontrollerar med verify). En profil utan PIN går att välja direkt – därför bör vuxna
// profiler ha PIN. iPhone och iPad påverkas inte.
@MainActor
final class ProfileGate: ObservableObject {
    static let shared = ProfileGate()
    #if os(tvOS)
    /// Inloggad från förra gången: välj profil först. En ny inloggning med lösenord låser upp (unlock()).
    @Published private(set) var locked = true
    #else
    @Published private(set) var locked = false
    #endif

    func unlock() { locked = false }
    /// Appen kom tillbaka från bakgrunden
    func lock() {
        #if os(tvOS)
        locked = true
        #endif
    }
}

struct ProfileGateView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var gate = ProfileGate.shared
    @State private var list: ProfileList?
    @State private var error: String?
    @State private var busy = false
    @State private var ask: ProfilesView.SecretRequest?

    var body: some View {
        VStack(spacing: 48) {
            Text("Vem tittar?").font(.largeTitle.weight(.bold))
            if let l = list {
                HStack(spacing: 48) {
                    ForEach(l.profiles) { p in
                        Button { choose(p, current: l.current) } label: { tile(p) }
                            #if os(tvOS)
                            .buttonStyle(.card)
                            #else
                            .buttonStyle(.plain)
                            #endif
                            .disabled(busy)
                    }
                }
                #if os(tvOS)
                .focusSection()
                #endif
                Text("Vuxna profiler bör ha en PIN – den ställs in under Profiler i webben.")
                    .font(.footnote).foregroundStyle(.secondary)
            } else if let e = error {
                Text(e).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("Försök igen") { Task { await load() } }
            } else {
                ProgressView()
            }
        }
        .padding(80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task { await load() }
        .sheet(item: $ask) { req in
            SecretSheet(request: req) { secret in
                Task { await pick(req.profile, current: list?.current ?? 0, pin: req.password ? nil : secret, password: req.password ? secret : nil) }
            }
        }
    }

    private func tile(_ p: Profile) -> some View {
        VStack(spacing: 14) {
            Image(systemName: p.kid == true ? "face.smiling" : "person.crop.circle.fill")
                .font(.system(size: 96))
                .foregroundStyle(Color(hue: hueFor(p.name), saturation: 0.6, brightness: 0.9))
            Text(p.name).font(.headline).lineLimit(1)
            if p.hasPin == true { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary) }
        }
        .frame(width: 220, height: 240)
        .accessibilityElement(children: .combine)
    }

    @MainActor func load() async {
        do {
            let l: ProfileList = try await model.get("/api/profiles")
            // En enda profil: inget att välja
            if l.profiles.count < 2 { gate.unlock(); return }
            list = l
            error = nil
        } catch {
            if isCancellation(error) { return }
            // Inloggningen gäller inte längre: request() loggar ut och inloggningssidan visas
            self.error = error.localizedDescription
        }
    }

    private func choose(_ p: Profile, current: Int) {
        if p.hasPin == true { ask = ProfilesView.SecretRequest(profile: p, password: false); return }
        // Samma profil utan PIN: bara fortsätt
        if p.id == current { gate.unlock(); return }
        Task { await pick(p, current: current, pin: nil, password: nil) }
    }

    @MainActor func pick(_ p: Profile, current: Int, pin: String?, password: String?) async {
        busy = true
        defer { busy = false }
        do {
            try await model.switchProfile(id: p.id, pin: pin, password: password, verify: p.id == current)
            ask = nil
            gate.unlock()
        } catch let e as APIError where e.needPin || e.needPassword {
            let retry = pin != nil || password != nil
            ask = ProfilesView.SecretRequest(profile: p, password: e.needPassword, message: retry ? e.message : nil)
        } catch {
            ask = nil
            self.error = error.localizedDescription
        }
    }
}
