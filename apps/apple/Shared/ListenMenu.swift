import SwiftUI

// Menyn i Fortsätt lyssna och Fortsätt titta (håll inne kortet på iPhone/iPad, håll inne Välj på Apple TV) och
// knapparna på bokens sida och titelsidan: Markera som färdig/sedd, Markera som ej påbörjad/osedd och Ta bort från
// Fortsätt lyssna/titta, med Ångra i en rad ovanför flikarna. Anropen och Ångra-stegen: ListenMenuCore.swift.

/// Gör valen och håller Ångra. generation ökar efter varje val och Ångra, så att vyerna laddar om (hyllan, listorna).
@MainActor
final class ListenActions: ObservableObject {
    static let shared = ListenActions()

    struct Offer: Identifiable {
        let id = UUID()
        let text: String
        let undo: [ListenCall]
        /// Inloggningen som gjorde valet: Ångra gäller bara den (inte efter profilbyte eller utloggning)
        let owner: String?
    }

    @Published private(set) var offer: Offer?
    @Published private(set) var generation = 0
    private var hideTask: Task<Void, Never>?

    /// Gör valet. false = det gick inte (felet visas), så att ett kort som tagits bort kan läggas tillbaka.
    /// before = läget före för filmer och avsnitt (ListenPrev.item): servern skickar det inte, men Ångra behöver det.
    @discardableResult
    func run(_ choice: ListenChoice, kind: ListenKind, id: Int, model: AppModel, before: ListenPrev? = nil) async -> Bool {
        let c = ListenMenuCore.call(choice, kind: kind, id: id)
        // Spelas den just nu skulle nästa sparade position ta tillbaka den: stoppa utan att spara (inte för Ta bort –
        // den som lyssnar vidare ska få tillbaka den i hyllan, som servern gör). Filmerna spelas inte i ljudspelaren.
        let sp = SpokenPlayer.shared
        if choice != .remove, kind != .item, let t = sp.track, t.id == id, (t.kind == .book) == (kind == .book) { sp.stop(saving: false) }
        let data: Data
        do { data = try await model.post(c.path, c.body) } catch {
            if !isCancellation(error) { model.notice = error.localizedDescription }
            return false
        }
        // Läget före (prev) behövs för att ångra färdig/ej påbörjad; positionen i svaret för att ångra Ta bort
        let prev = c.watched == nil ? nil : (before ?? (try? JSONDecoder().decode(ListenWatchedReply.self, from: data))?.prev)
        let removedAt = c.hide == true ? (try? JSONDecoder().decode(ListenHideReply.self, from: data))?.position : nil
        let undo = ListenMenuCore.undo(choice, kind: kind, id: id, prev: prev, removedAt: removedAt)
        show(Offer(text: Self.text(choice, kind, done: before?.done == true), undo: undo, owner: model.token))
        generation += 1
        return true
    }

    func undo(model: AppModel) async {
        guard let o = offer, o.owner == model.token else { offer = nil; return }
        dismiss()
        do { for c in o.undo { try await model.post(c.path, c.body) } } catch {
            if !isCancellation(error) { model.notice = error.localizedDescription }
        }
        generation += 1
    }

    func dismiss() {
        hideTask?.cancel()
        offer = nil
    }

    private func show(_ o: Offer) {
        offer = o
        hideTask?.cancel()
        hideTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled, self?.offer?.id == o.id else { return }
            self?.offer = nil
        }
    }

    /// done = den var färdig/sedd före valet (för filmerna: osedd i stället för ej påbörjad)
    static func text(_ c: ListenChoice, _ kind: ListenKind, done: Bool = false) -> String {
        if kind == .item {
            switch c {
            case .finished: return L("Markerad som sedd")
            case .notStarted: return done ? L("Markerad som osedd") : L("Markerad som ej påbörjad")
            case .remove: return L("Borttagen från Fortsätt titta")
            }
        }
        switch c {
        case .finished: return kind == .book ? L("Markerad som färdig") : L("Markerat som färdigt")
        case .notStarted: return kind == .book ? L("Markerad som ej påbörjad") : L("Markerat som ej påbörjat")
        case .remove: return L("Borttagen från Fortsätt lyssna")
        }
    }

    static func title(_ c: ListenChoice, _ kind: ListenKind = .book, done: Bool = false) -> String {
        if kind == .item {
            switch c {
            case .finished: return L("Markera som sedd")
            case .notStarted: return done ? L("Markera som osedd") : L("Markera som ej påbörjad")
            case .remove: return L("Ta bort från Fortsätt titta")
            }
        }
        switch c {
        case .finished: return L("Markera som färdig")
        case .notStarted: return L("Markera som ej påbörjad")
        case .remove: return L("Ta bort från Fortsätt lyssna")
        }
    }

    static func symbol(_ c: ListenChoice) -> String {
        switch c {
        case .finished: return "checkmark.circle"
        case .notStarted: return "arrow.counterclockwise"
        case .remove: return "xmark.circle"
        }
    }

    /// Vyerna som följer generation läser om (filmspelaren när positionen sparats, Player.swift stopReporting)
    func refresh() { generation += 1 }
}

/// Valen i en kontextmeny (.contextMenu { ListenMenuItems(…) }). changed(true) när valet görs, changed(false) om det
/// inte gick – hyllan tar bort kortet direkt och lägger tillbaka det vid fel. model skickas med (inte @EnvironmentObject):
/// menyns innehåll ritas utanför kortets vy. Filmer och avsnitt: kind .item, done = sedd.
struct ListenMenuItems: View {
    let model: AppModel
    let kind: ListenKind
    let id: Int
    let position: Double
    let done: Bool
    var inShelf = false
    var changed: ((Bool) -> Void)? = nil

    var body: some View {
        ForEach(ListenMenuCore.choices(position: position, done: done, inShelf: inShelf, kind: kind), id: \.self) { c in
            Button(role: c == .remove ? ButtonRole.destructive : nil) {
                changed?(true)
                Task {
                    let before = kind == .item ? ListenPrev.item(position: position, watched: done) : nil
                    let ok = await ListenActions.shared.run(c, kind: kind, id: id, model: model, before: before)
                    if !ok { changed?(false) }
                }
            } label: {
                Label(ListenActions.title(c, kind, done: done), systemImage: ListenActions.symbol(c))
            }
        }
    }
}

/// Raden efter ett val: vad som hände och Ångra (försvinner efter 8 s). På Apple TV får Ångra fokus.
struct ListenUndoBar: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var la = ListenActions.shared
    @FocusState private var focusUndo: Bool

    var body: some View {
        if let o = la.offer, o.owner == model.token {
            HStack(spacing: 12) {
                Text(o.text).font(.subheadline.weight(.semibold)).lineLimit(2)
                Spacer()
                if !o.undo.isEmpty {
                    Button("Ångra") { Task { await la.undo(model: model) } }
                        .foregroundStyle(accent)
                        .focused($focusUndo)
                }
                Button { la.dismiss() } label: { Image(systemName: "xmark") }
                    .accessibilityLabel(Text("Stäng"))
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
            .padding(.horizontal, 10)
            .id(o.id)
            #if os(tvOS)
            // Kortet som valet gällde är borta: fokus på Ångra (som Nästa avsnitt-kortet i spelaren)
            .onAppear { if !o.undo.isEmpty { DispatchQueue.main.async { focusUndo = true } } }
            #endif
        }
    }
}
