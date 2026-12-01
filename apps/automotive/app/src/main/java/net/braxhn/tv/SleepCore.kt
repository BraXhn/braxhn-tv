package net.braxhn.tv

// Sovtimern i videospelaren, utan Android (testas på JVM i SleepCoreTest.kt): pausar efter 15–60 minuter eller när
// filmen/avsnittet tar slut. Samma regler som webbspelaren (web/js/player/sleep.js) och Expo-appen
// (apps/expo/src/sleepcore.ts): de sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten visas en
// nedräkning, sedan pausas filmen 0,3 s före slutet (positionen sparas, Fortsätt titta börjar där). Timern följer med
// till nästa avsnitt, och "när avsnittet tar slut" stoppar i stället för att nästa avsnitt startar – före "Tittar du
// fortfarande?", som då inte behöver fråga. Fallen i test/fixtures/sleep-android.json räknas fram med webbens och Expo-appens
// funktioner (test/android-sleep.test.js). Kopplas i PlayerScreen.kt; musikens sovtimer (MusicService.kt) använder
// samma nedtoning.

object SleepCore {
    /** Sekunder nedtoning före pausen (som webben) */
    const val FADE = 10.0
    val MINUTES = listOf(15, 30, 45, 60)
    /** Sekunder kvar då spelaren pausar (lite före slutet, så att avsnittet inte hinner ta slut) */
    const val STOP_AT = 0.3
    /** Valet "när filmen/avsnittet tar slut" i set och label (som musikens sovtimer: -1) */
    const val END = -1

    /** until: klockslag (ms) för pausen, 0 = ingen minuttimer. end: pausa när filmen/avsnittet tar slut. */
    data class State(val until: Long = 0L, val end: Boolean = false)
    val OFF = State()

    fun on(s: State?): Boolean = s != null && (s.until != 0L || s.end)

    /** Valet i spelaren: 0 = av, antal minuter eller END. now = nu (ms). */
    fun set(v: Int, now: Long): State = when {
        v == END -> State(0L, true)
        v > 0 -> State(now + v * 60_000L, false)
        else -> OFF
    }

    /** Timern som följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med) */
    fun carry(s: State?, now: Long): State = when {
        s == null -> OFF
        s.end -> State(0L, true)
        s.until > now -> State(s.until, false)
        else -> OFF
    }

    /**
     * Sekunder kvar till pausen. now (ms), pos/dur (sekunder i filmen), rate = uppspelningshastighet.
     * Infinity = okänt (ingen timer, eller filmens längd är inte känd än). Som webbens sleepLeft.
     */
    fun left(s: State, now: Long, pos: Double, dur: Double, rate: Double = 1.0): Double {
        if (s.end) return if (dur > 0 && pos.isFinite()) maxOf(0.0, (dur - pos) / (if (rate > 0) rate else 1.0)) else Double.POSITIVE_INFINITY
        return if (s.until != 0L) (s.until - now) / 1000.0 else Double.POSITIVE_INFINITY
    }

    /** Nedtoningens styrka 1 (full volym) → 0 (tyst) de sista FADE sekunderna. Som webbens sleepFade. */
    fun fade(left: Double): Double = if (left < FADE) maxOf(0.0, left / FADE) else 1.0

    /**
     * Ett steg i spelarens mätning (var 0,25 s).
     * left: sekunder kvar (Infinity = okänt eller ingen timer). fade: volym och ljusstyrka 1 → 0, 1 när spelaren är
     * pausad (nedtoningen väntar). stop: pausa nu och stäng av timern. countdown: sekunderna i nedräkningen som syns
     * sista minuten, annars null. label: texten på knappen, minuter kvar (minst 1), END eller null (av).
     */
    data class Tick(val left: Double, val fade: Double, val stop: Boolean, val countdown: Int?, val label: Int?)

    /**
     * paused = spelaren står still (användaren pausade, eller avsnittet är slut): nedtoningen väntar, men minuttimern
     * går ändå och stänger av sig (stop) utan att något pausas.
     */
    fun tick(s: State, now: Long, pos: Double, dur: Double, rate: Double, paused: Boolean): Tick {
        if (!on(s)) return Tick(Double.POSITIVE_INFINITY, 1.0, false, null, null)
        val l = left(s, now, pos, dur, rate)
        val known = l.isFinite()
        return Tick(
            left = l,
            fade = if (paused) 1.0 else fade(l),
            stop = l <= STOP_AT,
            countdown = if (known && l <= 60) maxOf(0, Math.ceil(l).toInt()) else null,
            label = if (s.end) END else maxOf(1, Math.ceil((if (known) l else 0.0) / 60).toInt()),
        )
    }

    /** Ska nästa avsnitt hållas tillbaka (eftertexternas nedräkning, kortet i slutet)? Ja när timern väntar på slutet. */
    fun stopsNext(s: State?): Boolean = s?.end == true

    /**
     * Avsnittet/filmen är slut: sovtimern "när avsnittet tar slut" först (spelaren stannar, ingen fråga och inget nästa
     * avsnitt, även i bilen), annars SkipCore.atEnd som förut. Som endAction i Expo-appen.
     */
    fun atEnd(s: State?, n: SkipCore.Next?, car: Boolean, still: Boolean): SkipCore.End =
        if (stopsNext(s)) SkipCore.End(SkipCore.EndAction.SLEEP) else SkipCore.atEnd(n, car, still)
}
