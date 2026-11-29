package net.braxhn.tv

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Nedladdade ljudböcker och poddavsnitt (som filmerna i Offline.kt): per server och profil, i profilens mapp
 * (offline/<server>-<profil>/<key>.<n>.audio och <key>.jpg) och listan audio.<server>-<profil>. Böckerna hämtas med
 * GET /api/audiobooks/book/:id/offline (kräver rätten att ladda ner), poddavsnitten med play-adressen. Spelas i
 * MusicService.kt (även i bilens mediaspelare och Android Auto) utan nät. Reglerna står i AudioDownloadCore.kt.
 */
object AudioDownloads {
    private lateinit var ctx: Context
    private val prefs get() = ctx.getSharedPreferences("braxhn-audio", Context.MODE_PRIVATE)
    private val dm get() = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private val lock = Any()

    /** Nedladdning som lämnats till DownloadManager (en post per fil i dlIds) – fortsätter efter omstart av appen */
    @Serializable private data class Pending(val scope: String, val record: AudioRecord, val dlIds: List<Long>)
    private var pending: List<Pending> = emptyList()

    /** Profilen vars nedladdningar visas (null = utloggad eller inte känd än) */
    @Volatile private var scope: String? = null
    /** Det profilen som är inloggad nu har laddat ner */
    val records = MutableStateFlow<List<AudioRecord>>(emptyList())
    /** Förlopp och fel per "profil|key"; det som visas gäller profilen som är inloggad nu (key = AudioKey.of) */
    private var progress: Map<String, Float> = emptyMap()
    private var failures: Map<String, String> = emptyMap()
    private val shownActive = MutableStateFlow<Map<String, Float>>(emptyMap())
    private val shownErrors = MutableStateFlow<Map<String, String>>(emptyMap())
    val active: StateFlow<Map<String, Float>> = shownActive.asStateFlow()
    val errors: StateFlow<Map<String, String>> = shownErrors.asStateFlow()
    private val checked = HashMap<String, Long>()
    private val checking = AtomicBoolean(false)

    fun init(c: Context) {
        ctx = c.applicationContext
        pending = runCatching { Api.json.decodeFromString<List<Pending>>(prefs.getString("pending", "[]") ?: "[]") }.getOrDefault(emptyList())
        open()
        pending.toList().forEach { p -> launch(p.scope, p.record.key) { poll(p) } }
    }

    private fun tag(sc: String?, key: String) = "$sc|$key"
    private fun listKey(sc: String) = "list.$sc"
    private fun posKey(sc: String) = "pos.$sc"
    private fun dir(sc: String) = Downloads.audioDir(sc)

    private fun complete(sc: String, r: AudioRecord) = r.files.isNotEmpty() && r.files.all { File(dir(sc), it.name).exists() }
    private fun loadList(sc: String): List<AudioRecord> =
        runCatching { Api.json.decodeFromString<List<AudioRecord>>(prefs.getString(listKey(sc), "[]") ?: "[]") }.getOrDefault(emptyList())
            .filter { complete(sc, it) }
    private fun saveList(sc: String, list: List<AudioRecord>) {
        if (list.isEmpty()) prefs.edit().remove(listKey(sc)).apply()
        else prefs.edit().putString(listKey(sc), Api.json.encodeToString(list)).apply()
    }
    private fun savePending() { prefs.edit().putString("pending", Api.json.encodeToString(pending)).apply() }

    /** Läser in listan för profilen som är inloggad nu (Downloads.open: appstart, inloggning, profilbyte) */
    fun open() {
        if (!::ctx.isInitialized) return
        synchronized(lock) {
            scope = OfflineSync.scope()
            records.value = scope?.let { loadList(it) } ?: emptyList()
            show()
        }
    }

    private fun show() {
        val pre = "$scope|"
        shownActive.value = progress.filterKeys { it.startsWith(pre) }.mapKeys { it.key.removePrefix(pre) }
        shownErrors.value = failures.filterKeys { it.startsWith(pre) }.mapKeys { it.key.removePrefix(pre) }
    }
    private fun change(block: () -> Unit) = synchronized(lock) { block(); show() }

