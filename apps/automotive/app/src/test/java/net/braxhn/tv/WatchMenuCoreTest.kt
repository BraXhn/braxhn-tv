package net.braxhn.tv

import kotlinx.serialization.json.Json
import net.braxhn.tv.ListenMenuCore.Call
import net.braxhn.tv.WatchMenuCore.Choice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Menyn i Fortsätt titta (WatchMenuCore.kt): anropen för Markera som sedd, Markera som osedd/ej påbörjad och Ta bort,
// och vad Ångra skickar (som webbens kortmeny: läget ur kortet, positionen ur svaret på /continue).
// Körs på JVM utan Android: gradle testReleaseUnitTest
class WatchMenuCoreTest {
    // Samma inställningar som appens avkodning (Api.json)
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private fun reply(s: String) = json.decodeFromString(WatchReply.serializer(), s)

    @Test fun treValForFilmOchAvsnittIngetForSerie() {
        assertEquals(listOf(Choice.WATCHED, Choice.UNWATCHED, Choice.REMOVE), WatchMenuCore.choices("movie"))
        assertEquals(listOf(Choice.WATCHED, Choice.UNWATCHED, Choice.REMOVE), WatchMenuCore.choices("episode"))
        assertEquals("/continue tar bara filmer och avsnitt", emptyList<Choice>(), WatchMenuCore.choices("show"))
        assertNull(WatchMenuCore.call(Choice.REMOVE, "show", 3))
        assertTrue(WatchMenuCore.undo(Choice.REMOVE, "show", 3, false, 10.0).isEmpty())
    }

    @Test fun anropenForEnFilm() {
        assertEquals(Call("/api/items/12/watched", mapOf("watched" to true)), WatchMenuCore.call(Choice.WATCHED, "movie", 12))
        assertEquals(Call("/api/items/12/watched", mapOf("watched" to false)), WatchMenuCore.call(Choice.UNWATCHED, "movie", 12))
        assertEquals(Call("/api/items/12/continue", mapOf("hide" to true)), WatchMenuCore.call(Choice.REMOVE, "movie", 12))
        assertEquals(Call("/api/items/40/continue", mapOf("hide" to true)), WatchMenuCore.call(Choice.REMOVE, "episode", 40))
    }

    @Test fun andraValetsNamn() {
        assertTrue("påbörjad och osedd: ej påbörjad", WatchMenuCore.unwatchedIsNotStarted(false))
        assertTrue("okänt (äldre server): ej påbörjad", WatchMenuCore.unwatchedIsNotStarted(null))
        assertFalse("sedd film man ser om: osedd", WatchMenuCore.unwatchedIsNotStarted(true))
    }

    @Test fun angraSeddAterstallerOseddOchPositionen() {
        assertEquals(listOf(
            Call("/api/items/12/watched", mapOf("watched" to false)),
            Call("/api/items/12/continue", mapOf("hide" to false, "position" to 1834.5))
        ), WatchMenuCore.undo(Choice.WATCHED, "movie", 12, watched = false, position = 1834.5, reply = reply("""{"ok":true}""")))
    }

    @Test fun angraEjPaborjadForEnSeddFilmManSerOm() {
        // watched: true och en position: tillbaka till sedd, sedan positionen (servern satte den till 0)
        assertEquals(listOf(
            Call("/api/items/12/watched", mapOf("watched" to true)),
            Call("/api/items/12/continue", mapOf("hide" to false, "position" to 600.0))
        ), WatchMenuCore.undo(Choice.UNWATCHED, "movie", 12, watched = true, position = 600.0))
    }

    @Test fun angraForNastaAvsnittUtanPosition() {
        // Nästa avsnitt i en serie man håller på med: osett, ingen position – bara markeringen tillbaka
        assertEquals(listOf(Call("/api/items/40/watched", mapOf("watched" to false))),
            WatchMenuCore.undo(Choice.WATCHED, "episode", 40, watched = null, position = null))
    }

    @Test fun angraTaBortAnvanderServernsPosition() {
        assertEquals(listOf(Call("/api/items/12/continue", mapOf("hide" to false, "position" to 1500.25))),
            WatchMenuCore.undo(Choice.REMOVE, "movie", 12, false, 1400.0, reply("""{"ok":true,"position":1500.25}""")))
        assertEquals("utan position i svaret: kortets", listOf(Call("/api/items/12/continue", mapOf("hide" to false, "position" to 1400.0))),
            WatchMenuCore.undo(Choice.REMOVE, "movie", 12, false, 1400.0, reply("""{"ok":true}""")))
        // Nästa avsnitt (position 0): servern dolde serien, Ångra visar den igen utan position
        assertEquals("position 0: bara visa igen", listOf(Call("/api/items/40/continue", mapOf("hide" to false))),
            WatchMenuCore.undo(Choice.REMOVE, "episode", 40, null, null, reply("""{"ok":true,"position":0}""")))
    }

    @Test fun hyllanUtanAndradeTitlar() {
        val ids = listOf(12, 40, 41)
        assertEquals(listOf(12, 41), ListenMenuCore.shelf(ids, setOf(WatchMenuCore.key(40))) { WatchMenuCore.key(it) })
        assertEquals(ids, ListenMenuCore.shelf(ids, emptySet()) { WatchMenuCore.key(it) })
    }
}
