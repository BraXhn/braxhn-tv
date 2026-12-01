package net.braxhn.tv

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Nedladdade ljudböcker och poddavsnitt (AudioDownloadCore.kt): posten, var i boken, var uppspelningen börjar och
// tiden som spelats. Samma regler som Expo-appen (test/expo-offline.test.js provar offlinecore.ts).
// Körs på JVM utan Android: gradle testReleaseUnitTest
class AudioDownloadCoreTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    // Svaret på GET /api/audiobooks/book/:id/offline (server/routes/books.js), med fält appen inte läser
    private val offline = """{"id":12,"title":"Bröderna","author":"Astrid","narrator":"A","cover":true,"duration":7200,"position":30,"speed":1,
        "chapters":[{"title":"Ett","start":0}],"files":[
        {"id":102,"offset":3600,"duration":3600,"url":"/api/audiobooks/files/102/stream?a=mp3&t=x"},
        {"id":101,"offset":0,"duration":3600,"url":"/api/audiobooks/files/101/stream?a=mp3&t=x"}]}"""

    @Test fun bokensPlanEnFilPerLjudfilIOrdning() {
        val plan = AudioPlan.book(json.decodeFromString<OfflineBook>(offline))!!
        val r = plan.record
        assertEquals("b12", r.key)
        assertEquals(ProgressQueue.BOOK, r.kind)
        assertEquals(listOf(AudioFile(101, 0.0, 3600.0, "b12.0.audio", done = false), AudioFile(102, 3600.0, 3600.0, "b12.1.audio", done = false)), r.files)
        assertEquals(listOf("/api/audiobooks/files/101/stream?a=mp3&t=x", "/api/audiobooks/files/102/stream?a=mp3&t=x"), plan.urls)
        assertEquals(7200.0, r.duration, 0.0)
        assertTrue(r.art)
        assertEquals("b12.jpg", r.artName)
        // Utan filer: inget att ladda ner. Utan längd: filernas slut
        assertNull(AudioPlan.book(OfflineBook(1, "Tom")))
        val noDur = AudioPlan.book(OfflineBook(2, "X", files = listOf(OfflineBookFile(5, 0.0, 100.0, "/a"), OfflineBookFile(6, 100.0, 50.0, "/b"))))!!
        assertEquals(150.0, noDur.record.duration, 0.0)
        // Posten sparas och läses tillbaka (listan i appen)
        assertEquals(r, json.decodeFromString<AudioRecord>(json.encodeToString(AudioRecord.serializer(), r)))
    }

    @Test fun poddavsnittEnFilOchEgenNyckel() {
        val p = AudioPlan.episode(12, "Avsnitt 1", "Podden", 3, 1800.0, "/api/podcasts/episodes/12/stream?t=x")
        // Samma tal som boken ovan men en annan nyckel: filerna krockar inte
        assertEquals("p12", p.record.key)
        assertEquals(listOf(AudioFile(12, 0.0, 1800.0, "p12.0.audio", done = false)), p.record.files)
        assertEquals(listOf("/api/podcasts/episodes/12/stream?t=x"), p.urls)
        assertEquals("/api/podcasts/episodes/12", AudioAccess.checkPath(p.record))
        assertEquals("/api/audiobooks/book/12", AudioAccess.checkPath(AudioPlan.book(json.decodeFromString<OfflineBook>(offline))!!.record))
        assertEquals(0.0, AudioPlan.episode(1, "x", null, null, null, "/u").record.duration, 0.0)
    }

    @Test fun platsenIBoken() {
        val files = listOf(AudioFile(1, 0.0, 100.0, "a"), AudioFile(2, 100.0, 100.0, "b"), AudioFile(3, 200.0, 50.0, "c"))
        assertEquals(0 to 0.0, BookPosition.fileAt(files, 0.0))
        assertEquals(0 to 99.5, BookPosition.fileAt(files, 99.5))
        assertEquals(1 to 0.0, BookPosition.fileAt(files, 100.0))
        assertEquals(2 to 40.0, BookPosition.fileAt(files, 240.0))
        assertEquals(0 to 0.0, BookPosition.fileAt(files, -5.0))
        assertEquals(0 to 0.0, BookPosition.fileAt(emptyList(), 50.0))
        assertEquals(240.0, BookPosition.global(files, 2, 40.0), 0.0)
        assertEquals(140.0, BookPosition.global(files, 1, 40.0), 0.0)
        // Fil- och bokposition går fram och tillbaka
        for (p in listOf(0.0, 50.0, 100.0, 199.0, 249.0)) { val (i, at) = BookPosition.fileAt(files, p); assertEquals(p, BookPosition.global(files, i, at), 1e-9) }
    }

    @Test fun varUppspelningenBorjar() {
        val sent = LocalPos(900.0, 1000L, sent = true)
        val waiting = LocalPos(1200.0, 2000L, sent = false)
        // Servern svarar och inget väntar härifrån: serverns (kan vara från webben)
        assertEquals(1500.0, AudioResume.start(1500.0, false, sent, 7200.0), 0.0)
        assertEquals(0.0, AudioResume.start(1500.0, true, sent, 7200.0), 0.0) // färdig: från början
        // En position härifrån väntar på att skickas: den är senare än serverns
        assertEquals(1200.0, AudioResume.start(300.0, false, waiting, 7200.0), 0.0)
        // Servern svarar inte (utan nät): den senaste i appen
        assertEquals(900.0, AudioResume.start(null, false, sent, 7200.0), 0.0)
        assertEquals(0.0, AudioResume.start(null, false, null, 7200.0), 0.0)
        // Nära slutet: från början
        assertEquals(0.0, AudioResume.start(null, false, LocalPos(7190.0, 1L), 7200.0), 0.0)
        assertEquals(7190.0, AudioResume.start(null, false, LocalPos(7190.0, 1L), 0.0), 0.0) // okänd längd
    }

    @Test fun senastePositionenVinner() {
        val a = LocalPos(100.0, 1000L, sent = false)
        val b = LocalPos(200.0, 2000L, sent = true)
        assertEquals(b, AudioResume.note(a, b))
        // Ett äldre anrop som kommer tillbaka sent ersätter inte en nyare position
        assertEquals(b, AudioResume.note(b, a))
        // Samma position kom fram: skickad
        assertEquals(a.copy(sent = true), AudioResume.note(a, a.copy(sent = true)))
        assertEquals(a, AudioResume.note(null, a))
    }

    @Test fun tidenSomSpelats() {
        val c = PlayClock()
        assertEquals(0.0, c.take(0), 0.0)
        c.playing(true, 1_000)
        assertEquals(15.0, c.take(16_000), 0.0)
        c.playing(false, 20_000)      // paus efter 4 s
        assertEquals(4.0, c.take(50_000), 0.0)
        c.playing(true, 60_000); c.playing(true, 61_000) // två "spelar" i rad räknas från den första
        assertEquals(5.0, c.take(65_000), 0.0)
        c.playing(false, 64_000)      // klockan bakåt: ingen negativ tid
        assertEquals(0.0, c.take(70_000), 0.0)
    }

    @Test fun forloppetForFleraFiler() {
        assertEquals(0f, AudioProgress.of(emptyList()), 0f)
        assertEquals(0f, AudioProgress.of(listOf(0L to -1L, 0L to -1L)), 0f)
        assertEquals(0.5f, AudioProgress.of(listOf(100L to 100L, 0L to 100L)), 1e-6f)
        // Storleken på andra filen är inte känd än: räknas som lika stor (förloppet hoppar inte bakåt sedan)
        assertEquals(0.25f, AudioProgress.of(listOf(50L to 100L, 0L to -1L)), 1e-6f)
        assertEquals(1f, AudioProgress.of(listOf(200L to 100L)), 0f)
    }
}
