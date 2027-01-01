package net.braxhn.tv

import android.net.Uri
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.CommandButton
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.cancel
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.Serializable
import java.util.concurrent.ConcurrentHashMap

// ---- musikmodeller (matchar /api/music) ----
@Serializable data class MAlbum(val id: Int, val title: String, val year: Int? = null, val cover: Boolean = false, val artist: String? = null, val artistId: Int? = null, val tracks: Int? = null)
@Serializable data class MTrack(val id: Int, val title: String, val track: Int? = null, val duration: Double? = null, val albumId: Int? = null,
                                val album: String? = null, val cover: Boolean = false, val artist: String? = null, val gain: Double? = null)
@Serializable data class MAlbumDetail(val id: Int, val title: String, val artist: String? = null, val cover: Boolean = false, val trackList: List<MTrack> = emptyList())
@Serializable data class MArtist(val id: Int, val name: String, val albums: Int? = null)
@Serializable data class MArtistDetail(val id: Int, val name: String, val albums: List<MAlbum> = emptyList(), val popular: List<MTrack> = emptyList())
@Serializable data class MPlaylist(val id: Int, val name: String, val tracks: Int? = null)
@Serializable data class MPlaylistDetail(val id: Int, val name: String, val trackList: List<MTrack> = emptyList())
@Serializable data class BFile(val id: Int, val idx: Int, val offset: Double = 0.0, val duration: Double? = null)
@Serializable data class BBook(val id: Int, val title: String, val author: String? = null, val duration: Double? = null, val cover: Boolean = false,
                               val position: Double = 0.0, val finished: Boolean = false, val files: List<BFile> = emptyList())
@Serializable data class BList(@kotlinx.serialization.SerialName("continue") val cont: List<BBook> = emptyList(), val books: List<BBook> = emptyList())
@Serializable data class PPod(val id: Int, val title: String? = null, val author: String? = null, val image: Boolean = false, val unplayed: Int = 0)
@Serializable data class PEp(val id: Int, val podcast: Int, val podcastTitle: String? = null, val title: String, val duration: Double? = null,
                             val position: Double = 0.0, val played: Boolean = false, val published: Long? = null)
@Serializable data class PList(val podcasts: List<PPod> = emptyList(), val latest: List<PEp> = emptyList())
@Serializable data class PDetail(val id: Int, val title: String? = null, val image: Boolean = false, val episodes: List<PEp> = emptyList())
@Serializable data class MHome(val recentAlbums: List<MAlbum> = emptyList(), val recentlyPlayed: List<MAlbum> = emptyList(), val favorites: List<MTrack> = emptyList(),
                               val smart: List<MSmart> = emptyList())
@Serializable data class MSmart(val id: String, val name: String, val count: Int = 0, val station: Boolean = false)
@Serializable data class MSmartDetail(val id: String, val name: String? = null, val trackList: List<MTrack> = emptyList())

/**
 * Musik i bilen. Android Automotive visar den här tjänsten i bilens egen mediaspelare – till skillnad
 * från video får musik användas under körning. Fungerar även med Android Auto/Bluetooth-kontroller.
 *
 * Bläddringsträd: root → Spelat nyligen / Nytt / Smarta listor / Album / Artister / Spellistor / Favoriter / Ljudböcker / Poddar.
 * Android Auto (telefonen i bilen) visar bara ett fåtal flikar överst – där blir roten Musik / Ljudböcker / Poddar
 * och musikens mappar ligger under Musik. Bilens egen mediaspelare (Android Automotive) får trädet som förut.
 * Spår får id "t:<spår>:<sammanhang>" så att hela albumet/listan köas när man väljer en låt.
 * Nedladdade ljudböcker och poddavsnitt (OfflineAudio.kt) spelas från filerna, även utan nät: samma id ("b:", "pe:"),
 * och mappen Nedladdat i roten fungerar när servern inte svarar. Knappen Ladda ner står bredvid sovtimern.
 * Nedladdade album: knappen Ladda ner albumet när en låt spelas, albumen i Nedladdat (samma id "al:"), och låtarna
 * spelas från filen i den vanliga kön (även när bara en del av albumet är hämtad). Utan nät hoppar kön till nästa
 * nedladdade låt, lyssningen sparas och lämnas in senare (OfflineSync), och tiden räknas i appen som skärmtid för ljud.
 */
