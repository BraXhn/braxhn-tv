package net.braxhn.tv

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.abs
import kotlin.math.floor

// Förhandsbilder vid spolning (trickplay), utan Android (testas på JVM i TrickCoreTest.kt mot test/fixtures/trickplay.json).
// Servern gör en bild var 10:e sekund och lägger dem i ark med cols × rows bilder (server/trickplay.js);
// /api/items/:id/trickplay beskriver arken och /api/items/:id/trickplay/:n är ark n. Samma regler som webbspelaren
// (web/js/player/video.js), Windows-appen (Logik/Spelarrad.cs TrickTile) och Expo-appen (apps/expo/src/trickcore.ts).
// Kopplas i PlayerScreen.kt: bilden visas ovanför tidslinjen medan någon spolar.
object TrickCore {
    /** Sekunder som bilden står kvar efter en spolning */
    const val SHOW_SECONDS = 1.5

    data class Info(val interval: Int, val w: Int, val h: Int, val cols: Int, val rows: Int, val count: Int, val first: Int)

    /** Arket (numret i adressen) och var i arket bilden ligger, i bildpunkter */
    data class Tile(val sheet: Int, val x: Int, val y: Int, val w: Int, val h: Int)

    /** Ett heltal ur svaret (decimaler stryks), null om fältet inte är ett rimligt tal (text, sant/falskt, null) */
    private fun num(e: JsonElement?): Int? {
        val p = e as? JsonPrimitive ?: return null
        if (p.isString) return null
        val d = p.doubleOrNull ?: return null
        return if (d.isFinite() && abs(d) < 1e9) d.toInt() else null
    }

    /** Serverns beskrivning (/api/items/:id/trickplay), null om den inte går att använda */
    fun parse(e: JsonElement?): Info? {
        val o = e as? JsonObject ?: return null
        fun i(k: String) = num(o[k]) ?: 0
        val t = Info(i("interval"), i("w"), i("h"), i("cols"), i("rows"), i("count"), num(o["first"]) ?: 1)
        return if (t.interval > 0 && t.w > 0 && t.h > 0 && t.cols > 0 && t.rows > 0 && t.count > 0) t else null
    }

    /** Bilden för sekund sec: före början den första, efter slutet den sista */
    fun tile(t: Info, sec: Double): Tile {
        val s = if (sec.isFinite()) maxOf(0.0, sec) else 0.0
        val i = minOf((t.count - 1).toDouble(), floor(s / t.interval)).toInt()
        val per = t.cols * t.rows
        val k = i % per
        return Tile(i / per + t.first, k % t.cols * t.w, k / t.cols * t.h, t.w, t.h)
    }

    /** Arkets adress (utan server och bildtoken) */
    fun path(itemId: Int, sheet: Int) = "/api/items/$itemId/trickplay/$sheet"

    /**
     * Tiden vars bild ska visas just nu, eller null. hold = en tid som visas så länge den finns (platsen på tidslinjen
     * medan någon spolar); jumpPos/jumpAt = positionen efter den senaste spolningen och när den gjordes (ms), som visas
     * i SHOW_SECONDS.
     */
    fun show(hold: Double?, jumpPos: Double?, jumpAt: Long?, now: Long): Double? {
        if (hold != null && hold.isFinite()) return maxOf(0.0, hold)
        if (jumpPos != null && jumpAt != null && jumpPos.isFinite() && now >= jumpAt && now - jumpAt < SHOW_SECONDS * 1000) return maxOf(0.0, jumpPos)
        return null
    }
}
