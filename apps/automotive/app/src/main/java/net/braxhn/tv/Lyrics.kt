package net.braxhn.tv

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.session.MediaController
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

// Låttexten till låten som spelas i appens ljudspelare (MusicService), som webben och Expo-appen: synkad text följer
// låten (raden markeras 0,2 s före sin tid), rullar man själv följer den inte på 4 s, och ett tryck på en rad spolar dit.
// Sidan nås från sidomenyn medan en låt spelas (MusicService.nowTrack). Reglerna står i LyricsCore.kt (JVM-test).
// I bilen visar systemet inte appens sidor under körning, så texten syns bara när bilen står still.

@Composable
fun LyricsScreen() {
    val ctx = LocalContext.current
    var controller by remember { mutableStateOf<MediaController?>(null) }
    var trackId by remember { mutableStateOf<Int?>(null) }
    var title by remember { mutableStateOf("") }
    var artist by remember { mutableStateOf("") }
    var pos by remember { mutableDoubleStateOf(Double.NaN) }
    var connected by remember { mutableStateOf(false) }
    // Låten och var i låten spelaren är (MediaController anropas på huvudtråden, som LaunchedEffect)
    LaunchedEffect(Unit) {
        val c = try { AudioRemote.connect(ctx) } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        controller = c; connected = true
        if (c == null) return@LaunchedEffect
        while (true) {
            trackId = LyricsCore.trackIdOf(c.currentMediaItem?.mediaId)
            title = c.mediaMetadata.title?.toString().orEmpty()
            artist = c.mediaMetadata.artist?.toString().orEmpty()
            pos = if (c.currentMediaItem != null) c.currentPosition / 1000.0 else Double.NaN
            delay(250)
        }
    }

    var lyrics by remember { mutableStateOf<Lyrics?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(trackId, attempt) {
        lyrics = null; error = null
        val id = trackId ?: return@LaunchedEffect
        try { lyrics = LyricsCore.parse(Api.requestPublic("/api/music/tracks/$id/lyrics", "GET", emptyMap(), null)) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = str(R.string.lyrics_failed) }
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 24.dp)) {
        Text(tr(R.string.lyrics_title), fontSize = 26.sp, fontWeight = FontWeight.Bold)
        if (trackId != null && title.isNotEmpty()) {
            Text(listOf(title, artist).filter { it.isNotEmpty() }.joinToString(" · "), color = Color.Gray, fontSize = 15.sp,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp, bottom = 12.dp))
        } else Spacer(Modifier.height(12.dp))
        val ly = lyrics
        when {
            !connected -> Loading()
            trackId == null -> ErrorText(tr(R.string.lyrics_nothing_playing))
            error != null -> ErrorRetry(error!!) { attempt++ }
            ly == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator(); Text(tr(R.string.lyrics_loading), color = Color.Gray)
                }
            }
            LyricsCore.state(ly) == LyricsCore.State.INSTRUMENTAL -> ErrorText(tr(R.string.lyrics_instrumental))
            LyricsCore.state(ly) == LyricsCore.State.NONE -> ErrorText(tr(R.string.lyrics_none))
            else -> LyricsList(ly, LyricsCore.activeLine(ly, pos)) { t -> controller?.seekTo((t * 1000).toLong()) }
        }
    }
}

@Composable
private fun LyricsList(ly: Lyrics, active: Int, onSeek: (Double) -> Unit) {
    val list = rememberLazyListState()
    // Har man själv rullat följer texten inte låten på en stund (LyricsCore.follow)
    var manualAt by remember(ly) { mutableLongStateOf(0L) }
    var autoScroll by remember { mutableStateOf(false) }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress && !autoScroll) manualAt = System.currentTimeMillis() }
    LaunchedEffect(ly, active) {
        if (active < 0 || !LyricsCore.follow(manualAt, System.currentTimeMillis())) return@LaunchedEffect
        autoScroll = true
        try { list.animateScrollToItem((active - 2).coerceAtLeast(0)) } finally { autoScroll = false }
    }
    val seekLabel = tr(R.string.lyrics_seek)
    LazyColumn(state = list, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp)) {
        itemsIndexed(ly.lines) { i, line ->
            val target = LyricsCore.seekTarget(ly, i)
            val now = i == active
            val click = if (target != null) Modifier.focusRing().clickable(onClickLabel = seekLabel) { manualAt = 0L; onSeek(target) } else Modifier
            Text(line.text.ifEmpty { "♪" }, modifier = Modifier.fillMaxWidth().then(click).padding(vertical = 8.dp, horizontal = 4.dp),
                fontSize = if (now) 24.sp else 20.sp, fontWeight = if (now) FontWeight.Bold else FontWeight.Normal,
                color = when { now -> Accent; ly.synced && i < active -> Color.Gray; else -> Color.White })
        }
        if (ly.source == "lrclib") item {
            Text(tr(R.string.lyrics_source_lrclib), color = Color.Gray, fontSize = 13.sp, modifier = Modifier.padding(top = 16.dp))
        }
    }
}
