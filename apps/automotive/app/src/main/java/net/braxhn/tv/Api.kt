package net.braxhn.tv

import android.app.Application
import android.content.Context
import android.media.MediaCodecList
import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

@Serializable data class ListenPrefs(val normalize: Boolean = true, val skipBack: Int = 15, val skipForward: Int = 30, val skipSilence: Boolean = false)

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Strings.init(this); Api.init(this); Home.init(this)
        OfflineSync.init(this); Downloads.init(this); AudioDownloads.init(this) // nedladdningarna behöver profilen ur OfflineSync, ljudet mapparna
    }
}

// ---------- modeller (matchar serverns JSON) ----------

@Serializable data class UserInfo(val id: Int, val name: String, @SerialName("is_admin") val isAdmin: Int = 0, val kid: Boolean = false, val canDownload: Boolean = true)
@Serializable data class ServerStatus(val needsSetup: Boolean = false, val version: String = "", val user: UserInfo? = null, val donateUrl: String? = null)
@Serializable data class LoginResponse(val token: String, val user: UserInfo)
@Serializable data class Library(val id: Int, val name: String, val type: String, val count: Int? = null)
@Serializable data class Marker(val start: Double, val end: Double)

@Serializable data class AudioStream(
    val index: Int, val codec: String? = null, val lang: String? = null, val title: String? = null,
    val channels: Int? = null, val default: Boolean? = null, val vi: Boolean? = null, val comment: Boolean? = null
) {
    val label: String get() = listOfNotNull(lang?.uppercase() ?: str(R.string.audio), title, codec?.uppercase(), channels?.let { "${it}ch" }, if (isAudioDesc && title?.contains("syntolk", true) != true) str(R.string.audio_description) else null).joinToString(" · ")
}

@Serializable data class SubtitleTrack(
    val id: String, val label: String, val lang: String? = null, val forced: Boolean? = null, val bitmap: Boolean? = null
)

@Serializable data class CastMember(val id: Int, val name: String, val role: String = "cast", val character: String? = null)

/** Rollistan som en textrad, t.ex. "Regi: X · Medverkande: A, B, C" (null om den saknas) */
fun castLine(cast: List<CastMember>?): String? {
    if (cast.isNullOrEmpty()) return null
    val lead = cast.filter { it.role != "cast" }.map { it.name }.distinct()
    val actors = cast.filter { it.role == "cast" }.take(8).map { it.name }
    val parts = mutableListOf<String>()
    if (lead.isNotEmpty()) parts.add(str(if (cast.any { it.role == "creator" }) R.string.cast_created_by else R.string.cast_director, lead.joinToString(", ")))
    if (actors.isNotEmpty()) parts.add(str(R.string.cast_actors, actors.joinToString(", ")))
    return if (parts.isEmpty()) null else parts.joinToString("  ·  ")
}

@Serializable data class ItemRef(val id: Int, val season: Int? = null, val episode: Int? = null, val position: Double? = null)

