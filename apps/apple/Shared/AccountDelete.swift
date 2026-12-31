import SwiftUI

// Radera mitt konto (Apples regel 5.1.1(v)) i Inställningar på iPhone, iPad och Apple TV: samma vägar och regler som
// webbens Integritet (web/js/views/privacy.js). Vem som ser knappen och vad felen betyder: AccountDeleteCore.swift.
// Flödet: raden Radera mitt konto → vad som raderas → lösenordet (eller kontots namn för konton från enkel
// inloggning) → en sista fråga → DELETE /api/me → appen loggar ut och tar bort det som sparats för kontot på enheten.

/// Avsnittet i Inställningar (under Logga ut). Barnprofiler ser ingenting.
struct AccountDeleteSection: View {
    @EnvironmentObject var model: AppModel
    @State private var privacy: PrivacyInfo?
    @State private var status = 0

    private var access: AccountDeleteCore.Access {
        AccountDeleteCore.access(kid: model.user?.kid, isAdmin: model.user?.is_admin == 1, privacy: privacy, status: status)
    }

    var body: some View {
        Group {
            if access != .hidden {
                Section {
                    NavigationLink(destination: AccountDeleteView(privacy: privacy)) {
                        Text("Radera mitt konto")
                            .foregroundStyle(access == .allowed || access == .unknown ? Color.red : Color.secondary)
                    }
                } footer: {
                    switch access {
                    case .admin: Text("Ett administratörskonto tas bort av en annan administratör.")
                    case .profile: Text("En profil tas bort av huvudkontot under Profiler i hushållet.")
                    case .serverTooOld: Text("Servern behöver uppdateras för att kontot ska kunna raderas i appen.")
                    default: Text("Kontot och alla profiler i hushållet raderas från servern.")
                    }
                }
            }
        }
        .task(id: model.user?.id ?? 0) { await load() }
    }

    private func load() async {
        guard model.user != nil, model.user?.kid != true else { return }
        do { privacy = try await model.get("/api/privacy"); status = 200 }
        catch let e as APIError { privacy = nil; status = e.status }
        catch { privacy = nil; status = 0 }
    }
}

/// Sidan Radera mitt konto: förklaringen, bekräftelsen och raderingen
struct AccountDeleteView: View {
    @EnvironmentObject var model: AppModel
    @State var privacy: PrivacyInfo?
    @State private var status = 0
    @State private var loading = false
    @State private var value = ""
    @State private var askLast = false
    @State private var busy = false
    @State private var error: String?

    private var access: AccountDeleteCore.Access {
        AccountDeleteCore.access(kid: model.user?.kid, isAdmin: model.user?.is_admin == 1, privacy: privacy, status: status)
    }
    private var confirm: AccountDeleteCore.Confirm { AccountDeleteCore.confirm(privacy) }

    var body: some View {
        List {
            switch access {
            case .allowed: form
            case .admin:
                Section {
                    Text("Ett administratörskonto kan inte radera sig självt, så att servern aldrig blir utan någon som sköter den.").tvFocusable()
                    Text("Be en annan administratör ta bort kontot under Administration → Användare i webbläsaren. Är du den enda administratören kan du först göra någon annan till administratör. Vill du ta bort allt: avinstallera servern, då försvinner allt som sparats på den.")
                        .foregroundStyle(.secondary).tvFocusable()
                }
            case .profile:
                Section {
                    Text("Du är inloggad på en profil som hör till ett huvudkonto. En profil tas bort av huvudkontot under Profiler i hushållet.").tvFocusable()
                    Text("Vill du radera hela kontot: byt till huvudkontot med Byt profil och radera det här.").foregroundStyle(.secondary).tvFocusable()
                }
            case .serverTooOld:
                Section {
                    Text("Servern är för gammal för att radera konton från appen.").tvFocusable()
                    Text("Be serverns administratör att uppdatera BraXhn TV, eller att ta bort ditt konto under Administration → Användare.")
                        .foregroundStyle(.secondary).tvFocusable()
                }
            case .unknown, .hidden:
                Section {
                    if loading {
                        HStack(spacing: 10) { ProgressView(); Text("Frågar servern …") }
                    } else {
                        Text("Kunde inte nå servern. Kontrollera anslutningen och försök igen.").tvFocusable()
                        Button("Försök igen") { Task { await load() } }
                    }
                }
            }
        }
        .navigationTitle("Radera mitt konto")
        .task { if privacy == nil { await load() } }
        .confirmationDialog("Radera kontot för gott?", isPresented: $askLast, titleVisibility: .visible) {
            Button("Radera kontot", role: .destructive) { Task { await erase() } }
            Button("Avbryt", role: .cancel) {}
        } message: {
            Text("Det går inte att ångra.")
        }
    }

