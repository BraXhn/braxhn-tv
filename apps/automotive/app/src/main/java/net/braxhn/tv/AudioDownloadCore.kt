package net.braxhn.tv

import kotlinx.serialization.Serializable
import kotlin.math.max

// Nedladdade ljudböcker och poddavsnitt, utan Android: posten för det som laddats ner, var uppspelningen börjar och var
// i boken den står, och tiden som spelats (skärmtiden utan nät). Samma regler som Expo-appen (apps/expo/src/
// offlinecore.ts bookEntry och bookFileAt, music.ts playLocalBook och progress). Filer, DownloadManager och anrop sköter
// OfflineAudio.kt, uppspelningen MusicService.kt. Testas på JVM: app/src/test/.../AudioDownloadCoreTest.kt

/** En ljudfil i en nedladdning: offset = var i boken filen börjar (sekunder), name = filens namn i profilens mapp */
@Serializable data class AudioFile(val id: Int, val offset: Double = 0.0, val duration: Double = 0.0, val name: String)

/**
 * En nedladdad bok eller ett nedladdat poddavsnitt. kind = ProgressQueue.BOOK eller POD (samma slag som kön med
 * positioner), podcast = poddens id (för bilden), art = servern har en bild (filen <key>.jpg finns om den gick att hämta).
 */
@Serializable data class AudioRecord(
    val kind: String, val id: Int, val title: String, val author: String? = null, val podcast: Int? = null,
    val duration: Double = 0.0, val files: List<AudioFile> = emptyList(), val size: Long = 0, val art: Boolean = false
) {
    val key: String get() = AudioKey.of(kind, id)
    val artName: String get() = "$key.jpg"
}

object AudioKey {
    /** "b12" för bok 12, "p7" för poddavsnitt 7 – filmernas id och böckernas kan vara samma tal */
    fun of(kind: String, id: Int) = (if (kind == ProgressQueue.BOOK) "b" else "p") + id
}

/** GET /api/audiobooks/book/:id/offline (det som behövs): files[].url har en mediatoken för boken (24 timmar) */
@Serializable data class OfflineBookFile(val id: Int, val offset: Double = 0.0, val duration: Double? = null, val url: String)
@Serializable data class OfflineBook(val id: Int, val title: String, val author: String? = null, val duration: Double? = null,
    val cover: Boolean = false, val files: List<OfflineBookFile> = emptyList())

/** Vad som laddas ner: posten och adressen för varje fil (i samma ordning som record.files) */
data class AudioPlan(val record: AudioRecord, val urls: List<String>) {
    companion object {
        /** En bok: en fil per ljudfil (<key>.<n>.audio) i bokens ordning. null = boken har inga filer. */
        fun book(b: OfflineBook): AudioPlan? {
            val src = b.files.sortedBy { it.offset }
            if (src.isEmpty()) return null
            val key = AudioKey.of(ProgressQueue.BOOK, b.id)
            val files = src.mapIndexed { i, f -> AudioFile(f.id, max(0.0, f.offset), f.duration?.takeIf { it > 0 } ?: 0.0, "$key.$i.audio") }
            val end = files.last().let { it.offset + it.duration }
            val dur = b.duration?.takeIf { it > 0 } ?: end
            return AudioPlan(AudioRecord(ProgressQueue.BOOK, b.id, b.title, b.author, null, dur, files, art = b.cover), src.map { it.url })
        }

        /** Ett poddavsnitt: en fil. url = adressen ur GET /api/podcasts/episodes/:id/play (med mediatoken). */
        fun episode(id: Int, title: String, podcastTitle: String?, podcast: Int?, duration: Double?, url: String): AudioPlan {
            val key = AudioKey.of(ProgressQueue.POD, id)
            val d = duration?.takeIf { it > 0 } ?: 0.0
            return AudioPlan(AudioRecord(ProgressQueue.POD, id, title, podcastTitle, podcast, d, listOf(AudioFile(id, 0.0, d, "$key.0.audio")),
                art = podcast != null), listOf(url))
        }
    }
}

