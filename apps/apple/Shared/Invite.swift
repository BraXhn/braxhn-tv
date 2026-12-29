import SwiftUI

// Länkar som öppnar iPhone- och iPad-appen (InviteLinkCore.swift tolkar och prövar dem). Apple TV kan inte öppna
// länkar, så allt här finns bara på iPhone och iPad.
//   Inbjudan: serverns adress fylls i och formuläret Skapa ditt konto visas (GET och POST /api/invite/:token)
//   Anslut: serverns adress fylls i på inloggningssidan
// Är appen redan inloggad frågar den först om den ska logga ut (en annan server, eller ett nytt konto på samma).

#if os(iOS)
/// Inbjudan som formuläret visar
struct InviteRequest: Identifiable, Equatable {
    let server: String
    let token: String
    var id: String { token }
}

/// En fråga eller ett besked om länken. Med link: frågan om att logga ut först.
struct LinkQuestion: Identifiable {
    let id = UUID()
    let link: AppLink?
    let title: String
    let message: String
}

@MainActor
final class AppLinks: ObservableObject {
    static let shared = AppLinks()
    @Published var invite: InviteRequest?
    @Published var question: LinkQuestion?
    /// Ökas när adressen på inloggningssidan ska fyllas i: sidan byggs om och läser den sparade adressen
    @Published private(set) var generation = 0

    func open(_ url: URL, model: AppModel) {
        // Andra adresser (t.ex. inloggningsflikens egen, Sso.swift) är inte våra
        guard url.scheme?.lowercased() == InviteLinkCore.scheme else { return }
        guard let link = InviteLinkCore.parse(url) else {
            question = LinkQuestion(link: nil, title: L("Länken går inte att öppna"),
                                    message: L("Länken är trasig eller inte gjord för BraXhn TV. Be den som skickade den om en ny länk."))
            return
        }
        guard model.isLoggedIn else { use(link); return }
        let here = InviteLinkCore.label(model.server)
        let same = InviteLinkCore.sameServer(link.server, model.server)
        switch link {
        case .connect where same:
            question = LinkQuestion(link: nil, title: L("Redan ansluten"), message: String(format: L("Appen är redan ansluten till %@."), here))
        case .invite where same:
            question = LinkQuestion(link: link, title: L("Skapa ett nytt konto?"),
                                    message: String(format: L("Du är inloggad som %@. Vill du logga ut och skapa ett nytt konto med inbjudan?"), model.user?.name ?? here))
        default:
            question = LinkQuestion(link: link, title: L("Byta server?"),
                                    message: String(format: L("Appen är ansluten till %@. Vill du logga ut därifrån och ansluta till %@?"), here, InviteLinkCore.label(link.server)))
        }
    }

    /// Ja på frågan: logga ut och använd länken
    func confirmed(_ q: LinkQuestion, model: AppModel) {
        guard let link = q.link else { return }
        model.logout()
        use(link)
    }

    private func use(_ link: AppLink) {
        // Inloggningssidan (LoginView) visar den sparade adressen; ingen är inloggad, så inget annat läser den nu
        UserDefaults.standard.set(link.server, forKey: "server")
        generation += 1
        if case .invite(let s, let t) = link { invite = InviteRequest(server: s, token: t) }
    }
}

/// Länkarna tas emot där appens rotvy ligger (BraXhnTVApp.swift)
struct AppLinkHandling: ViewModifier {
    @ObservedObject var links = AppLinks.shared
    let model: AppModel

    func body(content: Content) -> some View {
        content
            .onOpenURL { links.open($0, model: model) }
            .sheet(item: $links.invite) { req in InviteView(request: req).environmentObject(model) }
            .alert(links.question?.title ?? "", isPresented: Binding(get: { links.question != nil }, set: { if !$0 { links.question = nil } }),
                   presenting: links.question) { q in
                if q.link != nil {
                    Button(L("Logga ut och fortsätt"), role: .destructive) { links.confirmed(q, model: model) }
                    Button(L("Avbryt"), role: .cancel) {}
                } else {
                    Button("OK", role: .cancel) {}
                }
            } message: { q in
                Text(q.message)
            }
    }
}