    @ViewBuilder private var form: some View {
        Section {
            Text("Det här raderas från servern för gott:").tvFocusable()
            Label("Kontot och alla profiler i hushållet, även barnprofiler", systemImage: "person.2")
            Label("Var du är i filmer, serier, böcker och musik, betyg, listor och favoriter", systemImage: "list.bullet")
            Label("Historik, inställningar, omdömen, feedback och inloggningar på alla enheter", systemImage: "clock")
            Label("Allt som laddats ner från servern till den här enheten", systemImage: "arrow.down.circle")
        } header: {
            Text("Vad raderas?")
        } footer: {
            Text("Det går inte att ångra. Filmerna, serierna och musiken på servern finns kvar – de hör till servern, inte till kontot.")
        }
        Section {
            switch confirm {
            case .password:
                SecureField("Lösenord", text: $value)
                    .textContentType(.password)
                    .submitLabel(.done)
            case .name:
                TextField("Kontots namn", text: $value)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        } header: {
            Text("Bekräfta")
        } footer: {
            switch confirm {
            case .password: Text("Skriv ditt lösenord för att bekräfta att det är du.")
            case .name: Text(String(format: L("Kontot loggar in med enkel inloggning och har inget eget lösenord. Skriv kontots namn, %@, för att bekräfta."), model.user?.name ?? ""))
            }
        }
        if let error {
            Section { Text(error).foregroundStyle(.red).tvFocusable() }
        }
        Section {
            Button(role: .destructive) { askLast = true } label: {
                HStack { if busy { ProgressView() }; Text("Radera kontot") }.frame(maxWidth: .infinity)
            }
            .disabled(busy || !AccountDeleteCore.canSubmit(confirm, value))
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do { privacy = try await model.get("/api/privacy"); status = 200 }
        catch let e as APIError { status = e.status }
        catch { status = 0 }
    }

    private func erase() async {
        guard !busy, AccountDeleteCore.canSubmit(confirm, value) else { return }
        busy = true; error = nil
        defer { busy = false }
        do {
            try await model.deleteWithBody("/api/me", AccountDeleteCore.body(confirm, value))
        } catch {
            let e = error as? APIError
            let f = AccountDeleteCore.failure(status: e?.status ?? 0, code: e?.code, message: e?.message)
            if AccountDeleteCore.clearsField(f) { value = "" }
            self.error = Self.text(f)
            return
        }
        await AccountErase.finish(model)
    }

    /// Felet på enkel svenska, med vad man ska göra
    static func text(_ f: AccountDeleteCore.Failure) -> String {
        switch f {
        case .wrongPassword: return L("Lösenordet stämmer inte. Skriv lösenordet du loggar in med och försök igen.")
        case .wrongName: return L("Namnet stämmer inte. Skriv kontots namn precis som det står under Inställningar → Inloggad som.")
        case .admin: return L("Ett administratörskonto kan inte radera sig självt. Be en annan administratör ta bort kontot under Administration → Användare.")
        case .profile: return L("En profil tas bort av huvudkontot under Profiler i hushållet. Byt till huvudkontot för att radera hela kontot.")
        case .tooMany: return L("För många försök. Vänta en stund och försök igen.")
        case .serverTooOld: return L("Servern är för gammal för att radera konton från appen. Be serverns administratör att uppdatera BraXhn TV.")
        case .noConnection: return L("Kunde inte nå servern. Kontrollera anslutningen och försök igen.")
        case .other(let m): return m ?? L("Något gick fel. Försök igen.")
        }
    }
}

/// Efter raderingen: allt som sparats för kontot på enheten tas bort och appen visar inloggningen
@MainActor
enum AccountErase {
    /// Köerna som väntar på nätet (PendingPositions, PendingScreenTime, PendingListens) sparas per server och profil
    static let pendingPrefixes = ["progress.", "screenlog.", "listens."]

    static func finish(_ model: AppModel) async {
        let server = model.server
        // Ljudbok eller podd som spelas slutar, utan att positionen sparas (kontot finns inte längre)
        SpokenPlayer.shared.stop(saving: false)
        let d = UserDefaults.standard
        for k in d.dictionaryRepresentation().keys {
            for p in pendingPrefixes where k.hasPrefix(p) && DownloadScope.ofServer(String(k.dropFirst(p.count)), server: server) {
                d.removeObject(forKey: k)
            }
        }
        d.removeObject(forKey: "recentSearches")
        #if os(iOS)
        AudioDownloads.shared.removeServer(server)
        Downloads.shared.removeServer(server)
        #endif
        ImageStore.shared.removeAll()
        URLCache.shared.removeAllCachedResponses()
        // Token och bildtoken i nyckelringen tas bort; inloggningsvyn visas när token är borta (RootView)
        model.logout()
        // Musiken som spelades stängs (kön hör till kontot som inte finns längre)
        await MusicPlayer.shared.restore(model: model)
    }
}
