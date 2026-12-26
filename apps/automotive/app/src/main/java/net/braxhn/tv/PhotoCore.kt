package net.braxhn.tv

import kotlin.math.ceil
import kotlin.math.floor

// Fotobiblioteket: reglerna för tidslinjen, albumens mappar, bildernas storlek och bläddringen i helskärm, utan
// Android (ren logik, testas på JVM i PhotoCoreTest.kt). Samma regler som Expo-appen (apps/expo/src/photocore.ts) och
// iPhone-appen (PhotoCore.swift); fallen står i test/fixtures/photos.json. Vyerna: Photos.kt.
object PhotoCore {
    /** Bredderna servern gör bilder i (PHOTO_SIZES i server/imgsize.js) */
    val widths = listOf(160, 240, 320, 480, 720, 1280, 1920, 2560)

    /** Bredden att be om för en bild som ritas px bildpunkter bred: närmaste större som servern har, högst den största */
    fun width(px: Double): Int {
        if (px.isNaN() || px.isInfinite() || px <= 0) return widths.first()
        val n = ceil(minOf(px, 1e6)).toInt()
        return widths.firstOrNull { it >= n } ?: widths.last()
    }

    data class Month(val ym: String, val count: Int)

    private val DAY = Regex("""^\d{4}-\d\d-\d\d$""")

    /** Tidslinjens månader ("YYYY-MM") med antal, i serverns ordning (nyast först). days = dag och antal ur /timeline;
     *  dagar som inte går att läsa hoppas över. */
    fun months(days: List<Pair<String, Int>>): List<Month> {
        val out = mutableListOf<Month>()
        for ((d, n) in days) {
            if (!DAY.matches(d) || n <= 0) continue
            val ym = d.take(7)
            val last = out.lastOrNull()
            if (last != null && last.ym == ym) out[out.lastIndex] = last.copy(count = last.count + n) else out += Month(ym, n)
        }
        return out
    }

    data class Crumb(val name: String, val path: String)

    /** Vägen till en mapp i albumen: "Resor/2024/Rom" → Resor, Resor/2024, Resor/2024/Rom (tom = översta nivån) */
    fun crumbs(folder: String): List<Crumb> {
        val parts = folder.split('/').filter { it.isNotEmpty() }
        return parts.indices.map { i -> Crumb(parts[i], parts.subList(0, i + 1).joinToString("/")) }
    }

    /** Nästa (delta 1) eller förra (-1) fotot i helskärm; null vid första och sista (bläddringen går inte runt) */
    fun step(i: Int, count: Int, delta: Int): Int? {
        val n = i + delta
        return if (n in 0 until count) n else null
    }

    /** Hur många rutor per rad: rutor på minst min bildpunkter, minst tre per rad */
    fun columns(width: Double, min: Double, gap: Double): Int {
        if (width.isNaN() || width.isInfinite() || width <= 0 || min <= 0) return 3
        return maxOf(3, floor((width + gap) / (min + gap)).toInt())
    }
}
