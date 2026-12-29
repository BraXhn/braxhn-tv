# Kontrakt mot apparna

`apps.json` är det iOS/tvOS-appen, Android-appen och Expo-appen läser ur `/api`, skrivet för hand ur appkoden.
`test/api-contract.test.js` kontrollerar varje svar mot det. Varför och versionsregler: [docs/api.md](../../docs/api.md).

## Format

```jsonc
{
  "api": 1,                         // ska vara lika med api i GET /api/status
  "typer": {                        // delade typer: <Namn>.<app>
    "MediaItem.ios": {
      "källa": "apps/apple/Shared/Models.swift:56",
      "required": { "id": "integer", "poster": "boolean" },  // måste finnas och inte vara null
      "optional": { "year": "integer", "children": ["@MediaItem.ios"] }  // får saknas/vara null, men rätt typ om värde
    }
  },
  "endpoints": {
    "GET /api/items/:id/playback": {  // metod + sökväg som i server/routes
      "ios": {                        // en post per app som anropar endpointen (ios = iOS och tvOS)
        "källa": "apps/apple/Shared/Player.swift:158",
        "query": [{ "c": "mp4", "nhls": "1" }],  // det appen skickar; en lista = flera varianter som alla provas
        "body": { "position": 4.5 },  // JSON-kropp; "$namn" m.fl. ersätts av testet (VARS)
        "svar": "@Playback.ios"       // typ, [typ] för en lista, null = svaret läses inte (bara 2xx),
      }                               // { "media": "^video/" } = ström/bild, Content-Type kontrolleras
    }
  }
}
```

Typer: `string`, `integer` (heltal, Swift `Int`, Kotlin `Int`/`Long`), `number` (`Double`), `boolean`,
`any`, `string:path` (relativ adress som börjar med `/api/`), `string:path?` (dessutom med `?`-del),
`@Typ` (hänvisning), `[T]` (lista) och `{ required, optional }` (objekt). Olika typer i samma lista efter ett fält:
`{ "enligt": "kind", "fall": { "collection": "@CollectionCard.ios" }, "annars": "@MediaItem.ios" }` (bibliotekets
titlar och samlingskort med `collections=1`).

**Obligatoriskt** är ett fält som är icke-optional i Swift (`let x: T`) eller saknar standardvärde i Kotlin
(`val x: T`). Saknas det, eller är det `null`, misslyckas avkodningen av hela svaret. Kotlin-appen avkodar med
`ignoreUnknownKeys`, `explicitNulls = false` och `coerceInputValues`, så `null` för ett fält med
standardvärde blir standardvärdet. Det fältet är alltså valfritt. Fel typ ger fel i båda apparna, även för
valfria fält.

**Expo-appen** (`.expo`, `apps/expo/src/`) är TypeScript och kraschar inte på ett fält som saknas, men vyerna
räknar med det: `required` är fält utan `?` och utan `| null` i appens typ (`items.map` på ett fält som saknas
ger en tom eller trasig vy), annars `optional`. Expo skickar React Natives egen User-Agent (`okhttp/…`); förmågorna
till `/playback` och `a=` är iPhones eller Androids (`playbackCaps` och `audioCaps` i `api.ts`), och båda provas.

Undantag: Swifts `Podcast` (Listen.swift:35) avkodar `image`, `unplayed`, `description` och `episodes` med
`try?`. Fel typ ger där ingen krasch utan tyst saknad data. Kontraktet kontrollerar ändå `image` och (i
detaljvyn, `PodcastDetail.ios`) `episodes`, eftersom vyerna behöver dem.

## Var posterna kommer ifrån

Varje typ och endpoint har `källa` med fil och rad i appen. Översikt:

| Område | iOS/tvOS (`apps/apple/Shared/`) | Android (`apps/automotive/app/src/main/java/net/braxhn/tv/`) |
|---|---|---|
| Inloggning, status, bildtoken, utloggning | `AppModel.swift:135-198` (bildtoken sparad per server och profil: `:494-601`), typer i `Models.swift:3-19, 247` | `Api.kt:234-265`, typer i `Api.kt:37-39, 108` |
| Inloggning med kod (TV) | `AppModel.swift:220-245`, typer i `Models.swift:242-252` | `Api.kt:301-326`, typer i `Api.kt:369-371` |
| Startsida, bibliotek, sök, titelsida | `Views.swift:290, 291, 351, 376`, `DetailView.swift:70`, typer i `Models.swift:21-193` (nya hyllor: `Home.swift:7-64`; Anpassa startsidan, `GET`/`PUT /api/me/home-layout`: `HomeCustomize.swift`, typer i `HomeLayoutCore.swift`) | `MainActivity.kt:301, 303, 347, 371, 522` (betyg, extramaterial, temamusik, repliker och undertextsynk: `Features.kt:65-115, 210, 243, 327-344`), typer i `Api.kt:40-96` |
| Uppspelning, undertexter, strömmar | `Player.swift:142-182, 409-412, 481`, förmågor `AppModel.swift:154-172` (nattläge/dialog `:291-296`, bio-läge `Player.swift:237-241`), typer i `Models.swift:195-226`, `Home.swift:66` | `PlayerScreen.kt:154-214`, förmågor `Api.kt:275-289`, typer i `Api.kt:97-104` (uppkopplingen utanför hemmet, `bw` och `GET /api/speedtest`: `Bandwidth.kt`, `BwCore.kt`) |
| Framsteg och sedd | `AppModel.swift:230`, `DetailView.swift:137` (skärmtid `GET /api/screentime` och utan nät: `OfflineScreen` i `Offline.swift`) | `Api.kt:291-296` (menyn i Fortsätt titta: `Api.kt:445`, typen i `WatchMenuCore.kt:13`; svaret: `Net.kt:33-37`, stopp och tiden kvar: `PlayerScreen.kt:133-180`, skärmtid `GET /api/screentime`: `Net.kt:58`, utan nät: `OfflineSync.kt`, inlämnad i efterhand med `POST /api/screentime/offline`: `OfflineSync.kt:255-275`) |
| Framsteg och sedd | `AppModel.swift:230`, sedd/osedd och Ta bort från Fortsätt titta: `ListenMenu.swift:34, 50` (hyllan: `Home.swift` ContinueShelf, titelsidan: `DetailView.swift:204`, typen i `ListenMenuCore.swift:49`) (skärmtid `GET /api/screentime` och utan nät: `OfflineScreen` i `Offline.swift`) | `Api.kt:291-296` (svaret: `Net.kt:33-37`, stopp och tiden kvar: `PlayerScreen.kt:133-180`, skärmtid `GET /api/screentime`: `Net.kt:58`, utan nät: `OfflineSync.kt`, inlämnad i efterhand med `POST /api/screentime/offline`: `OfflineSync.kt:255-275`) |
| Hemma via den publika adressen (`/api/local`, `/api/local/ping`) | `Hemma.swift:96-112`, typer i `LocalPick.swift:11-37` | `Api.kt:265-266`, `Hemma.kt:99, 151-161`, typer i `LocalPick.kt:23-25` |
| Bilder (`?t=` bildtoken) | `AppModel.swift:66-77` (401: `imageFailed`, `Views.swift` PosterCard) | `Api.kt:183-188` |
| Offline och offline-synk | `Offline.swift:5-29, 140-148, 257` (ljudböcker och poddavsnitt: `OfflineAudio.swift:153-191, 332-360`, typer i `AudioOfflineCore.swift:43-57`) | `Offline.kt:21-27, 177-193, 363` (per profil: `DownloadCore.kt`; ljudböcker och poddavsnitt: `OfflineAudio.kt:187-205`, typer i `AudioDownloadCore.kt:38-40`; album: `OfflineAudio.kt:191`, typer i `MusicOfflineCore.kt:17-20`, lyssningar utan nät `POST /api/music/plays`: `OfflineSync.kt:150-170`) |
| Lyssningsinställningar | `Listening.swift:6-55` | `Api.kt:25, 145-154` |
| Musik | `Music.swift:8-61, 90-102, 184-219, 326, 425-472, 501, 521, 617-679` (kön `/api/me/queue`: `MusicQueueCore.swift`) | `MusicService.kt:43-63, 151, 342-345, 366, 403-455, 580, 610-679` |
| Ljudböcker | `Listen.swift:7-33, 162-163, 197, 272, 321, 434-464, 659, 784` (Fortsätt lyssna: färdig, ej påbörjad, ta bort och Ångra: `ListenMenu.swift:34, 50`, typer i `ListenMenuCore.swift:29-51`) | `MusicService.kt:51-54, 322, 378, 385-393, 425, 578` |
| Poddar | `Listen.swift:35-74, 174-176, 200, 324, 434-464, 622, 666, 814` (Fortsätt lyssna: som ljudböckerna) | `MusicService.kt:55-59, 325, 380-381, 427-431, 554, 579` |
| Offline och offline-synk | `Offline.swift:5-29, 141-149, 260` (ljudböcker och poddavsnitt: `OfflineAudio.swift:201-248, 486-523`, typer i `AudioOfflineCore.swift:65-79`; album: `OfflineAudio.swift:210-215`, delvis nedladdat: `OfflineAudio.swift:299-439`, typer i `MusicOfflineCore.swift:13-33`, lyssningar utan nät `POST /api/music/plays`: `MusicOffline.swift:49-68`) | `Offline.kt:21-27, 177-193, 363` (per profil: `DownloadCore.kt`; ljudböcker och poddavsnitt: `OfflineAudio.kt:165-179`, typer i `AudioDownloadCore.kt:34-36`) |
| Lyssningsinställningar | `Listening.swift:6-55` | `Api.kt:25, 145-154` |
| Musik | `Music.swift:8-61, 90-102, 195-243, 400, 510-558, 587, 610, 706-772` (kön `/api/me/queue`: `MusicQueueCore.swift`) | `MusicService.kt:42-62, 143, 253-256, 277, 314-366, 490, 517-584` |
| Ljudböcker | `Listen.swift:7-33, 162-163, 197, 272, 321, 434-464, 659, 784` (Fortsätt lyssna: färdig, ej påbörjad, ta bort och Ångra: `ListenMenu.swift:34, 50`, typer i `ListenMenuCore.swift:29-51`) | `MusicService.kt:50-53, 233, 289, 296-304, 336, 488` |
| Poddar | `Listen.swift:35-74, 174-176, 200, 324, 434-464, 622, 666, 814` (Fortsätt lyssna: som ljudböckerna) | `MusicService.kt:54-58, 236, 291-292, 338-342, 464, 489` |
| Live-TV, guide och inspelningar | `Live.swift:8-56, 85, 149, 171, 276, 290, 298, 325, 385, 391, 419-420` | `Live.kt:57-65, 85, 103, 129, 136, 237-252`, `Guide.kt:49-67, 100, 149, 216-222, 244, 298-383`, `MainActivity.kt:138` |
| Fotobibliotek (bibliotek, tidslinje, månad, album, bild med `?t=`) | `Photos.swift:11-62, 130, 180, 216, 260, 334` (regler: `PhotoCore.swift`) | `Photos.kt:56-64, 75, 78, 121, 138, 167` (regler: `PhotoCore.kt`) |
| Profiler, Min lista, bio-läge, nattläge, startsidans nya hyllor | `Home.swift:82-98, 329, 398`, `AppModel.swift:322-366` | `Api.kt:331-354`, `Extras.kt:58-90, 246-254`, `PlayerScreen.kt:178-180`, `MainActivity.kt:286-288, 471` |
| Feedback och Mina ärenden | `Feedback.swift:17-139, 392-419` (vyer: `FeedbackViews.swift`; notiserna: `SupportWatch.swift`) | `Feedback.kt:43-57, 96-106` |

Expo-appen (`apps/expo/src/`): anropen och typerna står i `api.ts` (inloggning, profiler, bildtoken, titlar,
`/playback`, uppkopplingen och hemadressen), `screens/` (startsida, bibliotek, sök, titelsida, spelaren, musik,
ljudböcker och poddar), `music.ts` (musikspelaren, kön, ljudböcker och poddavsnitt), `offline.ts` och
`offlinecore.ts` (nedladdningar, framsteg och skärmtid utan nät), `listencore.ts` (Fortsätt lyssna) och
`feedback.ts` (Feedback och Mina ärenden). Den enda endpoint som bara Expo-appen använder är
`DELETE /api/items/:id/offline` (ta bort en nedladdning medan servern förbereder filen).