    // ---------- för spelaren (MusicService) ----------

    /** Den nedladdade boken/avsnittet för profilen som är inloggad nu (alla filer finns), annars null */
    fun local(kind: String, id: Int): AudioRecord? {
        if (!::ctx.isInitialized) return null
        val sc = scope ?: return null
        val r = records.value.firstOrNull { it.kind == kind && it.id == id } ?: return null
        return r.takeIf { complete(sc, it) }
    }

    fun fileOf(f: AudioFile): File? = scope?.let { File(dir(it), f.name) }

    /** Bilden som sparades med nedladdningen (visas i bilens mediaspelare utan nät) */
    fun artBytes(r: AudioRecord): ByteArray? {
        val sc = scope ?: return null
        return runCatching { File(dir(sc), r.artName).takeIf { it.exists() && it.length() < 200_000 }?.readBytes() }.getOrNull()
    }

    private fun loadPos(sc: String): Map<String, LocalPos> =
        runCatching { Api.json.decodeFromString<Map<String, LocalPos>>(prefs.getString(posKey(sc), "{}") ?: "{}") }.getOrDefault(emptyMap())

    /** Senaste positionen i en nedladdad bok/avsnitt (även när servern fick den): där börjar den utan nät */
    fun notePosition(kind: String, id: Int, pos: Double, atMs: Long, sent: Boolean) {
        if (!::ctx.isInitialized) return
        val sc = scope ?: return
        val key = AudioKey.of(kind, id)
        synchronized(lock) {
            if (records.value.none { it.key == key }) return
            val all = loadPos(sc)
            val next = all + (key to AudioResume.note(all[key], LocalPos(pos, atMs, sent)))
            prefs.edit().putString(posKey(sc), Api.json.encodeToString(next)).apply()
        }
    }

    fun localPos(kind: String, id: Int): LocalPos? {
        if (!::ctx.isInitialized) return null
        val sc = scope ?: return null
        return synchronized(lock) { loadPos(sc)[AudioKey.of(kind, id)] }
    }

    // ---------- ladda ner ----------

    fun startBook(id: Int) = start(ProgressQueue.BOOK, id)
    fun startEpisode(id: Int) = start(ProgressQueue.POD, id)

    /** Startar en nedladdning i appens livslånga scope (fortsätter när man lämnar vyn eller bilen byter skärm) */
    fun start(kind: String, id: Int) {
        if (!::ctx.isInitialized || local(kind, id) != null) return
        val key = AudioKey.of(kind, id)
        val sc = scope ?: run { change { failures = failures + (tag(null, key) to str(R.string.dl_need_server)) }; return }
        // Servern svarar 403 för böcker; poddarnas play-adress kontrollerar inte rätten, så appen gör det
        if (!Session.canDownload.value) { change { failures = failures + (tag(sc, key) to str(R.string.dl_not_allowed)) }; return }
        launch(sc, key) { download(kind, id, sc) }
    }

