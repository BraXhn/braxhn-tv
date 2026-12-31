import Foundation

// Radera mitt konto i appen (Apples regel 5.1.1(v)), med samma servervägar och regler som webben
// (web/js/views/privacy.js, server/routes/privacy.js). Ren logik utan SwiftUI: vem som ser knappen, hur kontot
// bekräftas och vad serverns fel betyder. Texterna väljs här som fall och översätts i AccountDelete.swift (L("…")).
// Testas i Tests/AccountDeleteCoreTests.swift (målet CoreTests).
//
//   GET    /api/privacy → { canDeleteSelf, hasPassword, … } (canDeleteSelf: vanligt huvudkonto, inte administratör
//                         eller profil; hasPassword: false för konton som enkel inloggning skapat)
//   DELETE /api/me { password } eller { confirm: <kontots namn> } → 200 { ok }, annars 400 { error, code } med code
//                         profile, admin, wrong_password eller wrong_name (äldre servrar: bara error), 429 vid spärren.
//                         Servrar utan vägen svarar 404.

/// Det appen läser ur GET /api/privacy (resten av svaret används bara av webben). Saknas fälten är servern för gammal.
struct PrivacyInfo: Decodable, Equatable {
    var canDeleteSelf: Bool? = nil
    var hasPassword: Bool? = nil
}

enum AccountDeleteCore {
    /// Vad Inställningar visar för den inloggade
    enum Access: Equatable {
        /// Barnprofil: ingenting (en vuxen tar bort profilen)
        case hidden
        /// Knappen Radera mitt konto
        case allowed
        /// Administratör (även serverns ägare): förklaringen att en annan administratör tar bort kontot
        case admin
        /// Profil under ett huvudkonto: förklaringen att huvudkontot tar bort profilen
        case profile
        /// Servern saknar vägen: förklaringen att servern behöver uppdateras
        case serverTooOld
        /// Inget svar än (eller inget nät): knappen visas, och vyn frågar servern igen
        case unknown
    }

    /// Hur kontot bekräftas: med lösenordet, eller (konton från enkel inloggning) med kontots namn
    enum Confirm: Equatable {
        case password
        case name
    }

    /// Vad ett misslyckat DELETE /api/me betyder
    enum Failure: Equatable {
        case wrongPassword
        case wrongName
        case admin
        case profile
        case tooMany
        case serverTooOld
        case noConnection
        /// Serverns egen förklaring (redan på profilens språk), eller ingen alls
        case other(String?)
    }

    /// Vem som ser knappen. privacy = svaret på GET /api/privacy (nil = inget svar), status = HTTP-status när
    /// anropet misslyckades (0 = inget svar alls). En barnprofil ser aldrig något; en administratör får alltid
    /// förklaringen, även när servern inte svarar.
    static func access(kid: Bool?, isAdmin: Bool, privacy: PrivacyInfo?, status: Int = 0) -> Access {
        if kid == true { return .hidden }
        if let p = privacy {
            guard let can = p.canDeleteSelf else { return isAdmin ? .admin : .serverTooOld }
            if can { return .allowed }
            return isAdmin ? .admin : .profile
        }
        if isAdmin { return .admin }
        return status == 404 ? .serverTooOld : .unknown
    }

    /// Lösenord om servern inte sagt något annat (äldre svar utan hasPassword)
    static func confirm(_ p: PrivacyInfo?) -> Confirm {
        p?.hasPassword == false ? .name : .password
    }

    /// Kroppen till DELETE /api/me
    static func body(_ c: Confirm, _ value: String) -> [String: String] {
        switch c {
        case .password: return ["password": value]
        case .name: return ["confirm": value.trimmingCharacters(in: .whitespacesAndNewlines)]
        }
    }

    /// Får knappen Radera kontot tryckas? Något måste vara ifyllt (namnet utan blanksteg runt)
    static func canSubmit(_ c: Confirm, _ value: String) -> Bool {
        switch c {
        case .password: return !value.isEmpty
        case .name: return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    /// Serverns svar → vad som gick fel. code går före status; äldre servrar utan code får sin egen text.
    static func failure(status: Int, code: String?, message: String?) -> Failure {
        switch code {
        case "wrong_password": return .wrongPassword
        case "wrong_name": return .wrongName
        case "admin": return .admin
        case "profile": return .profile
        default: break
        }
        switch status {
        case 0: return .noConnection
        case 429: return .tooMany
        // Ingen sådan väg (äldre server: "Okänd endpoint"); 405 om något framför servern stoppar DELETE
        case 404, 405, 501: return .serverTooOld
        default: return .other(message.flatMap { $0.isEmpty ? nil : $0 })
        }
    }

    /// Ska fältet tömmas efter felet (fel lösenord eller namn, så att man skriver om)?
    static func clearsField(_ f: Failure) -> Bool {
        f == .wrongPassword || f == .wrongName
    }
}
