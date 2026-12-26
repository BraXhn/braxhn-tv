package net.braxhn.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

// Låttexten till låten som spelas (Lyrics.kt), utan Android. Servern tolkar LRC-filen, taggarna och LRCLIB-texten och
// svarar på GET /api/music/tracks/:tid/lyrics med { synced, lines: [{ t, text }], instrumental?, source? }. Här: svaret
// görs säkert att rita (fel form ger tom text i stället för en krasch), och vilken rad som sjungs just nu. Samma regler
// som Expo-appen (apps/expo/src/lyricscore.ts), iPhone-appen (LyricsCore.swift) och webben (lineAt i
// web/js/audio-extras.js, raden markeras 0,2 s före sin tid). Testas på JVM mot test/fixtures/lyrics.json:
// app/src/test/.../LyricsCoreTest.kt

/** En rad: t = sekunder in i låten (null i vanlig text) */
data class LyricLine(val t: Double?, val text: String)

data class Lyrics(val synced: Boolean, val lines: List<LyricLine>, val instrumental: Boolean = false, val source: String? = null)

object LyricsCore {
    /** Raden markeras så här många sekunder före sin tid (ögat hinner), som webben */
    const val LEAD = 0.2
    /** Har man själv rullat i texten följer den inte låten på så här många ms, som webben */
    const val MANUAL_MS = 4000L

    enum class State { TEXT, INSTRUMENTAL, NONE }

    private val json = Json { ignoreUnknownKeys = true }

    /** Svaret som text; går det inte att läsa blir det ingen text */
    fun parse(text: String): Lyrics = from(runCatching { json.parseToJsonElement(text) }.getOrNull())

    /**
     * Serverns svar som text att visa. Synkad text: bara rader med en tid (sekunder, ≥ 0), i tidsordning (samma tid:
     * ordningen från servern). Utan en enda tid blir texten vanlig text. Vanlig text: alla rader, utan tider.
     */
    fun from(el: JsonElement?): Lyrics {
        val j = el as? JsonObject ?: return Lyrics(false, emptyList())
        val list = j["lines"] as? JsonArray ?: return Lyrics(false, emptyList())
        val raw = list.map { l ->
            val o = l as? JsonObject
            val tp = o?.get("t") as? JsonPrimitive
            val t = tp?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 }
            val tx = (o?.get("text") as? JsonPrimitive)?.takeIf { it.isString }?.content ?: ""
            LyricLine(t, tx)
        }
        val syncedIn = (j["synced"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
        val timed = if (syncedIn) raw.filter { it.t != null } else emptyList()
        val instrumental = (j["instrumental"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
        val source = (j["source"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
        return if (timed.isNotEmpty()) Lyrics(true, timed.sortedBy { it.t!! }, instrumental, source) // sortedBy är stabil
        else Lyrics(false, raw.map { LyricLine(null, it.text) }, instrumental, source)
    }

    /** Raden som sjungs vid tiden tm (binärsökning, som webbens lineAt), -1 före första raden */
    fun lineAt(lines: List<LyricLine>, tm: Double): Int {
        var lo = 0; var hi = lines.size - 1; var i = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if ((lines[mid].t ?: Double.MAX_VALUE) <= tm) { i = mid; lo = mid + 1 } else hi = mid - 1
        }
        return i
    }

    /** Den markerade raden när låten är vid pos sekunder: -1 för vanlig text, före första raden och okänd tid */
    fun activeLine(ly: Lyrics?, pos: Double): Int {
        if (ly == null || !ly.synced || !pos.isFinite()) return -1
        return lineAt(ly.lines, pos + LEAD)
    }

    /** Ska texten rulla till den markerade raden? Inte förrän MANUAL_MS efter att man rullat själv. */
    fun follow(manualAt: Long, now: Long): Boolean = now - manualAt > MANUAL_MS

    /** Platsen att spola till (sekunder) när man trycker på rad i – bara synkad text, null = går inte */
    fun seekTarget(ly: Lyrics?, i: Int): Double? = if (ly == null || !ly.synced) null else ly.lines.getOrNull(i)?.t

    /** Vad vyn visar: texten, att låten är instrumental eller att ingen text finns */
    fun state(ly: Lyrics?): State = when {
        ly != null && ly.lines.isNotEmpty() -> State.TEXT
        ly?.instrumental == true -> State.INSTRUMENTAL
        else -> State.NONE
    }

    /** Låtens id ur MusicService:s mediaId ("t:<låt>:<sammanhang>"), null för böcker, poddar och mappar */
    fun trackIdOf(mediaId: String?): Int? {
        val p = mediaId?.split(":") ?: return null
        return if (p.size >= 2 && p[0] == "t") p[1].toIntOrNull()?.takeIf { it > 0 } else null
    }
}