    private fun launch(sc: String, key: String, block: suspend () -> Unit) {
        val t = tag(sc, key)
        var busy = false
        change {
            busy = progress.containsKey(t)
            if (!busy) { progress = progress + (t to 0f); failures = failures - t - tag(null, key) }
        }
        if (busy) return
        Api.appScope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { change { failures = failures + (t to (e.message ?: e.toString())) } }
            finally { change { progress = progress - t } }
        }
    }

    private suspend fun download(kind: String, id: Int, sc: String) {
        val plan = if (kind == ProgressQueue.BOOK) {
            val b: OfflineBook = Api.get("/api/audiobooks/book/$id/offline", mapOf("a" to AUDIO_CAPS))
            AudioPlan.book(b) ?: throw ApiException(str(R.string.dl_book_no_files))
        } else {
            val e: PEp = Api.get("/api/podcasts/episodes/$id")
            val u: PlayUrl = Api.get("/api/podcasts/episodes/$id/play")
            AudioPlan.episode(e.id, e.title, e.podcastTitle, e.podcast, e.duration, u.url)
        }
        if (scope != sc) return // profilen byttes under tiden
        val r = plan.record
        val d = dir(sc)
        val ids = plan.urls.mapIndexed { i, u ->
            val target = File(d, r.files[i].name).also { it.delete() }
            val name = if (plan.urls.size > 1) "${r.title} (${i + 1}/${plan.urls.size})" else r.title
            // Systemet laddar ner: den sparade adressen, som nås även utanför hemmet. Token i adressen gäller bara boken/avsnittet.
            dm.enqueue(DownloadManager.Request(Uri.parse(Api.savedAbsolute(u))).setTitle(name).setDescription(ctx.getString(R.string.app_name))
                .setDestinationUri(Uri.fromFile(target)).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE))
        }
        val p = Pending(sc, r, ids)
        synchronized(lock) { pending = pending.filter { it.scope != sc || it.record.key != r.key } + p; savePending() }
        if (r.art) saveArt(sc, r)
        poll(p)
    }

    /** Bilden (300 px) sparas som fil, så att bilens mediaspelare har den utan nät. Går det inte blir det utan bild. */
    private suspend fun saveArt(sc: String, r: AudioRecord) {
        val t = Api.imageToken.value ?: return
        val path = if (r.kind == ProgressQueue.BOOK) "/api/audiobooks/cover/${r.id}" else "/api/podcasts/${r.podcast ?: return}/image"
        withContext(Dispatchers.IO) {
            runCatching {
                val c = URL(Api.url(path, mapOf("w" to "300", "t" to t), Api.saved)).openConnection() as HttpURLConnection
                try {
                    c.connectTimeout = 15000; c.readTimeout = 30000
                    if (c.responseCode != 200) return@runCatching
                    val tmp = File(dir(sc), r.artName + ".part")
                    c.inputStream.use { inp -> tmp.outputStream().use { inp.copyTo(it) } }
                    tmp.renameTo(File(dir(sc), r.artName))
                } finally { c.disconnect() }
            }
        }
    }

    /** Bevakar DownloadManager tills alla filer är klara. Avbryts eller misslyckas en tas alla bort. */
    private suspend fun poll(p: Pending) {
        var completed = false
        val t = tag(p.scope, p.record.key)
        try {
            while (true) {
                delay(1500)
                val parts = ArrayList<Pair<Long, Long>>()
                var done = 0
                for (dlId in p.dlIds) dm.query(DownloadManager.Query().setFilterById(dlId)).use { c ->
                    if (c == null || !c.moveToFirst()) throw ApiException(str(R.string.dl_cancelled))
                    val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                    if (status == DownloadManager.STATUS_FAILED) throw ApiException(str(R.string.dl_failed))
                    if (status == DownloadManager.STATUS_SUCCESSFUL) done++
                    parts += c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)) to
                        c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                }
                change { if (progress.containsKey(t)) progress = progress + (t to AudioProgress.of(parts)) }
                if (done == p.dlIds.size) { finished(p); completed = true; return }
            }
        } finally {
            if (!completed) {
                p.dlIds.forEach { runCatching { dm.remove(it) } }
                p.record.files.forEach { File(dir(p.scope), it.name).delete() }
            }
            synchronized(lock) { pending = pending.filter { it.dlIds != p.dlIds }; savePending() }
        }
    }

    private fun finished(p: Pending) {
        synchronized(lock) {
            val d = dir(p.scope)
            val size = p.record.files.sumOf { File(d, it.name).length() }
            saveList(p.scope, loadList(p.scope).filter { it.key != p.record.key } + p.record.copy(size = size))
        }
        open()
    }

    // ---------- ta bort ----------

    fun remove(r: AudioRecord) {
        val sc = scope ?: return
        synchronized(lock) {
            pending.filter { it.scope == sc && it.record.key == r.key }.forEach { p -> p.dlIds.forEach { runCatching { dm.remove(it) } } }
            removeFrom(sc, r.key)
        }
        open()
    }

    private fun removeFrom(sc: String, key: String) {
        val list = runCatching { Api.json.decodeFromString<List<AudioRecord>>(prefs.getString(listKey(sc), "[]") ?: "[]") }.getOrDefault(emptyList())
        list.filter { it.key == key }.forEach { r -> r.files.forEach { File(dir(sc), it.name).delete() }; File(dir(sc), r.artName).delete() }
        saveList(sc, list.filter { it.key != key })
        val pos = loadPos(sc) - key
        prefs.edit().putString(posKey(sc), Api.json.encodeToString(pos)).apply()
    }

    /** Pågår en nedladdning från servern (någon av dess profiler)? Filerna som är klara syns i mapparna (Downloads) */
    fun hasPending(server: String): Boolean = ::ctx.isInitialized && synchronized(lock) { pending.any { DownloadScope.ofServer(it.scope, server) } }

    /** Utloggning (Downloads.removeServer tar bort mapparna): listorna och pågående nedladdningar från servern */
    fun removeServer(server: String) {
        if (!::ctx.isInitialized) return
        synchronized(lock) {
            pending.filter { DownloadScope.ofServer(it.scope, server) }.forEach { p -> p.dlIds.forEach { runCatching { dm.remove(it) } } }
            val e = prefs.edit()
            prefs.all.keys.filter { k -> (k.startsWith("list.") || k.startsWith("pos.")) && DownloadScope.ofServer(k.substringAfter('.'), server) }.forEach { e.remove(it) }
            e.apply()
            checked.keys.removeAll { DownloadScope.ofServer(it, server) }
        }
        open()
    }

    /**
     * Servern svarar (Session.refresh): får kontot inte ladda ner längre tas allt bort, och böcker/avsnitt som profilen
     * inte får ha längre (403/404) tas bort – högst var sjätte timme (som filmerna, DownloadAccess)
     */
    suspend fun online(canDownload: Boolean) {
        if (!::ctx.isInitialized) return
        val sc = scope ?: return
        if (DownloadAccess.removeAll(canDownload, records.value.size)) {
            synchronized(lock) {
                if (scope != sc) return
                pending.filter { it.scope == sc }.forEach { p -> p.dlIds.forEach { runCatching { dm.remove(it) } } }
                records.value.forEach { removeFrom(sc, it.key) }
            }
            open()
            Downloads.notice.value = str(R.string.downloads_removed_no_right)
            return
        }
        val now = System.currentTimeMillis()
        if (!DownloadAccess.due(synchronized(lock) { checked[sc] }, now) || !checking.compareAndSet(false, true)) return
        try {
            synchronized(lock) { checked[sc] = now }
            val gone = mutableListOf<String>()
            for (r in records.value) {
                if (scope != sc) return
                val status = try { Api.requestPublic(AudioAccess.checkPath(r), "GET", emptyMap(), null); 200 }
                    catch (e: ApiException) { e.code }
                    catch (e: IOException) { 0 }
                when (DownloadAccess.verdict(status)) {
                    DownloadAccess.Verdict.STOP -> { synchronized(lock) { checked.remove(sc) }; break }
                    DownloadAccess.Verdict.REMOVE -> { synchronized(lock) { if (scope == sc) removeFrom(sc, r.key) }; gone += r.title }
                    DownloadAccess.Verdict.KEEP -> {}
                }
            }
            if (gone.isNotEmpty() && scope == sc) {
                open()
                Downloads.notice.value = str(R.string.downloads_removed_access, gone.joinToString(", "))
            }
        } finally { checking.set(false) }
    }

    /** Ljudformat som bilen och telefonen spelar direkt (samma som strömmarna i MusicService) */
    const val AUDIO_CAPS = "mp3,aac,flac,opus,vorbis"
}
