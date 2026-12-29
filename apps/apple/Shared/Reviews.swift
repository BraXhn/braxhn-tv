import SwiftUI

/// Omdömen på film- och seriesidan (DetailView.swift): snittet av allas stjärnor, det egna omdömet att skriva eller
/// ändra, och allas omdömen med svar i en tråd som en chatt. Reglerna och serverns svar står i ReviewsCore.swift,
/// servern i server/reviews.js. Barnprofiler läser men skriver inte (canWrite). Apple TV: samma vy, texten skrivs med
/// systemets tangentbord.
struct ReviewsSection: View {
    @EnvironmentObject var model: AppModel
    let itemId: Int
    @State private var list: ReviewList?
    @State private var failure: String?
    @State private var editing = false
    @State private var expanded: Set<Int> = []
    @State private var drafts: [Int: String] = [:]
    @State private var sending: Int?
    @State private var removing: Review?

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.m) {
            SectionHeader(title: L("Omdömen"))
            VStack(alignment: .leading, spacing: DS.Space.m) {
                if let d = list {
                    summary(d)
                    if let f = failure { Text(f).font(.footnote).foregroundStyle(.red) }
                    if d.canWrite {
                        if ReviewsCore.mine(d) == nil {
                            Button { editing = true } label: { Label("Skriv ett omdöme", systemImage: "star.bubble") }
                                .dsSecondaryButton()
                        }
                    } else {
                        Text("Barnprofiler kan läsa omdömen men inte skriva egna.").font(.footnote).foregroundStyle(.secondary)
                    }
                    ForEach(d.reviews) { r in card(r, d) }
                } else if let f = failure {
                    Text(f).font(.footnote).foregroundStyle(.secondary)
                } else {
                    SkeletonBlock(height: 60, radius: DS.Radius.large)
                }
            }
            .frame(maxWidth: 760, alignment: .leading)
            .dsPageMargin()
        }
        .task(id: itemId) { await load() }
        .sheet(isPresented: $editing) {
            ReviewEditor(itemId: itemId, existing: ReviewsCore.mine(list), maxText: list?.maxText ?? ReviewsCore.maxText) { d in list = d }
                .environmentObject(model)
        }
        .confirmationDialog(L("Ta bort omdömet?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Ta bort", role: .destructive) { if let r = removing { Task { await removeReview(r) } } }
        } message: {
            Text("Svaren i tråden försvinner också.")
        }
    }

    // MARK: Delar

    @ViewBuilder private func summary(_ d: ReviewList) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: DS.Space.s) {
            if d.count > 0, let a = d.average {
                Label(ReviewsCore.starsText(a, locale: appLocale), systemImage: "star.fill")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(.yellow)
                    .labelStyle(.titleAndIcon)
                    .accessibilityHidden(true)
            }
            Text(ReviewsCore.summary(count: d.count, average: d.average, locale: appLocale, tr: L))
                .font(.subheadline).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func card(_ r: Review, _ d: ReviewList) -> some View {
        VStack(alignment: .leading, spacing: DS.Space.s) {
            HStack(alignment: .center, spacing: DS.Space.s) {
                ReviewAvatar(name: r.by.name, own: r.mine == true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.mine == true ? L("Du") : r.by.name).font(.subheadline.weight(.semibold))
                    HStack(spacing: DS.Space.s) {
                        StarsView(value: r.stars)
                        Text(ReviewsCore.when(created: r.created, updated: r.updated, locale: appLocale, tr: L))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                // Apple TV: fjärrkontrollen kan bläddra fram till varje omdöme, även utan knappar (barnprofiler)
                .tvFocusable()
                Spacer(minLength: 0)
                if r.mine == true && d.canWrite {
                    Button("Redigera") { editing = true }
                        .font(.footnote.weight(.semibold))
                        #if os(iOS)
                        .buttonStyle(.bordered)
                        #endif
                } else if r.canDelete == true {
                    Button { removing = r } label: { Image(systemName: "trash") }
                        .accessibilityLabel(Text("Ta bort omdömet"))
                        #if os(iOS)
                        .buttonStyle(.borderless)
                        #endif
                }
            }
            if let t = r.text, !t.isEmpty {
                Text(t).font(.callout).fixedSize(horizontal: false, vertical: true)
            }
            thread(r, d)
        }
        .padding(DS.Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DS.surface, in: RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous))
        .overlay {
            if r.mine == true { RoundedRectangle(cornerRadius: DS.Radius.large, style: .continuous).stroke(DS.accent.opacity(0.5), lineWidth: 1) }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func thread(_ r: Review, _ d: ReviewList) -> some View {
        let all = r.replies ?? []
        let v = ReviewsCore.visibleReplies(all, expanded: expanded.contains(r.id))
        if !all.isEmpty || d.canWrite {
            Divider().padding(.vertical, 2)
            if v.hidden > 0 {
                Button(String(format: L("Visa alla %d svar"), all.count)) { expanded.insert(r.id) }
                    .font(.footnote.weight(.semibold))
                    #if os(iOS)
                    .buttonStyle(.plain).foregroundStyle(DS.accent)
                    #endif
            }
            ForEach(v.shown) { c in bubble(c, review: r) }
            if d.canWrite { replyField(r, max: d.maxReply ?? ReviewsCore.maxReply) }
        }
    }

    private func bubble(_ c: ReviewReply, review r: Review) -> some View {
        HStack(alignment: .top, spacing: DS.Space.s) {
            ReviewAvatar(name: c.by.name, own: c.mine == true, size: 26)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(c.by.name).font(.caption.weight(.semibold))
                    Text(ReviewsCore.when(created: c.created, locale: appLocale)).font(.caption2).foregroundStyle(.secondary)
                    if c.canDelete == true {
                        Button { Task { await removeReply(c, from: r) } } label: { Image(systemName: "xmark").font(.caption2.weight(.bold)) }
                            .accessibilityLabel(Text("Ta bort svaret"))
                            #if os(iOS)
                            .buttonStyle(.borderless).foregroundStyle(.secondary)
                            #endif
                    }
                }
                Text(c.text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(c.mine == true ? DS.accent.opacity(0.18) : DS.surfaceStrong,
                        in: ReviewBubbleShape())
            Spacer(minLength: 0)
        }
        .tvFocusable()
        .accessibilityElement(children: .combine)
    }

    private func replyField(_ r: Review, max: Int) -> some View {
        let text = Binding(get: { drafts[r.id] ?? "" }, set: { drafts[r.id] = String($0.prefix(max)) })
        return HStack(alignment: .bottom, spacing: DS.Space.s) {
            let title = r.mine == true ? L("Svara i tråden") : String(format: L("Svara %@"), r.by.name)
            #if os(tvOS)
            // Apple TV: systemets tangentbord, Klar skickar svaret
            TextField(title, text: text)
                .submitLabel(.send)
                .onSubmit { Task { await send(r) } }
            #else
            TextField(title, text: text, axis: .vertical)
                .lineLimit(1...5)
                .textFieldStyle(.roundedBorder)
            #endif
            #if os(iOS)
            Button { Task { await send(r) } } label: {
                if sending == r.id { ProgressView() } else { Image(systemName: "paperplane.fill") }
            }
            .accessibilityLabel(Text("Skicka svaret"))
            .disabled(!ReviewsCore.canSend(text.wrappedValue, max: max) || sending != nil)
            .buttonStyle(.borderedProminent)
            .tint(DS.accent)
            #endif
        }
    }

    // MARK: Anrop (varje svar är hela listan)

    @MainActor private func load() async {
        do {
            list = try await model.get("/api/items/\(itemId)/reviews")
            failure = nil
        } catch { if !isCancellation(error) && list == nil { failure = error.localizedDescription } }
    }

    @MainActor private func apply(_ data: Data) {
        if let d = try? JSONDecoder().decode(ReviewList.self, from: data) { list = d; failure = nil }
    }

    @MainActor private func send(_ r: Review) async {
        let text = ReviewsCore.trimmed(drafts[r.id] ?? "")
        guard ReviewsCore.canSend(text), sending == nil else { return }
        sending = r.id
        defer { sending = nil }
        do {
            let data = try await model.post("/api/reviews/\(r.id)/replies", ["text": text])
            apply(data)
            drafts[r.id] = ""
            expanded.insert(r.id)
        } catch { failure = error.localizedDescription }
    }

    @MainActor private func removeReply(_ c: ReviewReply, from r: Review) async {
        do {
            let data = try await model.delete("/api/reviews/\(r.id)/replies/\(c.id)")
            apply(data)
        } catch { failure = error.localizedDescription }
    }

    @MainActor private func removeReview(_ r: Review) async {
        do {
            let data = try await model.delete("/api/reviews/\(r.id)")
            apply(data)
        } catch { failure = error.localizedDescription }
        removing = nil
    }
}

/// Skriv eller ändra sitt omdöme: stjärnor (tryck två gånger för en halv) och en valfri text. Ta bort finns här också.
struct ReviewEditor: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let itemId: Int
    let existing: Review?
    let maxText: Int
    let onSaved: (ReviewList) -> Void
    @State private var stars: Double = 0
    @State private var text = ""
    @State private var busy = false
    @State private var failure: String?
    @State private var askRemove = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    StarPicker(value: $stars)
                } header: { Text("Dina stjärnor") } footer: {
                    Text("Tryck på samma stjärna igen för en halv.")
                }
                Section {
                    TextField("Vad tyckte du? (valfritt)", text: $text, axis: .vertical)
                        .lineLimit(3...10)
                        .onChange(of: text) { t in if t.count > maxText { text = String(t.prefix(maxText)) } }
                } footer: {
                    Text("Alla som får se titeln kan läsa omdömet och svara.")
                }
                if let f = failure { Section { Text(f).foregroundStyle(.red) } }
                #if os(tvOS)
                Section {
                    Button(existing == nil ? L("Publicera omdömet") : L("Spara ändringen")) { Task { await save() } }
                        .disabled(!ReviewsCore.valid(stars) || busy)
                    Button("Avbryt") { dismiss() }
                }
                #endif
                if existing != nil {
                    Section {
                        Button("Ta bort ditt omdöme", role: .destructive) { askRemove = true }
                    }
                }
            }
            .navigationTitle(existing == nil ? L("Skriv ett omdöme") : L("Ditt omdöme"))
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(existing == nil ? L("Publicera") : L("Spara")) { Task { await save() } }
                        .disabled(!ReviewsCore.valid(stars) || busy)
                }
            }
            #endif
            .confirmationDialog(L("Ta bort ditt omdöme?"), isPresented: $askRemove, titleVisibility: .visible) {
                Button("Ta bort", role: .destructive) { Task { await remove() } }
            } message: { Text("Svaren i tråden försvinner också.") }
        }
        .onAppear {
            if let e = existing { stars = e.stars; text = e.text ?? "" }
        }
        #if os(iOS)
        .presentationDetents([.medium, .large])
        #endif
    }

    @MainActor private func save() async {
        guard let payload = ReviewsCore.putBody(stars: stars, text: text) else { failure = L("Välj 1–5 stjärnor (halva stjärnor går bra)"); return }
        busy = true
        defer { busy = false }
        do {
            let data = try await model.put("/api/items/\(itemId)/reviews", payload)
            if let d = try? JSONDecoder().decode(ReviewList.self, from: data) { onSaved(d) }
            dismiss()
        } catch { failure = error.localizedDescription }
    }

    @MainActor private func remove() async {
        guard let e = existing else { return }
        do {
            let data = try await model.delete("/api/reviews/\(e.id)")
            if let d = try? JSONDecoder().decode(ReviewList.self, from: data) { onSaved(d) }
            dismiss()
        } catch { failure = error.localizedDescription }
    }
}

