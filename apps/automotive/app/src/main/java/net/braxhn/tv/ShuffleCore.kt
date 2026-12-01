package net.braxhn.tv

import kotlinx.serialization.Serializable

// Blanda en serie eller en säsong, utan Android (testas på JVM i ShuffleCoreTest.kt): avsnitten i slumpad ordning, alla
// en gång, som webben och Expo-appen (apps/expo/src/shufflecore.ts). Servern slumpar och ger en blandnyckel
// (GET /api/items/:id/shuffle[?season=N] → { item, play, shuffle }); spelaren hämtar varje avsnitt med ?shuffle=<nyckel>
// och får då nextId och nextEpisode i den blandade ordningen (nextId saknas efter det sista: spelaren stängs). Framsteget
// skickas med shuffle: true, så att ett slumpat avsnitt inte hamnar i Fortsätt titta (docs/api.md "Blanda en serie").
// Kopplas i MainActivity.kt (titelsidan), PlayerScreen.kt (Screen.Play.shuffle) och Api.reportProgress.

/** Första avsnittet i svaret från /api/items/:id/shuffle (allt valfritt: ett konstigt svar startar inget, ShuffleCore.start) */
@Serializable data class ShufflePlay(val id: Int? = null, val season: Int? = null, val episode: Int? = null)

/** Svaret från /api/items/:id/shuffle: första avsnittet och blandnyckeln (en ogenomskinlig sträng) */
@Serializable data class ShuffleStart(val play: ShufflePlay? = null, val shuffle: String? = null)

object ShuffleCore {
    /** Längsta nyckel som skickas vidare (servern ger t.ex. "123456789" eller "123456789.2") */
    const val MAX_KEY = 64

    /** Vilka knappar seriesidan visar */
    data class Buttons(val show: Boolean, val season: Boolean)

    /**
     * Som webben: Blanda när serien har mer än ett avsnitt, Blanda säsongen när säsongen har mer än ett avsnitt och serien
     * mer än en säsong (annars gör den samma sak som Blanda). seasons = avsnittens säsong (null räknas som 0).
     */
    fun buttons(seasons: List<Int?>, season: Int?): Buttons {
        val all = seasons.map { it ?: 0 }
        val inSeason = if (season == null) 0 else all.count { it == season }
        return Buttons(show = all.size > 1, season = inSeason > 1 && all.toSet().size > 1)
    }

    /** Adressen som startar en blandning */
    fun startPath(show: Int) = "/api/items/$show/shuffle"

    /** Frågan till /shuffle: bara säsongen (0 = specialavsnitten), annars hela serien */
    fun startQuery(season: Int?): Map<String, String?> = if (season != null && season >= 0) mapOf("season" to season.toString()) else emptyMap()

    /** En nyckel som går att skicka vidare */
    fun isKey(key: String?) = key != null && key.isNotEmpty() && key.length <= MAX_KEY

    /** Frågan när titeln hämtas: ?shuffle=<nyckel> när spelaren blandar (servern ger då nästa i den blandade ordningen) */
    fun itemQuery(key: String?): Map<String, String?> = if (isKey(key)) mapOf("shuffle" to key) else emptyMap()

    /**
     * Spelas avsnittet i en blandning? Bara när servern skickade tillbaka nyckeln: en äldre server eller en ogiltig nyckel
     * ger vanlig ordning, och då ett vanligt framsteg (som webben).
     */
    fun active(kind: String?, shuffle: String?) = kind == "episode" && isKey(shuffle)

    /**
     * Framsteget i spelaren: har servern svarat på titeln gäller active. Utan svar (nedladdat avsnitt utan nät) gäller
     * nyckeln spelaren startades med – annars sparas positionen utan flaggan och ett slumpat avsnitt rubbar Fortsätt
     * titta när den skickas senare. Som Expo-appens queuedShuffle och iPhone-appens ShuffleCore.playing.
     */
    fun playing(kind: String?, shuffle: String?, key: String?) = if (kind != null) active(kind, shuffle) else isKey(key)

    /** Nyckeln att ge nästa avsnitt: den servern följde, annars ingen (vanlig ordning) */
    fun carry(kind: String?, shuffle: String?): String? = if (active(kind, shuffle)) shuffle else null

    /** Första avsnittet och nyckeln ur svaret, eller null (inget startar) */
    fun start(r: ShuffleStart?): Pair<Int, String>? {
        val id = r?.play?.id ?: return null
        val key = r.shuffle
        return if (id > 0 && isKey(key)) id to key!! else null
    }
}
