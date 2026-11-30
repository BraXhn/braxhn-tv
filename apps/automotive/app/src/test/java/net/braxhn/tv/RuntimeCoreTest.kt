package net.braxhn.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

// Speltid före start (RuntimeCore.kt): längd, tid kvar, sluttid och seriens rad. Körs på JVM utan Android:
// gradle testReleaseUnitTest
class RuntimeCoreTest {
    private val zone = ZoneId.of("Europe/Stockholm")
    private fun at(y: Int, mo: Int, d: Int, h: Int, mi: Int) = ZonedDateTime.of(y, mo, d, h, mi, 0, 0, zone).toInstant().toEpochMilli()
    private val sv = RuntimeCore.Words(
        hoursMinutes = { h, m -> "$h h $m min" }, minutes = { m -> "$m min" }, left = { s -> "$s kvar" }, ends = { s -> "slutar $s" },
        seasons = { n -> if (n == 1) "1 säsong" else "$n säsonger" }, episodes = { n -> "$n avsnitt" }, perEpisode = { s -> "ca $s per avsnitt" })
    private val en = RuntimeCore.Words(
        hoursMinutes = { h, m -> "$h h $m min" }, minutes = { m -> "$m min" }, left = { s -> "$s left" }, ends = { s -> "ends at $s" },
        seasons = { n -> if (n == 1) "1 season" else "$n seasons" }, episodes = { n -> if (n == 1) "1 episode" else "$n episodes" },
        perEpisode = { s -> "about $s per episode" })
    private val clockSv: (Long) -> String = { ms -> RuntimeCore.clock(ms, zone, true, Locale.forLanguageTag("sv-SE")) }
    private val clock12: (Long) -> String = { ms -> RuntimeCore.clock(ms, zone, false, Locale.US) }

    @Test fun langd() {
        assertNull(RuntimeCore.length(null))
        assertNull(RuntimeCore.length(0.0))
        assertNull(RuntimeCore.length(-5.0))
        assertNull(RuntimeCore.length(Double.NaN))
        assertEquals(RuntimeCore.Dur(1, 52), RuntimeCore.length(6720.0))
        assertEquals("närmaste minut", RuntimeCore.Dur(1, 52), RuntimeCore.length(6749.0))
        assertEquals(RuntimeCore.Dur(1, 53), RuntimeCore.length(6750.0))
        assertEquals("minst 1 min", RuntimeCore.Dur(0, 1), RuntimeCore.length(20.0))
        assertEquals("59,5 min blir 1 h 0 min", RuntimeCore.Dur(1, 0), RuntimeCore.length(3570.0))
        assertEquals(RuntimeCore.Dur(0, 45), RuntimeCore.length(2700.0))
        assertEquals(RuntimeCore.Dur(3, 0), RuntimeCore.length(3 * 3600.0))
    }

    @Test fun filmEjPaborjad() {
        val now = at(2026, 11, 30, 21, 9)
        val i = RuntimeCore.info(6720, 6719.4, null, null, now)!!
        assertEquals(RuntimeCore.Info(RuntimeCore.Dur(1, 52), null, null), i)
        assertEquals("1 h 52 min", RuntimeCore.lengthText(i, sv))
        assertEquals("", RuntimeCore.leftText(i, sv, clockSv))
        assertNull("okänd längd: ingenting", RuntimeCore.info(null, null, 100.0, false, now))
        assertNull(RuntimeCore.info(0, 0.0, null, null, now))
        assertEquals("", RuntimeCore.lengthText(null, sv))
        assertEquals("äldre server utan runtime: duration", RuntimeCore.Dur(0, 42), RuntimeCore.info(null, 2520.0, null, null, now)!!.length)
        assertEquals("runtime före duration", RuntimeCore.Dur(1, 0), RuntimeCore.info(3600, 2520.0, null, null, now)!!.length)
    }

    @Test fun filmPaborjad() {
        val now = at(2026, 11, 30, 21, 9)
        val i = RuntimeCore.info(6720, null, 4440.0, false, now)!!
        assertEquals(RuntimeCore.Dur(0, 38), i.left)
        assertEquals("1 h 52 min", RuntimeCore.lengthText(i, sv))
        assertEquals("38 min kvar · slutar 21:47", RuntimeCore.leftText(i, sv, clockSv))
        assertEquals("38 min left · ends at 9:47 PM", RuntimeCore.leftText(i, en, clock12))
        assertEquals("utan sluttid (avsnittslistan)", "38 min kvar", RuntimeCore.leftText(i, sv, clockSv, endsAt = false))
        val long = RuntimeCore.info(6720, null, 600.0, false, now)!!
        assertEquals("1 h 42 min kvar · slutar 22:51", RuntimeCore.leftText(long, sv, clockSv))
    }

