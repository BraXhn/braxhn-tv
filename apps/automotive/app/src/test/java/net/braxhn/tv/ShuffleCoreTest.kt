package net.braxhn.tv

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Blanda en serie (ShuffleCore.kt): knapparna, adresserna, starten och när framsteget har shuffle: true. Samma fall som
// Expo-appen (test/expo-shuffle.test.js) och iPhone/iPad/Apple TV (Tests/ShuffleCoreTests.swift); serverns svar provas mot
// en riktig server i test/api-contract.test.js. Körs på JVM utan Android: gradle testReleaseUnitTest
class ShuffleCoreTest {
    // Samma inställningar som appens avkodning (Api.json)
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private fun start(s: String) = json.decodeFromString(ShuffleStart.serializer(), s)

    @Test fun knapparnaSomWebben() {
        assertEquals(ShuffleCore.Buttons(true, true), ShuffleCore.buttons(listOf(1, 1, 2), 1))
        assertEquals("säsongen har ett avsnitt", ShuffleCore.Buttons(true, false), ShuffleCore.buttons(listOf(1, 1, 2), 2))
        assertEquals("en säsong: Blanda räcker", ShuffleCore.Buttons(true, false), ShuffleCore.buttons(listOf(1, 1, 1), 1))
        assertEquals("ett avsnitt", ShuffleCore.Buttons(false, false), ShuffleCore.buttons(listOf(1), 1))
        assertEquals(ShuffleCore.Buttons(false, false), ShuffleCore.buttons(emptyList(), null))
        assertEquals("specialavsnitten för sig", ShuffleCore.Buttons(true, true), ShuffleCore.buttons(listOf(0, 0, 1, 1), 0))
        assertEquals("saknad säsong = 0", ShuffleCore.Buttons(true, true), ShuffleCore.buttons(listOf(null, null, 1), 0))
    }

    @Test fun adresserna() {
        assertEquals("/api/items/7/shuffle", ShuffleCore.startPath(7))
        assertEquals(emptyMap<String, String?>(), ShuffleCore.startQuery(null))
        assertEquals(mapOf("season" to "2"), ShuffleCore.startQuery(2))
        assertEquals("specialavsnitten", mapOf("season" to "0"), ShuffleCore.startQuery(0))
        assertEquals(emptyMap<String, String?>(), ShuffleCore.startQuery(-1))
        assertEquals(emptyMap<String, String?>(), ShuffleCore.itemQuery(null))
        assertEquals(emptyMap<String, String?>(), ShuffleCore.itemQuery(""))
        assertEquals(mapOf("shuffle" to "123456789.2"), ShuffleCore.itemQuery("123456789.2"))
        assertEquals("orimligt lång nyckel skickas inte", emptyMap<String, String?>(), ShuffleCore.itemQuery("x".repeat(65)))
    }

    @Test fun starten() {
        val r = start("""{"item":{"id":1,"kind":"show","title":"Serien"},"play":{"id":12,"season":1,"episode":2,"title":"Andra"},"shuffle":"42"}""")
        assertEquals(ShufflePlay(12, 1, 2), r.play)
        assertEquals(12 to "42", ShuffleCore.start(r))
        assertNull(ShuffleCore.start(null))
        assertNull("utan nyckel", ShuffleCore.start(start("""{"play":{"id":12}}""")))
        assertNull("tom nyckel", ShuffleCore.start(start("""{"play":{"id":12},"shuffle":""}""")))
        assertNull("utan avsnitt", ShuffleCore.start(start("""{"play":null,"shuffle":"42"}""")))
        assertNull(ShuffleCore.start(start("""{"play":{"id":0},"shuffle":"42"}""")))
    }

    @Test fun baraNarServernFoljdeNyckeln() {
        assertTrue(ShuffleCore.active("episode", "42.1"))
        assertFalse("äldre server eller ogiltig nyckel: vanlig ordning", ShuffleCore.active("episode", null))
        assertFalse(ShuffleCore.active("episode", ""))
        assertFalse("bara avsnitt", ShuffleCore.active("movie", "42"))
        assertEquals("42.1", ShuffleCore.carry("episode", "42.1"))
        assertNull("ingen nyckel till nästa avsnitt när servern inte följde den", ShuffleCore.carry("episode", null))
        assertNull(ShuffleCore.carry("movie", "42"))
    }

    @Test fun spelarenUtanSvar() {
        assertTrue("titeln kunde inte hämtas: nyckeln spelaren startades med", ShuffleCore.playing(null, null, "42.1"))
        assertFalse(ShuffleCore.playing(null, null, null))
        assertFalse(ShuffleCore.playing(null, null, ""))
        assertTrue(ShuffleCore.playing("episode", "42.1", "42.1"))
        assertFalse("servern svarade utan nyckel: vanlig ordning", ShuffleCore.playing("episode", null, "42.1"))
    }

    // En position som inte kom fram skickas senare med shuffle: true (förut föll flaggan bort i kön)
    @Test fun koadPositionBarBlanda() {
        val t0 = 1_796_000_000_000L
        val q = ProgressQueue.record(emptyList(), 31, 300.0, 1500.0, t0, shuffle = true)
        assertTrue(q[0].shuffle)
        assertEquals(mapOf("position" to 300L, "duration" to 1500.0, "at" to t0 / 1000, "shuffle" to true), ProgressQueue.body(q[0]))
        val plain = ProgressQueue.record(emptyList(), 31, 300.0, 1500.0, t0)
        assertEquals("vanlig ordning: inget shuffle-fält", mapOf("position" to 300L, "duration" to 1500.0, "at" to t0 / 1000), ProgressQueue.body(plain[0]))
        val later = ProgressQueue.record(q, 31, 400.0, 1500.0, t0 + 5000)
        assertEquals(1, later.size)
        assertFalse("senaste positionen avgör", later[0].shuffle)
        val pod = ProgressQueue.record(emptyList(), 44, 10.0, 0.0, t0, ProgressQueue.POD, shuffle = true)
        assertFalse("bara filmer och avsnitt", pod[0].shuffle)
        assertEquals(mapOf("position" to 10L, "at" to t0 / 1000), ProgressQueue.body(pod[0]))
        assertEquals("skickad: borta", emptyList<PendingProgress>(), ProgressQueue.ack(q, q[0], 200))
    }
}
