package net.braxhn.tv

import kotlinx.serialization.json.Json
import net.braxhn.tv.ListenMenuCore.Call
import net.braxhn.tv.ListenMenuCore.Choice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Menyn i Fortsätt lyssna (ListenMenuCore.kt): anropen för Markera som färdig, Markera som ej påbörjad och Ta bort,
// och vad Ångra skickar ur serverns svar. Körs på JVM utan Android: gradle testReleaseUnitTest
class ListenMenuCoreTest {
    // Samma inställningar som appens avkodning (Api.json)
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private fun reply(s: String) = json.decodeFromString(ListenReply.serializer(), s)

    @Test fun treValForBokOchAvsnittIngetForOkandSort() {
        assertEquals(listOf(Choice.FINISHED, Choice.NOT_STARTED, Choice.REMOVE), ListenMenuCore.choices("book"))
        assertEquals(listOf(Choice.FINISHED, Choice.NOT_STARTED, Choice.REMOVE), ListenMenuCore.choices("podcast"))
        assertEquals("en ny sort från en nyare server", emptyList<Choice>(), ListenMenuCore.choices("ebook"))
        assertNull(ListenMenuCore.call(Choice.FINISHED, "ebook", 1))
    }

    @Test fun spelarenStangsForeFardigOchEjPaborjadPaDetSomSpelas() {
        // Boken eller avsnittet som spelas (AudioKey.of): färdig och ej påbörjad stänger spelaren utan att spara
        assertTrue(ListenMenuCore.stopsPlayer(Choice.FINISHED, "book", 12, "b12"))
        assertTrue(ListenMenuCore.stopsPlayer(Choice.NOT_STARTED, "book", 12, "b12"))
        assertTrue(ListenMenuCore.stopsPlayer(Choice.FINISHED, "podcast", 7, "p7"))
        assertTrue(ListenMenuCore.stopsPlayer(Choice.NOT_STARTED, "podcast", 7, "p7"))
        // Ta bort: den som lyssnar vidare ska få tillbaka posten – spelaren fortsätter
        assertFalse(ListenMenuCore.stopsPlayer(Choice.REMOVE, "book", 12, "b12"))
        // Något annat spelas: avsnitt 12 är inte bok 12, en annan bok, musik eller inget
        assertFalse(ListenMenuCore.stopsPlayer(Choice.FINISHED, "book", 12, "p12"))
        assertFalse(ListenMenuCore.stopsPlayer(Choice.FINISHED, "podcast", 12, "b12"))
        assertFalse(ListenMenuCore.stopsPlayer(Choice.FINISHED, "book", 12, "b13"))
        assertFalse(ListenMenuCore.stopsPlayer(Choice.FINISHED, "book", 12, null))
        assertFalse(ListenMenuCore.stopsPlayer(Choice.FINISHED, "ebook", 12, "b12"))
    }

    @Test fun anropenForEnBok() {
        assertEquals(Call("/api/audiobooks/book/7/watched", mapOf("watched" to true)), ListenMenuCore.call(Choice.FINISHED, "book", 7))
        assertEquals(Call("/api/audiobooks/book/7/watched", mapOf("watched" to false)), ListenMenuCore.call(Choice.NOT_STARTED, "book", 7))
        assertEquals(Call("/api/audiobooks/book/7/continue", mapOf("hide" to true)), ListenMenuCore.call(Choice.REMOVE, "book", 7))
    }

    @Test fun anropenForEttPoddavsnitt() {
        assertEquals(Call("/api/podcasts/episodes/31/watched", mapOf("watched" to true)), ListenMenuCore.call(Choice.FINISHED, "podcast", 31))
        assertEquals(Call("/api/podcasts/episodes/31/watched", mapOf("watched" to false)), ListenMenuCore.call(Choice.NOT_STARTED, "podcast", 31))
        assertEquals(Call("/api/podcasts/episodes/31/continue", mapOf("hide" to true)), ListenMenuCore.call(Choice.REMOVE, "podcast", 31))
    }

