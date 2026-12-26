package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Låttexten (LyricsCore.kt): alla fall i test/fixtures/lyrics.json, samma som Expo-appen (test/expo-lyrics.test.js) och
// iPhone-appen (LyricsCoreTests.swift) provas mot. Körs på JVM: gradle testReleaseUnitTest
class LyricsCoreTest {
    private val root = Json.parseToJsonElement(fixture().readText()).jsonObject

    /** Det väntade svaret ur fixturen, utan LyricsCore (t: tal eller null) */
    private fun expected(el: JsonElement): Lyrics {
        val o = el.jsonObject
        val lines = o["lines"]!!.jsonArray.map { l ->
            val x = l.jsonObject
            LyricLine((x["t"] as? JsonPrimitive)?.doubleOrNull, x["text"]!!.jsonPrimitive.content)
        }
        return Lyrics(o["synced"]!!.jsonPrimitive.boolean, lines, (o["instrumental"] as? JsonPrimitive)?.booleanOrNull == true,
            (o["source"] as? JsonPrimitive)?.contentOrNull)
    }

    @Test fun sammaTalSomWebben() {
        assertEquals(root["lead"]!!.jsonPrimitive.double, LyricsCore.LEAD, 0.0)
        assertEquals(root["manualMs"]!!.jsonPrimitive.long, LyricsCore.MANUAL_MS)
    }

    @Test fun serverSvarenOchRadenSomSjungs() {
        val cases = root["cases"]!!.jsonArray
        assertTrue("fallen finns", cases.size >= 10)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["namn"]!!.jsonPrimitive.content
            val ly = LyricsCore.from(o["svar"])
            assertEquals(name, expected(o["svar"]!!), ly)
            // Samma svar som text (som appen får det från servern)
            assertEquals(name, ly, LyricsCore.parse(o["svar"].toString()))
            for (r in o["rad"]!!.jsonArray) {
                val (pos, line) = r.jsonArray.let { it[0].jsonPrimitive.double to it[1].jsonPrimitive.int }
                assertEquals("$name vid $pos s", line, LyricsCore.activeLine(ly, pos))
            }
        }
    }

    @Test fun trasigaSvarGerIngenKrasch() {
        val bad = root["trasiga"]!!.jsonArray
        assertTrue(bad.size >= 5)
        for (c in bad) {
            val o = c.jsonObject
            assertEquals(o["namn"]!!.jsonPrimitive.content, expected(o["ut"]!!), LyricsCore.from(o["in"]))
        }
        assertEquals(Lyrics(false, emptyList()), LyricsCore.parse("inte json"))
        assertEquals(Lyrics(false, emptyList()), LyricsCore.parse(""))
        assertEquals(Lyrics(false, emptyList()), LyricsCore.from(JsonArray(emptyList())))
    }

    @Test fun vyn() {
        val synced = Lyrics(true, listOf(LyricLine(1.0, "a"), LyricLine(3.5, "b")))
        val plain = Lyrics(false, listOf(LyricLine(null, "a")))
        assertEquals(LyricsCore.State.TEXT, LyricsCore.state(synced))
        assertEquals(LyricsCore.State.INSTRUMENTAL, LyricsCore.state(Lyrics(false, emptyList(), instrumental = true)))
        assertEquals(LyricsCore.State.NONE, LyricsCore.state(Lyrics(false, emptyList())))
        assertEquals(LyricsCore.State.NONE, LyricsCore.state(null))
        // Spola hit: bara synkad text
        assertEquals(3.5, LyricsCore.seekTarget(synced, 1)!!, 0.0)
        assertNull(LyricsCore.seekTarget(synced, 5))
        assertNull(LyricsCore.seekTarget(plain, 0))
        assertNull(LyricsCore.seekTarget(null, 0))
        // Okänd tid och vanlig text: ingen rad markeras
        assertEquals(-1, LyricsCore.activeLine(synced, Double.NaN))
        assertEquals(-1, LyricsCore.activeLine(plain, 10.0))
        // Rullat själv: följer inte låten förrän efter 4 s
        assertFalse(LyricsCore.follow(10_000, 14_000))
        assertTrue(LyricsCore.follow(10_000, 14_001))
        assertTrue(LyricsCore.follow(0, 10_000))
    }

    @Test fun latensIdUrMediaId() {
        assertEquals(12, LyricsCore.trackIdOf("t:12:al-3"))
        assertEquals(7, LyricsCore.trackIdOf("t:7"))
        assertNull(LyricsCore.trackIdOf("b:12"))
        assertNull(LyricsCore.trackIdOf("pe:4"))
        assertNull(LyricsCore.trackIdOf("al:3"))
        assertNull(LyricsCore.trackIdOf("t:x:al-3"))
        assertNull(LyricsCore.trackIdOf(null))
    }

    /** test/fixtures/lyrics.json i repot, uppåt från arbetsmappen (apps/automotive/app när gradle kör) */
    private fun fixture(): File {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null) {
            val f = File(d, "test/fixtures/lyrics.json")
            if (f.isFile) return f
            d = d.parentFile
        }
        throw AssertionError("test/fixtures/lyrics.json saknas")
    }
}