@Serializable data class MediaItem(
    val id: Int, val kind: String, val title: String, val year: Int? = null,
    val poster: Boolean = false, val backdrop: Boolean = false, val thumb: Boolean = false,
    val duration: Double? = null, val rating: Double? = null, val overview: String? = null, val hdr: String? = null,
    val season: Int? = null, val episode: Int? = null, val show: Int? = null, val showTitle: String? = null,
    val position: Double? = null, val watched: Boolean? = null, val episodes: Int? = null, val watchedEpisodes: Int? = null,
    val intro: Marker? = null, val credits: Double? = null,
    val children: List<MediaItem>? = null, val next: ItemRef? = null,
    val audio: List<AudioStream>? = null, val subtitles: List<SubtitleTrack>? = null,
    /** Ljudspåret som profilens val ger (index i audio; saknas hos äldre servrar) */
    val defaultAudio: Int? = null,
    val nextId: Int? = null, val prevId: Int? = null,
    /** Kortet i slutet: namn, nummer och bild för nästa avsnitt (NextCardCore.kt; saknas hos äldre servrar) */
    val nextEpisode: NextEpisode? = null,
    val cast: List<CastMember>? = null, val inWatchlist: Boolean? = null, val onThisDay: DayNote? = null, val userRating: Double? = null, val extras: List<ExtraFile>? = null, val theme: ThemeInfo? = null,
    /** Speltid före start i hela sekunder (RuntimeCore.kt): runtime på filmer och avsnitt, episodeRuntime (medianen) och
     *  antal säsonger på serier. Saknas när längden är okänd och hos äldre servrar */
    val runtime: Int? = null, val episodeRuntime: Int? = null, val seasons: Int? = null,
    /** Förhandsbilder vid spolning finns (/api/items/:id/trickplay, TrickCore.kt; saknas hos äldre servrar) */
    val trickplay: Boolean? = null
) {
    val isShow get() = kind == "show"
    val isEpisode get() = kind == "episode"
    val sxe: String get() = if (season != null && episode != null) "S%02dE%02d".format(season, episode) else ""
    val progress: Float get() = if (position != null && duration != null && duration > 0) (position / duration).toFloat().coerceIn(0f, 1f) else 0f
    val subtitleLine: String get() = when {
        isEpisode -> listOfNotNull(showTitle, sxe).joinToString(" · ")
        isShow -> listOfNotNull(year?.toString(), episodes?.let { plural(R.plurals.episodes_n, it) }).joinToString(" · ")
        else -> listOfNotNull(year?.toString(), RuntimeCore.lengthText(runtimeInfo(), runtimeWords()).ifEmpty { null }).joinToString(" · ")
    }
    /** Längden, och tid kvar med sluttid när titeln är påbörjad och inte sedd (filmer och avsnitt) */
    fun runtimeInfo(nowMs: Long = System.currentTimeMillis()): RuntimeCore.Info? = RuntimeCore.info(runtime, duration, position, watched, nowMs)
}

@Serializable data class HomeRow(val library: Library, val title: String, val items: List<MediaItem>)
@Serializable data class HomeResponse(@SerialName("continue") val continueWatching: List<MediaItem>, val rows: List<HomeRow>,
    /** Nya avsnitt av serier man följer (saknas hos äldre servrar) */
    val forYou: List<MediaItem> = emptyList())
@Serializable data class LibraryItems(val library: Library, val items: List<MediaItem>)
@Serializable data class PlaybackSubtitle(val id: String, val label: String, val lang: String? = null, val url: String, val syncable: Boolean? = null, val source: String? = null)
@Serializable data class Playback(
    val mode: String, val url: String, val reasons: List<String> = emptyList(), val subtitles: List<PlaybackSubtitle> = emptyList(),
    val intro: Marker? = null, val recap: Marker? = null, val credits: Double? = null, val duration: Double? = null, val quality: String? = null,
    val remote: Boolean? = null, val tonemap: Boolean? = null,
    val chapters: List<Chapter> = emptyList(), val audio: List<AudioStream> = emptyList(), val audioSelected: String? = null, val preroll: List<PrerollEntry> = emptyList(), val filter: FamilyPlan? = null, val subAutoSync: Boolean? = null,
    /** Kontots val: hoppa över delarna av sig självt och spela nästa avsnitt automatiskt (saknas hos äldre servrar) */
    val autoSkip: AutoSkip? = null, val autoNext: AutoNext? = null
) {
    /** Delarna och valen för SkipCore (knapparna, nedräkningen och förvärmningen i PlayerScreen.kt) */
    val marks: SkipCore.Marks get() = SkipCore.Marks(
        recap?.let { m -> SkipCore.Part(m.start, m.end) }, intro?.let { m -> SkipCore.Part(m.start, m.end) }, credits,
        setOfNotNull(SkipCore.Kind.RECAP.takeIf { autoSkip?.recap == true }, SkipCore.Kind.INTRO.takeIf { autoSkip?.intro == true },
            SkipCore.Kind.CREDITS.takeIf { autoSkip?.credits == true }))
}
@Serializable data class AutoSkip(val intro: Boolean? = null, val recap: Boolean? = null, val credits: Boolean? = null)
/**
 * countdown: sekunder (0–60); läses som text, så att både tal och text tas emot (SkipCore.next). stillWatching: fråga
 * "Tittar du fortfarande?" efter så många automatiska avsnitt i rad (0 = aldrig), stillWatchingMinutes: eller efter så
 * många minuter utan aktivitet (SkipCore.stillWatchingDue; saknas hos äldre servrar, då frågar appen aldrig)
 */
