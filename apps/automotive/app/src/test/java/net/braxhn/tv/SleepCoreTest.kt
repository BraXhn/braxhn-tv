package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import net.braxhn.tv.SkipCore.EndAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Videospelarens sovtimer (SleepCore): samma fall som Expo-appen (test/expo-sleep.test.js) och alla fall i
// test/fixtures/sleep-android.json, som test/android-sleep.test.js räknar fram med webbens sleep.js och Expo-appens
// sleepcore.ts. Körs på JVM: gradle testReleaseUnitTest
class SleepCoreTest {
    private val min = 60_000L
    private val now = 1_796_158_800_000L // 2026-12-01 21:00 UTC, som i Expo-testet
    private val inf = Double.POSITIVE_INFINITY

    @Test fun sammaValOchNedtoningSomWebben() {
        assertEquals(listOf(15, 30, 45, 60), SleepCore.MINUTES)
        assertEquals(10.0, SleepCore.FADE, 0.0)
        assertEquals(0.3, SleepCore.STOP_AT, 0.0)
    }

    @Test fun leftMinuterEfterKlockanSlutetEfterFilmensTid() {
        assertEquals(60.0, SleepCore.left(SleepCore.State(61_000L), 1000L, 50.0, 100.0), 0.0)
        assertEquals("ingen timer", inf, SleepCore.left(SleepCore.OFF, 1000L, 50.0, 100.0), 0.0)
        val end = SleepCore.State(end = true)
        assertEquals(20.0, SleepCore.left(end, 0L, 1300.0, 1320.0), 0.0)
        assertEquals("dubbel hastighet", 10.0, SleepCore.left(end, 0L, 1300.0, 1320.0, 2.0), 0.0)
        assertEquals(0.0, SleepCore.left(end, 0L, 1330.0, 1320.0), 0.0)
        assertEquals("längden okänd än", inf, SleepCore.left(end, 0L, 10.0, 0.0), 0.0)
    }

    @Test fun setOchCarry() {
        assertEquals(SleepCore.State(now + 30 * min, false), SleepCore.set(30, now))
        assertEquals(SleepCore.State(0L, true), SleepCore.set(SleepCore.END, now))
        assertEquals(SleepCore.OFF, SleepCore.set(0, now))
        assertFalse(SleepCore.on(SleepCore.set(0, now)))
        assertTrue(SleepCore.on(SleepCore.set(15, now)))
        assertFalse(SleepCore.on(null))
        assertEquals("minuterna fortsätter räkna", SleepCore.State(now + 5 * min), SleepCore.carry(SleepCore.State(now + 5 * min), now))
        assertEquals("redan ute: följer inte med", SleepCore.OFF, SleepCore.carry(SleepCore.State(now - 1), now))
        assertEquals(SleepCore.State(0L, true), SleepCore.carry(SleepCore.State(0L, true), now))
        assertEquals(SleepCore.OFF, SleepCore.carry(null, now))
    }

    @Test fun tickNedtoningNedrakningOchPaus() {
        val s = SleepCore.set(15, now)
        fun at(secsLeft: Double, paused: Boolean = false) = SleepCore.tick(s, s.until - (secsLeft * 1000).toLong(), 100.0, 1300.0, 1.0, paused)
        assertEquals(SleepCore.Tick(900.0, 1.0, false, null, 15), at(15 * 60.0))
        assertEquals("avrundas uppåt", 15, at(14 * 60 + 1.0).label)
        assertNull(at(61.0).countdown)
        assertEquals("sista minuten", 60, at(60.0).countdown)
        assertEquals("minst 1 min på knappen", 1, at(30.0).label)
        assertEquals(1.0, at(10.0).fade, 0.0)
        assertEquals(0.5, at(5.0).fade, 0.0)
        assertEquals("pausad: nedtoningen väntar", 1.0, at(5.0, true).fade, 0.0)
        assertFalse(at(0.31).stop)
        assertTrue(at(0.3).stop)
        assertTrue("minuterna gick ut medan den var pausad: timern stängs av", at(-20.0, true).stop)
        assertEquals(SleepCore.Tick(inf, 1.0, false, null, null), SleepCore.tick(SleepCore.OFF, now, 1.0, 2.0, 1.0, false))
        val e = SleepCore.set(SleepCore.END, now)
        assertEquals(SleepCore.END, SleepCore.tick(e, now, 1200.0, 1320.0, 1.0, false).label)
        assertNull(SleepCore.tick(e, now, 1200.0, 1320.0, 1.0, false).countdown)
        assertEquals(50, SleepCore.tick(e, now, 1270.0, 1320.0, 1.0, false).countdown)
        assertEquals(0.5, SleepCore.tick(e, now, 1315.0, 1320.0, 1.0, false).fade, 0.0)
        assertTrue(SleepCore.tick(e, now, 1319.7, 1320.0, 1.0, false).stop)
        assertEquals("längden okänd: väntar", SleepCore.Tick(inf, 1.0, false, null, SleepCore.END), SleepCore.tick(e, now, 50.0, 0.0, 1.0, false))
    }

