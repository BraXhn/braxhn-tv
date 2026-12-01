package net.braxhn.tv

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Nedladdad musik (MusicOfflineCore.kt och AudioPlan.album): albumets plan, låtarnas filer även medan albumet laddas ner,
// nästa nedladdade låt utan nät, lyssningar utan nät och filernas ändelse. Samma fall som Expo-appen
// (test/expo-music-offline.test.js provar offlinecore.ts). Körs på JVM utan Android: gradle testReleaseUnitTest
class MusicOfflineCoreTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    // Svaret på GET /api/music/albums/:aid/offline (server/routes/music.js), med fält appen inte läser
    private val offline = """{"id":3,"title":"Visor","artist":"Cornelis","artistId":9,"year":1972,"cover":true,"duration":null,
        "tracks":[
        {"id":31,"title":"Ett","track":1,"disc":1,"duration":200,"artist":null,"codec":"flac","gain":-3.1,"peak":0.9,"albumGain":null,"albumPeak":null,"gapless":null,"url":"/api/music/tracks/31/stream?a=mp3&t=x"},
        {"id":32,"title":"Två","track":2,"disc":1,"duration":180.5,"artist":"Gäst","codec":"mp3","url":"/api/music/tracks/32/stream?a=mp3&t=y"}]}"""

    private fun plan() = AudioPlan.album(json.decodeFromString<OfflineAlbum>(offline))!!

    @Test fun albumetsPlanEnFilPerLat() {
        val p = plan()
        val r = p.record
        assertEquals("a3", r.key)
        assertEquals(MusicKind.ALBUM, r.kind)
        assertEquals("Cornelis", r.author)
        assertEquals(380.5, r.duration, 1e-9) // utan längd från servern: låtarnas summa
        assertTrue(r.art)
        assertEquals(listOf(
            AudioFile(31, 0.0, 200.0, "a3.0.audio", done = false, title = "Ett", artist = "Cornelis", track = 1, disc = 1),
            AudioFile(32, 0.0, 180.5, "a3.1.audio", done = false, title = "Två", artist = "Gäst", track = 2, disc = 1)), r.files)
        assertEquals(listOf("/api/music/tracks/31/stream?a=mp3&t=x", "/api/music/tracks/32/stream?a=mp3&t=y"), p.urls)
        assertEquals("/api/music/albums/3", AudioAccess.checkPath(r))
        // Samma tal som en bok eller ett poddavsnitt: egen nyckel, filerna krockar inte
        assertTrue(AudioKey.of(MusicKind.ALBUM, 3) != AudioKey.of(ProgressQueue.BOOK, 3) && AudioKey.of(MusicKind.ALBUM, 3) != AudioKey.of(ProgressQueue.POD, 3))
        // Utan låtar: inget att ladda ner. Högst 500 låtar.
        assertNull(AudioPlan.album(OfflineAlbum(1, "Tomt")))
        val big = OfflineAlbum(2, "Stort", tracks = (1..600).map { OfflineAlbumTrack(it, "L$it", url = "/u$it") })
        assertEquals(MusicFiles.MAX_TRACKS, AudioPlan.album(big)!!.record.files.size)
        // Posten sparas och läses tillbaka, och en post från en äldre appversion (utan done och låtfälten) är klar
        assertEquals(r, json.decodeFromString<AudioRecord>(json.encodeToString(AudioRecord.serializer(), r)))
        val old = json.decodeFromString<AudioRecord>("""{"kind":"book","id":1,"title":"B","files":[{"id":5,"name":"b1.0.audio"}]}""")
        assertTrue(old.files.single().done)
    }

    @Test fun latensFilAvenNarAlbumetLaddasNer() {
        val r = plan().record
        // Inget hämtat än: ingen fil
        assertNull(MusicFiles.trackFile(listOf(r), 31))
        // Första låten klar medan resten laddas ner: den spelas från filen, inte den andra
        val partial = r.copy(files = r.files.mapIndexed { i, f -> if (i == 0) f.copy(done = true, name = "a3.0.flac") else f })
        assertEquals("a3.0.flac", MusicFiles.trackFile(listOf(partial), 31)!!.second.name)
        assertNull(MusicFiles.trackFile(listOf(partial), 32))
        // Böcker räknas inte som låtar, även om id:t är samma tal
        val book = AudioRecord(ProgressQueue.BOOK, 9, "Bok", files = listOf(AudioFile(32, 0.0, 10.0, "b9.0.audio")))
        assertNull(MusicFiles.trackFile(listOf(book, partial), 32))
        // Låtarna för kön och bläddringen utan nät, i albumets ordning, med albumets artist när låten saknar egen
        val t = MusicFiles.tracks(partial)
        assertEquals(listOf(31, 32), t.map { it.id })
        assertEquals(LocalTrack(31, "Ett", "Cornelis", 3, "Visor", 1, 200.0, true), t[0])
        assertEquals("Gäst", t[1].artist)
        assertEquals(emptyList<LocalTrack>(), MusicFiles.tracks(book))
    }

    @Test fun nastaNedladdadeLatUtanNat() {
        val local = setOf(3, 5)
        val isLocal = { id: Int -> id in local }
        val ids = listOf(1, 2, 3, 4, 5)
        assertEquals(2, MusicQueue.nextLocalIndex(ids, 0, isLocal))  // hoppar över 1 och 2
        assertEquals(2, MusicQueue.nextLocalIndex(ids, 2, isLocal))  // låten själv först
        assertEquals(4, MusicQueue.nextLocalIndex(ids, 3, isLocal))
        assertEquals(-1, MusicQueue.nextLocalIndex(listOf(3, 4, 1), 1, isLocal)) // inget efter: kön tar slut
        assertEquals(0, MusicQueue.nextLocalIndex(listOf(3, 4, 1), 1, isLocal, repeat = true)) // upprepning: från början
        assertEquals(-1, MusicQueue.nextLocalIndex(listOf(1, 2), 0, isLocal, repeat = true))
        assertEquals(-1, MusicQueue.nextLocalIndex(ids, 9, isLocal))
        assertEquals(-1, MusicQueue.nextLocalIndex(emptyList(), 0, isLocal))
        assertEquals(1, MusicQueue.nextLocalIndex(listOf(-1, 5), 0, { true })) // en bok i kön (-1) är ingen låt
        // Efter ett fel: strömmad låt som inte gick att hämta – nästa nedladdade från den; spelar en fil var det nästa
        // låt som inte gick att hämta (läses i förväg) – sökningen börjar efter filen, som inte spelas om
        assertEquals(2, MusicQueue.afterError(ids, 1, false, isLocal))
        assertEquals(4, MusicQueue.afterError(ids, 2, true, isLocal))
        assertEquals(-1, MusicQueue.afterError(ids, 4, true, isLocal))           // sista låten: kön är slut
        assertEquals(2, MusicQueue.afterError(ids, 4, true, isLocal, repeat = true)) // upprepning: runt till 3
        assertEquals(-1, MusicQueue.afterError(listOf(1, 2), 0, false, isLocal))
        assertEquals(-1, MusicQueue.afterError(ids, -1, false, isLocal))
        // Bara när servern inte gick att nå hoppar kön
        assertTrue(MusicQueue.skipsOnError(2001) && MusicQueue.skipsOnError(2002))
        assertFalse(MusicQueue.skipsOnError(2004)) // ett svar från servern (t.ex. 403 när skärmtiden är slut)
        assertFalse(MusicQueue.skipsOnError(3001)) // trasig fil
        // Låten i kön och om den spelas från en fil
        assertEquals(31, MusicQueue.trackId("t:31:al-3"))
        assertNull(MusicQueue.trackId("bf:3:1")); assertNull(MusicQueue.trackId("t:x")); assertNull(MusicQueue.trackId(null))
        assertTrue(MusicQueue.isLocalTrack("t:31:al-3", "file"))
        assertFalse(MusicQueue.isLocalTrack("t:31:al-3", "https"))
        assertFalse(MusicQueue.isLocalTrack("bf:3:0", "file")) // en nedladdad bok räknas för sig (localNow)
    }

    @Test fun lyssningarUtanNat() {
        var l = Listens.add(emptyList(), 31, 1_000)
        l = Listens.add(l, 31, 1_020)   // samma låt inom 30 s: en lyssning
        l = Listens.add(l, 31, 1_030)   // 30 s senare: en till
        l = Listens.add(l, 32, 1_010)
        l = Listens.add(l, 0, 1_040)    // trasigt id
        l = Listens.add(l, 33, 0)       // trasig tid
        assertEquals(listOf(Listen(31, 1_000), Listen(31, 1_030), Listen(32, 1_010)), l)
        // Högst KEEP sparas (de äldsta tas bort), högst SEND_MAX skickas åt gången
        var many = emptyList<Listen>()
        for (i in 1..2100) many = Listens.add(many, i, 10_000L + i)
        assertEquals(Listens.KEEP, many.size)
        assertEquals(101, many.first().id)
        assertEquals(Listens.SEND_MAX, Listens.batch(many).size)
        assertEquals(101, Listens.batch(many).first().id)
        // Äldre än 60 dygn: servern hoppar över dem, så de skickas inte
        val now = 100L * 86400
        assertEquals(listOf(Listen(2, now - 59 * 86400)), Listens.prune(listOf(Listen(1, now - 61 * 86400), Listen(2, now - 59 * 86400), Listen(-1, now)), now))
        // Svaret: 2xx tar bort det skickade men inte det som kom till under tiden; annat svar behåller allt
        val sent = l.take(2)
        val later = l + Listen(40, 2_000)
        assertEquals(listOf(Listen(32, 1_010), Listen(40, 2_000)), Listens.ack(later, sent, 200))
        assertEquals(later, Listens.ack(later, sent, 0))    // inget nät
        assertEquals(later, Listens.ack(later, sent, 404))  // äldre server utan vägen
        assertEquals(later, Listens.ack(later, sent, 500))
    }

    private fun bytes(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }
    private fun text(s: String, pad: Int = 0) = (s.toByteArray(Charsets.ISO_8859_1) + ByteArray(pad))

    @Test fun ratFilandelse() {
        assertEquals("mp3", AudioExt.of(text("ID3", 8), null))
        assertEquals("m4a", AudioExt.of(text("\u0000\u0000\u0000 ftypM4A "), null))
        assertEquals("m4b", AudioExt.of(text("\u0000\u0000\u0000 ftypM4B "), null))
        assertEquals("flac", AudioExt.of(text("fLaC", 4), null))
        assertEquals("opus", AudioExt.of(text("OggS" + "\u0000".repeat(24) + "OpusHead"), null))
        assertEquals("ogg", AudioExt.of(text("OggS" + "\u0000".repeat(24) + "\u0001vorbis"), null))
        assertEquals("wav", AudioExt.of(text("RIFF\u0000\u0000\u0000\u0000WAVEfmt "), null))
        assertEquals("aac", AudioExt.of(bytes(0xff, 0xf1, 0x50, 0x80), null))   // ADTS
        assertEquals("mp3", AudioExt.of(bytes(0xff, 0xfb, 0x90, 0x64), null))   // MPEG-1 lager 3 utan ID3
        // Början säger inget: Content-Type, annars mp3
        assertEquals("m4a", AudioExt.of(bytes(1, 2, 3, 4), "audio/mp4; charset=x"))
        assertEquals("flac", AudioExt.of(null, "AUDIO/X-FLAC"))
        assertEquals("mp3", AudioExt.of(bytes(1, 2), "application/octet-stream"))
        assertEquals("mp3", AudioExt.of(null, null))
        // Nytt namn bara för .audio-filer
        assertEquals("a3.0.flac", AudioExt.rename("a3.0.audio", "flac"))
        assertEquals("a3.0.audio", AudioExt.rename("a3.0.audio", "../x"))
        assertEquals("b1.jpg", AudioExt.rename("b1.jpg", "mp3"))
        assertEquals("a3.0.mp3", AudioExt.rename("a3.0.mp3", "flac")) // redan bytt: ändras inte igen
    }
}
