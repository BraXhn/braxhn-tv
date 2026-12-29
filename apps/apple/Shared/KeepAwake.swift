import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// Håller skärmen vaken medan något visas i helskärm och spelar: Nu spelas för musik och ljudböcker och låttexten.
// På Apple TV startar annars skärmsläckaren och till sist viloläget efter en stund, fast musiken spelar och man vill
// se omslaget eller texten. När musiken pausas, eller vyn stängs, gäller systemets vanliga tider igen.
// Flera vyer kan be om det samtidigt (låttexten ovanpå Nu spelas): skärmen hålls vaken så länge någon av dem vill.

@MainActor
enum KeepAwake {
    private static var holders = Set<UUID>()

    static func set(_ id: UUID, awake: Bool) {
        if awake { holders.insert(id) } else { holders.remove(id) }
        #if os(tvOS)
        UIApplication.shared.isIdleTimerDisabled = !holders.isEmpty
        #endif
    }
}

private struct KeepAwakeModifier: ViewModifier {
    let active: Bool
    @State private var id = UUID()
    @State private var visible = false

    func body(content: Content) -> some View {
        content
            .onAppear { visible = true; KeepAwake.set(id, awake: active) }
            .onDisappear { visible = false; KeepAwake.set(id, awake: false) }
            .onChange(of: active) { a in if visible { KeepAwake.set(id, awake: a) } }
    }
}

extension View {
    /// Skärmsläckaren och viloläget väntar medan vyn syns och active är sant (Apple TV)
    func keepAwake(while active: Bool) -> some View { modifier(KeepAwakeModifier(active: active)) }
}