/// Skapa ditt konto med en inbjudan: namn och lösenord två gånger. Kontot får rättigheterna som administratören valt.
struct InviteView: View {
    let request: InviteRequest
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    /// Adressen där servern svarade, och inbjudan
    @State private var base: String?
    @State private var info: InviteInfo?
    @State private var loadError: String?
    @State private var name = ""
    @State private var password = ""
    @State private var repeated = ""
    @State private var error: String?
    @State private var busy = false
    private enum Field { case name, password, repeated }
    @FocusState private var field: Field?

    var body: some View {
        NavigationStack {
            Form { content }
                .navigationTitle("Skapa ditt konto")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }
        .interactiveDismissDisabled(busy)
        .task { if info == nil { await load() } }
    }

    @ViewBuilder private var content: some View {
        if let info {
            Section {
                Text(String(format: L("Du är inbjuden till BraXhn TV på %@. Välj ett namn och ett lösenord för ditt konto."),
                            InviteLinkCore.label(base ?? request.server)))
                if let e = info.expires {
                    Text(String(format: L("Inbjudan gäller till %@ och fungerar en gång."), date(e)))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if info.homeOnly == true && info.atHome == false {
                    Text("Den här inbjudan gäller bara hemma. Anslut telefonen till hemmets wifi och försök igen.")
                        .foregroundStyle(.orange)
                }
            }
            Section {
                TextField("Användarnamn", text: $name)
                    .textContentType(.username)
                    .focused($field, equals: .name)
                    .submitLabel(.next)
                    .onSubmit { field = .password }
                SecureField("Lösenord", text: $password)
                    .textContentType(.newPassword)
                    .focused($field, equals: .password)
                    .submitLabel(.next)
                    .onSubmit { field = .repeated }
                SecureField("Lösenordet igen", text: $repeated)
                    .textContentType(.newPassword)
                    .focused($field, equals: .repeated)
                    .submitLabel(.go)
                    .onSubmit { create() }
            } footer: {
                Text("Minst 10 tecken med blandade tecken, eller minst 14 tecken.")
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
            Section {
                Button { create() } label: {
                    HStack { if busy { ProgressView() }; Text("Skapa konto") }.frame(maxWidth: .infinity)
                }
                .disabled(busy)
            }
        } else if let loadError {
            Section {
                Text(loadError)
                Button("Försök igen") { Task { await load() } }
            }
        } else {
            Section {
                HStack(spacing: 10) { ProgressView(); Text("Kollar inbjudan …") }
            }
        }
    }

    private func load() async {
        loadError = nil
        do {
            let r = try await model.inviteInfo(server: request.server, token: request.token)
            base = r.server
            info = r.info
            field = .name
        } catch let e as APIError where InviteLinkCore.gone(status: e.status) {
            loadError = L("Inbjudan är ogiltig, redan använd eller har gått ut. Be den som bjöd in dig om en ny länk.")
        } catch {
            if !isCancellation(error) { loadError = error.localizedDescription }
        }
    }

    private func create() {
        guard !busy, let base else { return }
        if let p = InviteLinkCore.formProblem(name: name, password: password, repeated: repeated) {
            error = problemText(p)
            return
        }
        Task {
            busy = true; error = nil
            defer { busy = false }
            do {
                try await model.acceptInvite(server: base, token: request.token,
                                             name: name.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
                dismiss()
            } catch let e as APIError where InviteLinkCore.gone(status: e.status) {
                error = L("Inbjudan är ogiltig, redan använd eller har gått ut. Be den som bjöd in dig om en ny länk.")
            } catch let e as APIError where e.status == 409 {
                error = L("Namnet är upptaget. Välj ett annat namn.")
            } catch {
                // Serverns egen förklaring (t.ex. för svagt lösenord, bara hemnätet, tvåstegsverifiering krävs)
                if !isCancellation(error) { self.error = error.localizedDescription }
            }
        }
    }

    private func problemText(_ p: InviteLinkCore.FormProblem) -> String {
        switch p {
        case .noName: return L("Skriv ett namn för ditt konto.")
        case .longName: return L("Namnet får vara högst 64 tecken.")
        case .noPassword: return L("Välj ett lösenord.")
        case .mismatch: return L("Lösenorden är inte lika. Skriv samma lösenord två gånger.")
        }
    }

    private func date(_ unix: Double) -> String {
        let f = DateFormatter()
        f.locale = appLocale
        f.dateStyle = .long
        f.timeStyle = .none
        return f.string(from: Date(timeIntervalSince1970: unix))
    }
}
#endif