    @Test fun angraFardigAterstallerPositionen() {
        val r = reply("""{"ok":true,"prev":{"position":1234.5,"finished":false,"hidden":false}}""")
        assertEquals(listOf(
            Call("/api/audiobooks/book/7/watched", mapOf("watched" to false)),
            Call("/api/audiobooks/book/7/continue", mapOf("hide" to false, "position" to 1234.5))
        ), ListenMenuCore.undo(Choice.FINISHED, "book", 7, r))
        assertEquals("ej påbörjad ångras likadant", ListenMenuCore.undo(Choice.FINISHED, "book", 7, r), ListenMenuCore.undo(Choice.NOT_STARTED, "book", 7, r))
    }

    @Test fun angraForEttAvsnittSomRedanVarLyssnat() {
        // played: true i prev (poddarnas namn) – tillbaka till lyssnat, ingen position att återställa
        val r = reply("""{"ok":true,"prev":{"position":0,"played":true,"hidden":false}}""")
        assertEquals(listOf(Call("/api/podcasts/episodes/31/watched", mapOf("watched" to true))), ListenMenuCore.undo(Choice.NOT_STARTED, "podcast", 31, r))
    }

    @Test fun angraLaggerTillbakaDoldSomDold() {
        val r = reply("""{"ok":true,"prev":{"position":90,"finished":false,"hidden":true}}""")
        assertEquals(listOf(
            Call("/api/audiobooks/book/7/watched", mapOf("watched" to false)),
            Call("/api/audiobooks/book/7/continue", mapOf("hide" to false, "position" to 90.0)),
            Call("/api/audiobooks/book/7/continue", mapOf("hide" to true))
        ), ListenMenuCore.undo(Choice.FINISHED, "book", 7, r))
    }

    @Test fun ingenAngraUtanPrev() {
        assertTrue("äldre eller trasigt svar", ListenMenuCore.undo(Choice.FINISHED, "book", 7, reply("""{"ok":true}""")).isEmpty())
        assertTrue(ListenMenuCore.undo(Choice.FINISHED, "book", 7, reply("""{"ok":true,"prev":null}""")).isEmpty())
    }

    @Test fun angraTaBortAnvanderServernsPosition() {
        val r = reply("""{"ok":true,"position":600.25,"kept":true}""")
        assertEquals(listOf(Call("/api/podcasts/episodes/31/continue", mapOf("hide" to false, "position" to 600.25))),
            ListenMenuCore.undo(Choice.REMOVE, "podcast", 31, r, shelfPosition = 500.0))
        assertEquals("utan position i svaret: hyllans", listOf(Call("/api/audiobooks/book/7/continue", mapOf("hide" to false, "position" to 500.0))),
            ListenMenuCore.undo(Choice.REMOVE, "book", 7, reply("""{"ok":true}"""), shelfPosition = 500.0))
        assertEquals("position 0: bara visa igen", listOf(Call("/api/audiobooks/book/7/continue", mapOf("hide" to false))),
            ListenMenuCore.undo(Choice.REMOVE, "book", 7, reply("""{"ok":true,"position":0,"kept":true}"""), shelfPosition = 500.0))
    }

    @Test fun hyllanUtanAndradePoster() {
        val list = listOf("book" to 1, "podcast" to 1, "book" to 2)
        val key = { p: Pair<String, Int> -> ListenMenuCore.key(p.first, p.second) }
        assertEquals(listOf("podcast" to 1, "book" to 2), ListenMenuCore.shelf(list, setOf("book:1"), key))
        assertEquals("boken och avsnittet med samma id är olika poster", listOf("book" to 1, "book" to 2), ListenMenuCore.shelf(list, setOf("podcast:1"), key))
        assertEquals(list, ListenMenuCore.shelf(list, emptySet(), key))
    }
}
