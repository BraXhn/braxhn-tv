package net.braxhn.tv

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.Subtitles
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.Speed
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.clickable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.foundation.Image
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import android.graphics.drawable.BitmapDrawable
import coil.imageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil.compose.AsyncImage
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem as M3Item
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsManifest
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.BandwidthMeter
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TimeBar
import kotlinx.serialization.json.JsonElement
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(req: Screen.Play, onClose: () -> Unit, onPlay: (Screen.Play) -> Unit, onReport: (() -> Unit)? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var item by remember(req) { mutableStateOf<MediaItem?>(null) }
    var pb by remember(req) { mutableStateOf<Playback?>(null) }
    var error by remember(req) { mutableStateOf<String?>(null) }
    // Till Feedback: titeln och felet (förval och teknisk information i en felrapport)
    LaunchedEffect(req.id, error) { Feedback.notePlayback(req.id, error) }
    var skip by remember(req) { mutableStateOf<String?>(null) } // "pre" | "recap" | "intro" | "next"
    // Sammanfattning, intro och eftertexter (SkipCore): delen som spelas, nedräkningen innan spelaren hoppar av sig
    // självt (kontots val, autoSkip) och delarna som redan hoppats över eller avbrutits
    var plan by remember(req) { mutableStateOf<SkipCore.Plan?>(null) }
    var skipCd by remember(req) { mutableStateOf<Pair<SkipCore.Kind, Int>?>(null) }
    val skipDone = remember(req) { mutableSetOf<SkipCore.Kind>() }
    // Kortet när avsnittet är slut (autoNext): sekunderna kvar, null = inget kort. endAuto = kortet räknar ner
    // ("Nästa avsnitt om N s"); annars står "Nästa avsnitt" kvar utan nedräkning (valet är av)
    var endCard by remember(req) { mutableStateOf<Int?>(null) }
    var endAuto by remember(req) { mutableStateOf(false) }
    // endStill = kortet frågar "Tittar du fortfarande?" i stället (StillWatch): inget startar av sig självt
    var endStill by remember(req) { mutableStateOf(false) }
    val nextFocus = remember { FocusRequester() }
    var status by remember(req) { mutableStateOf("") }
    var currentSub by remember(req) { mutableStateOf<SubtitleTrack?>(null) }
    var menu by remember { mutableStateOf<String?>(null) } // "tracks" | "chapters" | "speed"
    val tv = remember { isTv(context) }
    // Bio-läge: trailers/förfilm ligger först i spelarens kö, filmen på plats mainIndex
    var mainIndex by remember(req) { mutableIntStateOf(0) }
    var prerolls by remember(req) { mutableStateOf<List<PrerollEntry>>(emptyList()) }
    var prerollLabel by remember(req) { mutableStateOf<String?>(null) }
    var offline by remember(req) { mutableStateOf(false) }
    var speed by remember { mutableFloatStateOf(1f) }
    // Sovtimern (SleepCore): följer med till nästa avsnitt (samma spelare, därför inte nyckel req). sleepPick = valet
    // visas, sleepView = knappens text, nedräkningen och hur mörk bilden är, sleepNote = kort besked,
    // sleepBase = volymen före nedtoningen (-1 = ingen nedtoning)
    var sleep by remember { mutableStateOf(SleepCore.OFF) }
    var sleepPick by remember { mutableStateOf(false) }
    var sleepView by remember { mutableStateOf(SleepView.IDLE) }
    var sleepNote by remember { mutableStateOf<String?>(null) }
    val sleepBase = remember { floatArrayOf(-1f) }
    val activity = remember { context.findActivity() }
    val pipOk = remember { Pip.supported(context) }
    val inPip by Pip.active.collectAsState()
    val skipFocus = remember { FocusRequester() }
    // Google TV: bildfrekvensväxling (av/rate/res, Inställningar) och ljudspår valt i spelaren vid direktuppspelning
    val frameMode = remember { if (tv) TvOutput.frameRateMode(context) else "off" }
    var rateChecked by remember(req) { mutableStateOf(false) }
    var audioApplied by remember(req) { mutableStateOf(false) }
    var localAudio by remember(req) { mutableStateOf<Int?>(null) }
    var modeNote by remember { mutableStateOf<String?>(null) }
    // Familjefiltret (överhoppad scen) och automatisk undertextsynk visas en stund i statusraden
    var note by remember { mutableStateOf<String?>(null) }; var noteSticky by remember { mutableStateOf(false) }
    // Stoppad av servern (en vuxen i Föräldraöversikten, administratören eller skärmtiden): serverns/appens förklaring
    var stopped by remember(req) { mutableStateOf<String?>(null) }
    // Skärmtiden kvar idag (ScreenLeftCore): först appens senast kända status, sedan serverns svar på varje
    // framstegsrapport och utan nät appens egen räkning. null = ingen skärmtid eller ingen gräns idag.
    var screenLeft by remember(req) { mutableStateOf<ScreenLeftCore.Left?>(null) }
    val car = remember { isCar(context) }
    // Slutrapport och stopp av strömmen skickas en gång per uppspelning (Stäng + att vyn stängs gav dubbla anrop)
    val finalSent = remember(req) { booleanArrayOf(false) }
    // Ett framstegsanrop åt gången: report körs var tionde sekund, men utan nät tar ett anrop upp till 15 s (tidsgränsen)
    val reporting = remember(req) { booleanArrayOf(false) }
    // Tid som spelats sedan förra rapporten (ms) och förra varvet i bevakningen – räknas som skärmtid utan nät
    val played = remember(req) { longArrayOf(0L, 0L) }
    val closeFocus = remember { FocusRequester() }
    // Spolning i en omkodning (SeekCore): serverns X-Seg-Ready ur segmentens svar, målet för en omstart som pågår
    // (-1 = ingen; tidslinjen visar det), om strömmen har visat bild, och omstartens nummer (en äldre som blir klar
    // senare tar inte över)
    val segReady = remember { SegReady() }
    val pendingSeek = remember { longArrayOf(-1L) }
    val firstFrame = remember { booleanArrayOf(false) }
    val restartGen = remember { intArrayOf(0) }
    var settleJob by remember { mutableStateOf<Job?>(null) }
    // Förhandsbilder vid spolning (TrickCore): arkens beskrivning, platsen på tidslinjen medan någon spolar (ms),
    // målet medan strömmen startas om (ms), den senaste spolningen (sekunder och när, uptime i ms) och arken som hämtats
    // (högst tre i minnet; null = hämtas)
    var trick by remember(req) { mutableStateOf<TrickCore.Info?>(null) }
    var scrubMs by remember { mutableStateOf<Long?>(null) }
    var trickHold by remember { mutableStateOf<Long?>(null) }
    var trickJump by remember { mutableStateOf<Pair<Double, Long>?>(null) }
    val trickSheets = remember(req) { mutableStateMapOf<Int, ImageBitmap?>() }
    val trickOrder = remember(req) { mutableListOf<Int>() }

    val player = remember {
        // 60 s tidsgräns (Media.http): en omkodning med grafikkort kan ta ~10 s till första segmentet
        val http = Media.http(segReady)
        // Avkodarreserv (t.ex. Dolby Vision → HEVC-avkodaren). På TV: ljudutgångens hastighetsstyrning, så att
        // bitström (Dolby/DTS till förstärkaren) och hastighetsändring fungerar ihop
        val renderers = DefaultRenderersFactory(context).setEnableDecoderFallback(true)
        if (tv) renderers.setEnableAudioTrackPlaybackParams(true)
        // Spelarens mätning av uppkopplingen (samma som ExoPlayer annars använder) – utanför hemmet blir den bw till
        // nästa /playback (Bandwidth.note nedan)
        // DefaultDataSource: den nedladdade filen (file://) och strömmarna (http) – en ren http-källa kan inte öppna filer
        ExoPlayer.Builder(context, renderers).setMediaSourceFactory(DefaultMediaSourceFactory(androidx.media3.datasource.DefaultDataSource.Factory(context, http)))
            .setBandwidthMeter(DefaultBandwidthMeter.getSingletonInstance(context)).build().apply {
            setAudioAttributes(androidx.media3.common.AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true) // hanterar ljudfokus
            // Egen växling av skärmläget: ExoPlayers Surface.setFrameRate (bara sömlösa byten) stängs av så att de inte krockar
            if (frameMode != "off") setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF)
        }
    }

    /** Servern bad spelaren sluta (stop i framstegssvaret): stoppa och visa varför */
    fun stoppedByServer(r: ProgressResult) {
        if (stopped != null) return
        player.pause()
        player.stop()
        val st = r.screenTime
        stopped = if (st != null && !st.allowed) st.message ?: context.getString(R.string.player_screen_time_up)
                  else if (Session.kid.value) context.getString(R.string.player_stopped_by_adult)
                  else context.getString(R.string.player_stopped_by_admin)
    }

    /** Skärmtiden är slut enligt appens egen räkning (nedladdad titel utan nät): stoppa med serverns besked */
    fun stoppedOffline(g: ScreenGate) {
        if (stopped != null || g.allowed) return
        player.pause()
        player.stop()
        stopped = OfflineSync.message(g)
    }

    fun report(final: Boolean = false) {
        // En nedladdad titel spelas även när servern inte svarade på /api/items/:id (item saknas då)
        val id = item?.id ?: (if (offline) req.id else return)
        // Pågår förra anropet hoppas den här rapporten över; tiden räknas med i nästa
        if (final) { if (finalSent[0]) return; finalSent[0] = true } else if (reporting[0]) return
        val pos = (if (pendingSeek[0] >= 0) pendingSeek[0] else player.currentPosition) / 1000.0
        val dur = pb?.duration ?: item?.duration ?: player.duration.takeIf { d -> d > 0 }?.let { d -> d / 1000.0 } ?: 0.0
        val secs = played[0] / 1000.0; played[0] = 0L; val started = System.currentTimeMillis()
        // Under trailers/förfilm finns inget framsteg att spara. Kommer framsteget inte fram sparas positionen i appen
        // och skickas med at när nätet är tillbaka (OfflineSync); för en nedladdad titel räknas då skärmtiden i appen.
        // Servern ger 0 för det som setts under 2 minuter, så appen erbjuder då ingen Fortsätt.
        if (pos > 1 && player.currentMediaItemIndex >= mainIndex) {
            if (offline) OfflineSync.notePlayed(id, pos, dur)
            val send: suspend () -> Unit = {
                val r: ProgressResult? = Api.reportProgress(id, pos, dur)
                if (r != null) {
                    OfflineSync.noteScreen(r.screenTime); OfflineSync.flush()
                    if (!final && item?.id == id) screenLeft = r.screenTime?.let { st -> ScreenLeftCore.ofServer(st.limited, st.allowed, st.left, st.remaining) }
                    if (!final && r.stop && item?.id == id) stoppedByServer(r)
                } else {
                    OfflineSync.savePosition(id, pos, dur, atMs = started) // en senare sparad position vinner
                    if (offline) { val g = OfflineSync.playedOffline(secs, started); if (!final && req.id == id) { stoppedOffline(g); screenLeft = ScreenLeftCore.ofGate(g) } }
                }
            }
            if (final) Api.appScope.launch { send() }
            else if (stopped == null) { reporting[0] = true; scope.launch { try { send() } finally { reporting[0] = false } } }
        }
        if (final && !offline) StreamGate.stop(id)
    }

    /** Filmen i spelarens kö: strömmen med alla textundertexter (kan bytas direkt), den valda markerad som standard */
    fun mainItem(it: MediaItem, p: Playback, sub: SubtitleTrack?): M3Item {
        val subs = p.subtitles.map { s ->
            M3Item.SubtitleConfiguration.Builder(Uri.parse(Api.absolute(s.url)))
                .setId(s.id).setMimeType(MimeTypes.TEXT_VTT).setLanguage(s.lang).setLabel(s.label)
                .setSelectionFlags(if (s.id == sub?.id) C.SELECTION_FLAG_DEFAULT else 0).build()
        }
        return M3Item.Builder()
            .setUri(Api.absolute(p.url))
            .apply { if (p.mode != "direct") setMimeType(MimeTypes.APPLICATION_M3U8) }
            .setSubtitleConfigurations(subs)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(if (it.isEpisode) "${it.showTitle} – ${it.sxe} ${it.title}" else it.title).build())
            .build()
    }

    /**
     * Spolning i en omkodning: strömmen startas om vid målet (/playback med start och prev). Servern ger korta segment
     * där och stoppar den gamla strömmen. Samma ljudspår, undertext, hastighet och paus som förut; adressen är den som
     * gäller nu (hemadressen hemma). Ett nyare mål (nästa steg med fjärrkontrollen) gör den här omstarten inaktuell.
     */
    fun seekRestart(ms: Long) {
        val it = item ?: return
        val old = pb ?: return
        val gen = ++restartGen[0]
        firstFrame[0] = false
        val sub = currentSub
        val audio: Int? = old.audioSelected?.toIntOrNull() ?: req.audio
        scope.launch {
            val r = runCatching {
                val caps: Map<String, String?> = withContext(Dispatchers.IO) { Api.capabilities(audio, sub) }
                Api.get<Playback>("/api/items/${it.id}/playback", caps + Api.comfortQuery() +
                    ("start" to (ms / 1000).toString()) + ("prev" to SeekCore.pidOf(old.url)) + ("bw" to Bandwidth.current()?.toString()))
            }
            val np = r.getOrNull()
            if (gen != restartGen[0] || item?.id != it.id) {
                // Inaktuell: strömmen som just startades behövs inte (uppspelningen fortsätter, inget stopp räknas)
                SeekCore.pidOf(np?.url)?.let { pid -> Api.appScope.launch { runCatching { Api.post("/api/stream/${it.id}/stop?pid=$pid&replaced=1") } } }
                return@launch
            }
            if (np == null) { pendingSeek[0] = -1; error = r.exceptionOrNull()?.message ?: context.getString(R.string.player_unknown_error); return@launch }
            pb = np; prerolls = emptyList(); mainIndex = 0
            // En undertext som valts i spelaren pekar på den gamla strömmens spår – den nya väljer currentSub som standard
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT).build()
            player.setMediaItem(mainItem(it, np, sub), ms)
            player.prepare()
            pendingSeek[0] = -1
        }
    }

    /**
     * En spolning till ms (tidslinjen, fjärrkontrollen, kapitel, hoppa över intro): true = strömmen startas om vid målet
     * i stället för att spelaren hämtar segmentet (SeekCore.shouldRestart). step = fjärrkontrollens eller knapparnas
     * steg: omstarten väntar på nästa tryck (STEP_SETTLE_MS). Den gamla strömmen stoppas direkt i spelaren, så att den
     * inte börjar hämta 6 s-segmentet.
     */
    fun onSeek(ms: Long, step: Boolean): Boolean {
        val p = pb ?: return false
        if (offline || p.mode != "transcode" || stopped != null || error != null || player.currentMediaItemIndex < mainIndex) return false
        if (pendingSeek[0] < 0) {
            val m = player.currentManifest as? HlsManifest
            val frags = m?.mediaPlaylist?.segments?.map { s -> SeekCore.Frag(s.relativeStartTimeUs / 1e6, s.durationUs / 1e6) } ?: emptyList()
            val buffered = listOf(player.currentPosition / 1000.0 to player.bufferedPosition / 1000.0)
            if (!SeekCore.shouldRestart(buffered, ms / 1000.0, frags, segReady.rangeFor(SeekCore.pidOf(p.url)), firstFrame[0])) return false
            player.stop() // behåller kön och playWhenReady (paus förblir paus)
        }
        pendingSeek[0] = ms
        settleJob?.cancel()
        settleJob = scope.launch {
            if (step) delay(SeekCore.STEP_SETTLE_MS)
            seekRestart(pendingSeek[0])
        }
        return true
    }

    /** Appens egna hopp (kapitel, intro, sammanfattning, familjefiltret): som en spolning i tidslinjen */
    fun seekMain(ms: Long) { if (!onSeek(ms, false)) player.seekTo(ms) }

    /**
     * Förvärm nästa avsnitt (/playback?warm=1) med samma fråga som uppspelningen sedan skickar: Screen.Play(next, 0.0,
     * null, null) ger Start.playQuery(next, null, null, 0.0, false). Start.warm frågar högst var 15:e sekund (WarmLog) och hoppar
     * över ett nedladdat avsnitt.
     */
    fun warmNext() { item?.nextId?.let { next -> Start.warm(next, 0.0, null, null) } }

    /**
     * Till nästa avsnitt (knappen, kortet, nedräkningen): positionen först, sedan nästa i samma spelare. auto = nästa
     * avsnitt startar av sig självt (räknas för "Tittar du fortfarande?")
     */
    fun playNext(auto: Boolean = false) {
        val next = item?.nextId ?: return
        if (auto) StillWatch.auto()
        endCard = null; skipCd = null
        report(final = true); player.stop()
        onPlay(Screen.Play(next, 0.0, null, null))
    }

    /**
     * Knappen eller nedräkningen (auto): hoppa förbi delen (eller till nästa avsnitt); delen hoppas inte över igen
     */
    fun doSkip(p: SkipCore.Plan, auto: Boolean = false) {
        skipDone.add(p.kind); skipCd = null
        val to = p.to
        if (to == null) playNext(auto) else seekMain((to * 1000).toLong())
    }

    // Läs in objekt + uppspelningsbeslut och starta
    LaunchedEffect(req) {
        // Nytt avsnitt i samma spelare: en omstart vid spolning i det förra gäller inte
        settleJob?.cancel(); restartGen[0]++; pendingSeek[0] = -1; firstFrame[0] = false
        // Sovtimern följer med (en minuttimer räknar vidare från samma klockslag, en som gått ut följer inte med)
        sleep = SleepCore.carry(sleep, System.currentTimeMillis())
        // Tiden kvar direkt (senast kända status och tid räknad utan nät); serverns svar tar över efter tio sekunder
        screenLeft = ScreenLeftCore.ofGate(OfflineSync.gateNow())
        // Nedladdad fil: spela lokalt (fungerar utan nät)
        Downloads.localFile(req.id)?.let { f ->
            status = context.getString(R.string.player_offline); offline = true
            // Starta den lokala filen först – nätanropen nedan kan ta lång tid eller misslyckas utan täckning
            player.setMediaItem(M3Item.fromUri(Uri.fromFile(f)), (req.start * 1000).toLong())
            player.prepare(); player.playWhenReady = true
            item = runCatching { Api.get<MediaItem>("/api/items/${req.id}") }.getOrNull()
            // Servern svarar inte: skärmtiden enligt senaste kända regler och tiden som räknats i appen
            if (item == null) stoppedOffline(OfflineSync.gateNow())
            // info=1: bara intro/eftertexter – räknas inte som en strömning på servern
            pb = runCatching {
                val caps: Map<String, String?> = withContext(Dispatchers.IO) { Api.capabilities(req.audio, null) }
                Api.get<Playback>("/api/items/${req.id}/playback", caps + ("info" to "1"))
            }.getOrNull()
            return@LaunchedEffect
        }
        try {
            // Ett stopp av samma titel (omstart med annat ljud, nattläge …) måste nå servern före den nya starten
            StreamGate.awaitStop(req.id)
            // Titelns uppgifter och /playback samtidigt (StartCore.together): frågan behöver inget ur titelns svar.
            // Samma fråga som förvärmningen på titelsidan (Start.playQuery, med samma bw), så att servern tar över den strömmen.
            // start: servern förbereder strömmen där uppspelningen börjar (Fortsätt titta) – korta segment just där.
            // cinema=1 vid start från början: servern ger trailers bara för filmer och när bio-läget är på.
            val (it, p) = coroutineScope {
                val itemJob = async { Api.get<MediaItem>("/api/items/${req.id}") }
                val q = Start.playQuery(req.id, req.audio, req.sub, req.start, req.skipPreroll)
                StartCore.together(Api.appScope, { itemJob.await() }, { Api.get<Playback>("/api/items/${req.id}/playback", q) }) { np -> Start.drop(req.id, np) }
            }
            item = it
            // Textundertexten väljs i spelaren (den skickas inte till servern): forcerad, annars profilens språk
            val sub = req.sub ?: it.subtitles?.firstOrNull { s -> s.forced == true && s.bitmap != true }
                ?: it.subtitles?.firstOrNull { s -> Api.subtitleLang.isNotEmpty() && s.lang == Api.subtitleLang && s.bitmap != true }
            pb = p
            currentSub = sub
            status = listOfNotNull(when (p.mode) { "direct" -> context.getString(R.string.player_direct); "remux" -> context.getString(R.string.player_remux); else -> context.getString(R.string.player_transcode) },
                if (p.tonemap == true) "HDR→SDR" else hdrLabel(it.hdr), if (p.remote == true) context.getString(R.string.player_remote) else null).joinToString(" · ")
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_AUDIO).clearOverridesOfType(C.TRACK_TYPE_TEXT).setTrackTypeDisabled(C.TRACK_TYPE_TEXT, sub == null || sub.bitmap == true).build()
            val mi = mainItem(it, p, sub)
            // Trailers och förfilm först (egna adresser med token), sedan filmen
            val pre = p.preroll.map { e ->
                M3Item.Builder().setUri(Api.absolute(e.url))
                    .setMediaMetadata(MediaMetadata.Builder().setTitle(e.title ?: context.getString(R.string.player_trailer)).build()).build()
            }
            prerolls = p.preroll
            mainIndex = pre.size
            if (pre.isEmpty()) player.setMediaItem(mi, (req.start * 1000).toLong())
            else player.setMediaItems(pre + mi, 0, 0L)
            player.prepare()
            player.playWhenReady = true
        } catch (e: Exception) { error = e.message ?: e.toString() }
    }

    // Tittarstatus, introknapp
    LaunchedEffect(req) {
        var n = 0
        while (true) {
            delay(500)
            val t = player.currentPosition / 1000.0
            val nowMs = android.os.SystemClock.elapsedRealtime()
            if (player.isPlaying && played[1] > 0) played[0] += nowMs - played[1]
            played[1] = nowMs
            val p = pb
            val idx = player.currentMediaItemIndex
            prerollLabel = if (idx < mainIndex) prerolls.getOrNull(idx)?.let { e -> if (e.kind == "preroll") context.getString(R.string.player_preroll) else context.getString(R.string.player_trailer_title, e.title ?: "") } else null
            // Bild-i-bild får videons format
            val vs = player.videoSize
            if (pipOk) Pip.aspect = Pip.ratio((vs.width * vs.pixelWidthHeightRatio).toInt(), vs.height)
            // Delen som spelas (inte under trailers, inte när kortet i slutet visas). En ny del (eller ett ändrat
            // auto) startar nedräkningen när kontot valt att hoppa över den, annars visas bara knappen. Eftertexterna
            // när "Tittar du fortfarande?" ska fråga, eller sovtimern väntar på slutet: bara knappen, avsnittet spelar
            // klart och frågan (eller pausen) kommer i slutet.
            val np = if (idx >= mainIndex && endCard == null) SkipCore.plan(p?.marks, t, item?.nextId != null, skipDone) else null
            if (np?.kind != plan?.kind || np?.auto != plan?.auto)
                skipCd = if (np != null && np.auto && !(np.kind == SkipCore.Kind.CREDITS && StillWatch.due(p)) && !(np.kind == SkipCore.Kind.CREDITS && SleepCore.stopsNext(sleep))) np.kind to SkipCore.SKIP_DELAY else null
            plan = np
            skip = when {
                idx < mainIndex -> "pre"
                np?.kind == SkipCore.Kind.RECAP -> "recap"
                np?.kind == SkipCore.Kind.INTRO -> "intro"
                np?.kind == SkipCore.Kind.CREDITS -> "next"
                else -> null
            }
            // Eftertexterna går: nästa avsnitt förvärms (och hålls varmt) redan nu, som webben – inte när sovtimern
            // stoppar vid slutet
            if (SkipCore.warmsNext(np) && !offline && !SleepCore.stopsNext(sleep)) warmNext()
            // Familjefiltret i läget "hoppa över scener": planen från /playback (servern tystar svordomarna själv)
            val f = p?.filter
            if (f != null && f.mode == "skip" && idx >= mainIndex && player.isPlaying) {
                val sc = f.skip.firstOrNull { x -> t >= x.start && t < x.end - 0.3 }
                if (sc != null) { seekMain((sc.end * 1000).toLong()); note = context.getString(R.string.player_skipped_scene, sc.label ?: context.getString(R.string.player_marked_scene)) }
            }
            // Förhandsbilden står kvar medan strömmen startas om vid målet
            trickHold = pendingSeek[0].takeIf { ms -> ms >= 0 }
            if (++n % 20 == 0 && player.isPlaying) report()
        }
    }
    LaunchedEffect(note) { if (note != null && !noteSticky) { delay(4000); note = null } }

    /**
     * Direktuppspelning (atrack=1): välj ljudspåret i spelaren i stället för att servern remuxar. Serverns spårlista
     * och spelarens ljudgrupper har filens ordning; stämmer inte antalet görs inget (servern får välja).
     */
    fun selectLocalAudio(index: Int, tracks: Tracks = player.currentTracks): Boolean {
        val p = pb ?: return false
        if (p.mode != "direct" || offline) return false
        val pos = p.audio.indexOfFirst { a -> a.index == index }
        val groups = tracks.groups.filter { g -> g.type == C.TRACK_TYPE_AUDIO }
        if (pos < 0 || groups.size != p.audio.size || groups[pos].length < 1) return false
        val g = groups[pos]
        // Format som varken avkodas eller tas emot som bitström: låt servern konvertera
        if (!g.isTrackSupported(0)) return false
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
        localAudio = index
        return true
    }

    /** Byter skärmläge efter videons bildfrekvens; spelaren väntar medan TV:n/HDMI byter (några svarta sekunder) */
    fun matchFrameRate(fps: Float, width: Int, height: Int) {
        val a = activity ?: return
        val id = TvOutput.pickMode(a, fps, width, height, frameMode == "res") ?: return
        val resume = player.playWhenReady
        player.playWhenReady = false
        modeNote = context.getString(R.string.player_frame_rate, fps)
        TvOutput.setMode(a, id)
        scope.launch {
            var n = 0
            while (n++ < 50 && TvOutput.currentModeId(a) != id) delay(100)
            delay(1200)
            modeNote = null
            if (resume) player.playWhenReady = true
        }
    }

    // Avsnitt slut → nästa
    DisposableEffect(req) {
        val l = object : Player.Listener {
            override fun onTracksChanged(tracks: Tracks) {
                // Trailers/förfilm påverkar varken ljudspår eller skärmläge
                if (player.currentMediaItemIndex < mainIndex || tracks.groups.isEmpty()) return
                if (!audioApplied && pb != null) {
                    audioApplied = true
                    pb?.audioSelected?.toIntOrNull()?.let { sel -> selectLocalAudio(sel, tracks) }
                }
                if (frameMode != "off" && !rateChecked) {
                    val vg = tracks.groups.firstOrNull { g -> g.type == C.TRACK_TYPE_VIDEO && g.isSelected } ?: return
                    val vi = (0 until vg.length).firstOrNull { i -> vg.isTrackSelected(i) } ?: return
                    val f = vg.getTrackFormat(vi)
                    rateChecked = true
                    if (f.frameRate > 0f) matchFrameRate(f.frameRate, f.width, f.height)
                }
            }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) {
                    report(final = true)
                    skipCd = null
                    // Kontots val (autoNext i /playback): på = kortet med nedräkningen (0 s = direkt), av = kortet utan
                    // nedräkning. I bilen inget kort (SkipCore.atEnd). Utan /playback (nedladdad titel) är valet okänt: kortet utan nedräkning.
                    // Har nästa avsnitt startat av sig självt för många gånger i rad (eller rörde ingen något på länge)
                    // frågar kortet "Tittar du fortfarande?" i stället (stillWatching i autoNext). Sovtimern "när avsnittet
                    // tar slut" först (SleepCore.atEnd): spelaren stannar här, ingen fråga och inget nästa avsnitt.
                    val an = pb?.autoNext
                    val end = SleepCore.atEnd(sleep, SkipCore.next(an != null, an?.enabled, an?.countdown?.content, item?.nextId != null, known = pb != null), car, still = StillWatch.due(pb))
                    when (end.action) {
                        SkipCore.EndAction.SLEEP -> { sleep = SleepCore.OFF; sleepNote = context.getString(R.string.player_sleep_paused) }
                        SkipCore.EndAction.CLOSE -> onClose()
                        SkipCore.EndAction.PLAY_NEXT -> playNext(auto = true)
                        SkipCore.EndAction.CARD -> { if (!offline) warmNext(); endStill = false; endAuto = end.auto; endCard = end.seconds }
                        SkipCore.EndAction.STILL -> { endStill = true; endAuto = false; endCard = 0 }
                    }
                }
            }
            // Spolar man tillbaka och spelar igen medan kortet visas gäller det inte längre
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (isPlaying) endCard = null }
            override fun onRenderedFirstFrame() { firstFrame[0] = true }
            override fun onPlayerError(e: androidx.media3.common.PlaybackException) {
                // En omstart vid spolning pågår: den gamla strömmen gäller inte längre
                if (pendingSeek[0] >= 0) return
                // En trailer som inte går att spela: gå direkt till filmen
                if (player.currentMediaItemIndex < mainIndex) { player.seekTo(mainIndex, 0L); player.prepare(); return }
                error = playerErrorText(e)
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }

    // Effekter med nyckel lifecycle/Unit överlever byte av req – läs alltid senaste report (annars fel item-id)
    val latestReport by rememberUpdatedState<(Boolean) -> Unit>({ f -> report(f) })

    // Krav i bilen: pausa när aktiviteten pausas (t.ex. när bilen börjar rulla)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val obs = LifecycleEventObserver { _, ev ->
            // Bild-i-bild pausar också aktiviteten – då ska videon fortsätta (bilar har ingen bild-i-bild)
            if (ev == Lifecycle.Event.ON_PAUSE && activity?.isInPictureInPictureMode != true) { player.pause(); latestReport(false) }
            // Bild-i-bild-fönstret stängt (eller appen i bakgrunden): pausa
            if (ev == Lifecycle.Event.ON_STOP) { player.pause(); latestReport(false) }
        }
        lifecycle.addObserver(obs)
        onDispose { lifecycle.removeObserver(obs) }
    }
    // Nedräkningen innan spelaren hoppar över en del: väntar medan filmen är pausad (och i bakgrunden)
    LaunchedEffect(skipCd?.first) {
        val kind = skipCd?.first ?: return@LaunchedEffect
        while (true) {
            delay(1000)
            if (!player.isPlaying) continue
            val c = skipCd ?: break
            if (c.first != kind) break
            if (c.second - 1 > 0) { skipCd = kind to c.second - 1; continue }
            skipCd = null
            plan?.takeIf { p -> p.kind == kind }?.let { p -> doSkip(p, auto = true) }
            break
        }
    }
    // Kortet i slutet: en sekund i taget, nästa avsnitt hålls varmt. Väntar när appen ligger i bakgrunden (annars
    // skulle nästa avsnitt börja spela där); bild-i-bild räknas som synlig.
    LaunchedEffect(endCard != null && endAuto) {
        if (endCard == null || !endAuto) return@LaunchedEffect
        while (true) {
            delay(1000)
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) continue
            val n = endCard ?: break
            if (!offline) warmNext()
            if (n - 1 > 0) endCard = n - 1 else { playNext(auto = true); break }
        }
    }
    // ---------- sovtimern ----------
    /** Volymen tillbaka efter nedtoningen */
    fun restoreVolume() { if (sleepBase[0] >= 0f) { player.volume = sleepBase[0]; sleepBase[0] = -1f } }
    // Var 0,25 s medan timern är på: nedtoning (ljud och bild), nedräkningen sista minuten och pausen. Pausen går direkt
    // till ExoPlayer (inte SeekingPlayer), så den räknas inte som aktivitet för "Tittar du fortfarande?". Går timern ut
    // medan kortet i slutet räknar ner stannar nedräkningen (nästa avsnitt startar inte), och eftertexternas avbryts.
    LaunchedEffect(sleep) {
        val s = sleep
        if (!SleepCore.on(s)) { restoreVolume(); sleepView = SleepView.IDLE; return@LaunchedEffect }
        while (true) {
            val main = player.currentMediaItemIndex >= mainIndex
            val pos = (if (pendingSeek[0] >= 0) pendingSeek[0] else player.currentPosition) / 1000.0
            // Filmens längd som i report(); under trailers/förfilm är slutet inte känt än
            val dur = if (!main) 0.0 else pb?.duration ?: item?.duration ?: player.duration.takeIf { d -> d > 0 }?.let { d -> d / 1000.0 } ?: 0.0
            val k = SleepCore.tick(s, System.currentTimeMillis(), pos, dur, player.playbackParameters.speed.toDouble(), paused = !player.isPlaying)
            if (k.fade < 1.0) {
                if (sleepBase[0] < 0f) sleepBase[0] = player.volume
                player.volume = (sleepBase[0] * k.fade).toFloat().coerceIn(0f, 1f)
            } else restoreVolume()
            if (k.stop) {
                // Spelade (eller buffrade) den? I slutet står playWhenReady kvar, men där finns inget att pausa
                val was = player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playbackState != Player.STATE_IDLE
                val counting = endCard != null && endAuto
                if (was) player.pause()
                restoreVolume()
                skipCd = null
                if (counting) endAuto = false
                sleepView = SleepView.IDLE
                if (was || counting) sleepNote = context.getString(R.string.player_sleep_paused)
                // Positionen till servern direkt, så att Fortsätt titta pekar hit
                if (was) report()
                sleep = SleepCore.OFF
                break
            }
            val v = SleepView(k.label, k.countdown, Math.round((1 - k.fade) * 75) / 100f)
            if (v != sleepView) sleepView = v
            delay(250)
        }
    }
    LaunchedEffect(sleepNote) { if (sleepNote != null) { delay(4000); sleepNote = null } }
    /** Valet i sovtimerns ruta: minuter, SleepCore.END eller 0 (av) */
    fun chooseSleep(v: Int) {
        val s = SleepCore.set(v, System.currentTimeMillis())
        sleep = s; sleepPick = false
        // Eftertexternas nedräkning till nästa avsnitt gäller inte längre
        if (s.end && skipCd?.first == SkipCore.Kind.CREDITS) skipCd = null
        val what = context.getString(if (item?.isEpisode == true) R.string.player_sleep_episode else R.string.player_sleep_movie)
        sleepNote = when {
            !SleepCore.on(s) -> context.getString(R.string.player_sleep_off)
            s.end -> context.getString(R.string.player_sleep_pauses_at_end, what)
            else -> context.getString(R.string.player_sleep_pauses_in, v)
        }
    }

    // Skärmläget tillbaka till det vanliga när spelaren stängs
    // Uppkopplingen mätt på riktiga segment: färskare än provet, och nästa start (nästa avsnitt, spolning) använder den
    DisposableEffect(Unit) {
        val bwm = DefaultBandwidthMeter.getSingletonInstance(context)
        val l = BandwidthMeter.EventListener { _, bytes, estimate -> BwCore.fromPlayer(bytes, estimate).takeIf { it > 0 }?.let { Bandwidth.note(it) } }
        bwm.addEventListener(Handler(Looper.getMainLooper()), l)
        onDispose { bwm.removeEventListener(l) }
    }
    DisposableEffect(Unit) { onDispose { Pip.aspect = null; latestReport(true); player.release(); if (frameMode != "off") TvOutput.restore(activity) } }

    /** Startar om samma titel där man är (t.ex. nytt ljud från servern), utan bio-läge */
    fun restart(audio: Int? = req.audio, sub: SubtitleTrack? = currentSub) {
        val at = if (pendingSeek[0] >= 0) pendingSeek[0] / 1000.0 else if (player.currentMediaItemIndex >= mainIndex) player.currentPosition / 1000.0 else req.start
        report(final = true); player.stop()
        onPlay(Screen.Play(req.id, at, audio, sub, nonce = req.nonce + 1, skipPreroll = true))
    }

    /** Byt undertext utan att starta om strömmen (bildundertexter bränns in av servern och kräver omstart) */
    fun selectSubtitle(s: SubtitleTrack?) {
        val it = item ?: return
        Api.subtitleLang = s?.lang ?: ""
        if (s?.bitmap == true || currentSub?.bitmap == true) {
            // Stoppa den gamla strömmen direkt, annars startar dess nästa segment en ny omkodning på servern
            restart(sub = s); return
        }
        currentSub = s
        val b = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT)
        if (s == null) b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        else {
            b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            player.currentTracks.groups.firstOrNull { g -> g.type == C.TRACK_TYPE_TEXT && (0 until g.length).any { i -> g.getTrackFormat(i).id?.endsWith(s.id) == true } }
                ?.let { g -> b.setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)) }
        }
        player.trackSelectionParameters = b.build()
    }

    /** Automatisk synk av undertextfilen mot ljudet (servern räknar); undertexten laddas om när den är klar */
    fun autoSync(s: SubtitleTrack) {
        val it = item ?: return
        noteSticky = true; note = context.getString(R.string.player_syncing)
        scope.launch {
            val audio: Int? = localAudio ?: pb?.audioSelected?.toIntOrNull() ?: req.audio
            val r = runCatching { Api.autoSyncSubtitle(it.id, s.id, audio) { pr: Double -> note = context.getString(R.string.player_syncing_progress, (pr * 100).toInt()) } }
            val job: SubSyncJob? = r.getOrNull()
            noteSticky = false; note = when {
                r.isFailure -> context.getString(R.string.player_sync_failed, r.exceptionOrNull()?.message ?: "")
                job?.state == "done" -> job?.result?.offset?.let { o -> context.getString(R.string.player_synced_offset, o) } ?: context.getString(R.string.player_synced)
                job?.state == "unsure" -> context.getString(R.string.player_sync_unsure)
                else -> context.getString(R.string.player_sync_failed, job?.error ?: context.getString(R.string.player_unknown_error))
            }
            if (job?.state == "done") restart(sub = s)
        }
    }

    // Statusraden: syntolkning (valt ljudspår) och familjefiltret
    val selAudio: Int? = localAudio ?: pb?.audioSelected?.toIntOrNull() ?: req.audio
    val audioDesc: Boolean = item?.audio?.let { list -> (list.firstOrNull { a -> a.index == selAudio } ?: list.firstOrNull { a -> selAudio == null && a.default == true })?.isAudioDesc } == true
    val extraStatus: String? = listOfNotNull(if (audioDesc) tr(R.string.audio_description) else null,
        pb?.filter?.let { f -> tr(if (f.mode == "skip") R.string.player_family_skip else R.string.player_family) }).joinToString(" · ").takeIf { x -> x.isNotEmpty() }

    // Förhandsbilderna: bara när servern har gjort dem för titeln (item.trickplay); fel gör bara att ingen bild visas
    LaunchedEffect(item?.id, item?.trickplay) {
        trick = null
        val id = item?.id ?: return@LaunchedEffect
        if (item?.trickplay == true) trick = runCatching { TrickCore.parse(Api.get<JsonElement>("/api/items/$id/trickplay")) }.getOrNull()
    }
    LaunchedEffect(trickJump) { if (trickJump != null) { delay((TrickCore.SHOW_SECONDS * 1000).toLong()); trickJump = null } }
    val trickAt: Double? = trick?.let { _ ->
        TrickCore.show((scrubMs ?: trickHold)?.let { ms -> ms / 1000.0 }, trickJump?.first, trickJump?.second, SystemClock.uptimeMillis())
    }
    val trickTile: TrickCore.Tile? = trick?.let { tp -> trickAt?.let { at -> TrickCore.tile(tp, at) } }
    // Arket med bilden hämtas med appens bildtoken (som andra bilder); ett avbrutet eller misslyckat försök görs om nästa gång
    val trickTok by Api.imageToken.collectAsState()
    LaunchedEffect(trickTile?.sheet, trickTok) {
        val sheet = trickTile?.sheet ?: return@LaunchedEffect
        val id = item?.id ?: return@LaunchedEffect
        val tok = trickTok ?: return@LaunchedEffect
        if (trickSheets.containsKey(sheet)) return@LaunchedEffect
        trickSheets[sheet] = null
        var bmp: ImageBitmap? = null
        try {
            val r = context.imageLoader.execute(ImageRequest.Builder(context).data(Api.url(TrickCore.path(id, sheet), mapOf("t" to tok)))
                .size(coil.size.Size.ORIGINAL).allowHardware(false).build())
            bmp = ((r as? SuccessResult)?.drawable as? BitmapDrawable)?.bitmap?.asImageBitmap()
        } finally {
            if (bmp == null) trickSheets.remove(sheet)
            else {
                trickSheets[sheet] = bmp; trickOrder.add(sheet)
                while (trickOrder.size > 3) trickSheets.remove(trickOrder.removeAt(0))
            }
        }
    }

    // Spelaren som PlayerView styr: spolningar går först till onSeek (senaste versionen, med aktuella värden)
    val seekHook = rememberUpdatedState<(Long, Boolean) -> Boolean> { ms, step -> onSeek(ms, step) }
    val viewPlayer = remember(player) { SeekingPlayer(player, seekHook, pendingSeek) }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(factory = { ctx -> PlayerView(ctx).apply {
                this.player = viewPlayer; setShowSubtitleButton(true); keepScreenOn = true
                // Tidslinjen (även med fjärrkontrollens pilar): platsen medan någon spolar, för förhandsbilden
                (findViewById<android.view.View>(androidx.media3.ui.R.id.exo_progress) as? TimeBar)?.addListener(object : TimeBar.OnScrubListener {
                    override fun onScrubStart(timeBar: TimeBar, position: Long) { scrubMs = position }
                    override fun onScrubMove(timeBar: TimeBar, position: Long) { scrubMs = position }
                    override fun onScrubStop(timeBar: TimeBar, position: Long, canceled: Boolean) {
                        scrubMs = null
                        if (!canceled) trickJump = position / 1000.0 to SystemClock.uptimeMillis()
                    }
                })
            } },
            update = { v -> v.useController = !inPip }, modifier = Modifier.fillMaxSize())
        // Förhandsbilden ovanför tidslinjen medan någon spolar (inte under trailers, inte i bild-i-bild)
        val tt = trickTile
        val tbmp = tt?.let { x -> trickSheets[x.sheet] }
        if (tt != null && tbmp != null && trickAt != null && !inPip && prerollLabel == null && error == null && stopped == null && endCard == null
            && tt.x + tt.w <= tbmp.width && tt.y + tt.h <= tbmp.height) {
            Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 110.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Image(BitmapPainter(tbmp, IntOffset(tt.x, tt.y), IntSize(tt.w, tt.h)), contentDescription = null, contentScale = ContentScale.FillBounds,
                    modifier = Modifier.width(220.dp).height((220f * tt.h / tt.w).dp).clip(RoundedCornerShape(6.dp)).background(Color.Black))
                Text(fmtTime(trickAt), color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = 4.dp).background(Color.Black.copy(alpha = 0.6f), RoundedCornerShape(4.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
            }
        }
        // Sovtimerns nedtoning: bilden mörknar de sista tio sekunderna (rör inga tryck)
        if (sleepView.dim > 0f) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = sleepView.dim)))
        // Bild-i-bild: bara videon, inga knappar
        if (!inPip) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { report(final = true); onClose() }, modifier = Modifier.size(56.dp).focusRing(RoundedCornerShape(28.dp)).background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))) {
                Icon(Icons.Filled.Close, tr(R.string.close), tint = Color.White, modifier = Modifier.size(30.dp))
            }
            Spacer(Modifier.width(12.dp))
            Text(item?.let { if (it.isEpisode) "${it.showTitle} · ${it.sxe} · ${it.title}" else it.title } ?: "", color = Color.White, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            // Skärmtiden kvar idag (kort text på en smal telefon, som webben)
            val left = screenLeft
            val show = ScreenLeftCore.show(left, car)
            if (left != null && show != null && stopped == null) {
                val amount = left.hours?.let { h -> tr(R.string.player_screen_left_hours, h, left.restMinutes) } ?: tr(R.string.player_screen_left_min, left.minutes)
                val compact = LocalConfiguration.current.screenWidthDp < 600
                Text(tr(if (compact) R.string.player_screen_left_short else R.string.player_screen_left_today, amount),
                    color = if (show.low) LowTime else Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
                    modifier = Modifier.background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(14.dp)).padding(horizontal = 10.dp, vertical = 4.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(prerollLabel ?: modeNote ?: note ?: listOfNotNull(status.takeIf { x -> x.isNotEmpty() }, extraStatus).joinToString(" · "), color = Color.LightGray, fontSize = 12.sp)
            val p = pb
            Spacer(Modifier.width(8.dp))
            // Sovtimern (månen): minuter kvar eller "slut" bredvid när den är på
            val lab: Int? = sleepView.label
            val sleepDesc = when {
                lab == null -> tr(R.string.sleep_timer)
                lab == SleepCore.END -> tr(R.string.player_sleep_at_end)
                else -> tr(R.string.player_sleep_minutes_left, lab)
            }
            Row(Modifier.height(56.dp).focusRing(RoundedCornerShape(28.dp)).background(if (lab != null) Color.White.copy(alpha = 0.3f) else Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))
                .clip(RoundedCornerShape(28.dp)).clickable { sleepPick = true }.semantics(mergeDescendants = true) { contentDescription = sleepDesc }
                .padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(if (lab != null) R.drawable.ic_sleep_on else R.drawable.ic_sleep), null, tint = Color.White, modifier = Modifier.size(26.dp))
                if (lab != null) Text(" " + (if (lab == SleepCore.END) tr(R.string.player_sleep_label_end) else tr(R.string.player_sleep_label_min, lab)),
                    color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            }
            Spacer(Modifier.width(8.dp))
            IconButton(onClick = { menu = "speed" }, modifier = Modifier.size(56.dp).focusRing(RoundedCornerShape(28.dp)).background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))) {
                Icon(Icons.Filled.Speed, tr(R.string.player_speed), tint = Color.White, modifier = Modifier.size(28.dp))
            }
            if (pipOk) {
                Spacer(Modifier.width(8.dp))
                IconButton(onClick = { Pip.enter(activity) }, modifier = Modifier.size(56.dp).focusRing(RoundedCornerShape(28.dp)).background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))) {
                    Icon(Icons.Filled.PictureInPictureAlt, tr(R.string.player_pip), tint = Color.White, modifier = Modifier.size(28.dp))
                }
            }
            if (p != null && (p.audio.size > 1 || p.subtitles.isNotEmpty() || (item?.subtitles?.isNotEmpty() == true) || !offline)) {
                Spacer(Modifier.width(8.dp))
                IconButton(onClick = { menu = "tracks" }, modifier = Modifier.size(56.dp).focusRing(RoundedCornerShape(28.dp)).background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))) {
                    Icon(Icons.Filled.Subtitles, tr(R.string.player_tracks), tint = Color.White, modifier = Modifier.size(28.dp))
                }
            }
            if (p != null && p.chapters.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                IconButton(onClick = { menu = "chapters" }, modifier = Modifier.size(56.dp).focusRing(RoundedCornerShape(28.dp)).background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(28.dp))) {
                    Icon(Icons.Filled.List, tr(R.string.player_chapters), tint = Color.White, modifier = Modifier.size(28.dp))
                }
            }
        }
        // Varningen de sista fem minuterna (inte i bilen, se ScreenLeftCore.show): texten byts bara när minuten ändras
        val warnLeft = screenLeft
        val warnShow = ScreenLeftCore.show(warnLeft, car)
        if (warnLeft != null && warnShow != null && warnShow.banner && stopped == null) {
            val announce = warnShow.announce
            Text(tr(R.string.player_screen_warn, warnLeft.minutes), color = Color.Black, fontSize = 16.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 84.dp).background(LowTime, RoundedCornerShape(18.dp))
                    .padding(horizontal = 16.dp, vertical = 8.dp)
                    .semantics { if (announce) liveRegion = LiveRegionMode.Polite })
        }
        // Sovtimern: nedräkningen sista minuten (syns även när kontrollerna är dolda) och korta besked
        val sleepText = sleepView.countdown?.let { n -> tr(R.string.player_sleep_countdown, n) } ?: sleepNote
        if (sleepText != null && stopped == null && error == null) {
            Text(sleepText, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = if (warnLeft != null && warnShow?.banner == true && stopped == null) 130.dp else 84.dp)
                    .background(Color.Black.copy(alpha = 0.75f), RoundedCornerShape(18.dp)).padding(horizontal = 16.dp, vertical = 8.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite })
        }
        if (sleepPick) {
            val what = tr(if (item?.isEpisode == true) R.string.player_sleep_episode else R.string.player_sleep_movie)
            AlertDialog(onDismissRequest = { sleepPick = false }, confirmButton = { TextButton(onClick = { sleepPick = false }) { Text(tr(R.string.close)) } },
                title = { Text(tr(R.string.sleep_timer)) },
                text = {
                    LazyColumn(Modifier.heightIn(max = 420.dp)) {
                        this.item { Text(tr(R.string.player_sleep_info, what), fontSize = 15.sp, modifier = Modifier.padding(bottom = 6.dp)) }
                        items(SleepCore.MINUTES) { m -> ActionRow(tr(R.string.player_sleep_minutes, m)) { chooseSleep(m) } }
                        this.item { ActionRow(tr(R.string.player_sleep_when_end, what)) { chooseSleep(SleepCore.END) } }
                        if (SleepCore.on(sleep)) this.item { ActionRow(tr(R.string.player_sleep_turn_off)) { chooseSleep(0) } }
                    }
                })
        }
        if (menu != null) {
            val p = pb
            AlertDialog(onDismissRequest = { menu = null }, confirmButton = { TextButton(onClick = { menu = null }) { Text(tr(R.string.close)) } },
                title = { Text(tr(when (menu) { "chapters" -> R.string.player_chapters; "speed" -> R.string.player_speed_title; else -> R.string.player_tracks })) },
                text = {
                    LazyColumn(Modifier.heightIn(max = 420.dp)) {
                        if (menu == "speed") {
                            items(SPEEDS) { v ->
                                OptionRow(if (v == 1f) tr(R.string.player_speed_normal) else java.text.NumberFormat.getInstance().format(v.toDouble()) + "×", v == speed) {
                                    speed = v; player.setPlaybackSpeed(v); menu = null
                                }
                            }
                        } else if (menu == "chapters" && p != null) {
                            val now = player.currentPosition / 1000.0
                            val cur = p.chapters.lastOrNull { c -> c.start <= now }
                            items(p.chapters) { c ->
                                OptionRow("${c.title}   ${fmtTime(c.start)}", c == cur) { seekMain(((c.start + 0.05) * 1000).toLong()); menu = null }
                            }
                        } else if (p != null) {
                            if (p.audio.size > 1) {
                                this.item { Text(tr(R.string.audio), fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 6.dp)) }
                                val sel = localAudio ?: p.audioSelected?.toIntOrNull() ?: req.audio
                                items(p.audio) { a ->
                                    // Syntolkning syns i titelsidans spårlista (vi), som har filens alla flaggor
                                    OptionRow(item?.audio?.firstOrNull { x -> x.index == a.index }?.label ?: a.label, a.index == sel) {
                                        menu = null
                                        // Direktuppspelning: byt i spelaren (ingen omstart, ljudet orört); annars via servern
                                        if (a.index != sel && !selectLocalAudio(a.index)) restart(audio = a.index)
                                    }
                                }
                            }
                            this.item { Text(tr(R.string.subtitles), fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 6.dp)) }
                            this.item { OptionRow(tr(R.string.none), currentSub == null) { selectSubtitle(null); menu = null } }
                            items(item?.subtitles ?: emptyList()) { s -> OptionRow(s.label, s.id == currentSub?.id) { selectSubtitle(s); menu = null } }
                            // Undertextfiler kan synkas mot ljudet av servern (inbäddade spår kan inte)
                            val cs = currentSub
                            if (!offline && cs != null && p.subtitles.firstOrNull { x -> x.id == cs.id }?.syncable == true) {
                                this.item { CheckRow(tr(R.string.player_auto_sync), false) { menu = null; autoSync(cs) } }
                            }
                            // Nattläge/tydligare dialog: servern filtrerar ljudet, så strömmen startas om där man är
                            if (!offline) {
                                this.item { Text(tr(R.string.player_comfort), fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 6.dp)) }
                                this.item { CheckRow(tr(R.string.player_night), Api.nightMode) { Api.nightMode = !Api.nightMode; menu = null; restart() } }
                                this.item { CheckRow(tr(R.string.dialog_on), Api.dialogBoost) { Api.dialogBoost = !Api.dialogBoost; menu = null; restart() } }
                            }
                        }
                    }
                })
        }
        if (endCard == null) skip?.let { kind ->
            Row(Modifier.align(Alignment.BottomEnd).padding(end = 32.dp, bottom = 110.dp), verticalAlignment = Alignment.CenterVertically) {
                // Nedräkningen innan spelaren hoppar av sig självt (kontots val), med Avbryt
                val cd = skipCd
                if (cd != null && kind != "pre") {
                    Text(tr(when (cd.first) { SkipCore.Kind.RECAP -> R.string.player_skipping_recap; SkipCore.Kind.INTRO -> R.string.player_skipping_intro; else -> R.string.player_next_starting }) + " " + cd.second,
                        color = Color.White, fontSize = 16.sp,
                        modifier = Modifier.background(Color.Black.copy(alpha = 0.75f), RoundedCornerShape(24.dp)).padding(horizontal = 16.dp, vertical = 10.dp)
                            .semantics { liveRegion = LiveRegionMode.Polite })
                    Spacer(Modifier.width(8.dp))
                    OutlinedButton(onClick = { skipDone.add(cd.first); skipCd = null }, modifier = Modifier.height(60.dp).focusRing(RoundedCornerShape(30.dp)),
                        colors = ButtonDefaults.outlinedButtonColors(containerColor = Color.Black.copy(alpha = 0.75f), contentColor = Color.White)) {
                        Text(tr(R.string.cancel), fontSize = 18.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                }
                Button(onClick = {
                    val p = plan
                    if (kind == "pre") player.seekTo(mainIndex, 0L) else if (p != null) doSkip(p)
                }, modifier = Modifier.height(60.dp).focusRequester(skipFocus).focusRing(RoundedCornerShape(30.dp)),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.Black.copy(alpha = 0.75f), contentColor = Color.White)) {
                    Icon(Icons.Filled.SkipNext, null); Text(" " + tr(when (kind) { "pre" -> R.string.player_skip; "recap" -> R.string.player_skip_recap; "intro" -> R.string.player_skip_intro; else -> R.string.player_next_episode }), fontSize = 18.sp)
                }
            }
        }
        // Avsnittet är slut: "Nästa avsnitt om N s" med Spela nu och Avbryt, eller (valet av) "Nästa avsnitt" med
        // Spela nu och Stäng, eller "Tittar du fortfarande?" med Fortsätt titta och Stäng (endStill, som webben).
        // Avbryt/Stäng tar bort kortet och lämnar spelaren kvar i slutet, som webben
        endCard?.let { n ->
            val still = endStill
            Column(Modifier.align(Alignment.BottomEnd).padding(end = 32.dp, bottom = 110.dp).widthIn(max = 460.dp)
                .background(Surface2, RoundedCornerShape(14.dp)).padding(20.dp)) {
                Text(if (still) tr(R.string.player_still_watching) else if (endAuto) tr(R.string.player_next_in, n) else tr(R.string.player_next_episode), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp,
                    modifier = Modifier.semantics { liveRegion = if (still) LiveRegionMode.Assertive else LiveRegionMode.Polite })
                if (still) Text(tr(R.string.player_still_wait), color = Color.LightGray, fontSize = 15.sp, modifier = Modifier.padding(top = 4.dp))
                // Vad som kommer (nextEpisode, NextCardCore): bild, S1 · A2 och namnet. Saknas det (äldre server,
                // nedladdad titel utan nät) visas seriens namn som förut. Bilden med appens bildtoken som andra bilder.
                val nc = NextCardCore.card(item?.nextEpisode, item?.nextId)
                if (nc == null) item?.showTitle?.let { st -> Text(st, color = Color.LightGray, fontSize = 15.sp, maxLines = 1) }
                else {
                    val tok by Api.imageToken.collectAsState()
                    val img = nc.image?.let { path -> tok?.let { t -> Api.url(path, mapOf("w" to NextCardCore.IMAGE_W.toString(), "t" to t)) } }
                    Spacer(Modifier.height(10.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (img != null) Box(Modifier.width(160.dp).height(90.dp).clip(RoundedCornerShape(8.dp)).background(Color.Black)) {
                            AsyncImage(model = img, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                        }
                        Column(Modifier.weight(1f, fill = false)) {
                            nc.num?.let { k -> Text(if (k.special) tr(R.string.player_next_special, k.episode) else tr(R.string.player_next_sxe, k.season, k.episode),
                                color = Color.LightGray, fontSize = 14.sp, maxLines = 1) }
                            nc.title?.let { name -> Text(name, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                        }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = { StillWatch.activity(); playNext() }, modifier = Modifier.height(52.dp).focusRequester(nextFocus).focusRing(RoundedCornerShape(26.dp))) {
                        Icon(Icons.Filled.SkipNext, null); Text(" " + tr(if (still) R.string.player_keep_watching else R.string.player_play_now), fontSize = 17.sp)
                    }
                    OutlinedButton(onClick = { StillWatch.activity(); endCard = null }, modifier = Modifier.height(52.dp).focusRing(RoundedCornerShape(26.dp))) {
                        Text(tr(if (endAuto) R.string.cancel else R.string.close), fontSize = 17.sp)
                    }
                }
            }
        }
        // Google TV: fokus på Spela nu (Fortsätt titta) när kortet dyker upp (OK startar nästa avsnitt, pilarna når Avbryt/Stäng)
        LaunchedEffect(endCard != null) { if (tv && endCard != null) runCatching { nextFocus.requestFocus() } }
        // Google TV: flytta fokus till knappen när den dyker upp så att den kan väljas direkt med fjärrkontrollen
        LaunchedEffect(skip) { if (tv && skip != null) runCatching { skipFocus.requestFocus() } }
        val failure: Pair<String, String>? = stopped?.let { s -> tr(R.string.player_stopped) to s } ?: error?.let { e -> tr(R.string.player_failed) to e }
        failure?.let { (head, text) ->
            Column(Modifier.align(Alignment.Center).widthIn(max = 560.dp).background(Surface2, RoundedCornerShape(14.dp)).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(head, fontWeight = FontWeight.Bold, color = Color.White, fontSize = 18.sp)
                Spacer(Modifier.height(6.dp))
                Text(text, color = Color.LightGray, fontSize = 15.sp)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    // Uppspelningen gick inte (inte ett stopp från skärmtiden eller en vuxen): felet går att rapportera
                    if (error != null && stopped == null && onReport != null)
                        OutlinedButton(onClick = { report(final = true); onReport() }, modifier = Modifier.height(52.dp).focusRing(RoundedCornerShape(26.dp))) { Text(tr(R.string.feedback_report_problem), fontSize = 17.sp) }
                    Button(onClick = { report(final = true); onClose() }, modifier = Modifier.height(52.dp).focusRequester(closeFocus).focusRing(RoundedCornerShape(26.dp))) { Text(tr(R.string.close), fontSize = 17.sp) }
                }
            }
            // Fjärrkontrollen: fokus på Stäng, så att OK stänger (annars ligger fokus kvar i spelaren bakom)
            LaunchedEffect(head, text) { runCatching { closeFocus.requestFocus() } }
        }
        } // !inPip
    }
}

/**
 * "Tittar du fortfarande?": automatiska starter av nästa avsnitt (nedräkningen i slutet, eftertexterna) sedan någon
 * senast tryckte på fjärrkontrollen eller skärmen (MainActivity), eller pausade eller spolade i spelarens kontroller
 * (SeekingPlayer; inte appens egna hopp eller pausen i slutet), och när det var. Gäller över avsnitten så länge appen
 * kör, som webben under besöket. Regeln (kontots val, autoNext.stillWatching i /playback) är SkipCore.stillWatchingDue.
 */
object StillWatch {
    private val w = SkipCore.Watch(SystemClock.elapsedRealtime())
    fun activity() = w.activity(SystemClock.elapsedRealtime())
    fun auto() = w.auto()
    /** Ska spelaren fråga i stället för att starta nästa avsnitt av sig självt? Utan /playback aldrig. */
    fun due(p: Playback?): Boolean {
        val an = p?.autoNext ?: return false
        return SkipCore.stillWatchingDue(an.stillWatching?.content, an.stillWatchingMinutes?.content, w.count, w.since, SystemClock.elapsedRealtime())
    }
}

/** HDR-typ i statusraden (serverns namn) */
private fun hdrLabel(hdr: String?): String? = when (hdr) {
    "hdr10" -> "HDR10"; "hlg" -> "HLG"; "dovi" -> "Dolby Vision"; else -> hdr?.uppercase()
}

/** Skärmtiden de sista minuterna (tiden kvar och varningen) */
private val LowTime = Color(0xFFFFC857)

private val SPEEDS = listOf(0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)

@Composable
private fun CheckRow(label: String, checked: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = checked, onCheckedChange = { onClick() })
        Spacer(Modifier.width(8.dp))
        Text(label, fontSize = 17.sp)
    }
}

