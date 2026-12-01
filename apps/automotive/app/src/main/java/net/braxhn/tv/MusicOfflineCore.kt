package net.braxhn.tv

import kotlinx.serialization.Serializable

// Nedladdad musik, utan Android: låtarnas filer i nedladdade album (även medan albumet laddas ner), nästa nedladdade låt
// i kön utan nät, lyssningar som sparas utan nät och lämnas in med POST /api/music/plays, och ljudfilernas ändelse.
// Samma regler som Expo-appen (apps/expo/src/offlinecore.ts albumEntry, trackFile, nextLocalIndex, addListen, audioExt).
// Nedladdningen sköter OfflineAudio.kt (AudioDownloads), kön och skärmtiden MusicService.kt, lyssningarna OfflineSync.kt.
// Testas på JVM: app/src/test/.../MusicOfflineCoreTest.kt

object MusicKind {
    /** Ett nedladdat album (AudioRecord.kind) */
    const val ALBUM = "album"
}

/** GET /api/music/albums/:aid/offline (det som behövs): tracks[].url har en mediatoken för just den låten (ett dygn) */
@Serializable data class OfflineAlbumTrack(val id: Int, val title: String, val track: Int? = null, val disc: Int? = null,
    val duration: Double? = null, val artist: String? = null, val url: String)
@Serializable data class OfflineAlbum(val id: Int, val title: String, val artist: String? = null, val cover: Boolean = false,
    val duration: Double? = null, val tracks: List<OfflineAlbumTrack> = emptyList())

/** En låt i ett nedladdat album, för kön och bläddringen utan nät (MusicService gör en MTrack av den) */
data class LocalTrack(val id: Int, val title: String, val artist: String?, val albumId: Int, val album: String, val track: Int?,
    val duration: Double, val cover: Boolean)

object MusicFiles {
    /** Högst så många låtar laddas ner per album (som Expo-appen) */
    const val MAX_TRACKS = 500

    /**
     * Filen för en låt: i ett nedladdat album, eller en låt som är klar i ett album som fortfarande laddas ner (då spelas
     * den hämtade delen redan). list = profilens album (klara och pågående); null = låten finns inte på enheten.
     */
    fun trackFile(list: List<AudioRecord>, trackId: Int): Pair<AudioRecord, AudioFile>? {
        for (r in list) {
            if (r.kind != MusicKind.ALBUM) continue
            val f = r.files.firstOrNull { it.id == trackId && it.done } ?: continue
            return r to f
        }
        return null
    }

    /** Albumets låtar i albumets ordning (även de som inte är hämtade än – kön hoppar över dem utan nät) */
    fun tracks(r: AudioRecord): List<LocalTrack> =
        if (r.kind != MusicKind.ALBUM) emptyList()
        else r.files.map { f -> LocalTrack(f.id, f.title ?: "", f.artist ?: r.author, r.id, r.title, f.track, f.duration, r.art) }
}

/**
 * Album som bara delvis gick att ladda ner. En bok behöver alla sina filer, ett album inte: en låt som inte går att hämta
 * tar inte bort de andra. Den försöks igen med nya länkar (GET /api/music/albums/:id/offline, tokenen är kortlivad) högst
 * TRIES gånger och markeras sedan som saknad (AudioFile.missing). Albumet blir klart med de låtar som finns – "delvis
 * nedladdat" – och Försök igen hämtar de saknade. Samma regler som Expo-appen (offlinecore.ts trackFailed, trackGone,
 * albumTodo, retryAlbum) och iPhone-appen (AlbumFetch i MusicOfflineCore.swift). Nedladdningen sköter OfflineAudio.kt.
 */
object AlbumFetch {
    const val TRIES = 3

    private fun change(r: AudioRecord, i: Int, f: (AudioFile) -> AudioFile) =
        r.copy(files = r.files.mapIndexed { j, x -> if (j == i && !x.done) f(x) else x })

    /** Låten i gick inte att hämta: ett försök till räknas, och efter TRIES är den saknad */
    fun failed(r: AudioRecord, i: Int): AudioRecord = change(r, i) { it.copy(tries = it.tries + 1, missing = it.tries + 1 >= TRIES) }

    /** Låten i finns inte längre på servern: saknad direkt */
    fun gone(r: AudioRecord, i: Int): AudioRecord = change(r, i) { it.copy(missing = true) }

    /** Låtarna som ska hämtas (inte klara och inte saknade), som index i r.files */
    fun todo(r: AudioRecord): List<Int> = r.files.indices.filter { !r.files[it].done && !r.files[it].missing }