@Serializable data class AutoNext(val enabled: Boolean? = null, val countdown: JsonPrimitive? = null,
    val stillWatching: JsonPrimitive? = null, val stillWatchingMinutes: JsonPrimitive? = null)
@Serializable data class Chapter(val start: Double, val end: Double, val title: String)

class ApiException(msg: String, val need2fa: Boolean = false, val needPassword: Boolean = false, val code: Int = 0) : IOException(msg)

@Serializable data class TokenResponse(val token: String, val ttl: Int? = null)

// ---------- klient ----------

object Api {
    /** Lever hela appens livstid – används för rapporter som måste gå iväg även när en vy stängs. */
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var ctx: Context
    val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private val prefs get() = ctx.getSharedPreferences("braxhn", Context.MODE_PRIVATE)

    /** Adressen som används just nu: den sparade, eller serverns hemadress när appen är hemma (Hemma.kt) */
    val server = MutableStateFlow("")
    /** Adressen som användaren sparade (inloggningen) – ändras inte av hemadressen */
    @Volatile var saved = ""
    val token = MutableStateFlow<String?>(null)
    /** Kortlivad token som bara gäller bilder – kontots token skickas aldrig i URL:er. Sparas per server och profil
     *  (ImageTokenCore.kt) och förnyas bara när den snart går ut eller servern svarar 401 på en bild. */
    val imageToken = MutableStateFlow<String?>(null)
    /** När bildtoken i minnet slutar gälla (ms) och vems den är ("server profil") */
    @Volatile private var imageTokenUntil = 0L
    @Volatile private var imageTokenOwner: String? = null
    /** Flera vyer frågar samtidigt vid start – bara en hämtning åt gången */
    private val imageTokenLock = Mutex()
    @Volatile private var imageCheckedAt = 0L
    var quality: String
        get() = prefs.getString("quality", "auto") ?: "auto"
        set(v) { prefs.edit().putString("quality", v).apply() }
    var subtitleLang: String
        get() = prefs.getString("sublang", "") ?: ""
        set(v) { prefs.edit().putString("sublang", v).apply() }

    // ---- lyssningsinställningar (sparas per användare på servern, cachas här för musiktjänsten) ----
    val skipBackChoices = listOf(5, 10, 15, 30, 45, 60)
    val skipForwardChoices = listOf(10, 15, 30, 45, 60, 90)
    val skipBack: Int get() = prefs.getInt("skipBack", 15).takeIf { it in skipBackChoices } ?: 15
    val skipForward: Int get() = prefs.getInt("skipForward", 30).takeIf { it in skipForwardChoices } ?: 30
    val skipSilence: Boolean get() = prefs.getBoolean("skipSilence", false)
    val normalize: Boolean get() = prefs.getBoolean("normalize", true)

    private fun storeListenPrefs(p: ListenPrefs) {
        prefs.edit().putInt("skipBack", p.skipBack).putInt("skipForward", p.skipForward)
            .putBoolean("skipSilence", p.skipSilence).putBoolean("normalize", p.normalize).apply()
    }

    /** Läser lyssningsinställningarna från servern (tyst vid fel – de cachade värdena gäller då). */
    suspend fun refreshListenPrefs() {
        if (token.value == null) return
        runCatching { get<ListenPrefs>("/api/me/listening") }.getOrNull()?.let { storeListenPrefs(it) }
    }