/** Kontrollen när servern svarar igen (DownloadAccess.verdict): 403/404 = profilen får inte ha den längre */
object AudioAccess {
    fun checkPath(r: AudioRecord) = if (r.kind == ProgressQueue.BOOK) "/api/audiobooks/book/${r.id}" else "/api/podcasts/episodes/${r.id}"
}

/** Förloppet för en nedladdning med flera filer: hämtade byte av alla filers storlek (okänd storlek = inget än) */
object AudioProgress {
    /** parts = (hämtat, total) per fil; total ≤ 0 = okänd. 0–1. */
    fun of(parts: List<Pair<Long, Long>>): Float {
        if (parts.isEmpty()) return 0f
        // Filer vars storlek inte är känd än räknas som lika stora som de kända (annars hoppar förloppet bakåt)
        val known = parts.filter { it.second > 0 }
        if (known.isEmpty()) return 0f
        val avg = known.sumOf { it.second }.toDouble() / known.size
        val total = known.sumOf { it.second } + avg * (parts.size - known.size)
        val got = known.sumOf { it.first.coerceIn(0, it.second) }
        return (got / total).coerceIn(0.0, 1.0).toFloat()
    }
}

/** Var i boken: filen och platsen i den (som Expo-appens bookFileAt) och tillbaka */
object BookPosition {
    /** Index i files och sekunder in i filen för en position i hela boken */
    fun fileAt(files: List<AudioFile>, pos: Double): Pair<Int, Double> {
        if (files.isEmpty()) return 0 to 0.0
        var i = 0
        for ((k, f) in files.withIndex()) if (pos >= f.offset - 0.01) i = k
        return i to max(0.0, pos - files[i].offset)
    }

    /** Positionen i hela boken ur filens index och platsen i filen */
    fun global(files: List<AudioFile>, index: Int, inFile: Double): Double = (files.getOrNull(index)?.offset ?: 0.0) + max(0.0, inFile)
}

/**
 * Senaste positionen i en nedladdad bok/ett avsnitt som appen känner till. at = när den gällde (ms), sent = servern har
 * fått den (false = den väntar i kön och servern har en äldre).
 */
@Serializable data class LocalPos(val pos: Double, val at: Long, val sent: Boolean = true)

object AudioResume {
    /** Så nära slutet räknas som färdig: börjar om från början */
    const val END = 15.0

    /** En ny position: den som gällde senast vinner (ett äldre anrop som kommer tillbaka sent ersätter den inte) */
    fun note(old: LocalPos?, new: LocalPos): LocalPos =
        if (old == null || new.at > old.at) new
        else if (new.at == old.at) old.copy(sent = old.sent || new.sent) else old

    /**
     * Var uppspelningen börjar (som Expo-appens playLocalBook): väntar en position härifrån på att skickas gäller den,
     * annars serverns om den svarade (den kan ha en senare från webben eller en annan enhet; done = färdig/lyssnad),
     * annars den senaste i appen. Nära slutet: från början.
     */
    fun start(server: Double?, serverDone: Boolean, local: LocalPos?, duration: Double): Double {
        val p = when {
            local != null && !local.sent -> local.pos
            server != null -> if (serverDone) 0.0 else server
            local != null -> local.pos
            else -> 0.0
        }
        if (!(p > 0)) return 0.0
        return if (duration > 0 && p >= duration - END) 0.0 else p
    }
}

/** Tiden som spelats (väggklocka, utan pauser) sedan förra gången den lästes – för skärmtiden utan nät */
class PlayClock {
    private var since: Long? = null
    private var acc = 0L

    fun playing(on: Boolean, nowMs: Long) {
        if (on) { if (since == null) since = nowMs }
        else { since?.let { acc += max(0L, nowMs - it) }; since = null }
    }

    /** Sekunder som spelats sedan förra take (och börjar om) */
    fun take(nowMs: Long): Double {
        since?.let { acc += max(0L, nowMs - it); since = nowMs }
        val s = acc / 1000.0
        acc = 0
        return s
    }
}

object SpokenOffline {
    /**
     * Räknas tiden som skärmtid i appen? Bara när en nedladdad fil spelades och servern inte svarade (status 0): svarar
     * servern räknar den själv (framsteget utan at), och strömmar spelar inte utan nät.
     */
    fun countsOffline(status: Int, local: Boolean) = local && status == 0
}