@OptIn(UnstableApi::class)
class MusicService : MediaLibraryService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var session: MediaLibrarySession? = null
    @Volatile private var libId: Int? = null
    @Volatile private var bookLibId: Int? = null
    @Volatile private var libsLoaded = false
    @Volatile private var libsAt = 0L
    /** Ljudbok som spelas: filernas startpositioner (för att räkna global position och spara den) */
    @Volatile private var currentBook: BBook? = null

    private var exo: ExoPlayer? = null
    /** Spårens gain (dB mot -18 LUFS) för jämn ljudnivå – fylls när spår listas */
    private val gains = ConcurrentHashMap<Int, Double>()
    /** Volym för aktuellt spår (jämn ljudnivå, bara dämpning) och sovtimerns nedtoning */
    private var baseVolume = 1f
    private var fade = 1f
    /** Sovtimer: 0 = av, >0 = minuter, -1 = när låten/filen/avsnittet tar slut */
    private var sleepMode = 0
    private var sleepDeadline = 0L
    private var sleepShownMin = -1
    private var sleepJob: Job? = null
    private val sleepCommand = SessionCommand(CMD_SLEEP, Bundle.EMPTY)
    private val downloadCommand = SessionCommand(CMD_DOWNLOAD, Bundle.EMPTY)
    private val stopSpokenCommand = SessionCommand(CMD_STOP_SPOKEN, Bundle.EMPTY)
    /** Boken/avsnittet (AudioKey.of) som markerats som färdig eller ej påbörjad och stängts: dess position sparas inte (stopSpoken) */
    @Volatile private var dropped: String? = null
    /** Det som spelas från en nedladdad fil just nu (AudioKey.of, t.ex. "b12"), null = ström eller musik */
    @Volatile private var localNow: String? = null
    /** Tiden som spelats sedan förra framsteget (skärmtid utan nät för nedladdade filer) */
    private val clock = PlayClock()
    /** Tiden en nedladdad låt spelat sedan den räknades senast: servern ser inte filen, så appen räknar den som ljud */
    private val musicClock = PlayClock()
    /** Låtens album (fylls när spår listas) – för knappen Ladda ner albumet */
    private val albumOf = ConcurrentHashMap<Int, Int>()

    /** Bläddringsträdet cachas en kort stund – bilens mediaspelare frågar ofta efter samma sida */
    private class Cached(val at: Long, val items: List<MediaItem>)
    private val childCache = ConcurrentHashMap<String, Cached>()
    /** Spelare som bara visar några flikar i roten (Android Auto, bilens mediaspelare med gräns i rotens tips) */
    private val compactRoot = ConcurrentHashMap.newKeySet<String>()

    override fun onCreate() {
        super.onCreate()
        val http = Media.http()
        // Kontots token skickas som header (inte i URL:en) och läses vid varje anrop – den kan bytas medan tjänsten lever
        val authed = ResolvingDataSource.Factory(http) { spec ->
            val t = Api.token.value
            if (t != null) spec.withAdditionalHeaders(mapOf("Authorization" to "Bearer $t")) else spec
        }
        val player = ExoPlayer.Builder(this)
            // DefaultDataSource: nedladdade filer (file://) och strömmar (http) – en ren http-källa kan inte öppna filer
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, authed)))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .build()
        exo = player
        // Hopp bakåt/framåt enligt lyssningsinställningarna (läses vid varje hopp – kan ändras medan tjänsten lever)
        val skipping = object : ForwardingPlayer(player) {
            override fun seekBack() = seekBy(-Api.skipBack * 1000L)
            override fun seekForward() = seekBy(Api.skipForward * 1000L)
            override fun getSeekBackIncrement(): Long = Api.skipBack * 1000L
            override fun getSeekForwardIncrement(): Long = Api.skipForward * 1000L
            private fun seekBy(ms: Long) {
                var t = player.currentPosition + ms
                val d = player.duration
                if (d != C.TIME_UNSET && d > 0) t = t.coerceAtMost(d)
                player.seekTo(t.coerceAtLeast(0L))
            }
        }
        session = MediaLibrarySession.Builder(this, skipping, Callback()).build()
        updateSleepButton()
        // Spara position för ljudböcker och poddar var 15:e sekund och vid paus
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                clock.playing(isPlaying, System.currentTimeMillis())
                musicPlaying(player)
                if (!isPlaying) { saveSpoken(player); countLocalMusic() }
                // Nedladdad fil: skärmtiden enligt senaste kända status och tiden som räknats i appen
                else if (localNow != null || localMusic(player.currentMediaItem)) OfflineSync.gateNow(audio = true).takeIf { !it.allowed }?.let { blockSpoken(OfflineSync.message(it)) }
            }
            // Servern svarar inte och låten strömmas: nästa nedladdade låt i kön (en blandad kö spelar det som finns)
            override fun onPlayerError(error: PlaybackException) { offlineSkip(player, error) }
            // Spelade låtar syns under "Spelat nyligen" (som i webben och iOS)
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                musicPlaying(player)
                playingKey = spokenOf(mediaItem?.mediaId)?.let { (k, id) -> AudioKey.of(k, id) }
                nowTrack.value = LyricsCore.trackIdOf(mediaItem?.mediaId)
                val p = mediaItem?.mediaId?.split(":") ?: return
                val tid = if (p[0] == "t") p.getOrNull(1)?.toIntOrNull() else null
                // Jämn ljudnivå för musik (ExoPlayer kan bara dämpa), hoppa över tystnad bara i poddar
                baseVolume = if (tid != null && Api.normalize) gainVolume(gains[tid]) else 1f
                player.setVolume(baseVolume * fade)
                player.setSkipSilenceEnabled(p[0] == "pe" && Api.skipSilence)
                if (tid != null) played(tid, localMusic(mediaItem))
                updateSleepButton() // Ladda ner gäller boken/avsnittet som spelas
            }
            // Byte av fil/avsnitt: spara slutpositionen för det föregående
            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                if (oldPosition.mediaItemIndex == newPosition.mediaItemIndex) return
                val prev = oldPosition.mediaItem?.mediaId ?: return
                saveSpoken(prev, oldPosition.positionMs / 1000.0)
            }
        })
        scope.launch(Dispatchers.Main) { while (true) { delay(15000); if (player.isPlaying) { saveSpoken(player); countLocalMusic() } } }
        // Ny inloggning: läs om bibliotek och bläddringsträd
        scope.launch { Api.token.collect { libsLoaded = false; childCache.clear() } }
        // Nedladdat ändras: mappen Nedladdat och knappen Ladda ner
        scope.launch(Dispatchers.Main) {
            AudioDownloads.records.combine(AudioDownloads.active) { a, b -> a to b }.collect {
                childCache.remove(ROOT); childCache.remove(AUTO_ROOT); updateSleepButton()
            }
        }
    }

    // ---------- nedladdad musik ----------

    /** Låten spelas från en nedladdad fil */
    private fun localMusic(mi: MediaItem?) = MusicQueue.isLocalTrack(mi?.mediaId, mi?.localConfiguration?.uri?.scheme)

    /** Filens adress för en nedladdad låt (även en låt som är klar i ett album som laddas ner), annars null */
    private fun localTrackUri(tid: Int): Uri? = AudioDownloads.localTrack(tid)?.let { Uri.fromFile(it) }

    private fun musicPlaying(player: Player) = musicClock.playing(player.isPlaying && localMusic(player.currentMediaItem), System.currentTimeMillis())

    /**
     * Räknar tiden som nedladdad musik spelat sedan förra gången (var 15:e sekund och vid paus) som skärmtid för ljud
     * (samma poster som utan nät, lämnas in med POST /api/screentime/offline när servern svarar). Är tiden slut pausas
     * spelaren med samma besked som servern ger.
     */
    private fun countLocalMusic() {
        val now = System.currentTimeMillis()
        val secs = musicClock.take(now)
        if (secs < 0.5) return
        val g = OfflineSync.playedOffline(secs, now, audio = true)
        OfflineSync.flush()
        val p = exo ?: return
        if (!g.allowed && p.isPlaying && localMusic(p.currentMediaItem)) blockSpoken(OfflineSync.message(g))
    }

    /**
     * Lyssningen räknas (historik, smarta listor, ListenBrainz/Last.fm) när en låt startar, som i webben. En nedladdad låt
     * utan svar från servern: lyssningen sparas med starttiden och lämnas in med POST /api/music/plays senare.
     */
    private fun played(tid: Int, local: Boolean) {
        val at = System.currentTimeMillis()
        Api.appScope.launch {
            val status = try { Api.post("/api/music/tracks/$tid/played"); 200 }
                catch (e: ApiException) { e.code }
                catch (e: java.io.IOException) { 0 }
            if (status in 200..299) OfflineSync.flush() // väntande lyssningar och skärmtid när servern svarar igen
            else if (status == 0 && local) OfflineSync.queueListen(tid, at)
        }
    }

    /**
     * Spelarens fel när servern inte går att nå: kön går till nästa nedladdade låt (MusicQueue.afterError). Finns ingen
     * pausar spelaren med beskedet att bara nedladdade låtar spelas utan nät. Andra fel (skärmtiden, en trasig fil)
     * visas som förut.
     */
    private fun offlineSkip(p: Player, error: PlaybackException) {
        if (!MusicQueue.skipsOnError(error.errorCode)) return
        val cur = p.currentMediaItem ?: return
        if (MusicQueue.trackId(cur.mediaId) == null) return
        val ids = (0 until p.mediaItemCount).map { MusicQueue.trackId(p.getMediaItemAt(it).mediaId) ?: -1 }
        val n = MusicQueue.afterError(ids, p.currentMediaItemIndex, localMusic(cur), { AudioDownloads.localTrack(it) != null },
            p.repeatMode == Player.REPEAT_MODE_ALL)
        if (n < 0) { blockSpoken(getString(R.string.music_offline_only_downloaded)); return }
        // Låten kan ha blivit klar efter att kön byggdes: filens adress i stället för strömmen
        val item = p.getMediaItemAt(n)
        val uri = localTrackUri(ids[n])
        if (uri != null && item.localConfiguration?.uri?.scheme != "file") p.replaceMediaItem(n, item.buildUpon().setUri(uri).build())
        p.seekTo(n, 0L)
        p.prepare()
        p.play()
    }

    /** Albumets låtar från enheten (klart eller under nedladdning), när servern inte svarar */
    private fun localAlbumTracks(id: Int): List<MTrack>? = AudioDownloads.localAlbum(id)?.let { r ->
        MusicFiles.tracks(r).map { MTrack(id = it.id, title = it.title, track = it.track, duration = it.duration, albumId = it.albumId,
            album = it.album, cover = it.cover, artist = it.artist) }
    }

    // ---------- jämn ljudnivå och sovtimer ----------
    private fun gainVolume(gain: Double?): Float {
        if (gain == null || gain.isNaN()) return 1f
        return Math.pow(10.0, gain / 20.0).coerceIn(0.05, 1.0).toFloat()
    }

    private fun setFade(f: Float) {
        fade = f
        exo?.setVolume(baseVolume * fade)
    }

    private fun sleepButton(): CommandButton {
        val name = when {
            sleepMode > 0 -> getString(R.string.sleep_timer_min, sleepShownMin.coerceAtLeast(1))
            sleepMode < 0 -> getString(R.string.sleep_timer_end)
            else -> getString(R.string.sleep_timer)
        }
        return CommandButton.Builder()
            .setDisplayName(name)
            .setIconResId(if (sleepMode == 0) R.drawable.ic_sleep else R.drawable.ic_sleep_on)
            .setSessionCommand(sleepCommand)
            .build()
    }

    /** Sovtimern och, för en bok eller ett poddavsnitt som inte är nedladdat, Ladda ner (bara med rätten att ladda ner) */
    private fun updateSleepButton() {
        val s = session ?: return
        val dl = downloadButton()
        s.setCustomLayout(if (dl != null) ImmutableList.of(sleepButton(), dl) else ImmutableList.of(sleepButton()))
    }

    /** Boken/avsnittet som spelas: (slag, id) ur mediaId "bf:<bok>:<fil>" eller "pe:<avsnitt>" */
    private fun spokenOf(mediaId: String?): Pair<String, Int>? {
        val p = mediaId?.split(":") ?: return null
        val id = p.getOrNull(1)?.toIntOrNull() ?: return null
        return when (p[0]) { "bf", "b" -> ProgressQueue.BOOK to id; "pe" -> ProgressQueue.POD to id; else -> null }
    }

    /** Det som Ladda ner gäller: boken/avsnittet som spelas, eller albumet för låten som spelas (om det är känt) */
    private fun downloadable(): Pair<String, Int>? {
        val mid = exo?.currentMediaItem?.mediaId
        spokenOf(mid)?.let { return it }
        val aid = MusicQueue.trackId(mid)?.let { albumOf[it] } ?: return null
        return MusicKind.ALBUM to aid
    }

    private fun downloadButton(): CommandButton? {
        val (kind, id) = downloadable() ?: return null
        if (!Session.canDownload.value) return null
        val key = AudioKey.of(kind, id)
        val p = AudioDownloads.active.value[key]
        val album = kind == MusicKind.ALBUM
        val name = when {
            AudioDownloads.local(kind, id) != null -> getString(if (album) R.string.album_downloaded else R.string.audio_downloaded)
            p != null -> getString(if (album) R.string.album_downloading else R.string.audio_downloading, Math.round(p * 100))
            else -> getString(if (album) R.string.album_download else R.string.audio_download)
        }
        return CommandButton.Builder().setDisplayName(name).setIconResId(R.drawable.ic_download).setSessionCommand(downloadCommand).build()
    }

    /** Ladda ner boken/avsnittet/albumet som spelas (inget händer om det redan är nedladdat eller på väg) */
    private fun downloadCurrent() {
        val (kind, id) = downloadable() ?: return
        AudioDownloads.start(kind, id)
        updateSleepButton()
    }

    /**
     * Boken/avsnittet key markerades som färdig eller ej påbörjad i appens meny (ListenMenu i Extras.kt): stoppa och töm
     * kön utan att spara positionen – annars tar nästa sparning (paus, byte, var 15:e s) tillbaka valet. Stängd i stället
     * för pausad, som i webben och Apple-appen: en pausad bok skulle komma tillbaka på första tryck på Spela.
     */
    private fun stopSpoken(key: String?) {
        val p = exo ?: return
        if (key == null || spokenOf(p.currentMediaItem?.mediaId)?.let { (k, id) -> AudioKey.of(k, id) } != key) return
        dropped = key
        p.stop()
        p.clearMediaItems()
        currentBook = null; localNow = null; playingKey = null
    }

    /**
     * Skärmtiden är slut (enligt servern eller appens egen räkning utan nät) eller en vuxen stoppade: pausa och visa
     * beskedet i bilens/telefonens mediaspelare (som undertitel) och som en kort text
     */
    private fun blockSpoken(msg: String) {
        scope.launch(Dispatchers.Main) {
            val p = exo ?: return@launch
            p.pause()
            val i = p.currentMediaItemIndex
            p.currentMediaItem?.let { mi ->
                if (mi.mediaMetadata.subtitle?.toString() != msg)
                    p.replaceMediaItem(i, mi.buildUpon().setMediaMetadata(mi.mediaMetadata.buildUpon().setSubtitle(msg).setArtist(msg).build()).build())
            }
            android.widget.Toast.makeText(this@MusicService, msg, android.widget.Toast.LENGTH_LONG).show()
        }
    }

    /** Av → 15 → 30 → 45 → 60 min → när låten/avsnittet tar slut → Av */
    private fun cycleSleep() = setSleep(when { sleepMode == 0 -> 15; sleepMode in 1..45 -> sleepMode + 15; sleepMode >= 60 -> -1; else -> 0 })

    private fun setSleep(mode: Int) {
        sleepJob?.cancel()
        sleepJob = null
        sleepMode = mode
        sleepDeadline = if (mode > 0) System.currentTimeMillis() + mode * 60_000L else 0L
        sleepShownMin = mode
        setFade(1f)
        // Exakt paus i slutet av spåret (annars går spelaren vidare till nästa)
        exo?.setPauseAtEndOfMediaItems(mode < 0)
        if (mode != 0) sleepJob = scope.launch(Dispatchers.Main) {
            while (isActive) { sleepTick(); delay(250) }
        }
        updateSleepButton()
    }

    private fun sleepTick() {
        val p = exo ?: return
        val left = if (sleepMode > 0) (sleepDeadline - System.currentTimeMillis()) / 1000.0 else {
            val d = p.duration
            if (d == C.TIME_UNSET || d <= 0) return
            (d - p.currentPosition) / 1000.0 / p.playbackParameters.speed.coerceAtLeast(0.1f)
        }
        // Samma nedtoning och paus som videospelarens sovtimer (SleepCore)
        setFade(SleepCore.fade(left).toFloat())
        if (left <= SleepCore.STOP_AT) {
            p.pause() // sparar positionen via onIsPlayingChanged
            setSleep(0)
            return
        }
        if (sleepMode > 0) {
            val m = Math.ceil(left / 60.0).toInt()
            if (m != sleepShownMin) { sleepShownMin = m; updateSleepButton() }
        }
    }

    private fun saveSpoken(player: Player) {
        val id = player.currentMediaItem?.mediaId ?: return
        saveSpoken(id, player.currentPosition / 1000.0)
    }

    private fun saveSpoken(mediaId: String, pos: Double) {
        if (dropped != null && spokenOf(mediaId)?.let { (k, id) -> AudioKey.of(k, id) } == dropped) return
        val p = mediaId.split(":")
        when (p[0]) {
            "bf" -> {
                // bf:<bok>:<fil> – kontrollera att det är samma bok som currentBook (kan ha bytts)
                val bookId = p.getOrNull(1)?.toIntOrNull() ?: return
                val b = currentBook?.takeIf { it.id == bookId } ?: return
                val f = b.files.getOrNull(p.getOrNull(2)?.toIntOrNull() ?: return) ?: return
                val local = localNow == AudioKey.of(ProgressQueue.BOOK, bookId)
                Api.appScope.launch { sendSpoken(ProgressQueue.BOOK, bookId, f.offset + pos, local) }
            }
            "pe" -> { val epId = p.getOrNull(1)?.toIntOrNull() ?: return
                val local = localNow == AudioKey.of(ProgressQueue.POD, epId)
                Api.appScope.launch { sendSpoken(ProgressQueue.POD, epId, pos, local) } }
        }
    }

    /** Ett anrop åt gången: utan nät tar varje försök upp till 15 s, och positionen sparas var 15:e sekund */
    private val spokenBusy = java.util.concurrent.atomic.AtomicBoolean(false)

    /**
     * Skickar bokens/avsnittets position. Kommer den inte fram sparas den i kön och skickas med at senare (OfflineSync).
     * Pågår ett anrop redan sparas positionen direkt i kön (den senaste per titel gäller och skickas i ordning).
     * local = spelas från en nedladdad fil: utan svar räknas tiden som skärmtid i appen (lämnas in med audio: true), och
     * positionen sparas också för nästa start utan nät. Svaret kan säga stopp (skärmtiden slut, en vuxen stoppade).
     */
    private suspend fun sendSpoken(kind: String, id: Int, position: Double, local: Boolean) {
        if (!spokenBusy.compareAndSet(false, true)) {
            OfflineSync.savePosition(id, position, 0.0, kind)
            if (local) AudioDownloads.notePosition(kind, id, position, System.currentTimeMillis(), sent = false)
            return
        }
        val started = System.currentTimeMillis()
        val secs = clock.take(started)
        val now = PendingProgress(id, Math.round(position.coerceAtLeast(0.0)), 0.0, 0L, kind)
        var reply: String? = null
        val status = try { reply = Api.post(ProgressQueue.path(now), buildJsonObject { put("position", position) }); 200 }
            catch (e: ApiException) { e.code } // 0 = inget svar (eller utloggad: då finns ingen profil att spara för)
            catch (e: java.io.IOException) { 0 }
            finally { spokenBusy.set(false) }
        val sent = ProgressQueue.finished(status)
        if (local) AudioDownloads.notePosition(kind, id, position, started, sent)
        if (sent) {
            OfflineSync.flush()
            val r = reply?.let { runCatching { Api.json.decodeFromString<ProgressResult>(it) }.getOrNull() }
            if (local && r != null) OfflineSync.noteScreen(r.screenTime)
            if (r?.stop == true) blockSpoken(r.screenTime?.takeIf { !it.allowed }?.let { it.message ?: getString(R.string.player_screen_time_up) }
                ?: getString(if (Session.kid.value) R.string.player_stopped_by_adult else R.string.player_stopped_by_admin))
        } else {
            OfflineSync.savePosition(id, position, 0.0, kind, started)
            if (SpokenOffline.countsOffline(status, local)) {
                val g = OfflineSync.playedOffline(secs, started, audio = true)
                if (!g.allowed) blockSpoken(OfflineSync.message(g))
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? = session

    override fun onDestroy() {
        playingKey = null
        nowTrack.value = null
        sleepJob?.cancel()
        session?.let { saveSpoken(it.player) }
        session?.run { player.release(); release() }
        session = null
        scope.cancel()
        super.onDestroy()
    }

    // ---------- hjälpare ----------
    private val audioCaps = "mp3,aac,flac,opus,vorbis"
    private fun trackUri(id: Int) = Uri.parse(Api.absolute("/api/music/tracks/$id/stream?a=$audioCaps&br=256"))
    private fun coverUri(albumId: Int?, has: Boolean): Uri? {
        val t = Api.imageToken.value ?: return null
        return if (albumId != null && has) Uri.parse(Api.url("/api/music/cover/$albumId", mapOf("t" to t), Api.saved)) else null
    }
    private fun folder(id: String, title: String, sub: String? = null, art: Uri? = null, type: Int = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED) =
        MediaItem.Builder().setMediaId(id).setMediaMetadata(
            MediaMetadata.Builder().setTitle(title).setSubtitle(sub).setArtworkUri(art).setIsBrowsable(true).setIsPlayable(false).setMediaType(type).build()
        ).build()
    private fun track(t: MTrack, ctx: String): MediaItem { t.gain?.let { gains[t.id] = it }; t.albumId?.let { albumOf[t.id] = it }; return trackItem(t, ctx) }
    /** En låt: från filen när den är nedladdad (även utan nät), annars strömmen */
    private fun trackItem(t: MTrack, ctx: String) = MediaItem.Builder()
        .setMediaId("t:${t.id}:$ctx")
        .setUri(localTrackUri(t.id) ?: trackUri(t.id))
        .setMediaMetadata(MediaMetadata.Builder().setTitle(t.title).setArtist(t.artist).setAlbumTitle(t.album)
            .setArtworkUri(coverUri(t.albumId, t.cover)).setTrackNumber(t.track).setIsBrowsable(false).setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC).build())
        .build()
    private fun album(a: MAlbum) = folder("al:${a.id}", a.title, listOfNotNull(a.artist, a.year?.toString()).joinToString(" · "), coverUri(a.id, a.cover), MediaMetadata.MEDIA_TYPE_ALBUM)

    private suspend fun loadLibs() {
        // Bildtokenen förnyas av Api när den är äldre än ett dygn (gäller 7 dygn)
        Api.refreshImageToken()
        if (libsLoaded && System.currentTimeMillis() - libsAt < LIBS_TTL) return
        Api.refreshListenPrefs(); Session.refresh() // barnprofil: inga poddar (servern ger tom lista/404)
        val l: List<Library> = Api.get("/api/libraries")
        libId = l.firstOrNull { it.type == "music" }?.id
        bookLibId = l.firstOrNull { it.type == "audiobook" }?.id
        libsAt = System.currentTimeMillis()
        libsLoaded = true
    }
    private suspend fun lib(): Int? { loadLibs(); return libId }

    private fun img(path: String): Uri? { val t = Api.imageToken.value ?: return null; return Uri.parse(Api.url(path, mapOf("t" to t), Api.saved)) } // bilden hämtas av bilens/telefonens mediaspelare: den sparade adressen
    private fun playable(id: String, title: String, sub: String?, art: Uri?, type: Int) = MediaItem.Builder().setMediaId(id).setMediaMetadata(
        MediaMetadata.Builder().setTitle(title).setSubtitle(sub).setArtist(sub).setArtworkUri(art).setIsBrowsable(false).setIsPlayable(true).setMediaType(type).build()).build()
    private fun bookItem(b: BBook) = playable("b:${b.id}", b.title, listOfNotNull(b.author, if (b.position > 30 && !b.finished) getString(R.string.car_started) else null).joinToString(" · "),
        if (b.cover) img("/api/audiobooks/cover/${b.id}") else null, MediaMetadata.MEDIA_TYPE_AUDIO_BOOK)
    private fun epItem(e: PEp) = playable("pe:${e.id}", e.title, listOfNotNull(e.podcastTitle, if (e.played) getString(R.string.car_listened) else null).joinToString(" · "),
        img("/api/podcasts/${e.podcast}/image"), MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
    private fun epMedia(e: PEp) = epItem(e).buildUpon().setUri(Uri.parse(Api.absolute("/api/podcasts/episodes/${e.id}/stream"))).build()

    /** Bok → kö med en post per fil, startar i rätt fil och på rätt ställe. En nedladdad bok spelas från filerna. */
    private suspend fun bookQueue(id: String): MediaSession.MediaItemsWithStartPosition? {
        id.toIntOrNull()?.let { AudioDownloads.local(ProgressQueue.BOOK, it) }?.let { localQueue(it) }?.let { return it }
        localNow = null
        val b = Api.get<BBook>("/api/audiobooks/book/$id")
        if (b.files.isEmpty()) return null
        currentBook = b
        val pos = if (b.finished) 0.0 else b.position
        val idx = b.files.indexOfLast { it.offset <= pos }.coerceAtLeast(0)
        val items = b.files.mapIndexed { i, f ->
            MediaItem.Builder().setMediaId("bf:${b.id}:$i").setUri(Uri.parse(Api.absolute("/api/audiobooks/files/${f.id}/stream?a=$audioCaps")))
                .setMediaMetadata(MediaMetadata.Builder().setTitle(b.title).setArtist(b.author).setAlbumTitle(b.title)
                    .setArtworkUri(if (b.cover) img("/api/audiobooks/cover/${b.id}") else null).setTrackNumber(i + 1)
                    .setIsBrowsable(false).setIsPlayable(true).setMediaType(MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER).build()).build()
        }
        return MediaSession.MediaItemsWithStartPosition(items, idx, ((pos - b.files[idx].offset) * 1000).toLong().coerceAtLeast(0))
    }

    // ---------- nedladdade böcker och poddavsnitt ----------

    /** Ett anrop till servern som inte får hålla uppe starten utan nät (svarar den inte inom ms: null, anropet får gå klart) */
    private suspend fun <T> quick(ms: Long, block: suspend () -> T): T? {
        val d = Api.appScope.async { runCatching { block() }.getOrNull() }
        return withTimeoutOrNull(ms) { d.await() }
    }

    /** Bilden: i kön den sparade filen (utan nät), i listorna serverns (bilddata för många poster blir för stort) */
    private fun localArt(r: AudioRecord, md: MediaMetadata.Builder, data: Boolean = false): MediaMetadata.Builder {
        val bytes = if (data) AudioDownloads.artBytes(r) else null
        if (bytes != null) md.setArtworkData(bytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
        else if (r.kind == ProgressQueue.BOOK && r.art) md.setArtworkUri(img("/api/audiobooks/cover/${r.id}"))
        else if (r.podcast != null) md.setArtworkUri(img("/api/podcasts/${r.podcast}/image"))
        return md
    }

    /**
     * Nedladdad bok eller poddavsnitt: kön från filerna. Skärmtidens status hämtas om servern svarar (annars gäller den
     * senaste och tiden som räknats i appen), och positionen är serverns om den svarar och inget väntar härifrån.
     */
    private suspend fun localQueue(r: AudioRecord): MediaSession.MediaItemsWithStartPosition? {
        val book = r.kind == ProgressQueue.BOOK
        quick(3000) { Api.get<ScreenTimeState>("/api/screentime") }?.let { OfflineSync.noteScreen(it) }
        val local = AudioDownloads.localPos(r.kind, r.id)
        val server: Pair<Double, Boolean>? = if (local != null && !local.sent) null else quick(4000) {
            if (book) Api.get<BBook>("/api/audiobooks/book/${r.id}").let { it.position to it.finished }
            else Api.get<PEp>("/api/podcasts/episodes/${r.id}").let { it.position to it.played }
        }
        val pos = AudioResume.start(server?.first, server?.second ?: false, local, r.duration)
        val files = r.files.mapNotNull { f -> AudioDownloads.fileOf(f)?.takeIf { it.exists() }?.let { f to it } }
        if (files.size != r.files.size || files.isEmpty()) return null
        if (book) currentBook = BBook(r.id, r.title, r.author, r.duration, r.art, pos, false, r.files.mapIndexed { i, f -> BFile(f.id, i, f.offset, f.duration) })
        localNow = r.key
        val items = files.mapIndexed { i, (_, file) ->
            val md = MediaMetadata.Builder().setTitle(r.title).setArtist(r.author).setAlbumTitle(if (book) r.title else r.author)
                .setTrackNumber(if (book) i + 1 else null).setIsBrowsable(false).setIsPlayable(true)
                .setMediaType(if (book) MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER else MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
            MediaItem.Builder().setMediaId(if (book) "bf:${r.id}:$i" else "pe:${r.id}").setUri(Uri.fromFile(file))
                .setMediaMetadata(localArt(r, md, data = true).build()).build()
        }
        val (idx, inFile) = BookPosition.fileAt(r.files, pos)
        return MediaSession.MediaItemsWithStartPosition(items, idx, (inFile * 1000).toLong())
    }

    /** Mappen Nedladdat: det profilen laddat ner, spelbart utan nät (samma id som i Ljudböcker, Poddar och Album) */
    private fun downloadedItems(): List<MediaItem> = AudioDownloads.records.value.map { r ->
        if (r.kind == MusicKind.ALBUM) return@map folder("al:${r.id}", r.title, r.author, coverUri(r.id, r.art), MediaMetadata.MEDIA_TYPE_ALBUM)
        val book = r.kind == ProgressQueue.BOOK
        playable(if (book) "b:${r.id}" else "pe:${r.id}", r.title, r.author, null,
            if (book) MediaMetadata.MEDIA_TYPE_AUDIO_BOOK else MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
            .let { mi -> mi.buildUpon().setMediaMetadata(localArt(r, mi.mediaMetadata.buildUpon()).build()).build() }
    }

    private fun downloadedFolder(): MediaItem? =
        if (AudioDownloads.records.value.isEmpty()) null else folder(DOWNLOADED, getString(R.string.car_downloaded), type = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

    /** Spår i ett sammanhang (album, spellista, favoriter …) – används både för bläddring och kö. */
    private suspend fun tracksOf(ctx: String): List<MTrack> {
        val (kind, id) = ctx.split("-", limit = 2).let { it[0] to it.getOrNull(1) }
        return when (kind) {
            // Utan svar från servern: albumet från enheten om det är nedladdat (kön hoppar över det som inte är hämtat)
            "al" -> try { Api.get<MAlbumDetail>("/api/music/albums/$id").trackList }
                catch (e: java.io.IOException) { if (((e as? ApiException)?.code ?: 0) != 0) throw e; id?.toIntOrNull()?.let(::localAlbumTracks) ?: throw e }
            "pl" -> Api.get<MPlaylistDetail>("/api/music/playlists/$id").trackList
            "ar" -> Api.get<MArtistDetail>("/api/music/artists/$id").popular
            "fav" -> lib()?.let { Api.get<MHome>("/api/music/$it/home").favorites } ?: emptyList()
            "sm" -> lib()?.let { Api.get<MSmartDetail>("/api/music/$it/smart/$id").trackList } ?: emptyList()
            else -> emptyList()
        }
    }

    private suspend fun cachedChildren(parent: String): List<MediaItem> {
        if (parent == DOWNLOADED) return downloadedItems() // från enheten: ingen cache, fungerar utan nät
        val now = System.currentTimeMillis()
        val hit = childCache[parent]
        if (hit != null && now - hit.at < CACHE_TTL) return hit.items
        val items = children(parent)
        childCache[parent] = Cached(now, items)
        return items
    }

    private suspend fun children(parent: String): List<MediaItem> {
        // Utan nät: roten har bara Nedladdat (om något är nedladdat), och ett nedladdat album sina låtar
        try { loadLibs() } catch (e: Exception) {
            if ((parent == ROOT || parent == AUTO_ROOT) && AudioDownloads.records.value.isNotEmpty()) return listOfNotNull(downloadedFolder())
            val aid = parent.removePrefix("al:").takeIf { parent.startsWith("al:") }?.toIntOrNull()
            aid?.let(::localAlbumTracks)?.let { list -> return list.map { track(it, "al-$aid") } }
            throw e
        }
        // Ljudböcker och poddar fungerar även utan musikbibliotek
        when {
            parent == "books" -> { val bl = bookLibId ?: return emptyList(); val r = Api.get<BList>("/api/audiobooks/$bl", mapOf("sort" to "recent"))
                return (r.cont + r.books.filter { b -> r.cont.none { it.id == b.id } }).map(::bookItem) }
            parent == "pods" -> { if (Session.kid.value) return emptyList(); val r = Api.get<PList>("/api/podcasts")
                return listOf(folder("podlatest", getString(R.string.car_latest_episodes), type = MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS)) +
                    r.podcasts.map { folder("pod:${it.id}", it.title ?: getString(R.string.podcast), if (it.unplayed > 0) resources.getQuantityString(R.plurals.new_n, it.unplayed, it.unplayed) else it.author, if (it.image) img("/api/podcasts/${it.id}/image") else null, MediaMetadata.MEDIA_TYPE_PODCAST) } }
            parent == "podlatest" -> return if (Session.kid.value) emptyList() else Api.get<PList>("/api/podcasts").latest.map(::epItem)
            parent.startsWith("pod:") -> { if (Session.kid.value) return emptyList(); val d = Api.get<PDetail>("/api/podcasts/${parent.removePrefix("pod:")}"); return d.episodes.take(100).map { epItem(it.copy(podcastTitle = d.title)) } }
        }
        val l = lib()
        val books = bookLibId?.let { folder("books", getString(R.string.car_audiobooks), type = MediaMetadata.MEDIA_TYPE_FOLDER_AUDIO_BOOKS) }
        val pods = if (Session.kid.value) null else folder("pods", getString(R.string.car_podcasts), type = MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS) // poddar är stängda för barnprofiler
        val dl = downloadedFolder()
        if (parent == ROOT) return (if (l != null) musicFolders(l) else emptyList()) + listOfNotNull(books, pods, dl)
        // Android Auto och bilar som anger en gräns: högst fyra flikar i roten
        if (parent == AUTO_ROOT) return listOfNotNull(l?.let { folder(MUSIC, getString(R.string.car_music), type = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED) }, books, pods, dl)
        if (l == null) return emptyList()
        if (parent == MUSIC) return musicFolders(l)
        return when {
            parent == "recent" -> Api.get<MHome>("/api/music/$l/home").recentlyPlayed.map(::album)
            parent == "new" -> Api.get<MHome>("/api/music/$l/home").recentAlbums.map(::album)
            parent == "albums" -> Api.get<List<MAlbum>>("/api/music/$l/albums", mapOf("sort" to "artist")).map(::album)
            parent == "artists" -> Api.get<List<MArtist>>("/api/music/$l/artists").map { folder("ar:${it.id}", it.name, resources.getQuantityString(R.plurals.albums_n, it.albums ?: 0, it.albums ?: 0), null, MediaMetadata.MEDIA_TYPE_ARTIST) }
            parent == "playlists" -> Api.get<List<MPlaylist>>("/api/music/playlists").map { folder("pl:${it.id}", it.name, resources.getQuantityString(R.plurals.songs_n, it.tracks ?: 0, it.tracks ?: 0), null, MediaMetadata.MEDIA_TYPE_PLAYLIST) }
            parent == "favorites" -> tracksOf("fav").map { track(it, "fav") }
            parent == "smart" -> Api.get<MHome>("/api/music/$l/home").smart.filter { !it.station }.map { folder("sm:${it.id}", it.name, resources.getQuantityString(R.plurals.songs_n, it.count, it.count), null, MediaMetadata.MEDIA_TYPE_PLAYLIST) }
            // Musikstationer och låtradio från ljudanalysen (smarta listor med station = true)
            parent == "stations" -> Api.get<MHome>("/api/music/$l/home").smart.filter { it.station }.map { folder("sm:${it.id}", it.name, resources.getQuantityString(R.plurals.songs_n, it.count, it.count), null, MediaMetadata.MEDIA_TYPE_RADIO_STATION) }
            parent.startsWith("sm:") -> { val id = parent.removePrefix("sm:"); tracksOf("sm-$id").map { track(it, "sm-$id") } }
            parent.startsWith("al:") -> { val id = parent.removePrefix("al:"); tracksOf("al-$id").map { track(it, "al-$id") } }
            parent.startsWith("pl:") -> { val id = parent.removePrefix("pl:"); tracksOf("pl-$id").map { track(it, "pl-$id") } }
            parent.startsWith("ar:") -> {
                val d = Api.get<MArtistDetail>("/api/music/artists/${parent.removePrefix("ar:")}")
                // Först: låtradio från artisten (ny kö med liknande låtar varje gång)
                listOf(playable("rad:${d.id}", getString(R.string.car_radio_artist, d.name), getString(R.string.car_similar_to, d.name), null, MediaMetadata.MEDIA_TYPE_RADIO_STATION)) + d.albums.map(::album)
            }
            else -> emptyList()
        }
    }

    private suspend fun musicFolders(l: Int): List<MediaItem> {
        val stations = runCatching { Api.get<MHome>("/api/music/$l/home").smart.any { it.station } }.getOrDefault(false)
        return listOfNotNull(
        folder("recent", getString(R.string.car_recent), type = MediaMetadata.MEDIA_TYPE_FOLDER_ALBUMS),
        folder("new", getString(R.string.car_new), type = MediaMetadata.MEDIA_TYPE_FOLDER_ALBUMS),
        if (stations) folder("stations", getString(R.string.car_stations), type = MediaMetadata.MEDIA_TYPE_FOLDER_RADIO_STATIONS) else null,
        folder("smart", getString(R.string.car_smart), type = MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS),
        folder("albums", getString(R.string.car_albums), type = MediaMetadata.MEDIA_TYPE_FOLDER_ALBUMS),
        folder("artists", getString(R.string.car_artists), type = MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS),
        folder("playlists", getString(R.string.car_playlists), type = MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS),
        folder("favorites", getString(R.string.favorites), type = MediaMetadata.MEDIA_TYPE_PLAYLIST)
        )
    }

    private inner class Callback : MediaLibrarySession.Callback {
        /** Sovtimerns knapp (visas i bilens mediaspelare och i aviseringen) kräver ett eget sessionskommando */
        override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
            // Bara betrodda: appen själv, Android Auto, bilens mediaspelare, systemet (låsskärm, aviseringar, Bluetooth),
            // assistenten och klockan. Annars kunde vilken app som helst på telefonen bläddra i hushållets bibliotek och
            // starta nedladdningar.
            if (!controller.isTrusted && controller.packageName != packageName && controller.packageName !in TRUSTED_CONTROLLERS)
                return MediaSession.ConnectionResult.reject()
            // Paketnamnet uppges av den som ansluter: det ska också höra till appens uid
            val owned = packageManager.getPackagesForUid(controller.uid)
            if (!controller.isTrusted && owned != null && controller.packageName !in owned)
                return MediaSession.ConnectionResult.reject()
            val r = super.onConnect(session, controller)
            if (!r.isAccepted) return r
            return MediaSession.ConnectionResult.accept(r.availableSessionCommands.buildUpon().add(sleepCommand).add(downloadCommand).add(stopSpokenCommand).build(), r.availablePlayerCommands)
        }

        override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {
            if (customCommand.customAction == CMD_SLEEP) {
                cycleSleep()
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
            }
            if (customCommand.customAction == CMD_STOP_SPOKEN) {
                stopSpoken(args.getString("key"))
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
            }
            if (customCommand.customAction == CMD_DOWNLOAD) {
                downloadCurrent()
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
            }
            return super.onCustomCommand(session, controller, customCommand, args)
        }

        override fun onGetLibraryRoot(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?): ListenableFuture<LibraryResult<MediaItem>> {
            // Bilens mediaspelare och Android Auto anger hur många flikar roten får ha (vanligen 4)
            val limit = params?.extras?.getInt(MediaConstants.EXTRAS_KEY_ROOT_CHILDREN_LIMIT, 0) ?: 0
            if (browser.packageName == AUTO_PACKAGE || limit in 1..8) compactRoot.add(browser.packageName)
            return Futures.immediateFuture(LibraryResult.ofItem(folder(ROOT, getString(R.string.app_name)), params))
        }

        override fun onGetChildren(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String, page: Int, pageSize: Int, params: LibraryParams?):
                ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = scope.future {
            if (Api.token.value == null) return@future LibraryResult.ofError(LibraryResult.RESULT_ERROR_SESSION_AUTHENTICATION_EXPIRED)
            try {
                // Android Auto får en egen, grundare rot (samma mappar under)
                val all = cachedChildren(if (parentId == ROOT && browser.packageName in compactRoot) AUTO_ROOT else parentId)
                // Räkna i Long – page * pageSize kan slå runt för stora värden (t.ex. pageSize = Int.MAX_VALUE)
                val size = all.size.toLong()
                val ps = pageSize.toLong().coerceAtLeast(0L)
                val from = (page.toLong().coerceAtLeast(0L) * ps).coerceIn(0L, size)
                val to = (from + ps).coerceIn(from, size)
                LibraryResult.ofItemList(ImmutableList.copyOf(all.subList(from.toInt(), to.toInt())), params)
            } catch (e: Exception) { LibraryResult.ofError(LibraryResult.RESULT_ERROR_IO) }
        }

        override fun onGetItem(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String): ListenableFuture<LibraryResult<MediaItem>> =
            scope.future { LibraryResult.ofItem(itemFor(mediaId), null) }

        override fun onSearch(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, params: LibraryParams?): ListenableFuture<LibraryResult<Void>> {
            scope.future {
                val n = runCatching { searchItems(query).size }.getOrDefault(0)
                session.notifySearchResultChanged(browser, query, n, params)
            }
            return Futures.immediateFuture(LibraryResult.ofVoid())
        }

        override fun onGetSearchResult(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, page: Int, pageSize: Int, params: LibraryParams?):
                ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = scope.future {
            LibraryResult.ofItemList(ImmutableList.copyOf(runCatching { searchItems(query) }.getOrDefault(emptyList())), params)
        }

        /** Valt spår → köa hela sammanhanget (albumet/listan) och starta på rätt låt. */
        override fun onSetMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long):
                ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            // Spara positionen i boken/podden som spelas innan kön byts – currentBook ersätts nedan och
            // de senare paus-/bytehändelserna kan då inte längre spara den
            mediaSession.player.currentMediaItem?.mediaId?.let { saveSpoken(it, mediaSession.player.currentPosition / 1000.0) }
            dropped = null // något startar igen (också samma bok): positionen sparas som vanligt
            return scope.future { setItems(mediaItems, startIndex, startPositionMs) }
        }

        private suspend fun setItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long): MediaSession.MediaItemsWithStartPosition {
            val one = mediaItems.singleOrNull()?.mediaId
            val parts = one?.split(":")
            if (parts != null && parts[0] == "b") runCatching { bookQueue(parts[1]) }.getOrNull()?.let { return it }
            // Röststyrning ("spela … på BraXhn TV"): ett tomt id med sökfrågan i requestMetadata
            val voice = mediaItems.singleOrNull()?.takeIf { it.mediaId.isEmpty() }?.requestMetadata?.searchQuery
            if (voice != null) runCatching { playFromSearch(voice) }.getOrNull()?.let { return it }
            // Låtradio från en artist: ny kö med liknande låtar
            if (parts != null && parts[0] == "rad") runCatching {
                val list = Api.json.decodeFromString<MRadio>(Api.post("/api/music/radio", buildJsonObject { put("artistId", parts[1].toInt()); put("count", 50) })).trackList
                if (list.isEmpty()) null else MediaSession.MediaItemsWithStartPosition(list.map { track(it, "ar-${parts[1]}") }, 0, 0L)
            }.getOrNull()?.let { return it }
            if (parts != null && parts[0] == "pe") {
                parts.getOrNull(1)?.toIntOrNull()?.let { AudioDownloads.local(ProgressQueue.POD, it) }?.let { r -> localQueue(r)?.let { return it } }
                localNow = null
            }
            if (parts != null && parts[0] == "pe") runCatching {
                val e = Api.get<PEp>("/api/podcasts/episodes/${parts[1]}")
                MediaSession.MediaItemsWithStartPosition(listOf(epMedia(e)), 0, if (e.played) 0 else (e.position * 1000).toLong())
            }.getOrNull()?.let { return it }
            if (parts == null || parts[0] != "bf") { currentBook = null; localNow = null }
            if (parts != null && parts.size >= 3 && parts[0] == "t") {
                val list = runCatching { tracksOf(parts[2]) }.getOrDefault(emptyList())
                val idx = list.indexOfFirst { it.id.toString() == parts[1] }
                if (idx >= 0) return MediaSession.MediaItemsWithStartPosition(list.map { track(it, parts[2]) }, idx, startPositionMs)
            }
            return MediaSession.MediaItemsWithStartPosition(resolve(mediaItems), startIndex, startPositionMs)
        }

        override fun onAddMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>): ListenableFuture<MutableList<MediaItem>> =
            Futures.immediateFuture(resolve(mediaItems).toMutableList())
    }

    /** Ett enskilt objekt: från cachen om det nyss visats, annars från servern; spelbara id:n blir aldrig mappar. */
    private suspend fun itemFor(mediaId: String): MediaItem {
        if (mediaId == ROOT) return folder(ROOT, getString(R.string.app_name))
        if (mediaId == MUSIC) return folder(MUSIC, getString(R.string.car_music))
        if (mediaId == DOWNLOADED) return folder(DOWNLOADED, getString(R.string.car_downloaded))
        downloadedItems().firstOrNull { it.mediaId == mediaId }?.let { return it }
        childCache.values.firstNotNullOfOrNull { c -> c.items.firstOrNull { it.mediaId == mediaId } }?.let { return it }
        val p = mediaId.split(":")
        val real = runCatching {
            when (p[0]) {
                "b" -> bookItem(Api.get<BBook>("/api/audiobooks/book/${p[1]}"))
                "pe" -> epItem(Api.get<PEp>("/api/podcasts/episodes/${p[1]}"))
                "al" -> album(Api.get<MAlbumDetail>("/api/music/albums/${p[1]}").let { d -> MAlbum(d.id, d.title, artist = d.artist, cover = d.cover) })
                else -> null
            }
        }.getOrNull()
        if (real != null) return real
        return when (p[0]) {
            "t" -> {
                val tid = p.getOrNull(1)?.toIntOrNull()
                val stub = playable(mediaId, getString(R.string.car_song), null, null, MediaMetadata.MEDIA_TYPE_MUSIC)
                if (tid != null) stub.buildUpon().setUri(trackUri(tid)).build() else stub
            }
            "b" -> playable(mediaId, getString(R.string.audiobook), null, null, MediaMetadata.MEDIA_TYPE_AUDIO_BOOK)
            "bf" -> playable(mediaId, getString(R.string.audiobook), null, null, MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER)
            "pe" -> playable(mediaId, getString(R.string.episode), null, null, MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
            "rad" -> playable(mediaId, getString(R.string.car_radio), null, null, MediaMetadata.MEDIA_TYPE_RADIO_STATION)
            else -> folder(mediaId, mediaId)
        }
    }

    private fun resolve(items: List<MediaItem>): List<MediaItem> = items.map { mi ->
        val parts = mi.mediaId.split(":")
        if (parts.size >= 2 && parts[0] == "t" && mi.localConfiguration == null) (parts[1].toIntOrNull()?.let { tid -> mi.buildUpon().setUri(localTrackUri(tid) ?: trackUri(tid)).build() } ?: mi) else mi
    }

    /** Sökning i bilen: musik, ljudböcker (titel/författare) och poddar (namn) */
    private suspend fun searchItems(q: String): List<MediaItem> {
        runCatching { loadLibs() } // utan nät: bara det nedladdade
        val l = libId
        val music = if (l != null) runCatching {
            val r = Api.get<MSearch>("/api/music/$l/search", mapOf("q" to q))
            r.albums.map(::album) + r.tracks.map { track(it, "al-${it.albumId}") }
        }.getOrDefault(emptyList()) else emptyList()
        val needle = q.trim().lowercase()
        val books = bookLibId?.let { bl -> runCatching {
            Api.get<BList>("/api/audiobooks/$bl", mapOf("sort" to "recent")).books
                .filter { b -> b.title.lowercase().contains(needle) || (b.author?.lowercase()?.contains(needle) == true) }.take(20).map(::bookItem)
        }.getOrDefault(emptyList()) } ?: emptyList()
        val pods: List<MediaItem> = if (Session.kid.value) emptyList() else runCatching {
            Api.get<PList>("/api/podcasts").podcasts.filter { p -> p.title?.lowercase()?.contains(needle) == true }.take(10)
                .map { folder("pod:${it.id}", it.title ?: getString(R.string.podcast), it.author, if (it.image) img("/api/podcasts/${it.id}/image") else null, MediaMetadata.MEDIA_TYPE_PODCAST) }
        }.getOrDefault(emptyList())
        // Det nedladdade först (spelas även utan nät)
        val mine = downloadedItems().filter { it.mediaMetadata.title?.toString()?.lowercase()?.contains(needle) == true ||
            it.mediaMetadata.artist?.toString()?.lowercase()?.contains(needle) == true }
        return mine + (music + books + pods).filter { m -> mine.none { it.mediaId == m.mediaId } }
    }

    /** Röstsökning: spela den bästa träffen – låtar (med albumet), ett album, en ljudbok eller poddens senaste avsnitt */
    private suspend fun playFromSearch(q: String): MediaSession.MediaItemsWithStartPosition? {
        if (q.isBlank()) return null
        loadLibs()
        val l = libId
        if (l != null) {
            val r = runCatching { Api.get<MSearch>("/api/music/$l/search", mapOf("q" to q)) }.getOrNull()
            val t = r?.tracks?.firstOrNull()
            val a = r?.albums?.firstOrNull()
            if (a != null && (t == null || a.title.equals(q.trim(), ignoreCase = true))) {
                val list = tracksOf("al-${a.id}")
                if (list.isNotEmpty()) return MediaSession.MediaItemsWithStartPosition(list.map { track(it, "al-${a.id}") }, 0, 0L)
            }
            if (t != null) {
                val ctx = "al-${t.albumId}"
                val list = runCatching { tracksOf(ctx) }.getOrDefault(emptyList())
                val idx = list.indexOfFirst { it.id == t.id }
                return if (idx >= 0) MediaSession.MediaItemsWithStartPosition(list.map { track(it, ctx) }, idx, 0L)
                       else MediaSession.MediaItemsWithStartPosition(listOf(track(t, ctx)), 0, 0L)
            }
        }
        val needle = q.trim().lowercase()
        bookLibId?.let { bl ->
            val b = runCatching { Api.get<BList>("/api/audiobooks/$bl", mapOf("sort" to "recent")).books }.getOrDefault(emptyList())
                .firstOrNull { it.title.lowercase().contains(needle) || (it.author?.lowercase()?.contains(needle) == true) }
            if (b != null) bookQueue(b.id.toString())?.let { return it }
        }
        val pod = if (Session.kid.value) null else runCatching { Api.get<PList>("/api/podcasts").podcasts }.getOrDefault(emptyList()).firstOrNull { it.title?.lowercase()?.contains(needle) == true }
        if (pod != null) {
            val e = runCatching { Api.get<PDetail>("/api/podcasts/${pod.id}").episodes.firstOrNull() }.getOrNull()
            if (e != null) return MediaSession.MediaItemsWithStartPosition(listOf(epMedia(e.copy(podcastTitle = pod.title))), 0, if (e.played) 0 else (e.position * 1000).toLong())
        }
        return null
    }

    companion object {
        const val ROOT = "root"
        private const val AUTO_ROOT = "autoroot"
        private const val MUSIC = "music"
        /** Android Auto på telefonen (projicerad till bilens skärm) */
        private const val AUTO_PACKAGE = "com.google.android.projection.gearhead"
        /** Appar som får styra och bläddra utöver appen själv och de som systemet litar på (ControllerInfo.isTrusted) */
        private val TRUSTED_CONTROLLERS = setOf(
            AUTO_PACKAGE, "com.android.car.media", "com.android.systemui", "com.android.bluetooth",
            "com.google.android.carassistant", "com.google.android.googlequicksearchbox", "com.google.android.wearable.app"
        )
        private const val CMD_SLEEP = "net.braxhn.tv.SLEEP"
        private const val CMD_DOWNLOAD = "net.braxhn.tv.DOWNLOAD"
        /** Appens meny i Fortsätt lyssna: stäng boken/avsnittet (args "key", AudioKey.of) utan att spara (stopSpoken) */
        const val CMD_STOP_SPOKEN = "net.braxhn.tv.STOP_SPOKEN"
        /** Boken/avsnittet som ligger i spelaren (AudioKey.of, "b12"/"p7"), null = musik eller inget. Samma process som appen. */
        @Volatile var playingKey: String? = null
        /** Låten som ligger i spelaren (id), null = bok, podd eller inget. Sidomenyn visar Låttext medan den finns. */
        val nowTrack = MutableStateFlow<Int?>(null)
        private const val DOWNLOADED = "downloaded"
        private const val CACHE_TTL = 60_000L
        private const val LIBS_TTL = 12 * 60 * 60 * 1000L
    }
}

/** POST /api/music/radio – nästa låtar i en låtradio */
@Serializable data class MRadio(val name: String? = null, val trackList: List<MTrack> = emptyList())
@Serializable data class MSearch(val albums: List<MAlbum> = emptyList(), val tracks: List<MTrack> = emptyList())
