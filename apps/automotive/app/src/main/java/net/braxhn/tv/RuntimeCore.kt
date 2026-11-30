package net.braxhn.tv

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.roundToInt

// Speltid före start (docs/api.md, "Speltid före start"): hur lång en film, ett avsnitt eller en serie är, utan att
// starta den. Servern skickar runtime (filmer och avsnitt, hela sekunder) och episodeRuntime (serier, medianen av
// avsnitten); saknas längden skickas fältet inte och då visas ingenting. En äldre server utan runtime ger filens
// duration som förut. Tid kvar = runtime − position och sluttid = klockan nu + kvar räknar appen själv, bara när
// titeln är påbörjad (samma gräns som knappen Fortsätt) och inte sedd. Ren Kotlin utan Android: texterna kommer in
// som Words (strings.xml i appen, fasta texter i RuntimeCoreTest.kt).

object RuntimeCore {
    /** Påbörjad = som knappen Fortsätt på titelsidan (position över 30 s) */
    const val STARTED = 30.0

    /** En längd i timmar och minuter: "1 h 52 min" eller "45 min" (hours = 0) */
    data class Dur(val hours: Int, val minutes: Int)

    /** Längden avrundad till närmaste minut, minst 1 min. null = okänd */
    fun length(seconds: Double?): Dur? {
        if (seconds == null || !seconds.isFinite() || seconds <= 0) return null
        return split(maxOf(1, (seconds / 60).roundToInt()))
    }

    /** Tid kvar avrundad uppåt (den sista minuten visas som 1 min, som skärmtiden) */
    private fun leftDur(seconds: Double): Dur = split(maxOf(1, ceil(seconds / 60).toInt()))
    private fun split(m: Int) = Dur(m / 60, m % 60)

    /** Film eller avsnitt: längden, och tid kvar med sluttid när titeln är påbörjad och inte sedd */
    data class Info(val length: Dur?, val left: Dur?, val endsAtMs: Long?)

    /**
     * runtime från servern i första hand, annars duration (äldre server). Kvar räknas mot samma längd som visas.
     * null = inget att visa.
     */
    fun info(runtime: Int?, duration: Double?, position: Double?, watched: Boolean?, nowMs: Long): Info? {
        val total = runtime?.toDouble()?.takeIf { it > 0 } ?: duration?.takeIf { it.isFinite() && it > 0 } ?: return null
        val pos = position?.takeIf { it.isFinite() } ?: 0.0
        val rest = total - pos
        if (watched == true || pos <= STARTED || rest <= 0) return Info(length(total), null, null)
        return Info(length(total), leftDur(rest), nowMs + (rest * 1000).toLong())
    }

    /** Serie: antal säsonger och avsnitt (utan specialavsnitt när det finns vanliga säsonger) och ungefärlig avsnittslängd */
    data class Show(val seasons: Int?, val episodes: Int?, val perEpisode: Dur?)

    /**
     * childSeasons = säsongsnumret för varje avsnitt i children (titelsidan), som webben räknar. Utan children (listor)
     * gäller serverns seasons och episodes. null = inget att visa.
     */
    fun show(seasons: Int?, episodes: Int?, episodeRuntime: Int?, childSeasons: List<Int?>?): Show? {
        var s = seasons?.takeIf { it > 0 }
        var e = episodes?.takeIf { it > 0 }
        if (!childSeasons.isNullOrEmpty()) {
            val nums = childSeasons.map { it ?: 1 }
            val regular = nums.filter { it != 0 }
            val use = regular.ifEmpty { nums }
            s = use.distinct().size
            e = use.size
        }
        val per = length(episodeRuntime?.toDouble())
        if (s == null && e == null && per == null) return null
        return Show(s, e, per)
    }

    /** Texterna (strings.xml i appen) */
    class Words(
        val hoursMinutes: (Int, Int) -> String,
        val minutes: (Int) -> String,
        val left: (String) -> String,
        val ends: (String) -> String,
        val seasons: (Int) -> String,
        val episodes: (Int) -> String,
        val perEpisode: (String) -> String,
    )

    fun text(d: Dur, w: Words): String = if (d.hours > 0) w.hoursMinutes(d.hours, d.minutes) else w.minutes(d.minutes)

    /** "1 h 52 min" eller "" */
    fun lengthText(i: Info?, w: Words): String = i?.length?.let { text(it, w) } ?: ""

    /** "38 min kvar · slutar 21:47" (endsAt = false: bara tid kvar, t.ex. i avsnittslistan), "" när inte påbörjad */
    fun leftText(i: Info?, w: Words, clock: (Long) -> String, endsAt: Boolean = true): String {
        val left = i?.left ?: return ""
        val end = i.endsAtMs?.takeIf { endsAt }?.let { w.ends(clock(it)) }
        return listOfNotNull(w.left(text(left, w)), end).joinToString(" · ")
    }

    /** "3 säsonger · 24 avsnitt · ca 45 min per avsnitt" eller "" */
    fun showText(s: Show?, w: Words): String {
        s ?: return ""
        return listOfNotNull(s.seasons?.let(w.seasons), s.episodes?.let(w.episodes), s.perEpisode?.let { w.perEpisode(text(it, w)) })
            .joinToString(" · ")
    }

    /** Klockslaget efter enhetens 24-timmarsinställning: "21:47" eller "9:47 PM" */
    fun clock(ms: Long, zone: ZoneId, h24: Boolean, locale: Locale): String =
        DateTimeFormatter.ofPattern(if (h24) "HH:mm" else "h:mm a", locale).format(Instant.ofEpochMilli(ms).atZone(zone))
}