    /** Sparar ändrade lyssningsinställningar på servern och lokalt. */
    suspend fun saveListenPrefs(body: JsonObject) {
        val p = json.decodeFromString<ListenPrefs>(request("/api/me/listening", "PUT", body = body))
        storeListenPrefs(p)
    }

    fun init(c: Context) {
        ctx = c.applicationContext
        server.value = prefs.getString("server", "") ?: ""; saved = server.value
        token.value = prefs.getString("token", null)
    }

    fun normalize(input: String): String {
        // Utan schema: ett domännamn (t.ex. BraXhn Relay eller Let's Encrypt) får https, en IP-adress,
        // ett datornamn eller *.local i hemnätet får http och port 8420. Med schema används adressen
        // som den är (http utan port får 8420 som förut). Tolkningen finns i serverAddress() i Net.kt,
        // så att raderna här (och hänvisningarna i test/contracts/apps.json) står kvar.
        return serverAddress(input)
    }

    fun url(path: String, query: Map<String, String?> = emptyMap(), base: String = server.value): String {
        val b = Uri.parse(base + path).buildUpon()
        query.forEach { (k, v) -> if (v != null) b.appendQueryParameter(k, v) }
        return b.build().toString()
    }

    fun absolute(relative: String) = server.value + relative
    /** Med den sparade adressen: för adresser som lämnas till systemet (nedladdningar, Fortsätt titta, bilens mediaspelare) */
    fun savedAbsolute(relative: String) = saved + relative

    fun imageUrl(item: MediaItem, landscape: Boolean = false, base: String = server.value): String? {
        val type = if (landscape) when { item.thumb -> "thumb"; item.backdrop -> "backdrop"; item.poster -> "poster"; else -> null }
                   else when { item.poster -> "poster"; item.thumb -> "thumb"; else -> null }
        val t = imageToken.value ?: return null
        return type?.let { url("/api/image/${item.id}/$it", mapOf("t" to t), base) }
    }

