import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Profilens PIN: punkter för inmatade siffror och en egen knappsats (1–9, 0, Radera) med stora runda knappar som på
/// iPhones låsskärm. Inget systemtangentbord behövs (iPad har ingen sifferknappsats). Med hårdvarutangentbord fungerar
/// sifferknapparna och backsteg (keyboardShortcut); håll inne punkterna för Klistra in. Allt går genom PinPadCore, så
/// bara siffror kommer in och högst 8. Apple TV: knapparna är vanliga fokuserbara knappar för fjärrkontrollen.
/// Används av SecretSheet (Home.swift).
struct PinPad: View {
    @Binding var pin: String
    /// Ökas (med animation) vid fel PIN: punkterna skakar
    var shakes: Int = 0

    #if os(tvOS)
    private let key: CGFloat = 104
    private let gap: CGFloat = 28
    #else
    private let key: CGFloat = 76
    private let gap: CGFloat = 18
    #endif

    var body: some View {
        VStack(spacing: gap + 10) {
            dotsRow
            VStack(spacing: gap) {
                ForEach([[1, 2, 3], [4, 5, 6], [7, 8, 9]], id: \.self) { row in
                    HStack(spacing: gap) {
                        ForEach(row, id: \.self) { digitKey($0) }
                    }
                }
                HStack(spacing: gap) {
                    Color.clear.frame(width: key, height: key).accessibilityHidden(true)
                    digitKey(0)
                    deleteKey
                }
            }
            #if os(tvOS)
            .focusSection()
            #endif
        }
    }

    private var dotsRow: some View {
        HStack(spacing: 14) {
            ForEach(Array(PinPadCore.dots(pin).enumerated()), id: \.offset) { _, filled in
                Circle()
                    .fill(filled ? Color.primary : Color.clear)
                    .overlay(Circle().stroke(Color.primary.opacity(0.6), lineWidth: 1.5))
                    .frame(width: 14, height: 14)
            }
        }
        .frame(minHeight: 28)
        .modifier(PinShake(amount: CGFloat(shakes)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("PIN"))
        .accessibilityValue(Text(PinPadCore.spoken(pin, tr: L)))
        #if os(iOS)
        .contentShape(Rectangle())
        .contextMenu {
            Button { pin = PinPadCore.paste(pin, UIPasteboard.general.string ?? "") } label: {
                Label("Klistra in", systemImage: "doc.on.clipboard")
            }
        }
        #endif
    }

    private func digitKey(_ d: Int) -> some View {
        Button { pin = PinPadCore.append(pin, digit: d) } label: {
            Text(verbatim: String(d))
                .font(.system(size: key * 0.42, weight: .regular, design: .rounded))
                .frame(width: key, height: key)
                .modifier(PinKeyFace())
        }
        .modifier(PinKeyButton())
        .accessibilityLabel(Text(verbatim: String(d)))
        #if os(iOS)
        .keyboardShortcut(KeyEquivalent(Character(String(d))), modifiers: [])
        #endif
    }

    private var deleteKey: some View {
        Button { pin = PinPadCore.backspace(pin) } label: {
            Image(systemName: "delete.left")
                .font(.system(size: key * 0.32))
                .frame(width: key, height: key)
                .modifier(PinKeyFace(plain: true))
        }
        .modifier(PinKeyButton())
        .disabled(pin.isEmpty)
        .accessibilityLabel(Text("Radera"))
        #if os(iOS)
        .keyboardShortcut(.delete, modifiers: [])
        #endif
    }
}

/// Rund knapp: tonad cirkel (Radera utan cirkel, som på låsskärmen)
private struct PinKeyFace: ViewModifier {
    var plain = false
    func body(content: Content) -> some View {
        content
            .background(Circle().fill(plain ? Color.clear : Color.secondary.opacity(0.22)))
            .contentShape(Circle())
    }
}

/// iPhone/iPad: knappen mörknar när den trycks. Apple TV: systemets kortstil, som lyfts och lyser vid fokus.
private struct PinKeyButton: ViewModifier {
    func body(content: Content) -> some View {
        #if os(tvOS)
        content.buttonStyle(.card)
        #else
        content.buttonStyle(PinKeyPress())
        #endif
    }
}

#if !os(tvOS)
private struct PinKeyPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.primary)
            .opacity(configuration.isPressed ? 0.55 : 1)
    }
}
#endif

/// Skakar sidledes en gång per steg i amount (heltal = stilla)
private struct PinShake: GeometryEffect {
    var amount: CGFloat
    var animatableData: CGFloat {
        get { amount }
        set { amount = newValue }
    }
    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 10 * sin(amount * .pi * 4), y: 0))
    }
}
