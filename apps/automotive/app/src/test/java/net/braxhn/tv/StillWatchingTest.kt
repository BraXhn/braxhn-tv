package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import net.braxhn.tv.SkipCore.EndAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// "Tittar du fortfarande?" (SkipCore.stillWatchingDue, Watch och atEnd med still): samma fall som webbspelaren och
// Expo-appen (test/expo-still-watching.test.js), och alla fall i test/fixtures/still-watching.json, som
// test/android-still-watching.test.js räknar fram med webbens stillWatchingDue. Körs på JVM: gradle testReleaseUnitTest
class StillWatchingTest {
    private val min = 60_000L
    private val now = 1_796_076_000_000L // 2026-11-30 22:00 UTC, som i Expo-testet
    private fun due(n: String?, m: String?, count: Int, since: Long) = SkipCore.stillWatchingDue(n, m, count, since, now)

    @Test fun samaFallSomExpoAppen() {
        assertFalse("två automatiska: inte än", due("3", "150", 2, now - 10 * min))
        assertTrue("tre automatiska: fråga", due("3", "150", 3, now - 10 * min))
        assertTrue("två och en halv timme utan aktivitet", due("3", "150", 1, now - 150 * min))
        assertFalse(due("3", "150", 1, now - 149 * min))
        assertFalse("aldrig", due("0", "0", 9, now - 999 * min))
        assertTrue("utan stillWatchingMinutes: 150 min", due("3", null, 0, now - 150 * min))
        assertFalse("minuter 0: bara antalet", due("3", "0", 0, now - 999 * min))
        assertFalse("okänd tid", due("3", "150", 0, 0))
        assertFalse("äldre server", due(null, null, 99, 1))
        assertTrue("tal som text", due("2", "30", 2, 0))
        assertEquals(150, SkipCore.STILL_MINUTES)
    }

    /** Fältet som PlayerScreen läser det: JsonPrimitive.content, null när fältet saknas eller är null */
    private fun field(an: JsonObject?, key: String): String? = (an?.get(key) as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content

    @Test fun sammaSvarSomWebbspelaren() {
        val f = fixture()
        val root = Json.parseToJsonElement(f.readText()).jsonObject
        val at = root["now"]!!.jsonPrimitive.long
        assertEquals(SkipCore.STILL_MINUTES, root["stillMinutes"]!!.jsonPrimitive.int)
        val cases = root["cases"]!!.jsonArray
        assertTrue("fallen finns", cases.size > 100)
        for (c in cases) {
            val o = c.jsonObject
            val an = (o["pb"] as? JsonObject)?.get("autoNext") as? JsonObject
            val ago = (o["ago"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.long
            val since = if (ago == null) 0L else at - ago * min
            val got = SkipCore.stillWatchingDue(field(an, "stillWatching"), field(an, "stillWatchingMinutes"), o["count"]!!.jsonPrimitive.int, since, at)
            assertEquals(o.toString(), o["due"]!!.jsonPrimitive.boolean, got)
        }
    }

    @Test fun rakningenNollstallsVidAktivitet() {
        val w = SkipCore.Watch(now)
        w.auto(); w.auto(); w.auto()
        assertEquals(3, w.count)
        assertTrue(SkipCore.stillWatchingDue("3", "150", w.count, w.since, now))
        w.activity(now + 5 * min)
        assertEquals(0, w.count); assertEquals(now + 5 * min, w.since)
        assertFalse(SkipCore.stillWatchingDue("3", "150", w.count, w.since, now + 6 * min))
    }

    @Test fun slutetFragarIStallet() {
        val on = SkipCore.next(true, true, "10", true)
        assertEquals(SkipCore.End(EndAction.STILL), SkipCore.atEnd(on, car = false, still = true))
        assertEquals("0 s: frågar också i stället för att starta direkt", SkipCore.End(EndAction.STILL), SkipCore.atEnd(SkipCore.next(true, true, "0", true), car = false, still = true))
        assertEquals("bilen: stängs i stället för nästa avsnitt", SkipCore.End(EndAction.CLOSE), SkipCore.atEnd(on, car = true, still = true))
        assertEquals("valet av: kortet som vanligt", SkipCore.End(EndAction.CARD, 0, auto = false), SkipCore.atEnd(SkipCore.next(true, false, "10", true), car = false, still = true))
        assertEquals("inget nästa avsnitt", EndAction.CLOSE, SkipCore.atEnd(SkipCore.next(true, true, "10", false), car = false, still = true).action)
        assertEquals("inte än: nedräkningen", SkipCore.End(EndAction.CARD, 10, auto = true), SkipCore.atEnd(on, car = false, still = false))
    }

    /** test/fixtures/still-watching.json i repot, uppåt från arbetsmappen (apps/automotive/app när gradle kör) */
    private fun fixture(): File {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null) {
            val f = File(d, "test/fixtures/still-watching.json")
            if (f.isFile) return f
            d = d.parentFile
        }
        throw AssertionError("test/fixtures/still-watching.json saknas")
    }
}
