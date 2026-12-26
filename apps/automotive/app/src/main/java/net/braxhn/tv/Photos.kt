package net.braxhn.tv

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

// Fotobiblioteket: tidslinjen per månad (nyast först), albumen (bibliotekets mappar) och fotot i helskärm med svep
// (eller pilarna med fjärrkontrollen) mellan fotona. Samma API som webben (server/routes/photos.js); vad profilen får se
// bestämmer servern (en barnprofil ser ett fotobibliotek bara när administratören slagit på det). Appar ser inte
// fotobiblioteken i /api/libraries, så de hämtas från /api/photos/libraries. Reglerna (månader, bildstorlekar, mappar,
// bläddring) står i PhotoCore.kt, samma som Expo- och iPhone-appen. En bild som inte laddas kontrolleras av Coils
// gemensamma interceptor (Home.images, Api.imageFailed). Videoklipp spelas i den vanliga spelaren.

// ---- modeller (matchar server/routes/photos.js, kontraktet i test/contracts/apps.json) ----
@Serializable data class PhotoLib(val id: Int, val name: String, val count: Int? = null)
/** Ett foto i rutnätet: t = tagen (väggklockan som UTC-sekunder), v = videoklipp (d = längd, item = titeln som spelas) */
@Serializable data class PhotoItem(val id: Int, val t: Double? = null, val w: Int = 0, val h: Int = 0, val v: Int? = null, val d: Int? = null, val item: Int? = null, val fav: Int? = null)
/** days = [["2026-12-24", 3], …] – läses som JSON-listor, så att ett trasigt värde bara hoppas över (PhotoCore.months) */
@Serializable data class PhotoTimeline(val days: List<JsonArray> = emptyList(), val total: Int = 0)
@Serializable data class PhotoMonth(val photos: List<PhotoItem> = emptyList())
@Serializable data class PhotoCover(val id: Int)
@Serializable data class PhotoFolder(val name: String, val path: String, val count: Int = 0, val cover: PhotoCover? = null)
@Serializable data class PhotoAlbum(val name: String? = null, val folders: List<PhotoFolder> = emptyList(), val photos: List<PhotoItem> = emptyList())

// Tiden är bildens väggklocka räknad som UTC (server/photos.js) – visas därför med tidszonen UTC, som webben
private val utc: TimeZone = TimeZone.getTimeZone("UTC")
private val monthFmt = SimpleDateFormat("LLLL yyyy", Locale.getDefault()).apply { timeZone = utc }
private val ymFmt = SimpleDateFormat("yyyy-MM", Locale.US).apply { timeZone = utc }
private val whenFmt = SimpleDateFormat("d MMMM yyyy HH:mm", Locale.getDefault()).apply { timeZone = utc }
private fun monthName(ym: String): String = runCatching { monthFmt.format(ymFmt.parse(ym)!!).replaceFirstChar { it.titlecase() } }.getOrDefault(ym)
private fun whenOf(p: PhotoItem): String = p.t?.let { whenFmt.format(Date((it * 1000).toLong())) } ?: ""

/** Adressen till bilden i bredden w, med bildtoken (bilder laddas utan Authorization) */
private fun photoUrl(id: Int, w: Int, tok: String) = Api.url("/api/photos/$id/img", mapOf("w" to w.toString(), "t" to tok))

/** Fotobiblioteken som profilen får se (äldre server eller inget nät: inga) */
suspend fun photoLibraries(): List<PhotoLib> = runCatching { Api.get<List<PhotoLib>>("/api/photos/libraries") }.getOrDefault(emptyList())

/** Ett fotobibliotek: Tidslinje och Album. Med folder en mapp i albumen (egen sida, så att Tillbaka går upp en mapp). */
@Composable
fun PhotosScreen(lib: PhotoLib, folder: String?, push: (Screen) -> Unit) {
    var tab by remember { mutableIntStateOf(0) }
    val crumbs = PhotoCore.crumbs(folder ?: "")
    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
        Text(crumbs.lastOrNull()?.name ?: lib.name, fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(vertical = 12.dp))
        if (folder == null) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(bottom = 10.dp)) {
                FilterChip(selected = tab == 0, onClick = { tab = 0 }, label = { Text(tr(R.string.photos_timeline)) }, modifier = Modifier.focusRing(RoundedCornerShape(8.dp)))
                FilterChip(selected = tab == 1, onClick = { tab = 1 }, label = { Text(tr(R.string.photos_albums)) }, modifier = Modifier.focusRing(RoundedCornerShape(8.dp)))
            }
        } else {
            Text((listOf(lib.name) + crumbs.map { it.name }).joinToString(" › "), color = Color.Gray, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(bottom = 10.dp))
        }
        if (folder == null && tab == 0) PhotoTimelineGrid(lib, push) else PhotoAlbumGrid(lib, folder ?: "", push)
    }
}