    // base: en bestämd adress (provet mot den sparade); utan base används adressen som gäller nu, med ett nytt försök
    // via den sparade adressen när hemadressen inte svarar
    private suspend fun request(path: String, method: String = "GET", query: Map<String, String?> = emptyMap(), body: JsonObject? = null, base: String? = null): String =
        withContext(Dispatchers.IO) {
            val from = base ?: Home.base()
            val c = URL(url(path, query, from)).openConnection() as HttpURLConnection
            try {
                c.requestMethod = method
                c.connectTimeout = 15000; c.readTimeout = 30000
                token.value?.let { c.setRequestProperty("Authorization", "Bearer $it") }; c.setRequestProperty("Accept-Language", acceptLanguage())
                if (body != null) {
                    c.doOutput = true
                    c.setRequestProperty("Content-Type", "application/json")
                    c.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                val code = c.responseCode
                val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
                if (code == 401 && token.value != null && path != "/api/login" && path != "/api/media-token" && path != "/api/profiles/switch") { clearLogin(); throw ApiException(str(R.string.err_logged_out)) }
                if (code !in 200..299) {
                    val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
                    val msg = obj?.get("error")?.jsonPrimitive?.content
                    val need2fa = obj?.get("need2fa")?.jsonPrimitive?.content == "true"
                    throw ApiException(msg ?: httpErrorText(code), need2fa, obj?.get("needPassword")?.jsonPrimitive?.content == "true", code)
                }
                text
            } catch (e: IOException) {
                if (e is ApiException) throw e
                // Hemadressen svarar inte längre (t.ex. utanför hemmet nu): tillbaka till den sparade och ett nytt försök
                if (base == null && Home.failed(from)) return@withContext request(path, method, query, body)
                throw netError(e)
            } finally { c.disconnect() }
        }

    suspend inline fun <reified T> get(path: String, query: Map<String, String?> = emptyMap()): T =
        json.decodeFromString(requestPublic(path, "GET", query, null))

    suspend fun post(path: String, body: JsonObject = JsonObject(emptyMap())): String = request(path, "POST", body = body)

    // Publik wrapper så att inline-funktionen ovan kan anropa den privata
    suspend fun requestPublic(path: String, method: String, query: Map<String, String?>, body: JsonObject?) = request(path, method, query, body)

    /** GET /api/local från den sparade adressen: hemadresserna och provet (Hemma.kt) */
    suspend fun localInfo(base: String): LocalInfo = json.decodeFromString(request("/api/local", base = base))

    suspend fun login(serverInput: String, name: String, password: String, code: String? = null) {
        Home.reset(); server.value = normalize(serverInput)
        val st: ServerStatus = get("/api/status")
        if (st.needsSetup) throw ApiException(str(R.string.err_not_setup))
        val r: LoginResponse = json.decodeFromString(request("/api/login", "POST", body = buildJsonObject {
            put("name", name); put("password", password); put("app", true)
            if (!code.isNullOrBlank()) put("code", code.trim())
        }))
        prefs.edit().putString("server", server.value).putString("token", r.token).apply(); saved = server.value
        token.value = r.token; OfflineSync.rememberUser(r.user.id); Downloads.open() // ny inloggning: profilen är känd
        refreshImageToken(); Session.refresh(); Home.check(force = true)
    }

    /**
     * Ser till att det finns en bildtoken som gäller minst ett dygn till: den i minnet, den sparade för servern och
     * profilen, annars en ny från servern (som sparas). force = den som används fungerar inte längre (401 på en bild).
     * Vid start innan /api/status svarat: profilen som inloggningen hörde till senast, annars den som använde bildtoken senast.
     */
    suspend fun refreshImageToken(force: Boolean = false) { imageTokenLock.withLock { loadImageToken(force) } }

    private suspend fun loadImageToken(force: Boolean) {
        val tok = token.value ?: return
        val base = saved.takeIf { it.isNotEmpty() } ?: return
        val key = ImageTokenBook.key(base)
        val book = ImageTokenBook.decode(prefs.getString(key, null))
        var uid = OfflineSync.uidFor(OfflineSync.fp(tok))
        // Första gången och profilen okänd (t.ex. /api/status misslyckades vid start): fråga servern
        if (uid == null && book.last == null) {
            runCatching { get<ServerStatus>("/api/status") }.getOrNull()?.user?.let { if (token.value == tok) OfflineSync.rememberUser(it.id) }
            uid = OfflineSync.uidFor(OfflineSync.fp(tok))
        }
        val user = uid ?: book.last ?: return
        if (saved != base || token.value != tok) return
        val owner = "$base $user"
        when (val pick = ImageTokens.pick(book, user, owner, imageTokenOwner, imageTokenUntil, System.currentTimeMillis(), force)) {
            ImageTokens.Pick.Keep -> {}
            is ImageTokens.Pick.Saved -> {
                imageTokenUntil = pick.token.until; imageTokenOwner = owner; imageToken.value = pick.token.token
                if (book.last != user) prefs.edit().putString(key, book.copy(last = user).encoded()).apply()
            }
            ImageTokens.Pick.Fetch -> {
                // En annan profils token visas inte medan den nya hämtas
                if (imageTokenOwner != owner) { imageToken.value = null; imageTokenOwner = null; imageTokenUntil = 0L }
                val r = runCatching { json.decodeFromString<TokenResponse>(post("/api/media-token")) }.getOrNull() ?: return
                // Servern eller profilen byttes medan token hämtades: den hör inte till det som gäller nu
                if (saved != base || token.value != tok || (OfflineSync.uidFor(OfflineSync.fp(tok)) ?: user) != user) return
                val now = System.currentTimeMillis()
                val until = ImageTokenBook.until(r.ttl, now)
                val next = ImageTokenBook.decode(prefs.getString(key, null)).storing(r.token, until, user, now)
                prefs.edit().putString(key, next.encoded()).apply()
                imageTokenUntil = until; imageTokenOwner = owner; imageToken.value = r.token
            }
        }
    }

    /**
     * En bild gick inte att ladda (Home.images): fråga servern om det var bildtoken (401, t.ex. utknuffad av taket på
     * 50 per användare) och hämta då en ny. Högst en kontroll i minuten (ImageTokens.shouldCheck).
     */
    fun imageFailed(url: String) {
        val tok = imageToken.value
        if (!ImageTokens.shouldCheck(url, tok, imageCheckedAt, System.currentTimeMillis())) return
        imageCheckedAt = System.currentTimeMillis()
        appScope.launch {
            val code = runCatching {
                val c = URL(Home.rewrite(url)).openConnection() as HttpURLConnection
                try { c.connectTimeout = 15000; c.readTimeout = 15000; c.instanceFollowRedirects = false; c.responseCode } finally { c.disconnect() }
            }.getOrNull()
            if (code == 401 && imageToken.value == tok) refreshImageToken(force = true)
        }
    }

    fun clearLogin() {
        // De sparade bildtoken för servern tas också bort (som iOS- och Expo-appens utloggning)
        prefs.edit().remove("token").remove(ImageTokenBook.key(saved)).apply(); Session.reset(); Home.leave(); Home.reset()
        token.value = null; Downloads.open() // nedladdningarna ligger kvar och syns igen när profilen loggar in
        imageToken.value = null; imageTokenOwner = null; imageTokenUntil = 0L
    }

    suspend fun logout() { // nedladdningarna hör till inloggningen: positioner skickas först, sedan tas allt nedladdat bort
        runCatching { OfflineSync.flushAwait() }; runCatching { post("/api/logout") }; Downloads.removeServer(saved)
        clearLogin()
    }

    /** Vilka format den här enheten avkodar själv (resten remuxas/omkodas av servern). */
    /** Enhetens avkodare ändras inte under körning – räkna upp dem en gång (MediaCodecList är långsam). */
    private val decoderTypes: Set<String> by lazy {
        runCatching {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }.flatMap { it.supportedTypes.toList() }.map { it.lowercase() }.toSet()
        }.getOrDefault(emptySet())
    }