/** Sovtimerns knapp och markeringar: label = minuter kvar, SleepCore.END eller null (av), dim = hur mörk bilden är (0–0,75) */
private data class SleepView(val label: Int?, val countdown: Int?, val dim: Float) {
    companion object { val IDLE = SleepView(null, null, 0f) }
}

/** En rad i sovtimerns val (gör något direkt, inget val att markera) */
@Composable
private fun ActionRow(label: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().focusRing().clickable(onClick = onClick).padding(vertical = 14.dp, horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 17.sp)
    }
}

@Composable
private fun OptionRow(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(selected = selected, onClick = onClick)
        Spacer(Modifier.width(8.dp))
        Text(label, fontSize = 17.sp)
    }
}

private fun fmtTime(s: Double): String {
    val t = s.toInt(); val h = t / 3600; val m = (t % 3600) / 60; val sec = t % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

/**
 * Spelaren som PlayerView (tidslinjen, snabbspolning, fjärrkontrollens media- och pilknappar) styr: varje spolning går
 * först till onSeek, som kan starta om strömmen vid målet i stället (omkodning, SeekCore). Medan en omstart pågår
 * visar tidslinjen målet, och nästa steg räknas därifrån. Paus, spela och spolning här görs av någon som sitter där
 * (appens egna hopp och pauser går direkt till ExoPlayer): räknas som aktivitet för "Tittar du fortfarande?".
 */
@OptIn(UnstableApi::class)
private class SeekingPlayer(p: Player, private val onSeek: State<(Long, Boolean) -> Boolean>, private val pending: LongArray) : ForwardingPlayer(p) {
    private fun pos(): Long = if (pending[0] >= 0) pending[0] else super.getCurrentPosition()
    override fun getCurrentPosition(): Long = pos()
    override fun getContentPosition(): Long = if (pending[0] >= 0) pending[0] else super.getContentPosition()
    override fun play() { StillWatch.activity(); super.play() }
    override fun pause() { StillWatch.activity(); super.pause() }
    override fun setPlayWhenReady(playWhenReady: Boolean) { StillWatch.activity(); super.setPlayWhenReady(playWhenReady) }
    override fun seekTo(positionMs: Long) { StillWatch.activity(); if (!onSeek.value(positionMs, false)) super.seekTo(positionMs) }
    override fun seekTo(mediaItemIndex: Int, positionMs: Long) {
        StillWatch.activity()
        if (mediaItemIndex != currentMediaItemIndex || !onSeek.value(positionMs, false)) super.seekTo(mediaItemIndex, positionMs)
    }
    override fun seekForward() {
        StillWatch.activity()
        val t = SeekCore.stepTarget(pos(), seekForwardIncrement, duration)
        if (!onSeek.value(t, true)) super.seekForward()
    }
    override fun seekBack() {
        StillWatch.activity()
        val t = SeekCore.stepTarget(pos(), -seekBackIncrement, duration)
        if (!onSeek.value(t, true)) super.seekBack()
    }
}

/**
 * X-Seg-Ready ur serverns svar på segmenten (omkodning): vilka segment servern har klara i den pågående körningen, för
 * strömmen (pid) som senast svarade. Läses av onSeek – spolar man dit görs ingen omstart.
 */
@OptIn(UnstableApi::class)
private class SegReady : TransferListener {
    @Volatile private var last: Pair<String, IntRange>? = null
    fun rangeFor(pid: String?): IntRange? = last?.takeIf { pid != null && it.first == pid }?.second
    override fun onTransferInitializing(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {}
    override fun onTransferStart(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {
        val u = dataSpec.uri.toString()
        if (!u.contains("/hls/seg-")) return
        val h = source.responseHeaders.entries.firstOrNull { e -> e.key.equals("X-Seg-Ready", ignoreCase = true) }?.value?.firstOrNull()
        val r = SeekCore.readyRange(h) ?: return
        val pid = SeekCore.pidOf(u) ?: return
        last = pid to r
    }
    override fun onBytesTransferred(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean, bytesTransferred: Int) {}
    override fun onTransferEnd(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {}
}