    @Test fun granserForKvar() {
        val now = at(2026, 11, 30, 21, 0)
        assertNull("30 s är inte påbörjad (som Fortsätt)", RuntimeCore.info(6720, null, 30.0, false, now)!!.left)
        assertEquals(RuntimeCore.Dur(1, 52), RuntimeCore.info(6720, null, 31.0, false, now)!!.left)
        assertNull("sedd", RuntimeCore.info(6720, null, 4440.0, true, now)!!.left)
        assertNull("position efter slutet", RuntimeCore.info(6720, null, 6720.0, false, now)!!.left)
        assertNull(RuntimeCore.info(6720, null, 7000.0, false, now)!!.left)
        assertNull(RuntimeCore.info(6720, null, Double.NaN, false, now)!!.left)
        assertEquals("sista minuten: 1 min", RuntimeCore.Dur(0, 1), RuntimeCore.info(6720, null, 6700.0, false, now)!!.left)
        assertEquals("kvar avrundas uppåt", RuntimeCore.Dur(0, 39), RuntimeCore.info(6720, null, 4439.0, false, now)!!.left)
        val i = RuntimeCore.info(6720, null, 4440.0, null, now)!!
        assertEquals(now + 2280_000L, i.endsAtMs)
    }

    @Test fun sluttidOverMidnattOchSommartid() {
        val i = RuntimeCore.info(6720, null, 4440.0, false, at(2026, 12, 31, 23, 30))!!
        assertEquals("00:08", clockSv(i.endsAtMs!!))
        assertEquals("12:08 AM", clock12(i.endsAtMs!!))
        // 25 oktober 2026: klockan 03:00 sommartid blir 02:00 vintertid. 02:30 sommartid + 38 min = 02:08 vintertid
        val autumnStart = ZonedDateTime.of(2026, 10, 25, 2, 30, 0, 0, zone).withEarlierOffsetAtOverlap().toInstant().toEpochMilli()
        val autumn = RuntimeCore.info(6720, null, 4440.0, false, autumnStart)!!
        assertEquals("02:08", clockSv(autumn.endsAtMs!!))
        // 29 mars 2026: 02:00 vintertid blir 03:00 sommartid
        val spring = RuntimeCore.info(6720, null, 4440.0, false, at(2026, 3, 29, 1, 40))!!
        assertEquals("01:40 + 38 min hoppar över timmen", "03:18", clockSv(spring.endsAtMs!!))
    }

    @Test fun serie() {
        assertNull(RuntimeCore.show(null, null, null, null))
        assertNull(RuntimeCore.show(0, 0, 0, emptyList()))
        val list = RuntimeCore.show(3, 24, 2700, null)!!
        assertEquals(RuntimeCore.Show(3, 24, RuntimeCore.Dur(0, 45)), list)
        assertEquals("3 säsonger · 24 avsnitt · ca 45 min per avsnitt", RuntimeCore.showText(list, sv))
        assertEquals("3 seasons · 24 episodes · about 45 min per episode", RuntimeCore.showText(list, en))
        assertEquals("1 säsong · 8 avsnitt", RuntimeCore.showText(RuntimeCore.show(1, 8, null, null), sv))
        assertEquals("bara avsnittslängden", "ca 1 h 2 min per avsnitt", RuntimeCore.showText(RuntimeCore.show(null, null, 3720, null), sv))
        assertEquals("", RuntimeCore.showText(null, sv))
    }

    @Test fun serieRaknasUrChildrenSomWebben() {
        // Servern räknar specialavsnitt (säsong 0) som en säsong; titelsidan räknar utan dem när det finns vanliga
        val kids = listOf(0, 0, 1, 1, 1, 2, 2)
        assertEquals(RuntimeCore.Show(2, 5, RuntimeCore.Dur(0, 45)), RuntimeCore.show(3, 7, 2700, kids))
        assertEquals("bara specialavsnitt: de räknas", RuntimeCore.Show(1, 2, null), RuntimeCore.show(1, 2, null, listOf(0, 0)))
        assertEquals("avsnitt utan säsong räknas som säsong 1", RuntimeCore.Show(1, 3, null), RuntimeCore.show(null, null, null, listOf(null, 1, 1)))
        assertEquals("tom children: serverns tal", RuntimeCore.Show(2, 10, null), RuntimeCore.show(2, 10, null, emptyList()))
    }
}