    /** Albumet är klart men några låtar saknas */
    fun partial(r: AudioRecord) = r.kind == MusicKind.ALBUM && r.files.any { it.missing && !it.done }

    /** Hur många låtar som finns på enheten */
    fun doneCount(r: AudioRecord) = r.files.count { it.done }

    /** Filerna som ska finnas på enheten för en klar post (en saknad låt har ingen fil; böckerna: alla) */
    fun kept(r: AudioRecord): List<AudioFile> = r.files.filterNot { it.missing && !it.done }

    /**
     * De nya länkarna för låtarna idx ur GET /api/music/albums/:id/offline: index → adress. En låt som inte finns i svaret
     * har tagits bort på servern och saknas (gone).
     */
    fun links(a: OfflineAlbum, r: AudioRecord, idx: List<Int>): Map<Int, String> {
        val byId = a.tracks.associate { it.id to it.url }
        return idx.mapNotNull { i -> r.files.getOrNull(i)?.let { f -> byId[f.id]?.let { i to it } } }.toMap()
    }

    /** Försök igen för ett delvis nedladdat album: de saknade låtarna hämtas igen från början, de klara ligger kvar */
    fun retry(r: AudioRecord): AudioRecord =
        if (!partial(r)) r else r.copy(files = r.files.map { if (it.done) it else it.copy(missing = false, tries = 0) })
}

object MusicQueue {
    /**
     * Utan nät: nästa låt i kön från from (from själv först) som finns på enheten, så att en blandad kö spelar det som är
     * nedladdat. Med upprepning fortsätter sökningen från början; -1 = ingen. ids = kön (-1 för det som inte är en låt).
     */
    fun nextLocalIndex(ids: List<Int>, from: Int, isLocal: (Int) -> Boolean, repeat: Boolean = false): Int {
        val n = ids.size
        if (from < 0 || from >= n) return -1
        for (k in 0 until n) {
            val i = from + k
            if (i >= n && !repeat) return -1
            if (ids[i % n] > 0 && isLocal(ids[i % n])) return i % n
        }
        return -1
    }

    /**
     * Var kön fortsätter när en låt inte gick att hämta (servern svarar inte): nästa nedladdade låt. Spelas låten nu från
     * en fil är det nästa låt som inte gick att hämta (spelaren läser den i förväg och felet kommer i slutet av filen),
     * så sökningen börjar efter den; annars är det låten själv. -1 = ingen (då visas att bara nedladdat spelas utan nät).
     */
    fun afterError(ids: List<Int>, current: Int, currentLocal: Boolean, isLocal: (Int) -> Boolean, repeat: Boolean = false): Int {
        val n = ids.size
        if (current < 0 || current >= n) return -1
        val from = if (currentLocal) current + 1 else current
        if (from >= n && !repeat) return -1
        return nextLocalIndex(ids, from % n, isLocal, repeat)
    }

    /**
     * Ska kön hoppa till nästa nedladdade låt efter spelarens fel? Bara när servern inte gick att nå (Media3:s
     * ERROR_CODE_IO_NETWORK_CONNECTION_FAILED och _TIMEOUT) – ett svar från servern (skärmtiden slut, 403, 404) eller en
     * trasig fil ska inte tyst spela något annat.
     */
    fun skipsOnError(errorCode: Int) = errorCode == NET_FAILED || errorCode == NET_TIMEOUT
    const val NET_FAILED = 2001
    const val NET_TIMEOUT = 2002

    /** En låt i spelarens kö som spelas från en fil (mediaId "t:<låt>:…", adressen file://) */
    fun isLocalTrack(mediaId: String?, uriScheme: String?) = mediaId?.startsWith("t:") == true && uriScheme == "file"

    /** Låtens id ur mediaId "t:<låt>:<sammanhang>", annars null */
    fun trackId(mediaId: String?): Int? = mediaId?.split(":")?.takeIf { it.size >= 2 && it[0] == "t" }?.get(1)?.toIntOrNull()?.takeIf { it > 0 }
}

// ---------- lyssningar utan nät ----------
// Servern räknar en lyssning (historik, smarta listor, ListenBrainz/Last.fm) när appen anropar /played när låten startar.
// Utan nät sparas { id, at } (at = start, Unix-sekunder) och lämnas in med POST /api/music/plays när servern svarar.

@Serializable data class Listen(val id: Int, val at: Long)

object Listens {
    /** Högst så många väntar (de äldsta tas bort), högst så många skickas åt gången */
    const val KEEP = 2000
    const val SEND_MAX = 200
    /** Servern hoppar över lyssningar äldre än 60 dygn – de skickas inte */
    const val MAX_AGE_S = 60L * 86400