    @Test fun slutetSovtimernStopparForeTittarDuFortfarande() {
        val end = SleepCore.set(SleepCore.END, now)
        val on = SkipCore.next(true, true, "8", true)
        assertEquals(EndAction.SLEEP, SleepCore.atEnd(end, on, car = false, still = false).action)
        assertEquals("ingen fråga ovanpå", EndAction.SLEEP, SleepCore.atEnd(end, on, car = false, still = true).action)
        assertEquals("inte direkt till nästa", EndAction.SLEEP, SleepCore.atEnd(end, SkipCore.next(true, true, "0", true), car = false, still = false).action)
        assertEquals("filmen: spelaren stannar i stället för att stängas", EndAction.SLEEP, SleepCore.atEnd(end, null, car = false, still = false).action)
        assertEquals("bilen: stannar också", EndAction.SLEEP, SleepCore.atEnd(end, on, car = true, still = false).action)
        // Minuttimer eller ingen timer: som förut (SkipCore.atEnd)
        for (s in listOf(SleepCore.set(30, now), SleepCore.OFF, null)) for (car in listOf(false, true)) for (still in listOf(false, true))
            for (n in listOf(null, on, SkipCore.next(true, false, "10", true), SkipCore.next(true, true, "0", true)))
                assertEquals(SkipCore.atEnd(n, car, still), SleepCore.atEnd(s, n, car, still))
        assertTrue(SleepCore.stopsNext(end))
        assertFalse(SleepCore.stopsNext(SleepCore.set(30, now)))
        assertFalse(SleepCore.stopsNext(null))
    }

    // ---------- fallen i test/fixtures/sleep-android.json (webben och Expo-appen) ----------

    private fun num(e: JsonElement?): Double = (e as? JsonPrimitive)?.takeIf { it !is JsonNull }?.double ?: Double.NaN
    private fun numOrInf(e: JsonElement?): Double = (e as? JsonPrimitive)?.takeIf { it !is JsonNull }?.double ?: inf
    private fun state(e: JsonElement?): SleepCore.State? = (e as? JsonObject)?.let { o -> SleepCore.State(o["until"]!!.jsonPrimitive.long, o["end"]!!.jsonPrimitive.boolean) }
    private fun intOrNull(e: JsonElement?): Int? = (e as? JsonPrimitive)?.takeIf { it !is JsonNull }?.let { p -> if (p.isString) SleepCore.END else p.int }
    private fun close(msg: String, want: Double, got: Double) {
        if (want.isInfinite() || got.isInfinite()) assertEquals(msg, want, got, 0.0) else assertEquals(msg, want, got, 1e-9)
    }

    @Test fun sammaSvarSomWebbenOchExpoAppen() {
        val root = Json.parseToJsonElement(fixture().readText()).jsonObject
        val at = root["now"]!!.jsonPrimitive.long
        assertEquals(SleepCore.FADE, root["fadeSeconds"]!!.jsonPrimitive.double, 0.0)
        assertEquals(SleepCore.STOP_AT, root["stopAt"]!!.jsonPrimitive.double, 0.0)
        assertEquals(SleepCore.MINUTES, root["minutes"]!!.jsonArray.map { it.jsonPrimitive.int })
        val left = root["left"]!!.jsonArray
        assertTrue("fallen finns", left.size > 100)
        for (c in left) {
            val o = c.jsonObject
            close(o.toString(), numOrInf(o["left"]), SleepCore.left(state(o["s"])!!, at, num(o["pos"]), num(o["dur"]), o["rate"]!!.jsonPrimitive.double))
        }
        for (c in root["fade"]!!.jsonArray) {
            val o = c.jsonObject
            close(o.toString(), o["fade"]!!.jsonPrimitive.double, SleepCore.fade(numOrInf(o["left"])))
        }
        val ticks = root["tick"]!!.jsonArray
        assertTrue(ticks.size > 50)
        for (c in ticks) {
            val o = c.jsonObject
            val k = SleepCore.tick(state(o["s"])!!, o["now"]!!.jsonPrimitive.long, num(o["pos"]), num(o["dur"]), o["rate"]!!.jsonPrimitive.double, o["paused"]!!.jsonPrimitive.boolean)
            val m = o.toString()
            close(m, numOrInf(o["left"]), k.left)
            close(m, o["fade"]!!.jsonPrimitive.double, k.fade)
            assertEquals(m, o["stop"]!!.jsonPrimitive.boolean, k.stop)
            assertEquals(m, intOrNull(o["countdown"]), k.countdown)
            assertEquals(m, intOrNull(o["label"]), k.label)
        }
        for (c in root["set"]!!.jsonArray) {
            val o = c.jsonObject
            val v = o["v"]!!.jsonPrimitive.let { p -> if (p.isString) SleepCore.END else p.int }
            assertEquals(o.toString(), state(o["out"]), SleepCore.set(v, at))
        }
        for (c in root["carry"]!!.jsonArray) {
            val o = c.jsonObject
            assertEquals(o.toString(), state(o["out"]), SleepCore.carry(state(o["s"]), at))
        }
        val names = mapOf(EndAction.SLEEP to "sleep", EndAction.CLOSE to "back", EndAction.STILL to "still", EndAction.PLAY_NEXT to "next", EndAction.CARD to "card")
        val ends = root["end"]!!.jsonArray
        assertTrue(ends.any { it.jsonObject["action"]!!.jsonPrimitive.content == "sleep" })
        for (c in ends) {
            val o = c.jsonObject
            // np i Expo-appen = SkipCore.Next här (nextPlan/next), null = inget nästa avsnitt
            val np = (o["np"] as? JsonObject)?.let { n -> SkipCore.Next(n["auto"]!!.jsonPrimitive.boolean, n["seconds"]!!.jsonPrimitive.int) }
            val got = SleepCore.atEnd(state(o["s"]), np, car = false, still = o["still"]!!.jsonPrimitive.boolean)
            assertEquals(o.toString(), o["action"]!!.jsonPrimitive.content, names[got.action])
        }
    }

    /** test/fixtures/sleep-android.json i repot, uppåt från arbetsmappen (apps/automotive/app när gradle kör) */
    private fun fixture(): File {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null) {
            val f = File(d, "test/fixtures/sleep-android.json")
            if (f.isFile) return f
            d = d.parentFile
        }
        throw AssertionError("test/fixtures/sleep-android.json saknas")
    }
}
