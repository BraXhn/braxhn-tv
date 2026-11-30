package net.braxhn.tv

import kotlinx.serialization.Serializable
import net.braxhn.tv.ListenMenuCore.Call

// Menyn för en film eller ett avsnitt i Fortsätt titta, utan Android (testas på JVM i WatchMenuCoreTest.kt):
// Markera som sedd, Markera som osedd/ej påbörjad och Ta bort från Fortsätt titta, med Ångra. Samma mönster som
// ListenMenuCore.kt, med filmernas anrop POST /api/items/:id/watched {watched} och …/continue {hide, position?}
// (server/routes/library.js). Servern skickar inget prev för filmer, så Ångra gör som webbens kortmeny
// (web/js/ui/cardmenu.js): läget före ändringen tas ur kortet i hyllan. Vyn och anropen ligger i Extras.kt.

/** Svaret på /api/items/:id/continue med hide: true (positionen servern nollställde). /watched svarar bara ok. */
@Serializable data class WatchReply(val ok: Boolean = false, val position: Double? = null)

object WatchMenuCore {
    enum class Choice { WATCHED, UNWATCHED, REMOVE }

    /** Menyns val, i den ordning de visas: bara filmer och avsnitt (det /continue tar emot), annars ingen meny */
    fun choices(kind: String): List<Choice> = if (kind == "movie" || kind == "episode") Choice.entries else emptyList()

    /** Andra valet heter Markera som osedd för en sedd titel man ser om, annars Markera som ej påbörjad */
    fun unwatchedIsNotStarted(watched: Boolean?): Boolean = watched != true

    /** Postens nyckel i hyllan (samma id kan inte ligga två gånger i Fortsätt titta) */
    fun key(id: Int) = "item:$id"

    /** Anropet för ett val, eller null för en titel utan meny (serie m.m.) */
    fun call(choice: Choice, kind: String, id: Int): Call? {
        if (choices(kind).isEmpty()) return null
        val b = "/api/items/$id"
        return when (choice) {
            Choice.WATCHED -> Call("$b/watched", mapOf("watched" to true))
            Choice.UNWATCHED -> Call("$b/watched", mapOf("watched" to false))
            Choice.REMOVE -> Call("$b/continue", mapOf("hide" to true))
        }
    }

    /**
     * Anropen som ångrar valet, i ordning. watched och position är kortets läge före valet (MediaItem i hyllan).
     * Sedd/osedd: tillbaka till förra markeringen och sedan positionen (servern sätter den bara om den nu är 0).
     * Ta bort: visa igen (serien slutar vara dold) med positionen servern nollställde, annars kortets.
     */
    fun undo(choice: Choice, kind: String, id: Int, watched: Boolean?, position: Double?, reply: WatchReply = WatchReply()): List<Call> {
        if (choices(kind).isEmpty()) return emptyList()
        val b = "/api/items/$id"
        return when (choice) {
            Choice.WATCHED, Choice.UNWATCHED -> buildList {
                add(Call("$b/watched", mapOf("watched" to (watched == true))))
                val p = position ?: 0.0
                if (p > 0) add(Call("$b/continue", mapOf("hide" to false, "position" to p)))
            }
            Choice.REMOVE -> {
                val p = reply.position ?: position ?: 0.0
                listOf(Call("$b/continue", if (p > 0) mapOf("hide" to false, "position" to p) else mapOf("hide" to false)))
            }
        }
    }
}