    /** En lyssning till. Samma låt igen inom 30 s (omstart, hopp fram och tillbaka) räknas en gång, som servern. */
    fun add(list: List<Listen>, id: Int, atS: Long): List<Listen> {
        if (id <= 0 || atS <= 0) return list
        if (list.any { it.id == id && kotlin.math.abs(it.at - atS) < 30 }) return list
        return (list + Listen(id, atS)).takeLast(KEEP)
    }

    /** Lyssningar som är för gamla för servern (eller trasiga) tas bort */
    fun prune(list: List<Listen>, nowS: Long): List<Listen> = list.filter { it.id > 0 && it.at > 0 && nowS - it.at < MAX_AGE_S }.takeLast(KEEP)
    /** Det som skickas nu: högst SEND_MAX, de äldsta först (resten nästa gång) */
    fun batch(list: List<Listen>): List<Listen> = list.take(SEND_MAX)

    /**
     * Efter svaret: 2xx tar bort det som skickades (servern räknar inte samma lyssning två gånger). Annat svar (äldre
     * server utan vägen, 0 = inget nät) behåller dem till nästa gång. Lyssningar som kommit till under tiden finns kvar.
     */
    fun ack(list: List<Listen>, sent: List<Listen>, status: Int): List<Listen> {
        if (status !in 200..299) return list
        val gone = sent.toSet()
        return list.filter { it !in gone }
    }
}

// ---------- ljudfilens ändelse ----------
// Filerna laddas ner som <nyckel>.<n>.audio (DownloadManager ger inte svarets Content-Type i förväg) och får sedan rätt
// ändelse efter filens början; Content-Type (DownloadManager COLUMN_MEDIA_TYPE) används när början inte säger något.
// Okänt: mp3, som Expo- och iPhone-appen. ExoPlayer känner igen formatet på innehållet, men ändelsen väljer i vilken ordning
// det provas och gör filen begriplig för andra appar och för den som tittar i mappen.

object AudioExt {
    private val MIME = mapOf(
        "audio/mpeg" to "mp3", "audio/mp3" to "mp3", "audio/mpeg3" to "mp3", "audio/x-mpeg" to "mp3",
        "audio/mp4" to "m4a", "audio/x-m4a" to "m4a", "audio/m4a" to "m4a", "audio/x-m4b" to "m4b", "audio/m4b" to "m4b",
        "audio/aac" to "aac", "audio/x-aac" to "aac", "audio/aacp" to "aac", "audio/flac" to "flac", "audio/x-flac" to "flac",
        "audio/wav" to "wav", "audio/x-wav" to "wav", "audio/wave" to "wav", "audio/ogg" to "ogg", "audio/opus" to "opus",
    )

    private fun ascii(b: ByteArray, at: Int, n: Int): String {
        val sb = StringBuilder()
        var i = at
        while (i < at + n && i < b.size) { sb.append((b[i].toInt() and 0xff).toChar()); i++ }
        return sb.toString()
    }

    /** Ändelsen för en ljudfil efter dess första byte (64 räcker) och, i andra hand, Content-Type */
    fun of(head: ByteArray?, mime: String?): String {
        val b = head ?: ByteArray(0)
        if (b.size >= 4) {
            val b0 = b[0].toInt() and 0xff
            val b1 = b[1].toInt() and 0xff
            if (ascii(b, 0, 3) == "ID3") return "mp3"
            if (ascii(b, 4, 4) == "ftyp") return if (ascii(b, 8, 4).startsWith("M4B")) "m4b" else "m4a"
            if (ascii(b, 0, 4) == "fLaC") return "flac"
            if (ascii(b, 0, 4) == "OggS") return if (ascii(b, 0, b.size).contains("OpusHead")) "opus" else "ogg"
            if (ascii(b, 0, 4) == "RIFF" && ascii(b, 8, 4) == "WAVE") return "wav"
            if (b0 == 0xff && (b1 and 0xf6) == 0xf0) return "aac" // ADTS (lager 0)
            if (b0 == 0xff && (b1 and 0xe0) == 0xe0 && (b1 and 0x06) != 0) return "mp3" // MPEG-ljud lager 1–3
        }
        val m = (mime ?: "").lowercase().substringBefore(';').trim()
        return MIME[m] ?: "mp3"
    }

    private val EXT = Regex("^[a-z0-9]{2,5}$")

    /** Det nya namnet för en hämtad ljudfil (<nyckel>.<n>.audio → <nyckel>.<n>.mp3); andra namn ändras inte */
    fun rename(name: String, ext: String): String =
        if (name.endsWith(".audio") && EXT.matches(ext)) name.removeSuffix("audio") + ext else name
}