/** Rutornas minsta bredd: större på TV (läses på avstånd) */
@Composable
private fun cellMin() = if (isTv(LocalContext.current)) 200.dp else 110.dp

/** Bredden att be servern om: rutorna blir upp till dubbelt så breda som minsta storleken */
@Composable
private fun thumbWidth(): Int { val d = LocalDensity.current; return PhotoCore.width((cellMin().value * 2 * d.density).toDouble()) }

/** Tidslinjen: en rubrik per månad och fotona under den. En månads foton hämtas när rubriken kommer i bild. */
@Composable
private fun PhotoTimelineGrid(lib: PhotoLib, push: (Screen) -> Unit) {
    var months by remember(lib.id) { mutableStateOf<List<PhotoCore.Month>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val loaded = remember(lib.id) { mutableStateMapOf<String, List<PhotoItem>>() }
    val failed = remember(lib.id) { mutableStateMapOf<String, String>() }
    LaunchedEffect(lib.id, attempt) {
        error = null
        Api.refreshImageToken()
        try {
            val t = Api.get<PhotoTimeline>("/api/photos/lib/${lib.id}/timeline")
            months = PhotoCore.months(t.days.map { a ->
                ((a.getOrNull(0) as? JsonPrimitive)?.contentOrNull ?: "") to ((a.getOrNull(1) as? JsonPrimitive)?.intOrNull ?: 0)
            })
        } catch (e: Exception) { error = e.message ?: e.toString() }
    }
    val m = months ?: return if (error != null) ErrorRetry(error ?: "") { attempt++ } else Loading()
    if (m.isEmpty()) { ErrorText(tr(R.string.photos_empty)); return }
    val tok = Api.imageToken.collectAsState().value
    val w = thumbWidth()
    LazyVerticalGrid(GridCells.Adaptive(cellMin()), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalArrangement = Arrangement.spacedBy(3.dp),
        contentPadding = PaddingValues(bottom = 24.dp)) {
        for (month in m) {
            item(key = "h" + month.ym, span = { GridItemSpan(maxLineSpan) }) {
                // Månaden hämtas när rubriken ritas (rutnätet ritar bara det som syns)
                LaunchedEffect(month.ym, failed[month.ym]) {
                    if (loaded[month.ym] == null && failed[month.ym] == null) {
                        try { loaded[month.ym] = Api.get<PhotoMonth>("/api/photos/lib/${lib.id}/month/${month.ym}").photos }
                        catch (e: Exception) { failed[month.ym] = e.message ?: e.toString() }
                    }
                }
                Row(verticalAlignment = Alignment.Bottom, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp)) {
                    Text(monthName(month.ym), fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.width(10.dp))
                    Text(plural(R.plurals.photos_n, month.count), color = Color.Gray, fontSize = 14.sp)
                }
            }
            val photos = loaded[month.ym]
            val err = failed[month.ym]
            if (err != null) item(key = "e" + month.ym, span = { GridItemSpan(maxLineSpan) }) {
                TextButton(onClick = { failed.remove(month.ym) }, modifier = Modifier.focusRing()) { Text(err + " " + tr(R.string.retry)) }
            } else if (photos == null) item(key = "p" + month.ym, span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(120.dp)) }
            else itemsIndexed(photos, key = { _, p -> p.id }) { i, p -> PhotoCell(p, w, tok) { push(Screen.PhotoView(photos, i)) } }
        }
    }
}

