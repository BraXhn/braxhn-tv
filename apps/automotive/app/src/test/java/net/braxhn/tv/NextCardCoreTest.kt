package net.braxhn.tv

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Kortet "Nästa avsnitt" (NextCardCore.kt): vad som visas ur nextEpisode i /api/items/:id, samma fall som Expo-appen
// (nextCard i test/expo-skip.test.js) och webbens nextCard. Körs på JVM utan Android: gradle testReleaseUnitTest
class NextCardCoreTest {
    // Samma inställningar som appens avkodning (Api.json)
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private fun ne(s: String) = json.decodeFromString(NextEpisode.serializer(), s)

    @Test fun kortetVisarBildNummerOchNamn() {
        val n = ne("""{"id":12,"title":"Andra","season":1,"episode":2,"image":"/api/image/12/thumb"}""")
        assertEquals(NextCardCore.Card("/api/image/12/thumb", NextCardCore.Num(1, 2), "Andra"), NextCardCore.card(n, 12))
    }

    @Test fun utanFaltetBaraRubriken() {
        assertNull("äldre server eller nedladdad titel utan nät", NextCardCore.card(null, 12))
        assertNull("inget nästa avsnitt", NextCardCore.card(ne("""{"id":12,"title":"Andra"}"""), null))
        assertNull("ett annat avsnitt än det Spela nu startar", NextCardCore.card(ne("""{"id":13,"title":"Tredje"}"""), 12))
        assertNull("inget att visa", NextCardCore.card(ne("""{"id":12,"title":"  ","season":null,"episode":2,"image":null}"""), 12))
    }

    @Test fun delvisaUppgifter() {
        assertEquals("utan bild", NextCardCore.Card(null, NextCardCore.Num(2, 1), "Ny säsong"),
            NextCardCore.card(ne("""{"id":5,"title":"Ny säsong","season":2,"episode":1,"image":null}"""), 5))
        assertEquals("utan nummer", NextCardCore.Card("/api/image/1/backdrop", null, "Bonus"),
            NextCardCore.card(ne("""{"id":5,"title":"Bonus","image":"/api/image/1/backdrop"}"""), 5))
        val sp = NextCardCore.card(ne("""{"id":5,"title":"Jul","season":0,"episode":3}"""), 5)!!
        assertEquals("specialavsnitt", true, sp.num!!.special)
        assertEquals("namnet utan mellanslag runt", "Jul", NextCardCore.card(ne("""{"id":5,"title":" Jul "}"""), 5)!!.title)
    }

    @Test fun bildenBaraSomRelativAdress() {
        assertNull("en hel adress till en annan värd används inte", NextCardCore.card(ne("""{"id":5,"title":"A","image":"https://x.example/a.jpg"}"""), 5)!!.image)
        assertNull(NextCardCore.card(ne("""{"id":5,"title":"A","image":"//x.example/a.jpg"}"""), 5)!!.image)
    }

    @Test fun saknatIdGerIngetKort() {
        // Allt i NextEpisode är valfritt (test/contracts/apps.json, NextEpisode.android): utan id avkodas titeln ändå
        assertNull(NextCardCore.card(ne("""{"title":"A","season":1,"episode":2}"""), 12))
        assertEquals("okända fält ignoreras", 7, ne("""{"id":7,"ny":1}""").id)
    }
}