    fun capabilities(audio: Int?, sub: SubtitleTrack?): Map<String, String?> {
        val types = decoderTypes
        val v = mutableListOf("h264")
        if ("video/hevc" in types) v += "hevc"
        if ("video/x-vnd.on2.vp9" in types) v += "vp9"
        if ("video/av01" in types) v += "av1"
        // Dolby/DTS/TrueHD: egen avkodare eller bitström till förstärkaren (TvOutput) – då skickas ljudet orört
        val a = mutableListOf("aac", "mp3", "opus", "flac", "vorbis") + TvOutput.surroundCodecs(ctx, types)
        // hdr/hdrt/dv efter skärmen; atrack=1: spelaren väljer ljudspår själv i direktuppspelning; exo=1: ExoPlayer (öppen GOP, stream.js decide)
        return mapOf(
            "c" to "mp4,mkv,webm", "v" to v.joinToString(","), "a" to a.joinToString(","), "atrack" to "1", "exo" to "1",
            "q" to quality.takeIf { it != "auto" }, "audio" to audio?.toString(),
            "sub" to sub?.takeIf { it.bitmap == true }?.id
        ) + TvOutput.hdrQuery(ctx, types)
    }

    suspend fun reportProgress(id: Int, position: Double, duration: Double): ProgressResult? {
        return runCatching { json.decodeFromString<ProgressResult>(post("/api/items/$id/progress", buildJsonObject { put("position", position); put("duration", duration) })) }.getOrNull()
    }
    suspend fun setWatched(id: Int, watched: Boolean) {
        post("/api/items/$id/watched", buildJsonObject { put("watched", JsonPrimitive(watched)) })
    }

    // ---- inloggning med kod (sist i objektet så att radhänvisningarna i test/contracts/apps.json står kvar) ----