/** En mapp i albumen: undermapparna (omslag, namn och antal) och fotona direkt i mappen */
@Composable
private fun PhotoAlbumGrid(lib: PhotoLib, folder: String, push: (Screen) -> Unit) {
    var album by remember(lib.id, folder) { mutableStateOf<PhotoAlbum?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(lib.id, folder, attempt) {
        error = null
        Api.refreshImageToken()
        try { album = Api.get<PhotoAlbum>("/api/photos/lib/${lib.id}/albums", mapOf("folder" to folder)) }
        catch (e: Exception) { error = e.message ?: e.toString() }
    }
    val a = album ?: return if (error != null) ErrorRetry(error ?: "") { attempt++ } else Loading()
    if (a.folders.isEmpty() && a.photos.isEmpty()) { ErrorText(tr(R.string.photos_albums_empty)); return }
    val tok = Api.imageToken.collectAsState().value
    val w = thumbWidth()
    LazyVerticalGrid(GridCells.Adaptive(cellMin()), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalArrangement = Arrangement.spacedBy(3.dp),
        contentPadding = PaddingValues(bottom = 24.dp)) {
        items(a.folders, key = { "f" + it.path }, span = { GridItemSpan(maxLineSpan) }) { f ->
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).focusRing().clickable { push(Screen.Photos(lib, f.path)) }.padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(64.dp).clip(RoundedCornerShape(8.dp)).background(Surface2), contentAlignment = Alignment.Center) {
                    val c = f.cover
                    if (c != null && tok != null) AsyncImage(photoUrl(c.id, 240, tok), null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    else Icon(Icons.Filled.Folder, null, tint = Color.Gray)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(f.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(plural(R.plurals.photos_n, f.count), color = Color.Gray, fontSize = 14.sp)
                }
            }
        }
        itemsIndexed(a.photos, key = { _, p -> p.id }) { i, p -> PhotoCell(p, w, tok) { push(Screen.PhotoView(a.photos, i)) } }
    }
}

/** En kvadratisk miniatyr (videoklipp med en liten spelknapp) */
@Composable
private fun PhotoCell(p: PhotoItem, w: Int, tok: String?, onClick: () -> Unit) {
    Box(Modifier.aspectRatio(1f).clip(RoundedCornerShape(2.dp)).background(Surface2).focusRing(RoundedCornerShape(2.dp)).clickable(onClick = onClick)) {
        if (tok != null) AsyncImage(photoUrl(p.id, w, tok), whenOf(p), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        if (p.v != null) Icon(Icons.Filled.PlayArrow, null, tint = Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).padding(4.dp).background(Color(0x99000000), RoundedCornerShape(4.dp)).size(18.dp))
    }
}

/** Fotot i helskärm: svep (eller pilarna) mellan fotona i månaden eller mappen, datum och nummer överst */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PhotoViewScreen(s: Screen.PhotoView, onClose: () -> Unit, push: (Screen) -> Unit) {
    val photos = s.photos
    if (photos.isEmpty()) { LaunchedEffect(Unit) { onClose() }; return }
    val pager = rememberPagerState(initialPage = s.index.coerceIn(0, photos.lastIndex)) { photos.size }
    val scope = rememberCoroutineScope()
    val tok = Api.imageToken.collectAsState().value
    val d = LocalDensity.current
    val w = PhotoCore.width((1280 * d.density).toDouble())
    fun go(delta: Int) { PhotoCore.step(pager.currentPage, photos.size, delta)?.let { scope.launch { pager.animateScrollToPage(it) } } }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { photos[it].id }) { page ->
            val p = photos[page]
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (tok != null) AsyncImage(photoUrl(p.id, w, tok), whenOf(p), contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
                val item = p.item
                if (p.v != null && item != null) {
                    IconButton(onClick = { push(Screen.Play(item, 0.0, null, null)) }, modifier = Modifier.size(80.dp).focusRing(CircleShape)) {
                        Icon(Icons.Filled.PlayCircle, tr(R.string.photos_play_video), tint = Color.White, modifier = Modifier.size(72.dp))
                    }
                }
            }
        }
        val cur = photos.getOrNull(pager.currentPage)
        Row(Modifier.fillMaxWidth().background(Color(0x73000000)).padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Filled.Close, tr(R.string.close), tint = Color.White) }
            Text(cur?.let { whenOf(it) } ?: "", color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text("${pager.currentPage + 1} / ${photos.size}", color = Color.LightGray, fontSize = 14.sp, modifier = Modifier.padding(end = 8.dp))
        }
        if (PhotoCore.step(pager.currentPage, photos.size, -1) != null) {
            IconButton(onClick = { go(-1) }, modifier = Modifier.align(Alignment.CenterStart).padding(8.dp).background(Color(0x66000000), CircleShape).focusRing(CircleShape)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, tr(R.string.photos_previous), tint = Color.White)
            }
        }
        if (PhotoCore.step(pager.currentPage, photos.size, 1) != null) {
            IconButton(onClick = { go(1) }, modifier = Modifier.align(Alignment.CenterEnd).padding(8.dp).background(Color(0x66000000), CircleShape).focusRing(CircleShape)) {
                Icon(Icons.AutoMirrored.Filled.ArrowForward, tr(R.string.photos_next), tint = Color.White)
            }
        }
    }
}
