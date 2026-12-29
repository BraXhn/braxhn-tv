import SwiftUI

#if os(tvOS)
import UIKit

/// Apple TV: märker ett klick (mittknappen) på flikraden. Flikarna väljs med fokus, så SwiftUI säger inget när man
/// klickar på fliken man redan står i. Vyn letar upp flikraden i fönstret och lyssnar på klick där, utan att ta dem
/// ifrån flikraden (fokus går ner till sidan som vanligt).
struct TabReselectHook: UIViewRepresentable {
    let onClick: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onClick: onClick) }

    func makeUIView(context: Context) -> UIView {
        let v = Finder()
        v.coordinator = context.coordinator
        v.isUserInteractionEnabled = false
        return v
    }

    func updateUIView(_ uiView: UIView, context: Context) { context.coordinator.onClick = onClick }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var onClick: () -> Void
        weak var bar: UITabBar?
        init(onClick: @escaping () -> Void) { self.onClick = onClick }

        func attach(in window: UIWindow) {
            guard bar == nil, let tabs = Self.tabController(window.rootViewController) else { return }
            let tap = UITapGestureRecognizer(target: self, action: #selector(clicked))
            tap.allowedPressTypes = [NSNumber(value: UIPress.PressType.select.rawValue)]
            tap.cancelsTouchesInView = false
            tap.delegate = self
            tabs.tabBar.addGestureRecognizer(tap)
            bar = tabs.tabBar
        }

        @objc func clicked() { onClick() }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        static func tabController(_ vc: UIViewController?) -> UITabBarController? {
            guard let vc else { return nil }
            if let t = vc as? UITabBarController { return t }
            for c in vc.children { if let t = tabController(c) { return t } }
            return tabController(vc.presentedViewController)
        }
    }

    /// Letar när vyn kommit in i fönstret (flikraden finns då), och en gång till strax efter
    final class Finder: UIView {
        weak var coordinator: Coordinator?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let w = window else { return }
            coordinator?.attach(in: w)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                if let w = self?.window { self?.coordinator?.attach(in: w) }
            }
        }
    }
}
#endif
