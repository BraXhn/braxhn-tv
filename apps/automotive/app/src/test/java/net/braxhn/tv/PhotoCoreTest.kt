package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// Fotobibliotekets regler (PhotoCore): alla fall i test/fixtures/photos.json, som Expo-appen (test/expo-photos.test.js)
// och iPhone-appen (PhotoCoreTests.swift) också kör. Körs på JVM: gradle testReleaseUnitTest
class PhotoCoreTest {
    private val f: JsonObject by lazy { Json.parseToJsonElement(fixture().readText()).jsonObject }
    private fun list(k: String): JsonArray = f[k]!!.jsonArray.also { assert(it.isNotEmpty()) { k } }

    @Test fun breddernaSomServern() {
        assertEquals(list("widths").map { it.jsonPrimitive.int }, PhotoCore.widths)
        for (c in list("width")) {
            val a = c.jsonArray
            assertEquals(a.toString(), a[1].jsonPrimitive.int, PhotoCore.width(a[0].jsonPrimitive.double))
        }
        assertEquals(160, PhotoCore.width(Double.NaN))
        assertEquals(2560, PhotoCore.width(1e300))
    }

    @Test fun tidslinjensManader() {
        for (c in list("months")) {
            val o = c.jsonObject
            // Dagar som inte är [text, tal] blir tomma, som när appen avkodar ett trasigt svar
            val days = o["days"]!!.jsonArray.map { e ->
                val a = e.jsonArray
                (a.getOrNull(0)?.jsonPrimitive?.content ?: "") to (a.getOrNull(1)?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0)
            }
            val want = o["months"]!!.jsonArray.map { m -> PhotoCore.Month(m.jsonArray[0].jsonPrimitive.content, m.jsonArray[1].jsonPrimitive.int) }
            assertEquals(o.toString(), want, PhotoCore.months(days))
        }
    }

    @Test fun albumensMappar() {
        for (c in list("crumbs")) {
            val o = c.jsonObject
            val want = o["crumbs"]!!.jsonArray.map { x -> PhotoCore.Crumb(x.jsonArray[0].jsonPrimitive.content, x.jsonArray[1].jsonPrimitive.content) }
            assertEquals(o.toString(), want, PhotoCore.crumbs(o["folder"]!!.jsonPrimitive.content))
        }
    }

    @Test fun bladdringOchRutnat() {
        for (c in list("step")) {
            val a = c.jsonArray
            val want = if (a[3] is JsonNull) null else a[3].jsonPrimitive.int
            assertEquals(a.toString(), want, PhotoCore.step(a[0].jsonPrimitive.int, a[1].jsonPrimitive.int, a[2].jsonPrimitive.int))
        }
        for (c in list("columns")) {
            val a = c.jsonArray
            assertEquals(a.toString(), a[3].jsonPrimitive.int, PhotoCore.columns(a[0].jsonPrimitive.double, a[1].jsonPrimitive.double, a[2].jsonPrimitive.double))
        }
    }

    /** test/fixtures/photos.json i repot, uppåt från arbetsmappen (apps/automotive/app när gradle kör) */
    private fun fixture(): File {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null) {
            val x = File(d, "test/fixtures/photos.json")
            if (x.isFile) return x
            d = d.parentFile
        }
        throw AssertionError("test/fixtures/photos.json saknas")
    }
}
