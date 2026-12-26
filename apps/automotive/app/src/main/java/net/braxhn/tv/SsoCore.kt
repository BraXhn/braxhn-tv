package net.braxhn.tv

import kotlinx.serialization.Serializable
import java.net.URLDecoder

// Enkel inloggning (OIDC, t.ex. Authentik eller Authelia) i appen. Samma regler som Expo-appen (apps/expo/src/ssocore.ts)
// och iOS-appen (SsoCore.swift). Inget Android här, så att reglerna testas på JVM (app/src/test/.../SsoCoreTest.kt).
//
// Flödet (server/routes/sso.js):
//   1. POST /api/sso/app/begin { provider, redirect = REDIRECT } → { url, state, secret }. secret stannar i appen.
//   2. url öppnas i webbläsaren. Efter inloggningen hos leverantören skickar servern webbläsaren till
//      net.braxhn.tv://sso?code=…&state=… (eller ?error=…&state=…), som manifestet skickar till MainActivity.
//   3. Appen kontrollerar att state är dess egen (result) och löser in koden: POST /api/sso/app/redeem
//      { code, secret } → { token, user }. Ingen token står någonsin i en adress.

/** GET /api/sso/providers (utan inloggning). app = servern kan logga in appar; äldre servrar saknar fältet. */
@Serializable data class SsoProviders(val providers: List<SsoProvider> = emptyList(), val app: Boolean = false)
@Serializable data class SsoProvider(val id: Int = 0, val name: String = "", val kind: String = "")
/** POST /api/sso/app/begin */
@Serializable data class SsoBegin(val url: String = "", val state: String = "", val secret: String = "")

/** Svaret från webbläsaren: koden att lösa in, eller serverns felkod */
sealed class SsoResult {
    data class Code(val code: String) : SsoResult()
    data class Failed(val error: String) : SsoResult()
}

object SsoCore {
    /** Appens egen adress tillbaka (manifestets intent-filter); servern godtar bara de adresser den känner till */
    const val REDIRECT = "net.braxhn.tv://sso"

    /** Felkoderna från servern som har en egen text (övriga visas som "state": försök igen) */
    val ERRORS = listOf("state", "denied", "token", "provider", "groups", "email", "noaccount", "linked", "remote", "2fa", "disabled", "blocked")

    private val CODE = Regex("^[a-f0-9]{64}$")
    private val STATE = Regex("^[\\w-]{32}$")
    private val ERROR = Regex("^[\\w-]{1,40}$")
    private val URL = Regex("^https?://\\S+$", RegexOption.IGNORE_CASE)

    /** Knapparna på inloggningssidan: bara OIDC-leverantörer och bara när servern kan logga in appar */
    fun buttons(r: SsoProviders?): List<SsoProvider> =
        if (r == null || !r.app) emptyList() else r.providers.filter { it.kind == "oidc" && it.id > 0 && it.name.isNotBlank() }

    /** Ser svaret från begin ut som serverns? Annars öppnas ingenting. */
    fun beginOk(b: SsoBegin?): Boolean = b != null && URL.matches(b.url) && STATE.matches(b.state) && CODE.matches(b.secret)

    /**
     * Adressen som appen öppnades med: koden eller felkoden, men bara för den inloggning appen själv startade (state).
     * Allt annat (en annan adress, fel eller saknat state, en kod i fel form) ger null och ignoreras.
     */
    fun result(url: String?, state: String?): SsoResult? {
        if (url == null || state.isNullOrEmpty()) return null
        if (!url.lowercase().startsWith("$REDIRECT?")) return null
        val q = HashMap<String, String>()
        for (part in url.substring(REDIRECT.length + 1).substringBefore('#').split('&')) {
            val i = part.indexOf('=')
            if (i <= 0) continue
            try { q[URLDecoder.decode(part.substring(0, i), "UTF-8")] = URLDecoder.decode(part.substring(i + 1), "UTF-8") }
            catch (e: IllegalArgumentException) { return null }
        }
        if (q["state"] != state) return null
        val code = q["code"]
        if (code != null && CODE.matches(code)) return SsoResult.Code(code)
        val error = q["error"]
        if (error != null && ERROR.matches(error)) return SsoResult.Failed(error)
        return null
    }

    /** Felkoden som har en text i appen */
    fun errorCode(e: String): String = if (e in ERRORS) e else "state"
}
