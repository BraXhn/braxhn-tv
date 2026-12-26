package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

// Förhandsbilderna vid spolning (TrickCore): alla fall i test/fixtures/trickplay.json, som test/expo-trickplay.test.js
// räknar fram med Expo-appens trickcore.ts och kontrollerar mot webbens regel och Windows-appen. Körs på JVM:
// gradle testReleaseUnitTest
class TrickCoreTest {
    private val tp = TrickCore.Info(interval = 10, w = 240, h = 136, cols = 10, rows = 10, count = 253, first = 1)

    @Test fun bildenUrArken() {
        assertEquals(TrickCore.Tile(1, 0, 0, 240, 136), TrickCore.tile(tp, 0.0))
        assertEquals(TrickCore.Tile(1, 240, 0, 240, 136), TrickCore.tile(tp, 19.9))
        assertEquals("bild 19: rad 1, kolumn 9", TrickCore.Tile(1, 2160, 136, 240, 136), TrickCore.tile(tp, 195.0))
        assertEquals("bild 100: nästa ark", TrickCore.Tile(2, 0, 0, 240, 136), TrickCore.tile(tp, 1000.0))
        assertEquals("efter slutet: sista bilden", TrickCore.Tile(3, 480, 680, 240, 136), TrickCore.tile(tp, 99999.0))
        assertEquals(TrickCore.Tile(1, 0, 0, 240, 136), TrickCore.tile(tp, -5.0))
        assertEquals(TrickCore.Tile(1, 0, 0, 240, 136), TrickCore.tile(tp, Double.NaN))
        assertEquals("/api/items/7/trickplay/2", TrickCore.path(7, 2))
    }

    @Test fun visasMedanNagonSpolarOchEnStundEfter() {
        assertEquals(615.5, TrickCore.show(615.5, 10.0, 1000L, 1200L)!!, 0.0)
        assertEquals(300.0, TrickCore.show(null, 300.0, 1000L, 2499L)!!, 0.0)
        assertNull(TrickCore.show(null, 300.0, 1000L, 2500L))
        assertNull(TrickCore.show(null, null, null, 2500L))
    }

    @Test fun fallenIFixturen() {
        val fx = Json.parseToJsonElement(fixture().readText()).jsonObject
        assertEquals(TrickCore.SHOW_SECONDS, fx["showSeconds"]!!.jsonPrimitive.double, 0.0)
        fun info(o: JsonObject) = TrickCore.Info(o["interval"]!!.jsonPrimitive.int, o["w"]!!.jsonPrimitive.int, o["h"]!!.jsonPrimitive.int,
            o["cols"]!!.jsonPrimitive.int, o["rows"]!!.jsonPrimitive.int, o["count"]!!.jsonPrimitive.int, o["first"]!!.jsonPrimitive.int)
        val tiles = fx["tile"]!!.jsonArray
        for (c in tiles) {
            val o = c.jsonObject
            val t = TrickCore.tile(info(o["info"]!!.jsonObject), o["t"]!!.jsonPrimitive.doubleOrNull ?: Double.NaN)
            assertEquals(o.toString(), Triple(o["sheet"]!!.jsonPrimitive.int, o["x"]!!.jsonPrimitive.int, o["y"]!!.jsonPrimitive.int), Triple(t.sheet, t.x, t.y))
        }
        for (c in fx["parse"]!!.jsonArray) {
            val o = c.jsonObject
            val out = o["out"]!!
            val got = TrickCore.parse(o["json"])
            if (out is JsonNull) assertNull(o.toString(), got) else assertEquals(o.toString(), info(out.jsonObject), got)
        }
        for (c in fx["show"]!!.jsonArray) {
            val o = c.jsonObject
            val s = o["o"]!!.jsonObject
            val hold = (s["hold"] as? kotlinx.serialization.json.JsonPrimitive)?.doubleOrNull
            val jump = s["jump"] as? JsonObject
            val got = TrickCore.show(hold, jump?.get("pos")?.jsonPrimitive?.double, jump?.get("at")?.jsonPrimitive?.long, o["now"]!!.jsonPrimitive.long)
            val want = o["out"]!!.jsonPrimitive.doubleOrNull
            assertEquals(o.toString(), want, got)
        }
    }

    /** test/fixtures/trickplay.json i repot, uppåt från arbetsmappen (apps/automotive/app när gradle kör) */
    private fun fixture(): File {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null) {
            val f = File(d, "test/fixtures/trickplay.json")
            if (f.isFile) return f
            d = d.parentFile
        }
        throw AssertionError("test/fixtures/trickplay.json saknas")
    }
}