    /** Startar inloggning med kod: servern ger en sexsiffrig kod som godkänns från en inloggad telefon eller dator. */
    suspend fun startQuickConnect(serverInput: String): QuickConnectStart {
        Home.reset(); server.value = normalize(serverInput)
        val st: ServerStatus = get("/api/status")
        if (st.needsSetup) throw ApiException(str(R.string.err_not_setup))
        val pm = ctx.packageManager
        val kind = when {
            pm.hasSystemFeature("android.hardware.type.automotive") -> str(R.string.device_car)
            pm.hasSystemFeature("android.software.leanback") -> "Google TV"
            else -> "Android"
        }
        return json.decodeFromString<QuickConnectStart>(request("/api/quickconnect", "POST", body = buildJsonObject {
            put("app", true); put("name", android.os.Build.MODEL ?: kind); put("device", kind)
        }))
    }

    /** Frågar om koden har godkänts. Vid "approved" sparas token som vid vanlig inloggning. Returnerar status. */
    suspend fun pollQuickConnect(secret: String): String {
        val r: QuickConnectPoll = get("/api/quickconnect/$secret")
        val t = r.token
        if (r.status == "approved" && t != null) {
            prefs.edit().putString("server", server.value).putString("token", t).apply(); saved = server.value
            token.value = t; r.user?.let { OfflineSync.rememberUser(it.id) }; Downloads.open()
            refreshImageToken(); Session.refresh(); Home.check(force = true)
        }
        return r.status
    }

    // ---- profiler, Min lista och tittarkomfort (efter inloggning med kod av samma skäl) ----

    /** Byter profil i hushållet. Servern ger en ny token för profilen; den gamla slutar gälla. Kastar ApiException vid fel PIN/lösenord. */
    suspend fun switchProfile(id: Int, pin: String?, password: String?) {
        val r: LoginResponse = json.decodeFromString(request("/api/profiles/switch", "POST", body = buildJsonObject {
            put("id", id)
            if (!pin.isNullOrBlank()) put("pin", pin.trim())
            if (!password.isNullOrBlank()) put("password", password)
        }))
        prefs.edit().putString("token", r.token).apply()
        token.value = r.token; OfflineSync.rememberUser(r.user.id); Downloads.open() // den nya profilen har sina egna nedladdningar
        refreshImageToken(); Session.refresh() // profilens sparade bildtoken, eller en ny
    }

    /** Lägger till i eller tar bort från Min lista (ett avsnitt räknas som hela serien på servern). */
    suspend fun setWatchlist(id: Int, add: Boolean) {
        post("/api/items/$id/watchlist", buildJsonObject { put("add", JsonPrimitive(add)) })
    }

    /** Nattläge (jämnare ljudnivå) och tydligare dialog – servern filtrerar ljudet, sparas per enhet */
    var nightMode: Boolean
        get() = prefs.getBoolean("night", false)
        set(v) { prefs.edit().putBoolean("night", v).apply() }
    var dialogBoost: Boolean
        get() = prefs.getBoolean("dialog", false)
        set(v) { prefs.edit().putBoolean("dialog", v).apply() }
    fun comfortQuery(): Map<String, String?> = mapOf("night" to (if (nightMode) "1" else null), "dialog" to (if (dialogBoost) "1" else null))

    /** Menyn i Fortsätt lyssna (ListenMenuCore.kt): POST …/watched eller …/continue för en bok eller ett poddavsnitt */
    suspend fun listenCall(c: ListenMenuCore.Call): ListenReply {
        val text = post(c.path, buildJsonObject {
            for ((k, v) in c.body) when (v) { is Boolean -> put(k, v); is Number -> put(k, v); else -> put(k, v.toString()) }
        })
        return runCatching { json.decodeFromString<ListenReply>(text) }.getOrDefault(ListenReply(ok = true))
    }

