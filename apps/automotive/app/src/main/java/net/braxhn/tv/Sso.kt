package net.braxhn.tv

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import kotlinx.coroutines.flow.MutableStateFlow

// Enkel inloggning i webbläsaren (regler i SsoCore.kt): inloggningen som pågår och adressen som webbläsaren skickar
// tillbaka. Manifestet skickar net.braxhn.tv://sso till MainActivity (onCreate/onNewIntent → from), och
// inloggningssidan (LoginScreen i MainActivity.kt) löser in koden.
object Sso {
    /** Inloggningen som pågår: serverns adress, state att jämföra och nyckeln att lösa in koden med (bara i minnet) */
    data class Pending(val base: String, val state: String, val secret: String)
    @Volatile var pending: Pending? = null

    /** Adressen som appen senast öppnades med från webbläsaren (net.braxhn.tv://sso?…), tills inloggningssidan läst den */
    val returned = MutableStateFlow<String?>(null)

    fun from(intent: Intent?) {
        val data = intent?.data ?: return
        if (intent.action == Intent.ACTION_VIEW && data.scheme == "net.braxhn.tv" && data.host == "sso") returned.value = data.toString()
    }

    /** Öppnar adressen i webbläsaren (egen uppgift, så att appen ligger kvar under). false = ingen webbläsare finns. */
    fun open(ctx: Context, url: String): Boolean = try {
        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (e: ActivityNotFoundException) { false }
}