/// Fem stjärnor att välja: tryck på en stjärna för hela, samma igen för en halv. VoiceOver: dra upp och ned i halva steg.
struct StarPicker: View {
    @Binding var value: Double

    var body: some View {
        HStack(spacing: DS.Space.s) {
            ForEach(1...5, id: \.self) { n in
                Button { value = ReviewsCore.tap(n, current: value) } label: {
                    ReviewStar(fill: ReviewsCore.fills(value)[n - 1])
                        .font(.title)
                        .frame(minWidth: 44, minHeight: 44)
                }
                #if os(iOS)
                .buttonStyle(.plain)
                #endif
            }
            Text(value >= 1 ? ReviewsCore.starsText(value, locale: appLocale) : "")
                .font(.headline).foregroundStyle(.secondary).frame(minWidth: 32, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Dina stjärnor"))
        .accessibilityValue(Text(ReviewsCore.starsLabel(value, locale: appLocale, tr: L)))
        .accessibilityAdjustableAction { dir in
            switch dir {
            case .increment: value = ReviewsCore.step(value, up: true)
            case .decrement: value = ReviewsCore.step(value, up: false)
            @unknown default: break
            }
        }
    }
}

/// Stjärnorna som bara visas (ett omdöme i listan)
struct StarsView: View {
    let value: Double
    var body: some View {
        HStack(spacing: 1) {
            ForEach(Array(ReviewsCore.fills(value).enumerated()), id: \.offset) { _, f in ReviewStar(fill: f) }
        }
        .font(.caption)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(ReviewsCore.starsLabel(value, locale: appLocale, tr: L)))
    }
}

struct ReviewStar: View {
    let fill: ReviewsCore.Fill
    var body: some View {
        switch fill {
        case .full: Image(systemName: "star.fill").foregroundStyle(.yellow)
        case .half: Image(systemName: "star.leadinghalf.filled").foregroundStyle(.yellow)
        case .empty: Image(systemName: "star").foregroundStyle(.secondary)
        }
    }
}

/// Den runda bilden med första bokstaven i namnet (det egna i accentfärg)
struct ReviewAvatar: View {
    let name: String
    var own = false
    var size: CGFloat = 34
    var body: some View {
        Text(ReviewsCore.initial(name))
            .font(.system(size: size * 0.45, weight: .bold))
            .foregroundStyle(own ? Color.black : Color.primary)
            .frame(width: size, height: size)
            .background(own ? DS.accent : DS.surfaceStrong, in: Circle())
            .accessibilityHidden(true)
    }
}

/// Pratbubblans form: rundad utom hörnet vid bilden
struct ReviewBubbleShape: Shape {
    func path(in rect: CGRect) -> Path {
        let r = min(14, rect.height / 2), s: CGFloat = 4
        var p = Path()
        p.move(to: CGPoint(x: rect.minX + s, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX - r, y: rect.minY))
        p.addArc(center: CGPoint(x: rect.maxX - r, y: rect.minY + r), radius: r, startAngle: .degrees(-90), endAngle: .degrees(0), clockwise: false)
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - r))
        p.addArc(center: CGPoint(x: rect.maxX - r, y: rect.maxY - r), radius: r, startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false)
        p.addLine(to: CGPoint(x: rect.minX + r, y: rect.maxY))
        p.addArc(center: CGPoint(x: rect.minX + r, y: rect.maxY - r), radius: r, startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
        p.addLine(to: CGPoint(x: rect.minX, y: rect.minY + s))
        p.addArc(center: CGPoint(x: rect.minX + s, y: rect.minY + s), radius: s, startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false)
        p.closeSubpath()
        return p
    }
}