    /** Menyn i Fortsätt titta (WatchMenuCore.kt): POST /api/items/:id/watched eller …/continue för en film eller ett avsnitt */
    suspend fun watchCall(c: ListenMenuCore.Call): WatchReply {
        val text = post(c.path, buildJsonObject {
            for ((k, v) in c.body) when (v) { is Boolean -> put(k, v); is Number -> put(k, v); else -> put(k, v.toString()) }
        })
        return runCatching { json.decodeFromString<WatchReply>(text) }.getOrDefault(WatchReply(ok = true))
    }

    // ---- enkel inloggning (Sso.kt, SsoCore.kt; sist i objektet så att radhänvisningarna i test/contracts/apps.json står kvar) ----

    /** Knapparna "Logga in med …" för adressen som skrivits (utan inloggning). Tom lista vid fel eller äldre server. */
    suspend fun ssoProviders(serverInput: String): List<SsoProvider> {
        val base = normalize(serverInput).takeIf { it.isNotEmpty() } ?: return emptyList()
        return SsoCore.buttons(runCatching { json.decodeFromString<SsoProviders>(request("/api/sso/providers", base = base)) }.getOrNull())
    }

    /** Startar inloggningen hos leverantören: adressen att öppna i webbläsaren, state och nyckeln (stannar i appen) */
    suspend fun ssoBegin(serverInput: String, provider: Int): SsoBegin {
        val base = normalize(serverInput)
        val b = json.decodeFromString<SsoBegin>(request("/api/sso/app/begin", "POST", base = base, body = buildJsonObject {
            put("provider", provider); put("redirect", SsoCore.REDIRECT)
        }))
        if (!SsoCore.beginOk(b)) throw ApiException(str(R.string.err_sso_failed))
        return b
    }

    /** Löser in engångskoden från webbläsaren med nyckeln. Token sparas som vid vanlig inloggning. */
    suspend fun ssoRedeem(base: String, code: String, secret: String) {
        Home.reset(); server.value = base
        val r: LoginResponse = json.decodeFromString(request("/api/sso/app/redeem", "POST", base = base, body = buildJsonObject {
            put("code", code); put("secret", secret)
        }))
        prefs.edit().putString("server", server.value).putString("token", r.token).apply(); saved = server.value
        token.value = r.token; OfflineSync.rememberUser(r.user.id); Downloads.open()
        refreshImageToken(); Session.refresh(); Home.check(force = true)
    }
}

fun formatTime(s: Double): String {
    val t = s.toInt().coerceAtLeast(0)
    val h = t / 3600; val m = (t % 3600) / 60; val sec = t % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}
fun formatDuration(s: Double?): String {
    if (s == null || s <= 0) return ""
    val m = (s / 60).toInt().coerceAtLeast(1)
    return if (m >= 60) "${m / 60} h ${m % 60} min" else "$m min"
}

/** Texterna till RuntimeCore ur strings.xml (enhetens språk) */
fun runtimeWords(): RuntimeCore.Words = RuntimeCore.Words(
    hoursMinutes = { h, m -> str(R.string.runtime_hm, h, m) }, minutes = { m -> str(R.string.runtime_m, m) },
    left = { s -> str(R.string.runtime_left, s) }, ends = { s -> str(R.string.runtime_ends, s) },
    seasons = { n -> plural(R.plurals.seasons_n, n) }, episodes = { n -> plural(R.plurals.episodes_n, n) },
    perEpisode = { s -> str(R.string.runtime_per_episode, s) })

/** Klockslaget för sluttiden efter enhetens 24-timmarsinställning */
fun runtimeClock(ms: Long): String = RuntimeCore.clock(ms, java.time.ZoneId.systemDefault(), Strings.is24h(), java.util.Locale.getDefault())

/** Inloggning med kod (POST /api/quickconnect): koden visas, nyckeln används för att polla */
@Serializable data class QuickConnectStart(val secret: String, val code: String)
/** GET /api/quickconnect/:secret – status pending/approved/expired; token och user bara vid approved */
@Serializable data class QuickConnectPoll(val status: String, val token: String? = null, val user: UserInfo? = null)
