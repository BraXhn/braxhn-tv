// Enkel inloggning i systemets inloggningsflik (ASWebAuthenticationSession). Bara iPhone och iPad: Apple TV har ingen
// webbläsare – där loggar man in med kod. Reglerna (state, kodens form): SsoCore.swift; inloggningssidan: Views.swift.
#if os(iOS)
import AuthenticationServices
import UIKit

final class SsoBrowser: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = SsoBrowser()
    private var running: ASWebAuthenticationSession?

    /// Öppnar adressen och väntar tills fliken går till net.braxhn.tv://… (adressen returneras) eller stängs (nil).
    /// Fliken delar Safaris kakor, så en inloggning hos leverantören som redan finns kan användas.
    @MainActor
    func open(_ url: URL) async throws -> URL? {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<URL?, Error>) in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: SsoCore.scheme) { [weak self] callback, error in
                self?.running = nil
                if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { cont.resume(returning: nil); return }
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: callback)
            }
            s.presentationContextProvider = self
            running = s
            if !s.start() { running = nil; cont.resume(throwing: APIError(message: L("Inloggningen misslyckades"))) }
        }
    }

    /// Fönstret som fliken visas över (anropas av systemet på huvudtråden)
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        return windows.first { $0.isKeyWindow } ?? windows.first ?? ASPresentationAnchor()
    }
}
#endif

/// Felkoderna från enkel inloggning (samma texter som webbens inloggningssida, web/js/views/login.js)
func ssoErrorText(_ code: String) -> String {
    switch code {
    case "denied": return L("Inloggningen avbröts hos leverantören.")
    case "token": return L("Inloggningen kunde inte verifieras. Kontrollera att klockan går rätt på servern och hos leverantören, eller be administratören titta i säkerhetsloggen.")
    case "provider": return L("Leverantören för enkel inloggning svarar inte just nu – försök igen om en stund.")
    case "groups": return L("Ditt konto är inte med i någon grupp som får använda BraXhn TV.")
    case "email": return L("Din e-postadress är inte tillåten på den här servern.")
    case "noaccount": return L("Det finns inget konto kopplat till din inloggning – be administratören att skapa ett eller koppla ditt konto.")
    case "linked": return L("Användaren hos leverantören är redan kopplad till ett annat konto.")
    case "remote": return L("Ditt konto får bara användas på hemnätverket")
    case "2fa": return L("Tvåstegsverifiering krävs för inloggning utanför hemmet. Aktivera den under Mitt konto från hemnätet.")
    case "disabled": return L("Den här inloggningen är avstängd.")
    case "blocked": return L("För många försök – vänta en stund och försök igen")
    default: return L("Inloggningen gick ut eller startades i en annan webbläsare – försök igen.")
    }
}
