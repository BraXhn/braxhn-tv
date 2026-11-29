package net.braxhn.tv

import kotlinx.serialization.Serializable

// Kortet "Nästa avsnitt" i spelaren, utan Android (testas på JVM i NextCardCoreTest.kt): bild, S1 · A2 och namnet på
// avsnittet som kommer, ur nextEpisode i /api/items/:id. Samma regler som webbens nextCard (web/js/player/video.js) och
// Expo-appen (nextCard i apps/expo/src/skipcore.ts). Saknas fältet (äldre server, nedladdad titel utan nät) visar
// kortet bara rubriken och seriens namn som förut. Kopplas i PlayerScreen.kt.

/**
 * Nästa avsnitt i /api/items/:id (bara avsnitt; null när det inte finns något). image = relativ bildadress eller null.
 * Allt är valfritt: ett konstigt fält här ska aldrig få hela titelns svar att misslyckas (då startar inget alls).
 */
@Serializable data class NextEpisode(val id: Int? = null, val title: String? = null, val season: Int? = null, val episode: Int? = null, val image: String? = null)

object NextCardCore {
    /** Bildens bredd i bildpunkter (kortets bild är 160 dp bred; TV:n och telefonen ritar med 2x) */
    const val IMAGE_W = 320

    /** Numret på kortet: säsong 0 = specialavsnitt (bara avsnittets nummer) */
    data class Num(val season: Int, val episode: Int) { val special get() = season == 0 }

    /** image = relativ bildadress (/api/...) eller null, num = null när säsong eller avsnitt saknas, title = null när namnet saknas */
    data class Card(val image: String?, val num: Num?, val title: String?)

    /**
     * Kortets innehåll, eller null (då bara rubriken som förut). Bara när nextEpisode gäller avsnittet som spelaren
     * startar (nextId), så att kortet aldrig visar ett annat avsnitt än det Spela nu ger.
     */
    fun card(ne: NextEpisode?, nextId: Int?): Card? {
        if (ne == null || nextId == null || ne.id != nextId) return null
        val num = if (ne.season != null && ne.episode != null && ne.season >= 0 && ne.episode >= 0) Num(ne.season, ne.episode) else null
        val title = ne.title?.trim()?.takeIf { it.isNotEmpty() }
        val image = ne.image?.takeIf { it.startsWith("/api/") && !it.contains("://") }
        if (num == null && title == null && image == null) return null
        return Card(image, num, title)
    }
}
