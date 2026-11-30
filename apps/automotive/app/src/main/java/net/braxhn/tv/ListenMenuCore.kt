package net.braxhn.tv

import kotlinx.serialization.Serializable

// Menyn för en ljudbok eller ett poddavsnitt i Fortsätt lyssna, utan Android (testas på JVM i ListenMenuCoreTest.kt):
// Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna, med Ångra. Anropen är serverns
// POST …/watched och …/continue (docs/api.md, "Fortsätt lyssna: färdig, ej påbörjad och ta bort"), samma kroppar som
// filmernas, och Ångra gör som webbens kortmeny (web/js/ui/cardmenu.js). Vyn och anropen ligger i Extras.kt.

/** Läget före ändringen (prev i svaret på …/watched): finished för böcker, played för poddavsnitt */
@Serializable data class ListenPrev(val position: Double = 0.0, val finished: Boolean = false, val played: Boolean = false, val hidden: Boolean = false)

/** Svaret på …/watched (prev) och …/continue med hide: true (position, kept). Allt valfritt. */
@Serializable data class ListenReply(val ok: Boolean = false, val prev: ListenPrev? = null, val position: Double? = null, val kept: Boolean = false)

object ListenMenuCore {
    enum class Choice { FINISHED, NOT_STARTED, REMOVE }

    /** Ett anrop: POST path med en JSON-kropp av sanningsvärden och tal */
    data class Call(val path: String, val body: Map<String, Any>)

    /** Menyns val, i den ordning de visas (tomt för en okänd sorts post – då ingen meny) */
    fun choices(type: String): List<Choice> = if (base(type, 0) == null) emptyList() else Choice.entries

    /** Postens nyckel i hyllan (samma som LazyRow-nyckeln i Extras.kt) */
    fun key(type: String, id: Int) = "$type:$id"

    /** Bas-sökvägen för boken eller avsnittet, eller null för en okänd sort */
    fun base(type: String, id: Int): String? = when (type) {
        "book" -> "/api/audiobooks/book/$id"
        "podcast" -> "/api/podcasts/episodes/$id"
        else -> null
    }

    /** Anropet för ett val */
    fun call(choice: Choice, type: String, id: Int): Call? {
        val b = base(type, id) ?: return null
        return when (choice) {
            Choice.FINISHED -> Call("$b/watched", mapOf("watched" to true))
            Choice.NOT_STARTED -> Call("$b/watched", mapOf("watched" to false))
            Choice.REMOVE -> Call("$b/continue", mapOf("hide" to true))
        }
    }

    /**
     * Anropen som ångrar valet, i ordning (tom lista = Ångra går inte, t.ex. en server som inte skickar prev).
     * Färdig/ej påbörjad: tillbaka till förra markeringen, sedan positionen (servern sätter den bara om den nu är 0) och
     * till sist dold igen om posten var dold förut. Ta bort: visa igen med positionen servern behöll.
     */
    fun undo(choice: Choice, type: String, id: Int, reply: ListenReply, shelfPosition: Double = 0.0): List<Call> {
        val b = base(type, id) ?: return emptyList()
        return when (choice) {
            Choice.FINISHED, Choice.NOT_STARTED -> {
                val p = reply.prev ?: return emptyList()
                buildList {
                    add(Call("$b/watched", mapOf("watched" to (p.finished || p.played))))
                    if (p.position > 0) add(Call("$b/continue", mapOf("hide" to false, "position" to p.position)))
                    if (p.hidden) add(Call("$b/continue", mapOf("hide" to true)))
                }
            }
            Choice.REMOVE -> {
                val pos = reply.position ?: shelfPosition
                listOf(Call("$b/continue", if (pos > 0) mapOf("hide" to false, "position" to pos) else mapOf("hide" to false)))
            }
        }
    }

    /**
     * Ska ljudspelaren stängas utan att spara före valet? Ja när färdig/ej påbörjad gäller boken/avsnittet som spelas –
     * annars skriver nästa sparning (var 15:e s) tillbaka positionen och valet ångras. Inte för Ta bort: den som lyssnar
     * vidare ska få tillbaka posten, som servern gör. playing = det som spelas (AudioKey.of, "b12"/"p7"), null = inget
     * tal. Samma som webben (stopSpoken), Expo-appen (stopsPlayer) och Apple-appen (ListenMenu.swift).
     */
    fun stopsPlayer(choice: Choice, type: String, id: Int, playing: String?): Boolean {
        if (choice == Choice.REMOVE || playing == null) return false
        val kind = when (type) { "book" -> ProgressQueue.BOOK; "podcast" -> ProgressQueue.POD; else -> return false }
        return AudioKey.of(kind, id) == playing
    }

    /** Hyllan utan de poster som just ändrats (alla tre valen tar bort posten ur Fortsätt lyssna, innan servern svarat) */
    fun <T> shelf(list: List<T>, removed: Set<String>, keyOf: (T) -> String): List<T> =
        if (removed.isEmpty()) list else list.filter { keyOf(it) !in removed }
}
