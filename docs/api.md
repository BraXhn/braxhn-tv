# API:t mot apparna

iOS/tvOS-appen (`apps/apple`) och Android-appen (`apps/automotive`) använder samma `/api` som webben, med
apptoken i `Authorization: Bearer …` (inloggning med `"app": true`) och kortlivade medie- och bildtoken i
`?t=` för strömmar och bilder. Bildtoken (`POST /api/media-token`, `{ token, ttl }`, gäller 7 dygn) kan inte
återanvändas, så servern sparar högst 50 per användare och tar bort de äldsta – förnya en gång per dygn, som apparna
gör, och inte vid varje bild. Medietoken (en per uppspelningsanrop, i strömlänkarna, gäller 24 timmar) har ett tak
på 300 per användare; de äldsta tas bort. Webben levereras med servern, men **installerade appar uppdateras inte när servern
uppdateras**. En app från i våras ska fungera mot nästa års server.

## Version

`GET /api/status` har fältet `api` (heltal, nu `1`). Det höjs bara om något som installerade appar läser måste
ändras på ett sätt som inte går att lösa med ett tillägg. Det har inte hänt än, och det ska undvikas.

**Inom samma version får fält och endpoints bara läggas till:**

- Ett fält som någon app läser får inte tas bort, byta namn eller byta typ. Det gäller även `null` där appen
  kräver ett värde och heltal som blir decimaltal (Swift `Int` och Kotlin `Int`/`Long` avkodar inte `1.5`), och
  `true`/`false` som blir `0`/`1`.
- Relativa adresser (`url`) börjar med `/api/`. Appen lägger själv till serveradressen, och för musikspår även
  `&a=…`, så de adresserna måste redan ha en `?`-del.
- Behövs en annan form: lägg till ett nytt fält bredvid det gamla (som `seasons` bredvid `items` i `/api/home`, eller `upcoming` för hyllan *Kommer snart*)
  och behåll det gamla så länge appar som läser det kan vara installerade.
- Appar ignorerar okända fält (Swift `Decodable`, Kotlin `ignoreUnknownKeys`), så tillägg är alltid säkra.
- Nya frågeparametrar ska vara valfria. Utan dem ska svaret vara som förut.

Om en ny version ändå behövs: lägg den bakom en parameter (t.ex. `?api=2`) eller en ny sökväg och fortsätt svara
som version 1 utan den. Låt apparna läsa `api` från `/api/status` innan de använder det nya.

## Bio-läge: `preroll` i `/api/items/:id/playback`

Med `cinema=1` (och utan `start`, eller `start` under 1 s) får svaret för en **film** fältet `preroll` när
användaren slagit på bio-läget under *Mitt konto* (`GET`/`PUT /api/me/cinema`, `{ trailers: 0–3, preroll: bool }`).
Utan `cinema=1`, för avsnitt, vid fortsättning eller när bio-läget är av saknas fältet helt – svaret är som förut.

```json
"preroll": [
  { "kind": "trailer", "itemId": 12, "trailerId": 3, "title": "Andra", "url": "/api/trailers/3/stream?t=…", "mime": "video/mp4", "duration": 132.5 },
  { "kind": "preroll", "itemId": null, "title": "Förfilm", "url": "/api/cinema/preroll/0/stream?t=…", "mime": "video/mp4", "duration": 12 }
]
```

- Spela posterna i ordning före `url`, med möjlighet att hoppa över en eller alla. `itemId` (bara trailers) är filmen
  trailern hör till – visa gärna "finns i biblioteket" med en länk till `/api/items/:itemId`.
- `url` är filen som den är (ingen omkodning): spelaren måste klara formatet, annars hoppar den till nästa post.
- Med Bearer-token eller `cast=1` har varje `url` en egen mediatoken som bara gäller den trailern eller förfilmen.
- `duration` (sekunder, decimaltal) kan vara `null` om filen inte gick att läsa – läs den som `Double?`.
- När `preroll` finns förstartar servern inte filmen. Hämta gärna `/playback` igen (utan `cinema=1`) när kön är slut,
  annars startar omkodningen först när spelaren börjar hämta filmen.

## Språk per profil: `/api/me/lang`

`/api/status` har `user.lang` (nytt fält): `"sv"`, `"en"` eller `null` (inget val än – svenska). `PUT /api/me/lang`
med `{ "lang": "sv" | "en" }` sparar valet (400 för andra värden). Webben väljer `index.html` efter det (svensk eller
engelsk variant, se `server/http/static.js`); serverns felmeddelanden i API:t är alltid svenska. Apparna läser inte fältet.

## Stöd projektet: `user.donateUrl` i `/api/status`

Nytt, valfritt fält: en https-adress till PayPal (`server/project.js`). Saknas helt för barnprofiler, när
administratören slagit av *Visa länken Stöd projektet* (`showDonate` i `/api/settings`) och när ingen giltig länk
finns. Bara webben läser det; apparna ignorerar det.

## Startposition: `start=` i `/api/items/:id/playback`

`start=<sekunder>` (valfritt, fanns redan för förstart) gör nu också att strömmens adress får `hs=<sekund>`: HLS-listan
har korta segment där uppspelningen börjar, så första bilden kommer fortare. Klienten ska använda adressen som den är
och börja spela vid samma position. Utan `start` är listan som förut. Apparna (iOS/tvOS och Android) skickar `start`.

## Spolning i en omkodning: `prev`, `replaced=1` och `/hls/ready`

Valfritt för klienter som vill spola fortare i en omkodad ström (webben, Expo- och Android-appen gör det). Spolar
användaren utanför det som är buffrat startar klienten om strömmen vid målet i stället för att vänta på ett helt
6 s-segment:

- `GET /api/items/:id/playback?…&start=<sekunder>&prev=<pid>`: en ny ström som börjar vid `start` (korta segment där,
  se ovan). `prev` är `pid` ur adressen till strömmen som spelades (åtta hextecken). Servern stoppar den omkodningen
  direkt, tar bort dess segment och svarar **409** på senare begäran till den gamla strömmen i stället för att starta
  en ny omkodning. Bara den egna användarens uppspelning med just det `pid` påverkas; andra enheter fortsätter.
  Utan `prev` är svaret som förut.
- `POST /api/stream/:id/stop?pid=<pid>&replaced=1`: stoppar bara den strömmen (med `pid`) och räknas inte som att
  uppspelningen slutade (ingen `media.stop`, ingen rad i aktiviteten). Använd det för en ström som ersattes innan den
  användes, till exempel när användaren spolade igen medan omstarten pågick. Utan `replaced=1` är det ett vanligt stopp
  (med `pid` bara den uppspelningen, utan `pid` användarens strömmar av titeln – se nedan).
- `pid` finns i alla strömlänkar från `/playback`, även direktuppspelning: `/api/stream/:id/direct?pid=<pid>` (med
  token `…/direct?t=<token>&pid=<pid>`). Servern bryr sig inte om `pid` när filen hämtas; det är bara till för
  `stop` och `prev`. Klienten ska använda adressen som den är.
- `POST /api/stream/:id/stop` utan `pid` (apparna): stoppar användarens strömmar av titeln, utom en HLS-ström som en
  annan adress än den som stoppar har hämtat segment från de senaste 60 s (en annan enhet med samma profil som ser
  samma titel). En sådan ström som slutar hämtas stoppas ändå av städningen efter 60 s. Stopp från administratören,
  föräldern och skärmtiden stoppar som förut alla strömmar.
- `POST /api/stream/:id/stop?pid=<pid>&gone=1`: sidan eller appen som spelade har stängts och uppspelningen används
  aldrig igen (webbspelaren skickar det med `sendBeacon` vid `pagehide`). Ett vanligt stopp, och dessutom svarar
  servern **409** på senare begäran till den strömmen i stället för att starta en ny omkodning (en begäran som var på
  väg när sidan stängdes). Kräver `pid`. Fungerar som beacon: POST utan innehåll och utan innehållstyp, med kakan och
  samma skydd mot andra webbplatser som andra anrop (även via reläet).
- `GET /api/stream/:id/hls/ready?<strömmens frågesträng>` → `{ mode, from, to, encoding, segs }`: vad servern har
  klart för uppspelningen (`pid` i frågesträngen). `from`–`to` är sekunderna som de färdiga segmenten i den pågående
  körningen täcker, `segs` är samma segment som nummer `[från, till]` (samma som rubriken `X-Seg-Ready: från-till` på
  segmentsvaren), `encoding` är `true` när ffmpeg kör (segmentet efter `till` kodas då). `mode` är `transcode`, `remux`
  eller `null`. Ingen session (fel `pid`, stoppad, ersatt med `prev` eller en annan användares) ger `null` i alla fält
  utom `encoding: false`. Samma behörighet som strömmen: inloggning eller strömmens mediatoken (`t=`, bara för den
  titeln); fungerar via reläet och hemadressen. Anropet startar aldrig ffmpeg, skapar ingen session och förlänger inte
  strömmens liv, så det kan frågas ofta. Fråga **innan** användaren spolar: efter spolningen har spelaren redan bett om
  segmentet vid målet och servern har börjat koda där. Regeln för omstart: inte när målets segment `n` har
  `från ≤ n ≤ till + 1`. Expo-appen och iOS/tvOS-appen frågar var 4:e sekund medan strömmen spelar
  (`apps/expo/src/seekcore.ts`, `apps/apple/Shared/SeekCore.swift`).

## Förvärmning: `warm=1` i `/api/items/:id/playback`

Valfritt för klienter som vill starta fortare: skicka samma frågesträng som den kommande uppspelningen (utan `audio`
och `sub` – servern väljer profilens förval) plus `warm=1` när användaren pekar på eller fokuserar Spela. Svaret är
`{ warm: true|false, mode }` och ingenting räknas som uppspelning. Begärs uppspelningen inom 20 s med samma val (och
det förvalda ljudspåret) tar den över den redan startade strömmen. Webben gör detta, liksom Android-appen (när fokus
stått kvar 0,7 s på en Spela-knapp eller ett avsnitt, med exakt samma fråga inklusive `audio` och `cinema=1`) och
Expo-appen (när fingret landar på Spela) och iOS/tvOS-appen (som Android-appen på Apple TV, och när titelsidan öppnas
på iPhone/iPad; `audio` bara när det inte är titelns `defaultAudio`). Ett valt `audio` i förvärmningen gäller som i
uppspelningen.

## API-nycklar: `/api/v1/*`

API för andra system, till exempel en väggskärm, Home Assistant eller Homepage. Det är skrivskyddat med ett
undantag: med behörigheten `support` kan utvecklarteamet sätta status och svar på felrapporter som administratören
har godkänt (se [Support](#support-felrapporter-för-teamet)). Administratören skapar nycklar under
*Administration → API-nycklar*. Där finns också `GET`/`POST /api/apikeys`, `PUT /api/apikeys/:id` och
`DELETE /api/apikeys/:id`, som kräver admin och hemnätet. `POST` tar `{ name, scopes: ["nowplaying", "library",
"support"], homeOnly: true }` och svarar med `key`, som bara visas den gången. `PUT` tar samma fält (bara de som
skickas ändras) och svarar med kortet utan `key`: nyckeln, hashen och prefixet ändras aldrig, så det som använder
nyckeln fortsätter fungera med de nya behörigheterna.

**Nyckeln:**
- Skicka den i rubriken `X-Api-Key: bxtv_…` eller som `Authorization: Bearer bxtv_…`. Den tas aldrig emot i adressen.
- Den gäller bara `/api/v1/*`, och `/api/v1/*` tar inte emot vanlig inloggning.
- Med `homeOnly` (standard) nekas den utanför hemnätet och via reläet (403).
- Högst 120 anrop per minut och nyckel (429).

**Fel:** 401 betyder att nyckeln saknas, är fel eller är borttagen. 403 betyder att behörigheten saknas eller att
anropet kom utifrån.

| Väg | Behörighet | Svar |
|---|---|---|
| `GET /api/v1/status` | vilken som helst | `{ server: { name, version }, time }` |
| `GET /api/v1/now-playing` | `nowplaying` | `{ server, time, count, sessions: [...] }` |
| `GET /api/v1/library?limit=12` | `library` | `{ server, counts: { movies, shows, episodes, tracks, albums, audiobooks, podcasts }, recent: [{ kind, title, subtitle, year, added, image }] }` |
| `GET /api/v1/image/:ref?w=300` | `nowplaying` eller `library` | JPEG, där `ref` är `v<titel>` (affisch), `a<album>` (omslag) eller `b<ljudbok>` (omslag) |
| `GET /api/v1/support` | `support` | `{ server, time, count, tickets: [...] }` – bara godkända ärenden som inte är avslutade |
| `POST /api/v1/support/:id` | `support` | Sätter status och svar. Svarar med ärendet. Det enda en nyckel kan skriva |

**Fälten i `sessions[]`:** varje rad har alla fält, `null` där de inte gäller.
- `kind`:
  - `movie`, `episode`: film och serieavsnitt.
  - `live`: live-TV (antenn-TV och IPTV-kanaler). En rad per profil och enhet som tittar, även när flera ser samma kanal.
  - `recording`: en inspelning, färdig eller medan den spelas in (`live: true`).
  - `iptv`: film, serieavsnitt eller tidigare sänt program från en IPTV-källa (`iptvKind`).
  - `music`, `musicvideo`, `clip` (ett ögonblick, även via delad länk), `audiobook`, `podcast`.
- `user`: profilens namn (även barnprofiler). `null` för DLNA och delade länkar, se `guest`.
- `guest`: `dlna` (smart-TV eller spelare utan inloggning) eller `share` (någon som öppnat en delad länk), annars `null`.
- `title`: filmen, serien, programmet, inspelningen, låten, boken eller poddavsnittet. För `live` programmet som
  sänds, eller kanalens namn när guiden saknas.
- `subtitle`: till exempel `S01E02 · Pilot`, `Artist · Album`, författaren, podden, eller för live-TV och inspelningar
  avsnittet, programmets undertitel och kanalen (`Kväll · SVT1 HD`).
- `year`, `season`, `episode`.
- `position` och `duration` i sekunder. För `live` hur långt programmet har kommit och programmets längd. `position`
  är `null` när spelaren inte säger var den är (till exempel en inspelning eller ett tidigare program i webben).
- `paused`. För live-TV och annat som strömmas i segment räknas det som pausat när inga segment hämtats på 25 sekunder.
- `channel`: `{ id, name, number }` för `live`, `recording` och tidigare program (`iptvKind: "catchup"`), annars `null`.
- `program`: `{ title, subtitle, start, stop }` (Unix-sekunder) för samma slag, annars `null`.
- `live`: `true` för live-TV och en inspelning som pågår, `false` för en färdig inspelning och tidigare program.
- `iptvKind`: `movie`, `episode` eller `catchup` för `kind: "iptv"`, annars `null`.
- `device`: enhetens namn (`Chrome`, `Android-app`, `Apple TV`, `Chromecast`, `Symfonium (Subsonic)`, `DLNA-spelare` …).
- `remote`: tittar utanför hemmet.
- `mode` och `quality`: `direct`, `remux`, `transcode` eller `download` (en nedladdad film som spelas från enheten).
  Gäller bara film och serier.
- `started`.
- `image`: referensen till `/api/v1/image`, eller `null`.

**Hur det räknas:**
- Film och serier kommer från uppspelningssessionerna. Framstegen från spelaren (var 10:e sekund) håller dem igång och tar
  upp dem igen om servern tappat dem.
- Live-TV, inspelningar, IPTV, musikvideor, ögonblick och DLNA räknas från strömmens förfrågningar: medan filen
  skickas och en minut efter senaste segmentet. Efter en omstart av servern syns de igen vid nästa segment.
- Musik: per profil låten som spelaren sa att den startade (webben och apparna, och Subsonic-appars `scrobble`, även
  med `submission=false`) tills den tagit slut. Annars den senast hämtade låten, så att musikappar som inte säger något,
  Chromecast, AirPlay, CarPlay och DLNA också syns. En låt som hämtas i förväg byter inte bort den som spelas.
- Ljudböcker och poddar räknas som spelande om framsteg skickats de senaste 90 sekunderna.
- Administratören ser samma rader med adressen (`ip`) i `GET /api/activity/streams`. Film och serier finns i
  `GET /api/activity`, där de kan stoppas.

### Support: felrapporter för teamet

Användarna skickar feedback och felrapporter med knappen *Feedback* i webben. Ingenting skickas någonstans: teamet
hämtar själv, och ser bara det en administratör har godkänt under *Administration → Support*. Administratörens egna
ärenden är godkända direkt.

`GET /api/v1/support` ger godkända ärenden som inte är avslutade (status `approved`, `working` eller `needinfo`),
äldst först. Väntande, avslagna, borttagna och åtgärdade ärenden finns aldrig med.

**Fälten i `tickets[]`:**
- `id`.
- `kind`: `bug` (något fungerar inte) eller `idea` (förslag eller synpunkt).
- `area`: vad det gäller, till exempel `Film och serier`, `Musik`, `Live-TV` eller `Uppspelning`.
- `title` (kan vara `null`) och `text`: det administratören godkände. Administratören kan ha ändrat texten.
- `from`: `admin` eller `användare`. Namn på användare skickas aldrig.
- `status`: `approved` (nytt, eller ett svar har kommit), `working` eller `needinfo`.
- `version`: `null` tills ärendet är åtgärdat.
- `created` och `updated` (unix-sekunder).
- `thread`: tidigare svar, `[{ from: "team" | "admin" | "användare", text, created, status?, version? }]`.
  `status: "reopened"` (från `admin`) betyder att administratören öppnat ett åtgärdat ärende igen; `text` är då
  förklaringen (kan vara tom).
- `context`: teknisk information, eller `null` om användaren eller administratören valde bort den:
  `version` (serverns), `page` (hash-rutten utan frågedel; i apparna skärmens namn), `browser` (user agent), `screen`,
  `lang`, `installed`, `app: { name, version, platform }` (från Expo- och Android-appen, t.ex. `Android`, `0.8.0`,
  `Android 14 (API 34) · TV · Chromecast HD`),
  `title: { id, kind, name, year, format }` om man stod på en titel, `lastPlayback: { item, name, format, mode,
  quality, position, duration, remote, minutesAgo }` (bara `bug`, senaste dygnet) och `pageErrors` (högst fem, bara
  `bug`). IP-adresser finns aldrig med, och token, nycklar och e-postadresser maskeras.

`POST /api/v1/support/:id` tar `{ status, reply?, version? }`:
- `status`: `working`, `needinfo` (kräver `reply` med frågan) eller `fixed`.
- `reply`: teamets svar till den som rapporterade, högst 4000 tecken. Visas som text, aldrig som HTML.
- `version`: versionen felet är åtgärdat i (med `fixed`), högst 30 tecken av bokstäver, siffror, `.`, `+` och `-`.
- Förfrågan får vara högst 16 kB (413).

Bara godkända, öppna ärenden kan ändras. Allt annat ger 404: väntande, avslagna, åtgärdade och okända ärenden.
Efter `fixed` är ärendet avslutat och lämnar listan. Administratören kan öppna ett åtgärdat eller avslaget ärende
igen: antingen som `approved` (det kommer tillbaka i listan, `version` blir `null` och `thread` får ett inlägg med
`status: "reopened"`) eller som väntande (det syns inte förrän administratören godkänt det igen). Avslutade ärenden
tas bort från servern 180 dagar efter senaste ändringen (inställbart).

Med `needinfo` kan den som rapporterade (eller en administratör) svara under *Mina ärenden*. Administratörens svar
syns direkt i `thread` och ärendet blir `approved` igen. Svaret från en vanlig användare syns först när en
administratör har godkänt det.

```bash
curl -H "X-Api-Key: bxtv_…" https://tv.example.org/api/v1/support
curl -H "X-Api-Key: bxtv_…" -H "Content-Type: application/json" \
  -d '{"status":"fixed","reply":"Rättat.","version":"1.2.3"}' https://tv.example.org/api/v1/support/12
```

Finns teamet utanför hemmet måste nyckeln skapas utan *Bara från hemnätet*.

**Webbens egna vägar** (vanlig inloggning, inte API-nyckel; Expo-, Android- och iOS/tvOS-appen använder samma): `POST /api/support` (nytt ärende: `{ kind, area, text,
tech, context }`, högst 5 per timme för andra än administratörer), `POST /api/support/context` (förhandsvisning av
det som bifogas), `GET /api/support` (mina ärenden), `GET /api/support/count`, `GET /api/support/:id`,
`POST /api/support/:id/reply` och `POST /api/support/:id/seen`. Man når bara sina egna ärenden; någon annans ger 404. Administratören (hemnätet):
`GET /api/admin/support`, `PUT /api/admin/support/:id`, `POST …/approve`, `…/reject`, `…/reply`,
`…/reply/approve`, `…/reply/reject`, `…/reopen` (`{ to: "approved" | "pending", note? }`, bara åtgärdade och
avslagna ärenden – annars 409; standard `pending`, där `note` stannar på servern) och `DELETE /api/admin/support/:id`.

**Olästa uppdateringar för den som rapporterade.** När teamet ändrar status eller svarar (`POST /api/v1/support/:id`),
och när en administratör godkänner, avslår, svarar på eller öppnar någon annans ärende igen, får ärendet en oläst
uppdatering för den som rapporterade. Det den som rapporterade själv gör räknas aldrig (inte heller en administratörs
ändringar i sitt eget ärende), och samma status utan svar från teamet ändrar ingenting.
- `GET /api/support/count` → `{ needinfo, updates, review? }`: `updates` är antalet egna ärenden med en oläst uppdatering.
- `GET /api/support` → varje ärende har `unread` (`true`/`false`) och `lastUpdate`: `null` eller
  `{ status, text, ts, version? }`, den senaste uppdateringen (finns kvar efter att den lästs). `status` är `approved`,
  `rejected`, `working`, `needinfo`, `fixed` eller `reopened`; `text` är svaret eller förklaringen, högst 200 tecken
  (tom om bara statusen ändrades); `ts` i unix-sekunder; `version` med `fixed` om teamet angav en.
- Uppdateringen blir läst när den som rapporterade öppnar ärendet (`GET /api/support/:id`), svarar i det, eller med
  `POST /api/support/:id/seen` (svarar `{ ok: true }`; någon annans ärende ger 404). Apparna visar en notis på
  enheten när `updates` ökar eller ett ärende får `unread`; ingenting skickas ut från servern.

Administratören får en notis (händelsen `support` under *Notiser*, på från början) när ett ärende eller ett svar
väntar på granskning: högst en per timme, och det som kommer under tiden samlas i nästa. Notisen säger bara hur
mycket som väntar och länkar till `#/admin/support` (med serverns adress utifrån om den är inställd) – aldrig
ärendets text, rubrik, nummer eller namn, eftersom notistjänsten oftast ligger utanför servern.

IP-adresser lämnas aldrig ut.

## Personuppgifter: `/api/privacy`, `/api/me/export`, `DELETE /api/me`

Nya vägar, alla kräver inloggning. Webben har sidan *Integritet*; iOS/tvOS-appen använder `GET /api/privacy` och
`DELETE /api/me` för *Radera mitt konto* i Inställningar (Apples regel 5.1.1(v), `AccountDelete.swift`).

- **`GET /api/privacy`** svarar med:
  - `contact`: sträng eller `null`;
  - `retention: { historyDays, auditDays, ipDays, supportDays }` (`supportDays`: hur länge avslutade feedbackärenden sparas);
  - `services`: flaggor för de externa tjänster som är på;
  - `canDeleteSelf` (vanligt huvudkonto: inte administratör eller profil) och `hasPassword`. `hasPassword` är `false`
    för konton som enkel inloggning skapat och där ingen satt ett eget lösenord sedan dess (de fick ett slumpat
    lösenord som ingen känner till); de bekräftar raderingen med kontots namn.
- **`GET /api/me/export`** ger en JSON-bilaga `braxhn-tv-mina-uppgifter-ÅÅÅÅ-MM-DD.json` (`format:
  "braxhn-tv-personuppgifter/1"`):
  - `users`: kontot och dess profiler;
  - `tables`: raderna per tabell;
  - `items`: titlarna raderna pekar på.

  Lösenord, PIN-koder, nycklar och token tas aldrig med.
- **`DELETE /api/me`** tar `{ "password": "…" }`, eller `{ "confirm": "<kontots namn>" }` för konton utan lösenord.
  - Svarar 200 och tar bort kakan. Kontot, dess profiler, deras inloggningar på alla enheter och allt som pekar på dem
    raderas.
  - Profiler och administratörer får 400 med `code: "profile"` respektive `"admin"`.
  - Fel lösenord eller namn ger 400 med `code: "wrong_password"` respektive `"wrong_name"` och räknas som ett
    misslyckat försök (429 vid spärr). Äldre servrar skickar bara `error`.
- **`GET /api/tmdbimg/:size/:file`** ger en TMDB-bild via servern (bara TMDB:s storlekar och filnamn, annars 404).
  - Webben använder den för TMDB-adresser i svaren.
  - Svaren har kvar TMDB:s adresser, så apparna kan använda dem som förut.
- **`/api/settings`** (admin) har tre nya fält:
  - `privacyContact`: sträng, högst 200 tecken;
  - `auditDays`: 30–3650;
  - `supportDays`: 30–3650, hur länge åtgärdade och avslagna feedbackärenden sparas efter senaste ändringen.

## Enkel inloggning: `/api/sso/*` och `/api/me/sso`

Webben använder dem, och apparna (iOS, Android och Expo) för "Logga in med …" i systemets webbläsarflik (se
*Apparna* nedan). LDAP-användare loggar in med `POST /api/login` som förut.

- `GET /api/sso/providers` (utan inloggning): `{ providers: [{ id, name, kind: "oidc" }], ldap: [namn], localLogin: "all" | "admin", app: true }`.
  `app` saknas hos servrar som inte kan logga in apparna – då visar apparna inga knappar.
- `GET /api/sso/oidc/:id/start?remember=0|1[&link=1][&app=<state>]` → 302 till leverantören (sätter kakan `bxsso`,
  Path=/api/sso/). Kommer förfrågan till en annan värd än den vitlistade adressen skickas webbläsaren först dit. `link=1`
  kopplar det inloggade webbkontot (huvudkontot) i stället för att logga in. `app` = inloggningen som en app begärt
  (en gång, samma leverantör, aldrig med `link`).
- `GET /api/sso/oidc/:id/callback` (leverantören skickar hit) → 302 till `/#/login/done` (kakan för webben satt),
  `/#/login/link/<biljett>` (bekräfta koppling), `/#/account` (kopplat) eller `/#/login/sso/<kod>` med koden `state`,
  `denied`, `token`, `provider`, `groups`, `email`, `noaccount`, `linked`, `remote`, `2fa`, `disabled` eller `blocked`.
  Från en app: 302 till appens adress med `?code=<engångskod>&state=<state>` eller `?error=<kod>&state=<state>` i stället
  för kakan och `/#/login/done|sso/<kod>` (koppling och tvåstegskod går via webbsidan som för webben).- `GET /api/sso/link/:biljett` → `{ provider, account, canCreate, need2fa, expires }`; `POST` med `{ password, code? }`
  kopplar och loggar in (kaka, `token` om inloggningen kom från en app med `POST /api/login`, eller `{ ok, app: <adress> }`
  med engångskoden till appen om den startades med `app`), `{ create: true }` skapar ett nytt konto
  med ledigt namn (bara när leverantören får skapa konton). Biljetten gäller 10 minuter, en gång, högst 5 fel lösenord.
  `POST /api/sso/mfa/:biljett` (kontots tvåstegskod) svarar på samma sätt.
- **Apparna**: `POST /api/sso/app/begin { provider, redirect }` (utan inloggning) → `{ url, state, secret, ttl }`.
  `redirect` måste vara en av appernas adresser (`braxhntv://sso` för Expo, `net.braxhn.tv://sso` för iOS och Android),
  annars 400; avstängd leverantör 404. `url` öppnas i systemets webbläsarflik, `secret` stannar i appen och skickas aldrig
  via webbläsaren. När fliken når appens adress kontrollerar appen `state` och löser in koden:
  `POST /api/sso/app/redeem { code, secret }` → `{ ok, token, user }` (apptoken). Koden gäller 2 minuter och en gång (även
  ett försök med fel nyckel förbrukar den); fel eller utgången kod ger 400. Fjärråtkomst och krav på tvåstegsverifiering
  utanför hemmet prövas här mot appens förfrågan: `403 { error, code: "remote" | "2fa" }`.
- `POST /api/login` provar LDAP-leverantörerna när det lokala lösenordet inte stämmer (eller kontot inte finns). Nya svar:
  `409 { needLink: true, ticket, account, provider }` (LDAP-användaren heter som ett lokalt konto som inte är kopplat),
  `403` när lösenordsinloggning bara gäller administratörer eller kontot saknar rätt grupp, `503` när LDAP-servern inte svarar.
- `GET /api/me/sso` → `{ providers: [{ id, name, kind, linked, managed, lastLogin }], profile }`; `DELETE /api/me/sso/:pid`
  tar bort kopplingen (400 för konton som leverantören skapat).
- Administration (betrott nät): `GET /api/sso`, `PUT /api/sso/settings` (`{ localLogin }`), `POST /api/sso/providers`,
  `PUT|DELETE /api/sso/providers/:id`, `POST /api/sso/providers/:id/test` (`{ username?, password? }` för LDAP),
  `GET /api/sso/providers/:id/links`, `DELETE /api/sso/providers/:id/links/:uid`. Svaren har `hasSecret` men aldrig
  `clientSecret`/`bindPassword`; ett tomt hemlighetsfält i `PUT` behåller den sparade, `clearSecret: true` tar bort den.

## Uppspelningsval per konto: `/api/me/playback-prefs`

`GET`/`PUT /api/me/playback-prefs` (PUT ändrar bara fälten som skickas):

```json
{ "audioLangs": ["sv", "en", "orig"], "subMode": "foreign", "subLangs": ["sv"], "sdh": "avoid",
  "skipIntro": true, "skipRecap": false, "skipCredits": false, "autoNext": true, "nextCountdown": 8,
  "stillWatching": 3, "qualityHome": "auto", "qualityRemote": "720", "autoSync": true, "audioDesc": false, "saved": true, "remoteCap": "1080" }
```

- Språk är ISO 639-1 (`sv`, `en`); trebokstavskoder (`swe`) tas emot och skrivs om. `orig` i `audioLangs` = filens
  standardspår (originalspråket i de flesta filer). Kommentarsspår väljs aldrig automatiskt; ljudbeskrivning
  (syntolkning: disposition `visual_impaired`, "Syntolkning", "AD") bara med `audioDesc: true` – då på samma språk
  som annars skulle spelas, annars på första språket i `audioLangs` som har en.
- `subMode`: `off` (inga), `forced` (bara tvingade), `foreign` (hela undertexter när ljudet inte är på något av mina
  språk – `subLangs` och `audioLangs` – annars tvingade), `always`. `sdh`: `avoid` eller `prefer`.
- `qualityHome`/`qualityRemote`: `auto`, `orig`, `1080`, `720`, `480`, `360`. Gäller när klienten inte skickar `q`;
  utanför hemmet aldrig över administratörens tak (`remoteCap`). `saved` = valen har sparats någon gång.
- `stillWatching`: fråga *Tittar du fortfarande?* i stället för att starta nästa avsnitt när så många avsnitt i rad
  har startat automatiskt utan att någon rört kontrollerna (0 = aldrig, högst 10, förval 3).

`/api/items/:id/playback` använder valen när klienten inte själv valt (inga ändrade fält, bara tillägg):
utan `audio=` spelas det föredragna ljudspåret, utan `q` (eller `q=auto`) gäller standardkvaliteten. Nya fält:
`defaultAudio` (spårets `index` eller `null`), `defaultSub` (ett `id` i `subtitles` eller `null` – visa den från
början om appen inte har ett eget val), `autoSkip` (`{ intro, recap, credits }`, bool: hoppa över automatiskt efter
en kort nedräkning; `credits` = gå till nästa avsnitt när eftertexterna börjar) och `autoNext`
(`{ enabled: bool, countdown: heltal sekunder, stillWatching: heltal, stillWatchingMinutes: heltal }`: efter
`stillWatching` automatiska avsnitt i rad, eller `stillWatchingMinutes` minuter, utan aktivitet ska klienten fråga
*Tittar du fortfarande?* i stället för att starta nästa; 0 = aldrig. Saknas fälten (äldre server) frågar webben, Expo-appen och Android-appen inte). `/api/items/:id` har också `defaultAudio`/`defaultSub`, där
`defaultSub` kan vara en PGS-bildundertext (webbspelaren ritar dem själv). Avsnitt har dessutom `nextEpisode`
(`{ id, title, season, episode, image }` eller `null` när `nextId` saknas): `image` är avsnittets stillbild
(`/api/image/<id>/thumb`), annars seriens bakgrund eller affisch, eller `null`. Webbspelaren visar det på kortet i
slutet av avsnittet (och nummer och namn på knappen *Nästa avsnitt* vid eftertexterna), liksom Android-appen och
Expo-appen.

Android-appen skickar `cinema=1` vid varje start från början (servern ger trailers bara för filmer och när bio-läget är
på; förut läste appen först `GET /api/me/cinema`), lägger posterna först i spelarens kö och hoppar till filmen vid *Hoppa över* eller
om en trailer inte går att spela. Den skickar också `night=1`/`dialog=1` när nattläge eller tydligare dialog är påslaget.

## Google TV: ljudspår i appen och skärmens HDR-typer (`atrack=1`, `hdrt=`)

Två nya, valfria parametrar till `/api/items/:id/playback` (utan dem är beslutet som förut):

- `atrack=1`: klienten väljer ljudspår själv i en direktuppspelad fil. Ett annat spår än filens standardspår (`audio=`
  eller kontots föredragna språk) ger då `mode: "direct"` i stället för remux, så länge spårets kodek finns i `a=`.
  Klienten väljer spåret `audioSelected` i spelaren. Android-appen skickar det och listar i `a=` också `dts`/`truehd`
  när förstärkaren tar emot bitström eller enheten själv avkodar formatet.
- `sdralt=0`: skärmen visar HDR just nu (Apple-appen). En HDR-remux listas då utan den omkodade SDR-varianten
  bredvid, så att spelaren inte byter ner till en tung omkodning när nätet inte räcker. Utan parametern som förut.
- `hdrt=hdr10,hlg,dovi,hdr10plus`: HDR-typer som skärmen visar (gäller bara med `hdr=1`). En källa vars typ saknas
  tonmappas; Dolby Vision räcker med `hdr10` (baslagret) utom profil 5, som fortfarande kräver `dv=1`.

## Versioner och filmer i flera delar: `versions`, `versionPick`, `parts`, `PUT /api/items/:id/version`

En film kan finnas i flera filer: versioner (4K och 1080p, en hel fil och samma film i två delar) och filmer delade i
flera filer (`Film.CD01.avi` + `Film.CD02.avi`, `disc 1`, `part 2`, `del 1`, eller `[1]` och `[2]` sist i namnet när varje fil är högst en timme). Delarna i samma mapp med samma namn utom
delens nummer blir **en** film (`server/partname.js`, `server/stacks.js`): `duration` och `size` är delarnas summa och
uppspelningen går alltid som HLS-omkodning med delarna i följd (spolning, Fortsätt titta och positionen gäller hela
filmen). Bara tillägg:

- `versions[]` i `/api/items/:id` och `/playback` har nu också `duration` (sekunder), `file` (filnamnet), `folder`
  (mappen), `complete` (bool: `false` = troligen inte hela filmen – en ensam del eller mycket kortare än filmens
  längd), `parts` (antal delar, bara när versionen är delad i flera filer) och `part` (bara när filen är en ensam del).
- `/api/items/:id`: `version` är versionen som visas – profilens val, annars den som troligast är hela filmen (hel fil
  eller alla delar, närmast TMDB:s längd, sedan högst upplösning och störst fil). `duration` och `runtime` är den
  versionens längd. `versionPick` = profilens sparade val (`null` = automatiskt). `parts` (antal) när filmen är delad.
- `/api/items/:id/playback`: utan `version=` används profilens val; annars väljs bland versionerna som är hela filmen
  den som passar enheten. `parts` (antal) när filmen spelas från flera filer; `mode` är då `transcode`.
- `PUT /api/items/:id/version` med `{ version: <id> }` sparar profilens val (gäller alla enheter); `{ version: null }`
  = automatiskt igen. 400 när versionen inte hör till filmen. Svar `{ ok, versionPick }`.
- `POST /api/items/:id/progress` tar `version` (valfritt): filen som spelades. Sedd och förloppet räknas mot dess längd.
  Utan `version` gäller filen som `/playback` senast gav profilen för filmen.
- `GET /api/stream/:id/download?part=2`: en del av en delad film (utan `part` del 1). Spara offline ger hela filmen.
- Undertextfiler bredvid delarna (`Film.CD01.sv.srt`, `Film.CD02.sv.srt`) blir en undertext med del 2 förskjuten.
  Inbäddade undertexter och bildundertexter i delarna används inte.

## Synkade undertexter: `/api/items/:id/subs/:sid/sync`

Externa och nedladdade undertextfiler kan synkas mot ljudet (`server/subsync.js`). Servern lägger själv på sparad
justering när undertexten hämtas (`/api/stream/:id/subs/:sid.vtt`, även HLS-spellistornas undertexter), så apparna
behöver inte göra något. Svaret cachas upp till 10 min (`Cache-Control: private, max-age=600`).

- Nya fält i `subtitles` i `/api/items/:id/playback`: `source` (`embedded`, `external`, `downloaded`), `syncable` (bool)
  och `sync` (`{ offset, ratio }`, bara när en justering är sparad – redan inräknad i `url`). Nytt fält `subAutoSync`
  (bool, kontots val `autoSync` i `/api/me/playback-prefs`, standard `true`).
- `GET` ger läget: `{ syncable, offset, ratio, auto: { offset, ratio, score } | null, job: null | { state, progress,
  error, result, previous } }`. Tiderna blir `t · ratio + offset` (sekunder). `state`: `queued`, `running`, `done`,
  `unsure` (ingen säker förskjutning – inget ändrat) eller `error`. `result`: `{ offset, ratio, fps: { from, to } | null,
  score, confident }`; `previous` = värdena före synken (för Ångra).
- `POST` (`{ audio?: ljudspårets index, force?: bool }`) startar en synk (en åt gången på servern). Ett sparat
  automatiskt resultat för samma fil och ljudspår används direkt (`result.cached`) om inte `force` anges.
- `PUT` (`{ offset, ratio? }`) sparar en manuell justering (offset ±600 s, ratio 0,9–1,1, annars 1).
- Bara undertextfiler kan synkas: inbäddade spår ger **400**. Gäller alla konton som får se titeln.

## Automatiskt hämtade undertexter: `subsFetching`, `fetched`, `/api/items/:id/subfetch`

Med en nyckel till OpenSubtitles eller Subdl hämtar servern saknade undertexter själv (`server/autosubs.js`, källkedjan i `server/subsources.js`: OpenSubtitles, sedan Subdl och Podnapisi som reserv): vid skanning och när
profilens undertextval (`subMode` `always`, eller `foreign` med ljud på ett annat språk) vill visa en hel undertext på
ett språk som titeln saknar. En vanlig träff (inte exakt filhash, och alltid för reserverna) synkas mot ljudet av servern. Allt är tillägg:

- `/api/items/:id/playback`: `subsFetching` (bara när något hämtas, t.ex. `["sv"]`) – språken som servern hämtar för
  titeln just nu. Högst ett försök per titel, språk och dygn; inget alls när administratören stängt av det.
- Varje post i `subtitles`: `fetched` (bara automatiskt hämtade: `{ exact: bool, sync: null | "queued" | "running" |
  "done" | "unsure" | "error" }` – `unsure`/`error` = behölls men kanske inte synkad) och `key`
  (`"<källa>:<filnamn>"` för undertextfiler; `id` som `d0`/`x1` kan flyttas när en fil tillkommer).
- `GET /api/items/:id/subfetch` (inloggad, samma behörighet som titeln): `{ fetching: ["sv"], subtitles: [...] }` med
  `subtitles` i samma form som i `/playback` men adresserna utan token (webben skickar kakan). Webbspelaren frågar den
  tills undertexten finns, och efter *Sök undertext…* i spelaren.

## Sök undertexter på nätet: `/api/items/:id/subsearch`, `/api/items/:id/subdownload`

`GET /api/items/:id/subsearch?lang=sv,en` (inloggad, samma behörighet som titeln) söker i alla påslagna källor
(`server/subsources.js`): OpenSubtitles.com, Subdl och Podnapisi. Svaret är som förut en lista med `{ fileId, name,
lang, downloads, hi, hashMatch, fps, rating, ai, forced }`; tillägg: `source` (`"opensubtitles"`, `"subdl"` eller
`"podnapisi"`) och `sourceName` (namnet att visa). OpenSubtitles kommer först; `hashMatch` (exakt filhash) kan bara vara
sant för OpenSubtitles. Vid flera språk kommer träffarna i språkens ordning och högst 25 per källa, fördelade så att varje
språk får plats; språk med få träffar i en full sida frågas en gång till för sig. En källa som är pausad eller svarar fel hoppas över; **400** om ingen källa är påslagen, **502**
om alla som frågades misslyckades.

Valfria tillägg (utan dem som förut): `lang` tar högst **8** språk (förut 5), och `lang=all` söker på alla språk (ingen
språkparameter till källorna). `q=<titel>` (högst 120 tecken) är en fritext-titel som ersätter titelns vanliga sökning
(tmdb-id, titel och år); för avsnitt behålls säsong och avsnitt. Felsvaren har (tillägg) `code`: `no_source` (400, ingen
källa påslagen), `quota` (502, dagens gräns eller för många anrop – `error` är källans egen text) eller `unavailable` (502).

`POST /api/items/:id/subdownload` med `{ fileId, lang, source? }` laddar ner träffen till servern (`source` saknas =
`opensubtitles`, som förut). Svar `{ file, remaining, syncing?, id? }` (`remaining` = nedladdningar kvar idag, bara
OpenSubtitles; `id` (tillägg) = undertextens id i `/api/items/:id` och `/playback`, så att titelsidan kan förvälja den). Webbläsaren kontaktar aldrig källorna, och ingen nyckel finns i `fileId`.

## Repliksökning: `/api/search/lines`

`GET /api/search/lines?q=<replik>&limit=<1–60, standard 30>` (inloggad, även apptoken) söker i titlarnas
textundertexter (`server/sublines.js`). Orden måste stå i följd; sista ordet får vara början av ett ord; versaler och
skiljetecken spelar ingen roll, å/ä/ö är egna bokstäver. Bara titlar som profilen får se (bibliotek och åldersgräns).
Svar: `{ q, lines: [...], status: { enabled, indexing, fts?, titles?, lines? } }` (antalen bara för administratören).
Varje replik: `id` (filmen eller avsnittet – spela med `/api/items/:id/playback?start=`), `version` (bara när repliken
kommer från en annan filmversion), `kind`, `title` (filmen/serien), `year`, för avsnitt `episodeTitle`, `season`,
`episode`, `show`; `t`/`end` (sekunder, med undertextsynken inräknad), `line`, `marks` (`[[start, slut]]`, teckenindex
i `line`), `before`/`after` (repliken före/efter eller `null`), `lang`, `label` och `thumb` (`{ url, col, row, cols,
rows, w, h }` = rutan i ett ark från `/api/items/:id/trickplay/:n`, eller `null`). Android-appen läser `id`, `t`, `line`, `marks`, `before`/`after`, titelfälten och `status` (`indexing` som valfri typ – ett objekt för administratören).

## Familjefilter: `filter` i `/api/items/:id/playback`

Nytt, valfritt fält (bara när profilens familjefilter är på, `server/familyfilter.js`):
`filter: { mode: 'mute'|'skip', item, ready, server, mute: [[start, slut], …], skip: [{ id, start, end, label }, …] }`.
`mute` = sekunder att tysta (hela repliker med en svordom, med marginal och undertextsynken inräknad), `skip` = scener att
hoppa över (bara läget `skip`), `item` = filen som markeringar gäller (versionen som spelas), `ready` = undertexterna är
indexerade (annars tom lista tills repliksökningens jobb läst dem), `server` = strömmen är redan tystad av servern.

- **Utan klientstöd (apparna, Chromecast):** servern tystar själv – ett ljudspår kodas om (AAC) med ett volymfilter, bilden
  kopieras (`mode` blir `remux`/`transcode` i stället för `direct`, `reasons` innehåller *familjefiltret tystar
  svordomar*, HLS-adressen har `ff=1`). Inga nya fält behöver läsas.
- **Klienter som tystar själva** skickar `ffc=1` (webbspelaren): beslutet är då som utan filter (direktuppspelning
  behålls) och `server` är `false`; klienten tystar i `mute` och hoppar över `skip`. Gäller bara profiler som valt filtret
  själva: för **barnprofiler** (läget bestäms av huvudkontot/administratören) tystar servern alltid (`server: true`, även
  med `ffc=1`), HLS-sessionen tystas även om `ff=1` tas bort ur adressen, och för titlar med svordomar nekas
  `/api/stream/:id/direct`, `/download`, `/offline-file` och `/api/items/:id/offline` (**403**).
- **Undertextsynken** (`POST`/`PUT /api/items/:id/subs/:sid/sync`) flyttar även intervallen och ändras därför bara av vuxna
  profiler (barnprofiler **403**; `GET` går bra).
- **Undertexterna** (`subtitles[].url`, `/api/stream/:id/subs/:sid`) maskeras av servern efter profilen (`***` i
  stället för ordet, tiderna orörda); adressen får `ff=1` så att cachen skiljer profilerna åt. Repliksökningen
  (`/api/search/lines`) maskerar `line`/`before`/`after` på samma sätt.

Övriga routes (inloggad):
- `GET`/`PUT /api/me/family-filter` – `{ mode, setting ('' = standard), kid, canChange, kidsDefault }`; `PUT { mode }`
  (`''`, `off`, `mute`, `skip`) nekas för barnprofiler (**403**). Huvudkontot ändrar en profil med
  `PUT /api/profiles/:pid { familyFilter }`; `GET /api/profiles` har `familyFilter` och `familyMode`.
- `GET /api/items/:id/skips` → `{ skips: [{ id, start, end, label, scope, by, mine, canDelete }], canAdd, canShareAll, mode }`,
  `POST /api/items/:id/skips { start, end, label?, scope: 'me'|'household'|'all' }` (minst 0,5 s, högst 30 min; barnprofiler
  **403**, `all` bara administratören), `DELETE /api/skips/:sid` (den som skapade, huvudkontot för hushållets, administratören).
- Administratören (betrott nät): `GET`/`PUT /api/admin/family-filter` (`{ builtin, custom: { sv, en, off }, kidsDefault }`;
  `PUT { kidsDefault?, sv?, en?, off? }`) och `POST /api/admin/family-filter/test { text, lang? }` → `{ masked, hit }`.

## Hälsokontroll och rättad språkmärkning: `/api/admin/health*`

Bara för administratören på betrott nät (webbens `#/health`, `server/health.js`). `GET /api/admin/health` →
`{ issues, unreadable, overrides, kinds, status, settings, arr }` (`unreadable` = filer som skanningen inte kunde läsa med
ffprobe: `file`, `dir`, `library`, `error`, `tries`, `at`, `skipped` – `true` = försöks igen först när filen ändras); varje fynd har `id`, `item`, `kind` (`broken`, `truncated`,
`length`, `decode`, `sync`, `audiolang`, `sublang`, `bitrate`, `quality`, `duplicate`, `missing`), `key`, `severity`
(`error`/`warn`/`info`), `detail` (`msg` + typens fält, för språk `track`/`current`/`suggest`), `ignored`, `action`
(`search`/`blocklist`) och `actions`. `POST /run` (`{ full }`), `PUT /settings` (`{ enabled, samples, maxMbps }`),
`POST /issues/:id/ignore` (`{ ignored }`), `POST /issues/:id/replace` (`{ blocklist }` – Radarr/Sonarr söker en ny
version, ev. efter att den hämtade releasen markerats som misslyckad; 409 utan Radarr/Sonarr, 404 när titeln inte finns
där, 429 vid upprepning inom 5 min) och `PUT /lang` (`{ item, track, lang }`, `track` = `a<index>` ljud, `e<index>`
inbäddad undertext, `<källa>:<filnamn>` undertextfil; `lang` = tre bokstäver, tomt = ta bort). **För apparna:** en
rättad märkning syns som vanligt `lang` i `/api/items/:id/playback` (`audio`, `subtitles`) och `/api/items/:id` – inga
nya fält; filen ändras aldrig och rättelsen gäller bara så länge filen är oförändrad (mtime/storlek).

**Diagnostikpaket** (`server/diagnostics.js`): `POST /api/admin/health/diagnostics` (`{ names }` – `true` = ta med fil- och
mappnamn) → `{ id, filename, names, bytes, files: [{ name, text, bytes }] }`, maskerat (token, lösenord, e-post, IP);
`GET /api/admin/health/diagnostics/:id` → exakt det arkivet (`application/gzip`, tar.gz) i 15 minuter, sedan 404.
## Diskrådgivaren: `/api/admin/shrink*`

Bara för administratören på betrott nät (webbens `#/shrink`, `server/shrink.js`); apparna använder det inte.
`GET /api/admin/shrink?lib=&sort=size|gain|rate|seen&limit=&codec=&notSeenDays=` → `{ report, settings, encoders, metric,
jobs, trash, state, waitReason, arr }`. `report` har `totals` (`bytes`, `count`, `saving`, `never`, `stale`, `wanted`),
grupper `libraries`, `shows`, `resolutions`, `codecs` (`key`, `label`, `bytes`, `count`, `minutes`, `mbPerMin`, `saving`,
`lastSeen`), `versions` (`main`, `files`, `reclaim`, `extra`), `titles` (per fil: `size`, `mbPerMin`, `res`, `vcodec`,
`lastSeen`, `never`, `wanted`, `estimate` = `{ saving, after, videoKbps, afterKbps }` eller `{ skip }`, `job`) och
`calibration`. `PUT /settings` (`{ codec: hevc|av1, allowCpu, window: 'HH:MM-HH:MM'|'', onlyIdle, paused, quality:
high|balanced|small, minVmaf, minSsim, minPsnr, samples, trashDays, notSeenDays }`, 400 vid fel värde).
`POST /queue` (`{ items: [id], codec?, force? }` eller `{ rule: { library, codecs, minMbPerMin, notSeenDays, minGainPct },
preview? }`) → `{ queued, skipped: [{ id, reason }] }` (409 när ingen kodare får användas; preview → `{ matches, saving,
titles }`). `POST /calibrate` (`{ item, codec? }`) → `{ encoder, measured, model, factor }`. `POST /run`.
`POST /jobs/:id/cancel`, `POST /jobs/:id/restore` (originalet tillbaka ur papperskorgen, 404 om det inte finns kvar) och
`DELETE /jobs/:id/trash` (töm nu). Jobbens `status`: `queued`, `running`, `done`, `rejected` (kvaliteten räckte inte –
originalet behållet), `failed`, `cancelled`, `restored`. **För apparna:** efter ett byte har titeln samma id; `vcodec`,
storlek och spår i `/api/items/:id` och `/playback` beskriver den nya filen (vanligen HEVC) – inga nya fält.

## Omkodning till HEVC/AV1: `tc=` och `vcodec`

Bara tillägg – en klient utan `tc` får H.264 i MPEG-TS vid omkodning precis som förut.

- `GET /api/items/:id/playback?…&tc=hevc,av1`: codecs som klienten kan avkoda i **HLS med fMP4** vid omkodning.
  Servern väljer AV1 före HEVC, grafikkortets kodare före processorns (x265/SVT-AV1 bara när administratören valt det),
  och faller tillbaka till H.264 när ingen kodare finns. Direktuppspelning och remux påverkas inte.
- Nytt fält `vcodec` (String) i svaret: videons codec i strömmen – vid omkodning `h264`, `hevc` eller `av1`, annars källans.
- HEVC/AV1-strömmen är fMP4 (`#EXT-X-MAP:URI="init.mp4…"`, segment `seg-N.m4s`), HEVC med `hvc1`, 8 bitar (Main), BT.709,
  inga B-bilder, samma segmentrutnät och tidsstämplar som H.264. Taket för en kvalitetsnivå är lägre (HEVC 60 %, AV1 50 %
  av H.264:s), även i ABR-masterns `BANDWIDTH`.
- Slutar kodaren fungera byter servern sessionen till H.264 (fortfarande fMP4). Har spelaren redan hämtat initsegmentet
  passar de nya segmenten inte: hämta `/playback` igen med `tc=` tomt (webbspelaren gör det vid ett avkodningsfel).
- Administratören väljer i `PUT /api/settings` med `transcodeVcodec`: `auto` (grafikkortet, standard), `cpu` (även processorn)
  eller `h264` (alltid H.264). `GET /api/settings` har `transcodeVcodec` och `transcode` (ffmpeg-version, kodare, tonmappning).

## H.264-remux i fMP4: `fmp4=1`

Bara tillägg – en klient utan `fmp4` får H.264-remux i MPEG-TS precis som förut.

- `GET /api/items/:id/playback?…&fmp4=1` (skickas av iOS/tvOS-appen från 1.7.7, tillsammans med `avp=1`): Apples
  spelare klarar att H.264 remuxas till **fMP4** (`fmt=fmp4&tag=avc1` i strömmens adress, `#EXT-X-MAP` + `seg-N.m4s`, ett
  segment per GOP som för HEVC). Servern väljer det bara när TS skulle bli sämre:
  - Dolby Digital, Dolby Digital Plus och Atmos (`ac3`/`eac3`), eller surround som blir E-AC-3, på iPhone/iPad
    (`nhls=1`): ljudet följer med orört i stället för att bli AAC stereo. Apple TV spelar Dolby i TS och får TS som förut.
  - Filer med öppen GOP (`gop` `tc`/`ra`): remux från nyckelbilden före startpositionen även vid Fortsätt titta, i stället
    för omkodning. Svaret har då inget `gop`-fält – spolning sker med spelarens egen seek, utan omstart.
- Kräver att filens nyckelbildslista är komplett (filens index hade varje nyckelbild, eller hela filen lästes). Listor
  sparade före 1.7.7 kontrolleras i bakgrunden första gången; till dess TS.
- Serveradministratören stänger av med `APPLE_FMP4=0` (allt), eller `APPLE_OPENGOP_FMP4=0` (bara öppen GOP – omkodas
  vid Fortsätt titta som förut).

## Bildundertexter som klienten ritar själv: `bsub=1`

Bara tillägg – en klient utan `bsub` får en vald bildundertext inbränd precis som förut.

- `GET /api/items/:id/playback?…&sub=<id>&bsub=1` (skickas av iOS/tvOS-appen från 1.7.9 när en bildundertext valts):
  klienten ritar PGS-undertexter (Blu-ray, `hdmv_pgs_subtitle`) själv ovanpå bilden. En vald PGS-undertext bränns då
  inte in – filmen spelas direkt eller remuxas som utan undertext (4K HDR orört), och svaret har `burn: null`. Andra
  bildundertexter (DVD/VobSub, DVB) bränns in som förut. Servern börjar läsa spåret redan vid `/playback`, där
  uppspelningen börjar (`start`).
- `imageSubs` i svaret (fanns redan för webbspelaren): `[{ id, label, lang, forced, url }]` – en post per PGS-spår,
  `url` med strömmens mediatoken (`?v=<filens mtime>&t=…`).
- `GET /api/stream/:id/pgs/:sid?…&pos=<s>` (samma mediatoken): tidslistan som tolkats hittills,
  `{ w, h, done, error, upto, cues: [{ s, e, i: [[x, y, w, h, n]] }] }`. `w`×`h` = undertextens yta (oftast
  1920×1080, även för 4K), `x, y, w, h` = bildens läge och storlek i den ytan, `n` = bildens nummer, `s`/`e` = start och
  slut i sekunder (`e` kan vara `null`: visa i 5 s). `pos` = var tittaren är: servern läser spåret därifrån först och
  väntar högst 2,5 s på de närmaste 15 sekunderna. `done: false` = fråga igen (appen och webben var 3:e sekund);
  `error` = spåret gick inte att läsa. Färdiga listor cachas per fil och spår (filens mtime) under `cache/pgs`.
- `GET /api/stream/:id/pgs/:sid/:n.png` (samma adress med `/<n>.png` före frågan): bilden som PNG med genomskinlighet.
- Bilden ritas skalad likformigt med undertextens yta centrerad på videon (även med svarta kanter); se
  `apps/apple/Shared/BitmapSubCore.swift` och `web/js/player/subs.js`.
- Behövs inbränning ändå bränns den in i högst 1080p även när Original valts för en större film (`q` blir `1080`,
  skälet "4K skalas till 1080p för snabbare start"), och undertexten läggs på den skalade och tonmappade bilden.
  Serveradministratören stänger av 1080p-gränsen med `BURN_1080=0`.

## Förhandsbilder i Apples tidslinje: I-frame-spellista

Bara tillägg. För Apples spelare (`avp=1`, eller `nhls=1` utan `exo=1`) får strömmens adress `ifr=1`, och mastern listar
förhandsbilderna för spolning som en I-frame-spellista när de finns:

```
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=…,AVERAGE-BANDWIDTH=…,RESOLUTION=240x136,CODECS="avc1.4d….",URI="iframes.m3u8?v=…&t=…"
```

- `GET /api/stream/:id/hls/iframes.m3u8` (samma mediatoken som strömmen): `#EXT-X-I-FRAMES-ONLY`, version 7,
  `#EXT-X-MAP` med `BYTERANGE` för initsegmentet och en post per bild (`#EXTINF` = tid till nästa bild, ungefär 10 s,
  `#EXT-X-BYTERANGE:<längd>@<start>`) i `iframes.mp4`. 404 när filen inte finns eller är avstängd.
- `GET|HEAD /api/stream/:id/hls/iframes.mp4`: fMP4 med en H.264-nyckelbild (Main, 8 bitar, förhandsbildernas storlek)
  per fragment (`moof`+`mdat`). Stödjer `Range` (206).
- Bilderna görs ur förhandsbilderna för spolning (`/api/items/:id/trickplay`) i bakgrunden första gången en Apple-spelare
  spelar filen, och listas först när filen är kontrollerad (varje fragment en nyckelbild på rätt tid; `BANDWIDTH` =
  högsta bildens bithastighet + 10 %). Nästa uppspelning får dem. Saknas förhandsbilderna listas ingen I-frame-spellista.
- Som standard bara när huvudströmmen är MPEG-TS (H.264-remux och omkodning), inte med fMP4 (`fmt=fmp4`: H.264 till
  Apple-appen, HEVC, HDR): där snabbspolade AVPlayer i testsamlingen bara till första bilden. `IFRAME_PLAYLIST=0` stänger
  av, `IFRAME_PLAYLIST=alla` (eller `hdr`) lägger till den även för fMP4 och HDR. Andra spelare (webbspelaren, Android,
  Chromecast) får ingen.

## Kö på Chromecast: `queue=1`

`/api/items/:id/playback?cast=1&queue=1` ger samma svar som vanligt (med en egen mediatoken för titeln) men räknas
inte som en uppspelning: ingen förstart av omkodningen, ingen rad under Aktivitet och ingen Trakt-start. Webben köar
nästa avsnitt så på Chromecasten; apparna kan använda det på samma sätt.

## Snabbstart: väck disken i förväg (`POST /api/items/:id/wake`)

Valfritt för apparna. `POST /api/items/:id/wake` (inloggad, samma behörighet som titeln – annars 404) läser några
kilobyte av filen i bakgrunden så att en sovande arraydisk börjar snurra upp innan användaren trycker Spela. Serie =
profilens nästa avsnitt. Svar `{ ok: true, woke }` (`woke: false` = nyss väckt, högst en gång per minut och titel,
eller snabbstarten avstängd). `/api/items/:id` (titelsidan) och `/api/items/:id/playback` väcker redan disken på
servern, så apparna behöver inte anropa den – den är till för fokus på en Spela-knapp i en lista.

Startcachen (`server/prestart.js`) är osynlig för klienterna: `/api/stream/:id/direct` svarar med samma byte och
samma rubriker (`Content-Length`, `Content-Range`, `Accept-Ranges`) oavsett om de kommer ur cachen eller filen, och
HLS-adresserna är oförändrade. För profiler med skärmtid skickar servern `/direct` i högst fyra gånger filens
bithastighet (minst 1 MB/s) efter en snabb start på två minuters video (minst 32 MB), gemensamt för alla förfrågningar
mot samma fil (`server/pace.js`). En spelare som läser i normal takt märker inget; hela filen går inte att kopiera på
några sekunder. `/offline-file` och profiler utan skärmtid påverkas inte. `/download` (originalfilen som nedladdning)
ger **403** för profiler med skärmtid, eftersom tiden inte kan räknas när filen spelas i en annan spelare (nedan).
Ljudböcker och nedladdade poddavsnitt (`/api/audiobooks/files/:fid/stream`, `/api/podcasts/episodes/:eid/stream`) går
utanför hemmet i åtta gånger filens bithastighet (minst 48 kB/s) när webbläsarens ljudelement hämtar dem
(`Sec-Fetch-Dest: audio`): varje förfrågan börjar med minst 2 MB i full fart, och filens huvud (MP4:s `moov`, MP3:s
ID3) räknas inte. Hemma, nedladdning för offline (fetch) och appar får filen i full fart som förut. Administration (betrott nät): `GET/PUT /api/ops/prestart` (`on`, `maxGb`),
`POST /api/ops/prestart/clear` och `POST /api/ops/prestart/fill`.

### Statistik och hack (tillägg)

`GET /api/stream/:id/stats?pid=` (inloggad, titeln måste vara tillåten för profilen) ger spelarens Statistik:
`session` (null vid direktuppspelning) med `mode`, `fmt`, `vcodec`, `quality`, `tonemap`, `encoder`, `running`,
`throttled` (pausad för att den ligger långt före), `done`, `speed` (× realtid, null tills ffmpeg rapporterat),
`ahead` (sekunder före spelarens senaste begäran), `keepingUp`, `waits`/`maxWait`/`lastWait` (väntan på segment efter
starten); `loop` (`p99`, `max` i ms de senaste 10 s, `block` = senaste stoppet över 40 ms med bakgrundsjobbens typer);
`jobs` (typer av pågående jobb) och `watching`. Varje HLS-segment har rubriken `X-Seg-Wait` (ms servern väntade på
att det blev klart). `POST /api/stream/:id/stall?pid=` med `{ position, buffer, dropped, bw, bitrate, lastFrag: { load,
wait, dur } }` (alla valfria) när uppspelningen stannat: svaret `{ ok, cause, text }` där `cause` är `server-busy`,
`transcode`, `disk`, `network` eller `client`; högst en rapport per uppspelning och 5 s (`skipped: true`). Orsaken
loggas och syns i `/api/activity` (`stalls`, `stallCause`, `stallAt`). Apparna kan använda dem men behöver inte.

## Rättigheter per användare

Administratören kan begränsa ett konto eller en profil (`server/perms.js`). Inga fält har ändrats – apparna märker det
bara som att titlar saknas och att vissa anrop nekas:

- **Bibliotek:** `/api/libraries` och alla listor visar bara tillåtna bibliotek. Serverns sökvägar (`path`, `paths`)
  finns bara i svaret till administratörer – ingen app läser dem (apparna avkodar `id`, `name`, `type`, `count`).
  Andra än administratörer får bara `id`, `name`, `type`, `count` och `home_video` för ett bibliotek, även i
  `library` i `/api/libraries/:id/items`, `/api/home`, `/api/music/:lib/home` och `/api/audiobooks/:lib`. En titel, låt, bok, bild eller ström i ett
  otillåtet bibliotek ger **403** eller **404**, precis som en titel över barnprofilens åldersgräns.
  Fotobibliotek (typen `photo`, `/api/photos/*`) är bara för webben: de listas inte i `/api/libraries` för apptoken
  (apparna känner inte till typen), och `/api/home` har fältet `photoMemories` som alltid är tomt för appar.
- **Nedladdning:** utan rätten ger `/api/stream/:id/download`, `/api/stream/:id/offline-file` och `/api/items/:id/offline`
  **403** (`Ditt konto får inte ladda ner`), och `/api/offline/sync` svarar `items: []` och lägger allt i `have` i `remove`.
  `/api/status` har `user.canDownload` (nytt fält, `Bool`).
- **Nedladdning och skärmtid:** för profiler med skärmtid ger `/api/stream/:id/download` **403** även med rätten att
  ladda ner – originalfilen kan spelas i vilken spelare som helst och tiden kan inte räknas. Spara offline
  (`/api/items/:id/offline`, `/offline-file`) fungerar som förut, även när dagens tid är slut: apparna och webben räknar
  tiden själva och lämnar in den med `POST /api/screentime/offline`. `/api/status` har `user.canDownloadFile` (nytt fält,
  `Bool`: `canDownload` och ingen skärmtid) – webben döljer *Ladda ner* när det är `false`.
- **Kvalitetstak utanför hemmet:** `/playback` sänker `quality` även när klienten valt kvalitet själv, och en ström över
  taket (`direct`, remux eller `q=` över taket) ger **403** utanför hemmet.
- **Samtidiga strömmar:** `/playback` (inte `info=1` eller `queue=1`) ger **403** när hushållet redan spelar så många
  andra titlar. `POST /api/stream/:id/stop` frigör platsen direkt.
- **Inbjudan:** `GET /api/invite/:token` (giltig: `{ valid, expires, homeOnly }`, annars 404) och
  `POST /api/invite/:token` med `{ name, password, app: true }` ger `{ token, user }` som `/api/login`.
## Musikmetadata: artist, album och låttexter

Bara tillägg – apparna kan läsa dem när de vill (alla kan saknas eller vara `null`):

- `GET /api/music/artists/:arid`: `image` och `backdrop` (Bool – hämta `GET /api/music/artists/:arid/image` resp.
  `/backdrop`, `?w=` och bildtoken som för omslag), `info` (`null` eller `{ bio, bioLang, bioUrl, type, begin, end, ended,
  beginArea, area, country, genres: [String], links: [{ label, url }], mbid, … }`), `related: [{ id, name, albums,
  cover_album, image, relation, source }]` och `albums[].type` (`album`, `ep`, `single`, `live`, `compilation`,
  `soundtrack`, `remix`, `other`) med `albums[].typeGuessed` (Bool).
- `GET /api/music/albums/:aid`: `type`, `typeGuessed` och `info` (`null` eller `{ description, descLang, descUrl, released, mbid, type }`).
- `GET /api/music/:lib/artists`: `image` (Bool) per artist.
- `GET /api/music/tracks/:tid/lyrics`: `source` kan nu vara `lrclib` (hämtad från nätet), och `instrumental: true` när låten saknar text.

## Önskningar av musik (Lidarr): `/api/music-requests*`

Bara tillägg; filmernas och seriernas `/api/requests` är oförändrade. Musikönskningar ligger i en egen tabell
(`music_requests`) med egna id:n och nås med egna adresser. Kräver Lidarr (Administration → *Lidarr (musik)*);
barnprofiler får 403 vid sökning/önskan och tomma listor.

- `GET /api/music-requests` → `{ canRequest, lidarr, autoApprove, items: [{ id, kind: 'album'|'artist', mbid, title,
  artist, year, poster, overview, status, note, user, userId, created }] }`. `status` som för filmer (`pending`,
  `approved`, `sent`, `available`, `declined`, `failed`). Vanliga användare ser sina egna önskningar,
  administratören alla (samma för `/status`). `poster` är `null` eller en adress på servern
  (`/api/lidarr/cover?u=…`, kräver inloggning).
- `GET /api/music-requests/search?kind=album|artist&q=` → `[{ kind, mbid, title, artist, artistMbid, year, type,
  overview, poster, inLidarr, monitored, inLibrary: null | { album } | { artist }, request: null | status }]`. `q` kan
  vara ett MusicBrainz-id (releasegrupp för album, artist-id för artister). `inLibrary` = id i musikbiblioteket
  (`/api/music/albums/:id`, `/api/music/artists/:id`), bara i bibliotek som användaren får se.
- `POST /api/music-requests` `{ kind, mbid }` → raden ovan. Titel, artist och omslag hämtas från Lidarr. Samma
  önskan igen ger samma rad. Administratörer och *Godkänn automatiskt* skickar direkt till Lidarr; finns albumet
  redan i biblioteket blir önskan `available` direkt. Högst 20 obesvarade önskningar per person (filmer och musik
  tillsammans), annars 429.
- `POST /api/music-requests/:id/approve` (admin), `POST /api/music-requests/:id/decline` (admin, `{ note }`),
  `DELETE /api/music-requests/:id` (admin, eller egen väntande).
- `GET /api/music-requests/status` → `{ [id]: { state, percent, eta, message, reason } }` för skickade önskningar, ur
  Lidarrs kö (hämtas högst var 10:e s, tolkas av `server/arrqueue.js` som för Radarr/Sonarr). `state`: `searching`
  (skickad de senaste 3 min, inget i kön än), `queued`, `downloading` (`percent` 0–100, `eta` i sekunder),
  `paused`, `importing`, `error` (`message`; `reason: 'client'` = nedladdningsprogrammet svarar inte) eller
  `notFound` (Lidarr har inte hittat någon release än). En artist räknar ihop alla sina album i kön.
- `GET /api/lidarr/cover?u=` – omslag via servern, bara från Lidarr (`/MediaCoverProxy/…`) och kända bildtjänster
  (coverartarchive.org/archive.org, fanart.tv, theaudiodb.com, Last.fm), högst 5 MB.
- Admin: `GET/PUT /api/integrations/lidarr` (`{ url, key, profile, metaProfile, root }`; svaret har `keySet` i
  stället för nyckeln, och `webhookPath`), `GET /api/integrations/lidarr/options` (anslutningstest: `{ version,
  profiles, metaProfiles, roots }`).
- Webhook från Lidarr: `POST /api/webhook/lidarr?key=` (samma nyckel som `/api/webhook/arr`). `Download`,
  `AlbumDownload`, `Rename`, `Retag`, `TrackRetag`, `ArtistDelete`, `AlbumDelete` och `TrackFileDelete` skannar
  musikbiblioteket som sökvägen (`artist.path`, `trackFiles[].path`, översatt med `arr_path_map`) ligger i, annars
  alla musikbibliotek. Svar `{ ok, event, scanned }`.
- `webhooks`-händelsen `request.new` får `request.kind` `album`/`artist` med `artist` och `mbid`.
- `GET /api/music/:lib/home` har `canRequest` (Bool): får profilen önska musik.

## Musikvideor och låttexter

Bara tillägg (server/musicvideos.js, server/lyricstags.js, server/listening.js):

- `GET /api/music/albums/:aid` och `GET /api/music/artists/:arid`: `videos: [{ id, title, kind, duration, width, height, thumb, artistId,
  trackId, artist }]` (tom lista om inga). `kind` = `video`, `live`, `lyrics`, `concert`, `interview`, `behindthescenes` eller `other`;
  `trackId` är `null` för videor som bara hör till artisten.
- Spåren i musiklistorna har `video` (videons id) när låten har en musikvideo – fältet saknas annars.
- `GET /api/music/videos/:vid`: videon som ovan plus `track: { id, title, albumId } | null` och `more` (artistens övriga videor, högst 30).
- `GET|HEAD /api/music/videos/:vid/stream`: filen med Range; `?mp4=1` = fragmenterad MP4 (H.264/AAC) för klienter som inte klarar
  formatet. Mediatoken med scope `6e9 + id`. Skärmtid gäller (403 `screen_time`).
- `GET /api/music/videos/:vid/play`: `{ url, mp4, mime }` – färdiga adresser med kortlivad token för appar och Chromecast (webben använder kakan).
- `GET /api/music/videos/:vid/thumb?w=`: stillbild (JPEG), bildtoken som för omslag.
- `GET /api/music/tracks/:tid/lyrics`: `source` kan även vara `sylt` (synkad text ur ID3). Rader kan ha `words: [{ t, text }]` (ordtider från
  utökad LRC eller SYLT per ord – orden sätts ihop utan extra mellanrum). Synkad text går före osynkad; har filen bara osynkad text
  och LRCLIB har synkad används LRCLIB:s.

## Glapplöst, övertoning och jämn ljudnivå

Bara tillägg (server/gapless.js, server/listening.js) – apparna kan använda dem när de vill:

- Spåren i musiklistorna (album, spellistor, smarta listor, låtradio …) har `albumPeak` (linjärt toppvärde för albumläget, `null`
  om okänt) och `gapless`: `null` tills låten analyserats, annars `{ sampleRate, samples, skip, pad, silenceStart, silenceEnd }`.
  `samples` = exakt antal sampel i filens takt; `skip`/`pad` = sampel som avkodaren lämnar före/efter ljudet (MP3: LAME-taggens
  fördröjning + 529, AAC: iTunSMPB eller edts/elst). Enskilda fält kan vara `null`. `silenceStart`/`silenceEnd` = sekunder tystnad
  (under −50 dBFS) i början/slutet, högst 30. `albumGain` räknas fram ur spårens nivå när albumtaggen saknas.
- `GET/PUT /api/me/listening`: `normMode` (`track`, `album`, `off` – `off` är samma sak som `normalize: false`), `gapless` (Bool) och
  `crossfade` (sekunder, `choices.crossfade`). `normalize` finns kvar för apparna.
- `gl=1` på `/api/music/tracks/:tid/stream`: måste låten kodas om och klienten klarar FLAC (`a=…flac`, ingen `br`) blir det FLAC
  (exakt längd, ingen kodarfördröjning) i stället för MP3/AAC.
- `br=<kbit/s>` (högst 320) på `/api/music/tracks/:tid/stream`: filen kodas om när dess bithastighet är över 1,5 × `br`.
  `fmt=opus` (och `opus` i `a`) ger då Opus i Ogg (`audio/ogg`, exakt längd) om serverns ffmpeg har libopus, annars AAC
  (ADTS) eller MP3; över 48 kHz räknas AAC/MP3 om till 48 kHz. En omkodad ström har `X-Transcoded: 1` och `X-Bitrate`,
  och AAC/MP3 dessutom `X-Encoder-Delay` (sampel som kodaren lagt först) och `X-Sample-Rate` (utdatans takt).
- Spåren i musiklistorna har `bitrate` (filens bithastighet i kbit/s, `null` om okänd).
- `GET/PUT /api/me/listening`: `remoteQuality` (`auto`, `orig`, `320`, `192`, `128`; `choices.remoteQuality`) – webbens
  musikkvalitet utanför hemmet.
- Direktspelad M4A/M4B/MP4 med `moov` efter ljudet (eller omslag i taggarna) skickas med `moov` först och utan omslaget
  (`X-Moov-First: 1`, Range mot den nya ordningen; ljudet och övriga taggar är oförändrade). Originalfilen: Subsonic
  `download` eller `stream` med `format=raw`.

## Musikkön: `/api/me/queue`

Kön i webbens minispelare sparas per användare/profil (server/musicqueue.js), så att den överlever omladdning och följer
med mellan enheter. Expo-appen och appen för iPhone, iPad och Apple TV (`MusicQueueCore.swift`) använder samma adresser.

- `GET /api/me/queue` → `{ tracks, idx, pos, repeat, radio, spoken, updated }`. `tracks` är spår som i albumlistorna, i köns
  ordning (blandat är redan blandat). Spår som tagits bort eller som profilen inte får se är borttagna; saknas spåret på
  `idx` pekar `idx` på nästa som finns kvar och `pos` är 0. Ingen kö (eller kön var slut): `tracks: []`, `idx: -1`.
  `spoken` = `{ kind: 'book' | 'podcast', id, position }` när en ljudbok eller ett poddavsnitt spelades sist (då är
  `tracks` tom), annars `null`. `position` är profilens framsteg (sekunder; ett avsnitt som lyssnats klart ger 0). En bok
  i ett bibliotek profilen inte får se, ett borttaget avsnitt och poddar i barnprofiler ger ingen kö.
- `PUT /api/me/queue` `{ ids, idx, pos, repeat, radio: { seed: { trackId | albumId | artistId }, name }, uid }`. `ids` = spårens
  id (heltal > 0), `idx` = platsen i `ids`, `pos` = sekunder. Längre köer än 1000 kortas till ett fönster runt platsen (200
  före). `uid` är valfritt: skickas det och är någon annan än den inloggade svarar servern **409**
  `{ error, code: 'other_profile' }` (en flik från före ett profilbyte, se `X-Profile` nedan). Tom `ids` tar bort kön.
  Fel: 400, högst 64 kB.
- `PUT /api/me/queue` `{ ids: [], spoken: { kind: 'book' | 'podcast', id }, uid }`: boken eller avsnittet ersätter
  musiken (webben gör det när talet startar; positionen sparas som vanligt med `/progress`). En vanlig kö tar bort det.
- `DELETE /api/me/queue` tar bort kön (webben, Expo-appen och appen för iPhone, iPad och Apple TV gör det när
  spelaren stängs med ✕). Expo-appen sparar en
  bok eller ett avsnitt med `spoken` när det startar, som webben.
- Musikappar (Subsonic) läser och skriver samma kö med `getPlayQueue`/`savePlayQueue` (och OpenSubsonic
  `getPlayQueueByIndex`/`savePlayQueueByIndex`); appen som sparade kön sist visas där som `changedBy` (*BraXhn TV* när
  webben eller apparna sparade). En kö från en musikapp behåller upprepningen, och låtradion bara om låtarna är desamma.

## Bibliotekets filter: `/api/libraries/:id/items`, `/facets`, `/shuffle`

Utan nya parametrar svarar `/api/libraries/:id/items` exakt som förut (`sort` = `title`/`added`/`year`/`rating`/`date`,
`filter` = `unwatched`/`watched`, `limit`/`offset`, `collections=1`). Allt nedan är valfritt (server/libfilter.js):

- Filter (AND mellan nycklar, listor är "någon av"): `genre=A,B` (+ `genreAll=1` = alla), `yearMin`/`yearMax`,
  `ratingMin` (0–10), `durMin`/`durMax` (minuter; serier: `episodeRuntime`, samma längd per avsnitt som visas), `res=sd,720,1080,4k`,
  `hdr=hdr,hdr10,dovi,hlg,sdr`, `audio=stereo,surround,atmos`, `alang=sv,en` och `slang=…` (två eller tre bokstäver),
  `filter=inprogress`, `addedDays`, `ageMax`, `coll=yes|no` (filmer), `status=ongoing|ended` och
  `seasonsMin`/`seasonsMax` (serier). Fil-egenskaperna gäller filmens fil eller en version, för serier något avsnitt.
- Eget betyg: `myRatingMin` (stjärnor 1–5 i halva steg) och `rated=yes|no` (profilen har betygsatt titeln eller inte).
- Sortering: `sort` = `title`, `year`, `rating`, `myrating` (eget betyg, titlar utan betyg sist), `added`, `lastwatched`, `duration`, `random` (+ `seed` = heltal för
  stabil ordning mellan sidor), `order=asc|desc`. Utan `order` är ordningen densamma som förut.
- Okända nycklar och ogiltiga värden ignoreras. Nya fält: `query` (filtret normaliserat som adressdel) och `total`
  (när filter eller sidindelning används; med `collections=1` räknas kort).
- `GET /api/libraries/:id/facets`: värdena som finns i biblioteket för profilen (genrer med antal, år, åldersgränser,
  upplösning, HDR, ljud, språk, samlingar/status/säsonger).
- `GET /api/libraries/:id/shuffle?<filter>`: `{ item, play }` – en slumpad titel; för serier är `play` ett avsnitt.
- Smarta samlingar: `POST/PUT /api/custom-collections` med `smart: { library, query }`; samlingen får fälten `smart`,
  `library` och `query`. `GET /api/custom-collections/:cid/shuffle` som ovan.
- Samlingar (`collections=1`, bara filmbibliotek): två eller fler filmer i samma TMDB-samling blir ett kort
  `{ kind: "collection", id, name, poster, count, years }` på den första filmens plats (affischen:
  `/api/collection-image/:id/poster`). `GET /api/collections/:id` ger samlingen med `items` i utgivningsordning (år).
  Webben och iOS/tvOS-appen skickar `collections=1` som standard (går att stänga av per bibliotek).
- Sök i biblioteket: `GET /api/search?q=…&library=<id>` (tillägg) ger bara filmerna och serierna i det biblioteket
  (inga avsnitt, inga personer). Ett bibliotek som profilen inte får se ger en tom lista. Utan `library` som förut.

## Blanda en serie: `/api/items/:id/shuffle` och `?shuffle=`

Avsnitten i en serie (eller en säsong) i slumpad ordning, alla en gång (server/serieshuffle.js). Ordningen sparas inte på
servern utan räknas fram ur en blandnyckel som klienten skickar med.

- `GET /api/items/:id/shuffle[?season=N]` (`:id` = serien): `{ item, play, shuffle }` – `play` är första avsnittet,
  `shuffle` blandnyckeln (sträng, `"<frö>"` eller `"<frö>.<säsong>"`; behandla den som en ogenomskinlig sträng). Utan
  `season` blandas de vanliga säsongerna (specialavsnitt bara om serien saknar andra). 404 när serien inte finns eller
  inte är tillåten för profilen, eller när inga avsnitt finns.
- `GET /api/items/:avsnitt?shuffle=<nyckel>`: som vanligt, men `nextId`, `nextEpisode` och `prevId` följer den blandade
  ordningen (`nextId: null` efter det sista), och svaret har `shuffle` (nyckeln). En ogiltig nyckel ignoreras.
  Avsnitt utanför profilens åldersgräns eller bibliotek kommer aldrig med.
- `POST /api/items/:id/progress` tar `shuffle: true` (valfritt): framsteget sparas som vanligt (sedd räknas), men räknas
  inte i *Fortsätt titta* i `/api/home` eller i seriens `next`. Ett vanligt framsteg för avsnittet tar bort markeringen.
- `GET /api/libraries/:id/shuffle` och `GET /api/custom-collections/:cid/shuffle` har `shuffle` när titeln är en serie
  (inte med `filter=unwatched`/`inprogress`). Äldre appar som inte läser fältet fungerar som förut (nästa i ordning).
- Webben skickar nyckeln vidare till nästa avsnitt (`goNext` i `web/js/player/video.js`) och till Chromecasts kö.

## Redigerad metadata: `tagline`, `logo`, `originalTitle`

`/api/items/:id` har tre nya valfria fält (bara när de finns): `tagline` (sträng), `logo: true` (bilden finns som
`/api/image/:id/logo`, PNG med genomskinlighet, skalas inte med `?w=`) och `originalTitle` (sträng). Fält som
administratören låst under *Redigera* har samma typ som förut (`genres` är en lista, `year`/`age` heltal, `rating` tal).
Redigeringen sker via admin-endpoints (`GET/PUT /api/items/:id/metadata`, `GET/POST/PUT/DELETE /api/items/:id/images/:type`)
som apparna inte behöver.

## Speltid före start: `runtime` och `episodeRuntime`

Två nya valfria fält på titlar, överallt där titlar skickas (`/api/items/:id` med `children`, `next`, `similar` och
`collectionInfo`, `/api/libraries/:id/items`, `/api/home`, sök, Min lista …). Saknas längden skickas fältet inte –
visa då ingenting. Läs dem som `Int?`.

- `runtime` (filmer och avsnitt): speltiden i hela sekunder. Filens längd (ffprobe, samma som `duration`) i första
  hand, annars TMDB:s speltid (`runtime` för filmen eller avsnittet, sparad i minuter i `items.tmdb_runtime`). Använd
  `duration` som förut för framsteg och spolning; `runtime` är till för att visa hur lång titeln är.
- `episodeRuntime` (serier): ungefärlig avsnittslängd i hela sekunder = medianen av de vanliga avsnittens `runtime`
  (säsong 0, specialavsnitt, räknas inte), annars TMDB:s avsnittslängd för serien (`episode_run_time`).
- Antal säsonger och avsnitt finns redan: `seasons` (olika säsongsnummer; säsong 0, specialavsnitt, räknas bara när
  serien saknar vanliga säsonger – som seriesidan, och som `seasonsMin`/`seasonsMax`) och `episodes` (alla avsnitt,
  specialavsnitt inräknade, eftersom `watchedEpisodes` och `watched` räknas på samma avsnitt). Webben räknar avsnitten
  ur `children` utan specialavsnitt när serien har vanliga säsonger.
- Tid kvar och sluttid räknar klienten själv: kvar = `runtime − position` (bara när `position > 0` och titeln inte är
  sedd), slutar = klockan nu + kvar (eller + `runtime` när man inte börjat).
- TMDB:s längder fylls i när metadata hämtas nästa gång (skanning av nya titlar eller *Uppdatera metadata*). Titlar
  vars fil gick att läsa har alltid `runtime` direkt.
## Egna betyg, extramaterial och temamusik

Tillägg (apparna behöver inte läsa dem):

- **Egna betyg** per profil, i stjärnor 1–5 med halva steg (`server/ratings.js`, lagras som halva stjärnor 2–10).
  `PUT /api/items/:id/rating`, `PUT /api/music/albums/:id/rating` och `PUT/GET /api/music/tracks/:id/rating` med
  `{ rating }` (0/null tar bort) → `{ rating }`. Titlar i alla listor och `/api/items/:id` har `userRating` när profilen
  satt ett betyg; musikens album, albumets/artistens/spellistans/smarta listans låtar likaså. Filmversioner betygsätts
  på huvudraden. Barnprofiler betygsätter bara det de får se (annars 404). Titelbetyg skickas till Trakt
  (`/sync/ratings`, Trakts 1–10 = halva stjärnor) när kontot är kopplat, och synken skickar alla. Smarta spellistor har
  fälten `rating` (*Mitt betyg*) och `albumrating` och sorteringen `rating`. Subsonic: `setRating` (heltal 0–5) och
  `userRating` på låtar och album.
- **Extramaterial**: `/api/items/:id` har `extras: [{ id, type, group, name, size }]` (film och serie, i hyllans
  ordning). `type` = `trailer`, `featurette`, `behindthescenes`, `deleted`, `interview`, `scene`, `short`, `other`.
  Spelas som trailers: `GET /api/trailers/:id/stream` (Range; `?mp4=1` gör om filen till fragmenterad MP4 för
  webbläsare som inte klarar formatet, högst två samtidigt) och `GET /api/trailers/:id/play` → `{ url, mime }` med en
  token som bara gäller den filen. Åldersgränsen är huvudtitelns. `trailers` innehåller som förut bara trailers.
- **Temamusik**: `/api/items/:id` (film och serie) har `theme: { play }` när `theme.mp3`/`theme.m4a` finns i titelns
  mapp; `play` = profilens val (`GET/PUT /api/me/theme-music` → `{ shows, movies }`, standard på för serier, av för
  filmer). Filen: `GET /api/items/:id/theme`.

## Inspelning (DVR): regler, konflikter och titta medan den spelas in

- `GET /api/dvr` (som förut, bara tillägg): `scheduled[]` har `plan` (`ok`|`late`|`cut`|`missed`), `planText`, `watchable`
  (pågår – kan spelas), `priority`, `pad_before`/`pad_after` (s, `null` = serverns), `format`, `transcode`, `is_new`;
  `done[]` har `keep_forever`; `rules[]` har `priority`, `days` (bitmask sön=1 … lör=64), `time_from`/`time_to`
  (minuter efter midnatt), `skip_library`, `enabled`, `recorded`; nya `conflicts` (antal), `disk` (`free`, `total`,
  `used`, `upcoming` = uppskattat för kommande vecka, `bytesPerHour`) och `defaults`.
- `GET /api/dvr/conflicts` → `{ conflicts: [{ recording, outcome, text, from, to, with: [...], alternatives: [{ programId,
  channelId, channel, start, stop }] }] }` – en simulering av tunrarna (`server/dvrplan.js`).
- `POST /api/dvr/rules` och `PUT /api/dvr/rules/:id` (skaparen eller admin) med `{ title, channelId, newOnly, skipLibrary,
  keep, priority, padBefore, padAfter, days: [0–6], timeFrom: "HH:MM", timeTo, format: mp4|mkv|ts, transcode:
  auto|always|never, enabled }`; `POST /api/dvr/rules/preview` med samma fält → `{ airings: [{ programId, channel, start,
  stop, subtitle, season, episode, isNew, record, reason }] }` utan att boka. `POST /api/dvr/program` med `series: true`
  tar samma fält (och `anyChannel`).
- `PUT /api/dvr/recordings/:rid` `{ priority, padBefore, padAfter, format, transcode, keepForever }` (marginaler och format
  bara innan inspelningen börjat) och `POST /api/dvr/recordings/:rid/swap` `{ programId }` – flytta en bokning till en
  annan sändning av samma program. `POST /api/dvr/program` och `/manual` svarar även med `plan`.
- `POST /api/dvr/recordings/:rid/play`: en pågående inspelning ger `{ url: …/live.m3u8, live: true }` – HLS (EVENT) av den
  växande filen, segmenten `…/seg-NNNNN.ts` med samma token. En klar inspelning ger som förut `…/stream` (MP4, MKV eller TS).
## Offline i webbappen

Bara tillägg – apparna påverkas inte.

- `GET /api/items/:id/offline?q=src` (och `POST` med `{ q: 'src' }`): källfilen som den är, utan omkodning (`status: 'ready'`,
  `original: true`, `size`). Webbappen väljer det bara när uppspelningsbeslutet (`/playback?info=1`) säger `direct`.
  `/api/stream/:id/offline-file?q=src` serverar filen med Range och rätt `Content-Type`. Apparna skickar aldrig `src`.
- `subs=1` i `GET /api/items/:id/offline`: när filen är klar finns `subs: [{ id, lang, label, forced, url }]` – textundertexter
  (inga bild- eller kommentarsspår) som WebVTT med samma kortlivade token som filen.
- `GET /api/music/albums/:id/offline?a=<format>`: `{ id, title, artist, year, cover, duration, tracks: [{ id, title, track, disc,
  duration, artist, codec, gain, peak, url }] }` – en mediatoken per spår (scope −spårets id).
- `GET /api/music/playlists/:id/offline?a=<format>&from=<n>` (tillägg): den egna spellistan på samma sätt, i delar om högst
  100 låtar från `from` (ljudets medietoken har ett tak per användare): `{ id, name, title, duration, total, from, next,
  tracks: [{ id, title, track, disc, duration, artist, artistId, album, albumId, cover, codec, gain, peak, url }] }`.
  `next` = `from` för nästa del (`null` = sista delen). Låtar i bibliotek som användaren inte får se följer inte med.
- `GET /api/audiobooks/book/:id/offline?a=<format>`: som `/play` (`files[].url` med en token för boken, `chapters`, `position`, `speed`).
  Används också av Expo-appen och Android-appen (`OfflineAudio.kt`); Android laddar ner poddavsnitt med `/api/podcasts/episodes/:eid/play`.
- Alla tre kräver rätten att ladda ner (**403** annars) och användarens bibliotek eller egen spellista (**404**).
- `POST /api/music/plays` med `{ plays: [{ id, at }] }` (tillägg): lyssningar på nedladdad musik som spelades utan nät
  (Expo-appen), `at` = när låten startade (Unix-sekunder). Räknas som `/played` (historik, smarta listor, kön till
  ListenBrainz/Last.fm) men med sin egen tid och utan "spelas nu". Samma `id` och `at` igen räknas inte två gånger, ett
  `at` i framtiden räknas som nu, och ett `at` äldre än 60 dagar, spår som profilen inte får se, `0` eller text hoppas
  över (högst 500 per anrop).
  Svarar `{ ok: true, added }`, **400** utan listan.
- `at` (Unix-sekunder) i `POST /api/items/:id/progress`, `POST /api/audiobooks/book/:id/progress` och
  `POST /api/podcasts/episodes/:eid/progress` (tillägg, bakåtkompatibelt): när positionen sparades offline. Finns ett
  framsteg som är minst lika nytt som `at` ändras inget och svaret har `stale: true` (poddar: `{ played, stale: true }`);
  annars sparas positionen med `updated = at`. Ett `at` i framtiden räknas som nu, och `0`, negativa tal eller text som
  inget `at`. Anrop med `at` räknas inte som "spelas nu" eller skärmtid – tiden lämnas in med
  `POST /api/screentime/offline` (nedan).
- `POST /api/items/:id/progress` utan `at` håller uppspelningen igång i "spelas nu" och historiken (`plays`), och tar upp
  den igen om servern inte har någon: efter en omstart, en paus på över 15 minuter, trailers före filmen, eller när en
  nedladdad film spelas från enheten (apparna anropar inte `/playback` för den). Samma titel inom 30 minuter fortsätter på
  samma rad i historiken med radens läge; utan rad och utan ström blir läget `download` (filtret `mode=download` i
  `/api/playstats*`, `mode` i `/api/v1/now-playing`). Inte efter administratörens stopp, och inte inom 60 s efter
  spelarens eget stopp (`POST /api/stream/:id/stop`) om strömmen inte hämtats igen sedan dess. Förvärmningen (`warm=1`)
  och `info=1` räknas fortfarande aldrig. Enheten *Apple TV* känns igen på AVPlayers förfrågan till strömmen (appens
  egna anrop har samma User-Agent på iPhone, iPad och Apple TV).
- `uid` (tillägg, bakåtkompatibelt) i `POST /api/items/:id/progress`, `POST /api/audiobooks/book/:id/progress`,
  `POST /api/podcasts/episodes/:eid/progress`, `POST /api/ebooks/:id/progress` och `POST /api/iptv/progress`: profilen
  som spelar. Är det någon annan än den inloggade svarar servern **409** `{ error, code: 'other_profile' }` och sparar
  inget (en webbflik från före ett profilbyte i en annan flik – kakan gäller hela webbläsaren). Utan `uid` som förut.
  Webben laddar om som den nya profilen på 409 och visar inloggningen på 401 (`postProgress` i `web/js/core.js`).
- Rubriken `X-Profile` (tillägg, bakåtkompatibelt) på alla ändrande anrop (allt utom `GET`/`HEAD`/`OPTIONS`): profilen
  klienten visar. Är det någon annan än den inloggade svarar servern **409** `{ error, code: 'other_profile' }` och ändrar
  inget – betyg, *sedd*, Min lista, bokmärken, spelade låtar, musikkön, inställningar och allt annat (kontrollen görs i
  `server/http/router.js` innan routen körs). Undantag: `POST /api/logout` (gäller hela webbläsaren). Webben skickar den
  på alla ändrande anrop (`api()` och `profileHeaders()` i `web/js/core.js`) och laddar om som den nya profilen på 409.
  Apparna skickar den inte och påverkas inte; utan rubriken som förut.

## Skärmtid utan nät: `POST /api/screentime/offline`

Tillägg (bakåtkompatibelt). Appen räknar skärmtiden själv när den spelar nedladdat utan nät och lämnar in tiden när
nätet kommer tillbaka; förut ersatte serverns status appens räkning och tiden försvann.

- Kropp: `{ device: "<enhetens id>", entries: [{ id: "<postens id>", at, seconds, audio }] }`. `at` = när
  uppspelningen började (Unix-sekunder), `seconds` = hur länge den pågick (väggklocka, utan pauser), `audio: true` för
  ljudböcker och poddar. En post per uppspelning; spelar man länge börjar appen en ny post minst varje timme.
- Svar: `{ added, done: [id], stop, screenTime }`. `added` = sekunder som räknades nu, `done` = postens id för allt
  med ett id (även det som inte räknades) – appen tar bort dem ur sin kö. `screenTime` har samma form som i
  framstegssvaret (`GET /api/screentime`), `null` för profiler utan skärmtid; `stop` som i framstegssvaret.
- Tiden räknas på dagen den spelades (serverns lokala tid, TZ), delad vid midnatt, i verkliga sekunder (natten till
  29 mars har 23 timmar, natten till 25 oktober 25).
- Varje verklig sekund räknas en gång per profil: samma post skickad igen, samma tid från en annan enhet eller med ett
  annat id räknas inte igen. Samma `id` från samma `device` får växa (bara det nya räknas); en post med samma id men en
  tid som inte hänger ihop med den sparade räknas inte. Anropet kan bara öka den räknade tiden.
- Tak: högst 4 timmar per post, högst fram till nu (en post i framtiden räknas inte), högst 12 timmar tid utan nät
  per dag, högst 200 poster per anrop (resten kommer inte med i `done` och skickas igen), inte äldre än 60 dagar. Fel
  form (text, negativa tal, inget id) räknas inte. Ljud räknas bara när profilens regel gäller ljud.
- Alltid den inloggade profilen (samma inloggning som framstegen); det finns inget sätt att lämna in åt någon
  annan. `profile` (tillägg, webbens *Nedladdat*): profilens id som tiden spelades i – hör inloggningen till en annan
  profil (en annan flik bytte) svarar servern **409** (`code: other_profile`) och räknar inget, så att tiden inte
  hamnar på fel profil. Apparna skickar inte fältet. Fungerar utanför hemmet och genom reläet. Profiler utan skärmtid får `200` med `added: 0` och `screenTime: null`.
- Servern vet inte vad som räknats medan appen var ansluten: appen lämnar bara in tid den inte fått något svar för
  (framsteg som inte kom fram).
- Används av Android-appen (`OfflineSync.kt` `flushScreen`, posterna i `OfflineCore.kt` `ScreenClock`; `audio: true` från nedladdade ljudböcker och poddavsnitt i `MusicService.kt`), Expo-appen
  (`src/offline.ts` `syncScreen`) och iOS-appen (`PendingScreenTime` i `Offline.swift`, `ScreenLog` i `OfflineCore.swift`).

## Skärmtidens status: veckans regler (`week`)

Tillägg (bakåtkompatibelt) i skärmtidens status – `GET /api/screentime`, `screenTime` i framstegssvaren och i
`POST /api/screentime/offline`, och `screen`/`status` i föräldraöversikten: `week` = veckans regler, sju
`{ daily, from, until }` med index 0 = söndag (som `rules.days` och `Date.getDay`). `daily` i minuter, `from`/`until`
`"HH:MM"`, `null` = ingen gräns den dagen. Värdena är standardregeln med veckodagens egna värden ovanpå, **utan** dagens
extra tid (den gäller bara `day` och finns i `until`/`remaining`).

- Varför: utan nät räknar webbens *Nedladdat* och apparna själva. Förut hade statusen bara dagens regel, så en ny dag
  utan nät fick gårdagens (en fredag med 30 min 19:00–20:00 stoppade lördag 10:00 fast lördagen hade en egen regel).
- Klienten tar statusens fält samma dag som `day` och `week[veckodag]` en annan dag, räknat i enhetens lokala tid (samma
  tidszon som servern; dagen byts vid lokal midnatt, även natten sommartiden börjar eller slutar). Saknas `week` (äldre
  server) eller har den inte sju dagar: som förut, statusens regel utan extra tid.
- Används av webben (`dayRule`/`gate` i `web/js/offlinescreen.js`), Expo-appen (`screenDay`/`screenGate` i
  `src/offlinecore.ts`), Android-appen (`ScreenClock.dayRule` i `OfflineCore.kt`, `ScreenTimeState.week` i `Net.kt`)
  och iOS-appen (`ScreenClock.dayRule` och `ScreenDay` i `Shared/OfflineCore.swift`).
- Midnatt som sluttid skickas som `"24:00"`, både i statusens `until` (t.ex. 23:00 med en timme extra tid) och i `week`
  (en dag med regeln *till 00:00*). Förut kom `"00:00"`, som klienterna läste som dygnets början, så allt stoppades.
  Klienterna läser både `"24:00"` och `"00:00"` som midnatt i slutet av dagen (`endMin`). Äldre Android- och
  iPhone-appar läser `"24:00"` som ingen sluttid (gränsen för dagen och klockslaget *från* gäller ändå). Regeln sparas som
  `"00:00"` (tidsfältet i webben), och `"24:00"` tas emot när reglerna sparas.
- `left` (servern) och tiden kvar utan nät räknas till sluttiden i riktig tid, inte i väggklockans minuter: natten då
  klockan ställs om är 01:30 → 04:00 1,5 timme (29 mars) respektive 3,5 timmar (25 oktober).
## Undertexter i offline-filen (`/api/items/:id/offline`, `/api/stream/:id/offline-file`)

Inga nya fält – anropen och svaren är desamma. MP4-filen som apparna laddar ner (`q` = 480/720/1080/orig) har nu
titelns **textundertexter som `mov_text`-spår** (inbäddade SRT/ASS/WebVTT/mov_text, externa filer bredvid videon som
`.sv.srt`, nedladdade undertexter; högst 12, samma lista och ordning som `subtitles` i `/api/items/:id`), så att
telefonens egen spelare visar dem i helskärm, bild-i-bild och AirPlay/Chromecast.

- Spåren har språk (ISO 639-2, `sv` → `swe`, okänt → `und`) och titel (spårets namn, t.ex. `sv (fil)`), tvingade
  undertexter är märkta `forced`. Standardspåret (`default`) är det som profilens uppspelningsval förvalt (`defaultSub`,
  `/api/me/playback-prefs`). Väljs inget markerar ffmpeg ändå första undertextspåret som påslaget (MP4-muxerns regel).
- Samma synkjustering som vid uppspelning (`/api/items/:id/subs/:sid/sync`) och, för profiler med familjefiltret på,
  samma maskning (`***`) som `/api/stream/:id/subs/:sid`. Filen byggs därför per variant: profiler med olika val får
  olika filer, profiler med samma val delar fil.
- **Bildundertexter (PGS/VobSub) och kommentarsspår följer inte med** och bränns inte in – appen visar PGS som förut.
- `q=orig` för en MP4 som redan passar: utan textundertexter serveras originalfilen som förut (`original: true`); med
  textundertexter muxas den om (bild och ljud kopieras) och svaret saknar `original`.
- Befintliga nedladdningar i apparna påverkas inte. På servern byggs filen om (snabbt – bilden kodas inte om när den
  tidigare filen finns kvar i cachen) första gången den begärs igen: `status` kan alltså vara `none` för en titel som
  tidigare var `ready`.
- `subs=1` (separata WebVTT-filer för apparnas egen undertextvisning) fungerar som förut.

## IPTV: `/api/iptv/*`

Tillägg (apparna behöver inte läsa dem; `/api/live/*` är oförändrat). Barnprofiler ser bara kanaler med en åldersgräns
inom profilens (kanalens, annars gruppens; okänd = `allow_unrated`) – det gäller nu även `/api/live/channels`,
`/api/live/guide`, `/api/live/search`, `/api/live/programs/:pid` och strömmarna `/api/live/:cid/*` (förut nekades
barnprofiler helt utan `allow_unrated`). `/api/status` → `user.iptvVod` (filmer/serier finns och får ses).

- `GET /api/iptv/channels` → `{ channels: [{ id, number, name, logo, group, hd, tuner, favorite, pinned, epgId, catchup
  (dagar, 0 = inget arkiv), radio, now, next }], groups: [{ name, count }], favorites, prestart, vod }`. `favorite` är
  per profil, `pinned` administratörens gamla favoritmarkering.
- `GET /api/iptv/epg?ids=1,2&from=&to=` (högst 300 kanaler och 26 timmar, bakåt högst 31 dagar) → `{ programs: { <kanal>:
  [{ id, start, stop, title, subtitle, category, season, episode, isNew, catchup?, reminder? }] } }`.
- `GET /api/iptv/programs/:pid` → program med `channel`, `live`, `catchup`, `reminder`, `recording`, `rule`, `airings`.
  `GET /api/iptv/search?q=` som `/api/live/search` men per profil.
- `PUT /api/iptv/favorites/:cid` `{ on }`. `POST /api/iptv/channels/:cid/prestart` (snabbt kanalbyte, bara när källan har
  en ledig anslutning). `POST|DELETE /api/iptv/programs/:pid/reminder`, `GET /api/iptv/reminders[?due=1]`.
- **Catch-up:** `POST /api/iptv/programs/:pid/catchup?offset=<s>` → `{ sid, url, token, offset, duration, start, stop }`.
  `url` = `/api/iptv/play/:sid/index.m3u8` (HLS EVENT, `?t=` mediatoken för appar/Chromecast, scope `9e9 + sid`),
  segmenten `seg-N.ts`. `GET /api/iptv/play/:sid/status`, `POST /api/iptv/play/:sid/stop`. Sessionen är profilens egen
  och stängs efter en minut utan hämtning. Spola längre än det som skrivits = nytt anrop med `offset`.
- **Filmer och serier (Xtream):** `GET /api/iptv/vod?kind=movie|series[&shelves=1|&category=|&q=|&sort=added|name|rating|year
  &offset&limit]`, `GET /api/iptv/vod/:id` (detaljer, `episodes` för serier, `progress`), bilder `GET /api/iptv/vod/:id/cover.jpg`,
  `/backdrop.jpg`, `/api/iptv/episodes/:eid/image.jpg` (bildtoken går), `POST /api/iptv/vod/:id/play[?ss=&hls=1]` och
  `POST /api/iptv/episodes/:eid/play` → `{ direct, url, hls?, token, duration, title, position }`. `direct: true` = MP4
  med Range på `/api/iptv/vod/:id/file` (scope `8e9 + id`; avsnitt `/api/iptv/episodes/:eid/file`, `8.5e9 + eid`),
  annars en HLS-session som catch-up. `POST /api/iptv/progress` `{ kind: movie|episode, id, position, duration }`.
- **Administration** (admin, betrott nät): `GET /api/iptv/admin`, `POST /api/iptv/sources` (`type: m3u|xtream`, `url` |
  `server`+`username`+`password`, `epgUrl`, `epgUrls`, `userAgent`, `referer`, `connections`, `refreshHours`,
  `allowLan`, `vod`, `hideAdult`, `listGuide`), `PUT /api/iptv/sources/:id`, `POST /api/iptv/sources/:id/refresh[?vod=0]` (borttagning:
  `DELETE /api/live/tuners/:id`), `GET /api/iptv/admin/channels`, `PUT /api/iptv/admin/channels/:cid` (`name`,
  `number`, `group`, `logo`, `hidden`, `age`, `epgId`, `sort`; tomt/`null` = listans värde), `PUT
  /api/iptv/admin/channels/order`, `PUT /api/iptv/admin/groups` (`kind`, `name`, `hidden`, `age`, `sort` eller `order`),
  `POST|PUT|DELETE /api/iptv/guides[/:id]`, `PUT /api/iptv/settings`. Xtream-lösenordet lämnas aldrig ut; adresser
  visas maskerade. Källorna i `GET /api/iptv/admin` har även `hideAdult`, `listGuide` och `preset` (id eller `null`).
- **Färdiga källor** (admin, betrott nät): `GET /api/iptv/presets` → `{ presets: [{ id, name, site, url, guide, about,
  warning, added }] }` (texterna på profilens språk) och `POST /api/iptv/presets/:id` `{ accept }` → `{ id }`. Bara
  id:t tas emot – adresserna finns i `server/iptv/presets.js`, och andra fält i kroppen används inte. Ett preset med
  `warning` kräver `accept: true` (annars 400); okänt id 404, redan tillagt 409. Källan blir en vanlig M3U-källa
  (24 h, `hideAdult`, `allowLan: false`).
- **Mina kanaler – enskilda kanaler** (admin, betrott nät; `server/iptv/manual.js`): `GET /api/iptv/manual` →
  `{ sourceId, channels: [{ id, channelId, name, url, masked, logo, group, number, epgId, hidden, programs }] }`
  (`sourceId` `null` innan någon kanal finns; `url` maskerad som källornas när den innehåller inloggning/token, då
  `masked: true`; listan finns även som `manual` i `GET /api/iptv/admin`). `POST /api/iptv/manual` `{ name, url, logo?,
  group?, number?, epgId?, force? }` → `{ id, channelId, sourceId }`, `PUT /api/iptv/manual/:id` (samma fält, bara de som
  skickas; tom `url` = behåll), `DELETE /api/iptv/manual/:id` → `{ sourceRemoved }` (den sista kanalen tar bort källan).
  Källan är en vanlig IPTV-källa (`tuners.kind 'm3u'`, `type: 'manual'` i källorna, `iptv_type: 'manual'` i `GET
  /api/live/tuners`, 4 samtidiga strömmar) och kanalerna är vanliga kanaler (samma id efter ändring och Uppdatera, som
  aldrig tar bort dem). `url`: bara http/https med värd, inga lokala filer (400); värden räknas som betrodd som en
  listas adress, omdirigeringar och HLS-segment kontrolleras av strömvakten. Ny eller ändrad adress provas med ffprobe:
  går den inte att läsa svarar servern 422 `{ error, code: 'stream_check', check: 'unreachable'|'notvideo' }` och
  inget sparas – skicka igen med `force: true` för att spara ändå. Samma adress två gånger 409, okänt id 404.

## Kvällsvalet: `/api/tonight*`

Hushållet röstar fram kvällens film eller serie (`server/tonight.js`, `server/routes/tonight.js`; webben
`#/tonight`). Alla routes kräver vanlig inloggning (kaka eller apptoken, aldrig medie-/bildtoken). Inget används av
apparna än – en app kan vara deltagare med samma anrop. Allt ligger i minnet: ett kvällsval stängs efter 4 timmar,
efter 30 minuter utan ansluten deltagare och 30 minuter efter matchen.

- `GET /api/tonight` → `{ sessions: [{ id, host, phase, members, joined }], libraries: [{ id, name, type }], genres: [..] }`
  – öppna kvällsval i profilens hushåll och vad filtren kan väljas bland (det profilen får se).
- `POST /api/tonight` `{ filters }` → `{ id, code }`. Filter: `kinds` (`movie`/`show`), `libs` (id), `genres`,
  `maxMinutes` (30–600; serier: avsnittens medellängd), `minRating` (TMDB 0–10), `unseen` (standard `true`),
  `rule` (`all` | `majority`), `size` (10/20/30). Okända värden ignoreras. Högst två öppna per värd (det äldsta stängs).
- `POST /api/tonight/join` `{ code }` → `{ id }` – sex siffror (mellanslag tillåtna), alla konton. 404 vid fel kod,
  429 efter tio fel på tio minuter per profil. `POST /api/tonight/:id/join` – utan kod, bara inom hushållet.
- `GET /api/tonight/:id` → läget + `deck` (titlarna i samma form som listorna, uppslagna med deltagarens egen
  åldersgräns). `GET /api/tonight/:id/events` (SSE): `state` (läget, vid varje ändring), `deck` (förslagen ändrades –
  hämta `GET` igen), `closed`, `left`. Bara deltagare (annars 404).
- Läget: `{ id, code, phase: lobby|voting|matched, isHost, host, filters, need, maxAge, members: [{ name, kid, self,
  host, voted, online }], total, done, more, votes: { <id>: true|false } (bara de egna), fits (lobbyn), match: { id,
  likes, of, picked, by, play: { id, position } } | null, top: [{ id, likes }] | null, party, expires }`. `match.play`
  är det deltagaren ska spela (serie: påbörjat eller första osedda avsnittet).
- Värden: `PUT /api/tonight/:id/filters` (bara i lobbyn), `POST …/start` (409 om inget passar alla), `POST …/more`
  (tio förslag till), `POST …/pick` `{ item }` (välj bland förslagen), `DELETE /api/tonight/:id` (avsluta för alla).
- Alla: `POST …/vote` `{ item, like: true|false|null }` (`null` = ångra), `POST …/party` → `{ id }` (Titta
  tillsammans med matchen; samma rum för alla), `DELETE …/me` (lämna; värdskapet går till den som varit med längst).

Regler: varje förslag är tillåtet för **varje** deltagare (`allowedFor` – åldersgräns och bibliotek); den som går med
under röstningen tar bort det som inte är tillåtet för den (eller som den sett, med `unseen`) ur listan för alla.
Ingen ser vem som sett eller röstat vad – bara hur många förslag var och en svept och, när ingen match blev av, antalet
gillningar per titel. Match när antalet gillningar når `need` (alla, eller hälften + 1).
## Språkinlärningens ordlista: `/api/vocab*`

Ord som profilen sparat i webbspelarens språkinlärningsläge (`server/vocab.js`, `server/routes/vocab.js`; webben
`web/js/player/learn.js` och `#/vocab`). Vanlig inloggning (kaka eller apptoken). Orden är profilens egna – andra
profiler får 404. Används inte av apparna än.

- `GET /api/vocab[?item=<id>&q=<text>]` → `{ words: [{ id, word, sentence, translation, lang, source, itemId, start, end,
  position, created, clip }], max }` – nyast först. Ord ur titlar som profilen inte längre får se (åldersgräns,
  bibliotek) döljs; en borttagen titel ger `itemId: null` (källan finns kvar). `clip` = ljudklipp går att ta fram.
- `POST /api/vocab` `{ itemId, word, sentence, translation, start, end, position, lang, audio }` → `{ id, dup }` –
  `itemId` måste vara en film eller ett avsnitt som profilen får se (annars 404). `start`/`end` = replikens tider i
  sekunder (filens tidslinje), `audio` = ljudspårets strömindex för ljudklippet. Samma ord ur samma replik i samma titel
  sparas inte igen (`dup: true`). Högst 5000 ord per profil (409).
- `PUT /api/vocab/:id` `{ word?, translation? }`, `DELETE /api/vocab/:id`.
- `GET /api/vocab/:id/clip` → `audio/mpeg`: repliken med 0,25 s marginal (högst 15 s), mono. Kräver nedladdningsrätt
  (403), inte för barnprofiler med påtvingat familjefilter när titeln har svordomar (403), högst två samtidigt (429).
- `GET /api/vocab/export?format=tsv|csv|zip[&q=]` → nedladdning för Anki. TSV/CSV har Ankis filhuvud (`#separator`,
  `#html:false`, `#columns:Ord…`) och fälten Ord, Mening, Översättning, Källa. `zip` (kräver nedladdningsrätt) innehåller
  `ordlista.txt` (TSV med fältet Ljud: `[sound:braxhn-<id>.mp3]`) och ljudklippen (högst 100).

## Ögonblick: `/api/moments*` och delade länkar `/api/share/*`

Klipp som hushållet sparar ur webbspelaren (`server/moments.js`, `server/routes/moments.js`; webben
`web/js/player/moments.js` och `#/moments`). Vanlig inloggning (kaka eller apptoken). Ett ögonblick syns bara inom
hushållet (huvudkontot och dess profiler) och bara för profiler som får se titeln (åldersgräns, bibliotek) – annars 404.
Används inte av apparna än.

- `POST /api/items/:id/moments` `{ start, end, title, sub?, audio?, watermark? }` → `202` med ögonblicket (`state:
  'pending'`). `start`/`end` i sekunder (filmens tid), minst 1 s och högst `MOMENTS_MAX_SECONDS` (400), `sub` = en
  textundertexts id (`e3`, `x0` …) att bränna in (bildundertext 400), `audio` = ljudspårets strömindex. 409 när
  lagringen (`MOMENTS_MAX_MB`) eller profilens 200 ögonblick är fulla, 429 när kön är full.
- `GET /api/moments[?before=<id>&item=<id>]` → `{ moments: [Moment], more, storage: { used, max }, maxLength, emoji,
  shareHours, canShare }` – nyast först, 30 åt gången.
- `Moment` = `{ id, title, itemId, source, start, end, duration, state: 'pending'|'ready'|'failed', error?, mode:
  'copy'|'encode'|null, subs, watermark, width, height, by: { id, name }, mine, created, reactions: [{ emoji, n, mine }],
  comments, canDelete, canShare }`. `start` är nyckelbildens tid när bilden kopierades (`mode: 'copy'`).
- `GET /api/moments/:id` → `Moment` + `commentList: [{ id, text, created, by, mine, canDelete }]` och (för den som får
  dela) `shares: [{ id, expires, revoked, expired, views, created }]`. `DELETE /api/moments/:id` (skaparen, huvudkontot
  eller administratören; annars 403).
- `GET /api/moments/:id/video` → `video/mp4` (Range). Profiler med familjefiltret på får den tystade varianten när
  klippet innehåller svordomar; klipp med inbrända svordomar visas inte alls för profiler med påtvingat filter.
  `GET /api/moments/:id/thumb` → `image/jpeg`.
- `POST /api/moments/:id/reactions` `{ emoji }` (av/på; `emoji` ur `❤️ 😂 😮 👍 😢 🔥`, annars 400) → `Moment`.
- `POST /api/moments/:id/comments` `{ text }` (högst 500 tecken) → `Moment` med `commentList`;
  `DELETE /api/moments/:id/comments/:cid` (egen kommentar, eller den som får ta bort ögonblicket).
- `POST /api/moments/:id/shares` `{ hours: 1|24|168|720 }` → `{ id, expires, url, path }` – adressen visas bara nu.
  Inte för barnprofiler eller konton utan nedladdningsrätt (403), bara skaparen eller huvudkontot, högst tio giltiga
  länkar per ögonblick. `DELETE /api/moments/:id/shares/:sid` återkallar direkt.
- **Delad länk** `/api/share/<id>.<utgång>.<signatur>` (routealternativet `share` – ingen inloggning, routern sätter
  aldrig `c.user`, och `/api/share/*` når bara de här routes): sidan (HTML med Open Graph `og:video`/`og:image`, egen
  CSP, `noindex`), `…/clip.mp4` (Range) och `…/thumb.jpg`. Signaturen är HMAC-SHA256 med `moments_share_key` över id och
  utgång; förfalskad eller okänd = 404, utgången, återkallad eller borttaget ögonblick = 410. Länken fungerar inte som
  inloggning (Bearer, `?t=` eller kaka) någon annanstans.

## Omdömen: `/api/items/:id/reviews` och `/api/reviews/*`

Stjärnor och text om en film eller serie som alla på servern som får se titeln kan läsa, med svar i en tråd
(`server/reviews.js`, `server/routes/reviews.js`; webben `web/js/ui/reviews.js`, appen `apps/apple/Shared/Reviews.swift`).
Vanlig inloggning. Titeln måste vara tillåten för profilen (åldersgräns, bibliotek), annars 404 – även för ett omdöme
eller svar med id. Filmversioner hör till huvudraden, avsnitt ger 400 (omdömen skrivs om hela serien). Barnprofiler
läser men får 403 när de skriver eller svarar. Profiler med familjefiltret på får svordomar maskerade. De privata
betygen (`/api/items/:id/rating`) är skilda från omdömena: ett omdöme sätter det privata betyget bara när profilen inte
har något. Varje svar nedan är hela listan `Reviews` för titeln.

- `GET /api/items/:id/reviews` → `{ itemId, count, average (stjärnor med en decimal, null utan omdömen), canWrite,
  maxText, maxReply, reviews: [{ id, stars, text, created, updated, by: { id, name }, mine, canDelete,
  replies: [{ id, text, created, by, mine, canDelete }] }] }` – det egna omdömet först, sedan senast aktiva tråden.
- `PUT /api/items/:id/reviews` `{ stars: 1–5 i halva steg, text? (högst 1000 tecken) }` – ett omdöme per profil och
  titel; samma anrop igen ändrar det. `DELETE /api/items/:id/reviews` tar bort det egna (404 om inget finns).
- `DELETE /api/reviews/:rid` – det egna omdömet, eller vilket som helst för en administratör (annars 403). Tråden går med.
- `POST /api/reviews/:rid/replies` `{ text }` (högst 500 tecken, högst 200 svar per tråd) och
  `DELETE /api/reviews/:rid/replies/:cid` (eget svar, administratören alla). Ett nytt svar ger en notis (personlig notis
  och push med `data: { kind: "review", id: <titelns id>, review }`) till den som skrev omdömet och alla som svarat
  tidigare, inte till den som skrev svaret och bara till dem som får se titeln. Pushen säger inte vad svaret innehåller.
- Gränser per profil och timme: 30 sparade omdömen och 60 svar (fler → 429).

## "Det här har hänt": `/api/items/:id/recap` och `/api/recaps/*`

Sammanfattningen inför en serie eller ett avsnitt (`server/recap.js`, `server/routes/recap.js`; webben
`web/js/player/recap.js`). Vanlig inloggning (kaka eller apptoken). Serien och avsnittet måste vara tillåtna för profilen
(åldersgräns, bibliotek), annars 404.

- `GET /api/items/:id/recap` (`id` = serie → nästa avsnitt, eller ett avsnitt) → `{ available, show: { id, title },
  target?: { id, season, episode, title, position }, reason? }` och när `available`: `scope` (`season` = förra säsongen,
  `episodes` = de senaste sedda avsnitten i samma säsong), `season`, `title` ("Tidigare i …" på profilens språk),
  `episodes: [{ id, season, episode, title }]` (bara sedda avsnitt före `target`), `clips` (planerade), `estimate` (s),
  `offer` (spelaren ska erbjuda den: första avsnittet i en säsong, inte påbörjat, senast sett för mer än
  `RECAP_OFFER_DAYS` dagar sedan), `state` (`none` | `pending` | `ready` | `failed`), `id`, och när den är klar `url`
  (spellistan), `duration`, `mode` (`copy` | `encode` | `mixed`) och `clipList: [{ item, season, episode, s, e, d, mode }]`
  (tider i avsnittet, `d` = segmentets längd); `error` när den misslyckats.
- `POST /api/items/:id/recap` → `202` (görs) eller `200` (klar) med samma svar; `409` när det inte finns något att
  sammanfatta, `429` när kön är full, skärmtid som vid uppspelning.
- `GET /api/recaps/:rid/index.m3u8` → HLS (VOD): titelskylten `t.ts` och ett MPEG-TS-segment per klipp (`c0.ts` …) med
  `#EXT-X-DISCONTINUITY` före varje klipp (H.264 + AAC stereo, klippen kan ha olika upplösning). Bara för profiler som
  har sett alla avsnitten i sammanfattningen och – med familjefiltret på – bara den tystade; annars 404.

## E-böcker och serietidningar: `/api/ebooks/*` och OPDS `/api/opds/*`

Bara webben (apparna får inte bibliotekstypen `ebook` i `/api/libraries`, och `reading` i `/api/home` samt `ebooks` i `/api/search/all` är tomma för apptoken). Allt kontrolleras mot profilens behörighet: biblioteket, barnprofiler bara när `libraries.kids` = 1 och då bara böcker utan högre `age` – annars 404.

| Anrop | Svar |
|---|---|
| `GET /api/ebooks/lib/:lib?sort=title\|author\|series\|added\|recent&series=` | `{ library, series: [{ name, count, read, cover }], continue, books }` – böckerna som kort: `id, library, format (epub\|pdf\|cbz), title, author, series, seriesNo, year, cover, pages, rtl, added, percent, finished, updated` |
| `GET /api/ebooks/:id` | kortets fält + `description, publisher, language, isbn, volume, genres, manga, age, locator, spine [{ href, chars, linear }], toc [{ title, href, frag, level }], marks, sameSeries, canDownload` |
| `GET /api/ebooks/:id/cover?w=` | JPEG (alternativet `img`) |
| `GET /api/ebooks/:id/res?p=` | en post i EPUB:en: XHTML som `text/plain`, CSS, typsnitt och bilder (typ ur byten); alltid `Content-Security-Policy: … sandbox`. 400 för sökvägar ut ur arkivet, 404 för poster som saknas, 422 för zip-bomber/trasiga poster, 415 för andra typer |
| `GET /api/ebooks/:id/page/:n` | serietidningens sida `n` (0 = första) som bild |
| `GET /api/ebooks/:id/pdf` | PDF:en `inline` (webbläsarens läsare) |
| `GET /api/ebooks/:id/file` | originalfilen som nedladdning – kräver rätten att ladda ner (403) |
| `POST /api/ebooks/:id/progress` | `{ locator, percent, finished?, at?, uid? }` – `locator` är klientens position (JSON-objekt ≤ 2000 tecken: EPUB `{ ch, p }`, serietidning `{ page }`), `at` = när den sparades (ett äldre läge skriver inte över ett nyare, svaret har då `stale: true`), `uid` = profilen som läser (409 om det inte är den inloggade, se ovan). ≥ 99,5 % = utläst |
| `DELETE /api/ebooks/:id/progress` | börja om / oläst |
| `POST /api/ebooks/:id/marks` | `{ kind: bookmark\|highlight, locator, text, note, color (yellow\|green\|blue\|pink) }` – markeringens `locator` = `{ ch, start, end }` (textposition i kapitlet) |
| `PUT\|DELETE /api/ebooks/marks/:mid` | ändra `note`/`color`, ta bort (bara egna) |
| `GET\|POST\|DELETE /api/me/opds` | lösenordet för läsappar: läget, skapa (`{ password, code? }` – kontots lösenord, utifrån även tvåstegskod; `secret` visas bara i svaret) och återkalla |

**OPDS** (OPDS 1.2/Atom) under `/api/opds`: `/` (navigering), `/continue`, `/recent`, `/search?q=`, `/opensearch.xml`, `/lib/:lib?page=` (50 per sida, `next`/`previous`), `/lib/:lib/series`, `/lib/:lib/series/:name`, `/book/:id/cover`, `/book/:id/file` (kräver nedladdningsrätt) och `/book/:id/page/:n` (OPDS-PSE, `pse:count` i flödet). Inloggning bara med HTTP Basic: profilens namn och lösenordet för läsappar – kaka, Bearer och `?t=` gäller inte där, och lösenordet gäller ingen annanstans (routealternativet `opds`). Utan inloggning 401 med `WWW-Authenticate: Basic`; för många fel ger 429.

## Bokönskningar via Readarr: `/api/book-requests*` och `/api/webhook/readarr`

E-böcker och ljudböcker önskas via Readarr (API v1, eller en fork med samma API). Två valfria instanser: `ebook` och
`audiobook`. Önskningarna ligger i en egen tabell (`book_requests`) med samma statusar som filmernas och seriernas:
`pending`, `approved`, `sent`, `available`, `declined`, `failed`, och `note`. Barnprofiler kan inte önska och ser inga
önskningar; vanliga användare ser sina egna, administratören alla. `user.bookRequests` i `/api/status` (nytt fält) =
formaten som går att önska (`[]` för barnprofiler, utan Readarr eller med önskningar avstängda).

| Anrop | Svar |
|---|---|
| `GET /api/book-requests` | `{ canRequest, formats, autoApprove, items: [{ id, kind, format, bookId, title, author, year, cover, overview, status, note, user, userId, created, progress? }] }` – `kind` = `format` (`ebook`\|`audiobook`), så att listan kan slås ihop med `/api/requests`. `progress` för skickade önskningar ur Readarrs kö (cache 15 s, tolkas av `server/arrqueue.js`): `{ state: searching\|notFound\|queued\|downloading\|paused\|importing\|error, percent?, eta? (sekunder kvar), error?, warning?, reason? }` |
| `GET /api/book-requests/search?q=&format=` | Readarrs träffar (`/api/v1/search`, för en författare hennes böcker via `/book/lookup`): `[{ id (foreignBookId), title, author, authorId, year, overview, pages, series, cover, inLibrary: { ebook, audiobook }, request: { ebook, audiobook } }]` – `inLibrary` = bokens id i BraXhn TV (bara bibliotek profilen får se) eller `null`, `request` = befintlig önskans status. 403 utan rätt att önska, 502 när Readarr inte svarar |
| `GET /api/book-requests/cover/:h` | omslaget via servern (bara omslag som en sökning eller önskan gett) |
| `POST /api/book-requests` | `{ format, bookId, title?, author? }` → önskan (samma bok och format en gång). Administratören eller automatiskt godkännande skickar direkt till Readarr. 400 fel format, 429 vid 20 obesvarade |
| `POST /api/book-requests/:id/approve`, `…/decline` (`{ note }`) | admin: skicka till Readarr / neka |
| `DELETE /api/book-requests/:id` | admin, eller den som önskade så länge önskan är obesvarad |
| `GET\|PUT /api/integrations/readarr` | admin: `{ webhookPath, pathMap, ebook: { url, keySet, profile, meta, root }, audiobook: {…} }`; PUT `{ ebook: { url, key?, profile, meta, root }, audiobook: {…} }`. Nyckeln skickas aldrig tillbaka |
| `GET /api/integrations/readarr/options?format=` | admin, anslutningstest: `{ app, version, profiles, metaProfiles, roots: [{ path, free }] }` |
| `POST /api/webhook/readarr?key=&format=` | Readarrs webhook (samma nyckel som `/api/webhook/arr`). `Download`, `Rename`, `Retag`, `BookFileDelete`, `BookDelete` och `AuthorDelete` skannar biblioteket som `bookFiles[].path` (eller `author.path`) pekar på efter sökvägsmappningen (`arr_path_map`); okänd sökväg: alla bibliotek av formatet. Importerade filer sparas på önskan, så att den känns igen efter skanningen även om titeln i filen skiljer sig |

Att skicka en önskan: finns boken redan i Readarr bevakas den och söks (`PUT /book/monitor`, kommandot `BookSearch`);
annars `POST /api/v1/book` med `monitored: true`, `addOptions.searchForNewBook: true` och författaren – en befintlig
(`authorId`) eller en ny med vald kvalitetsprofil, metadataprofil och rotmapp, `monitorNewItems: 'none'` och
`addOptions.monitor: 'none'` (inga andra böcker bevakas).

## Ljudböckernas verktyg: RSS-flöden, kapitel, statistik och sammanslagning

Bara tillägg – apparna läser inget av det (de nya fälten i `GET /api/audiobooks/book/:id` är valfria).

- `GET /api/audiobooks/book/:id` har nu även `listened` (lyssnad tid för profilen, sekunder), `feedsAllowed` och för
  administratörer `tools: { canEmbed, canMerge, state: { kind, running, ok, error } | null, trash: { kind, files, bytes, until } | null }`.
  `chapterSource` kan vara `fil`, `audnexus` eller `redigerad`. `/api/me/listening` har `speechLevel` (jämn ljudnivå för tal i webben).
- **Lyssningsstatistik:** `GET /api/audiobooks/stats` → `{ total, finished, days: [{ day, seconds }] (30 dagar), books: [{ …bok, seconds,
  lastDay }] }`, för administratörer även `profiles: [{ id, name, seconds, books, finished }]`. Tiden räknas ur framstegen
  (`POST …/progress`): steget framåt delat med hastigheten, bara rimliga steg (högst 3,2× den tid som gått + 1 s, inom 15 min).
  Anrop med `at` (offline) räknas inte. *Markera som oläst* = `POST …/progress { position: 0 }`.
- **RSS-flöden (privata, per profil):** `GET /api/audiobooks/feeds[?book=|?lib=&series=]` → `{ allowed, reason, feeds: [{ id, kind
  ('book'|'series'), book, library, title, created, lastUsed }] }`. `POST /api/audiobooks/feeds { book } | { library, series }` →
  `{ id, path, url }` – adressen med nyckeln visas **bara här** (servern sparar SHA-256). `DELETE /api/audiobooks/feeds/:id` återkallar.
  Nekas (403) för barnprofiler, profiler med skärmtid och konton utan rätt att ladda ner – även vid varje hämtning.
- **Flödet** (routealternativet `feed` i `http/router.js`: ingen kaka, Bearer eller `?t=` gäller, och nyckeln gäller inget annat):
  `GET|HEAD /api/feeds/<nyckel>/feed.xml` (RSS 2.0, `itunes:` och Podcasting 2.0 `podcast:`; en bok i en fil = ett avsnitt,
  i flera filer = ett avsnitt per fil; en serie = böckerna i nummerordning), `GET|HEAD /api/feeds/<nyckel>/audio/<fil-id>.<ändelse>`
  (filen som den är, med Range), `GET /api/feeds/<nyckel>/chapters/<fil-id>.json` (`application/json+chapters`, version 1.2.0,
  tider relativt filen) och `GET /api/feeds/<nyckel>/cover/<bok-id>.jpg`. Länkarna i flödet är absoluta: inställningen
  `public_url` (`PUBLIC_URL`), annars förfrågans värd.
- **Kapitelredigeraren (administratör):** `PUT /api/audiobooks/book/:id/chapters { chapters: [{ start, title }] }` (högst 500,
  starttider inom boken och minst 1 s isär; sluttid = nästa start) eller `{ reset: true }` → boken. Filen skrivs inte om.
  `GET /api/audiobooks/book/:id/chapters/audnexus[?asin=]` → `{ asin, chapters, total, duration, lengthOk }` (sparas inte).
- **Filåtgärder (administratör, en i taget, i bakgrunden → 202, 409 när en annan pågår):** `POST /api/audiobooks/book/:id/chapters/embed`
  (en M4B/M4A-fil: kapitlen in med `ffmpeg -c copy`, atomärt byte, originalet i papperskorgen), `POST /api/audiobooks/book/:id/merge`
  (flera filer i bokens mapp → `<Titel>.m4b` med kapitel, metadata och omslag; AAC kopieras, annat kodas om till AAC 64–128 kbit/s)
  och `POST /api/audiobooks/book/:id/restore` (originalen tillbaka). Läget syns i `tools.state`.
- **Metadatasökning:** `GET /api/audiobooks/book/:id/match` ger även träffar med `source: 'audible'` (Audibles katalog i regionen
  `book_meta_region`, `PUT /api/settings { bookMetaRegion }`: us, uk, de, fr, ca, au, it, es, in, jp), och `POST …/match` tar
  `source: 'audible'` (detaljerna hämtas från Audnexus).

## Fortsätt lyssna: färdig, ej påbörjad och ta bort (`…/watched`, `…/continue`)

Bara tillägg. Samma kroppar som filmernas `POST /api/items/:id/watched` och `POST /api/items/:id/continue`, så att en
app kan återanvända sin meny för Fortsätt titta med en annan bas-sökväg. Gäller bara den inloggade profilens framsteg.
`uid` (valfritt) som i `…/progress`: en annan profil än den inloggade ger **409** `{ code: 'other_profile' }`.

| Anrop | Kropp | Svar |
|---|---|---|
| `POST /api/audiobooks/book/:bid/watched` | `{ watched: true }` = Markera som färdig (utläst, `finished: true`, `position: 0` – samma som när boken lyssnats klart; räknas i `finished` i statistiken men inte som lyssnad tid). `{ watched: false }` = Markera som ej påbörjad (`position: 0`, `finished: false`). | `{ ok: true, prev: { position, finished, hidden } }` (läget före, för Ångra) |
| `POST /api/audiobooks/book/:bid/continue` | `{ hide: true }` = Ta bort från Fortsätt lyssna. `{ hide: false, position? }` = ångra; med `position` > 0 återställs positionen om den är 0 (Ångra efter `watched`). | `hide: true` → `{ ok: true, position, kept: true }`; `hide: false` → `{ ok: true }` |
| `POST /api/podcasts/episodes/:eid/watched` | som för böcker; `true` = lyssnat (`played: true`) | `{ ok: true, prev: { position, played, hidden } }` |
| `POST /api/podcasts/episodes/:eid/continue` | som för böcker | som för böcker |

- Fel: **400** utan `watched`/`hide` som `true`/`false`, **404** för en bok i ett bibliotek profilen inte får se eller
  ett okänt id; poddanropen ger **404** i en barnprofil (som övriga poddanrop).
- Skillnad mot filmerna: `{ hide: true }` behåller positionen (`kept: true`) – filmerna nollställer den. Boken eller
  avsnittet döljs i `listening` i `GET /api/home` och i `continue` i `GET /api/audiobooks/:lib`, men `position` i
  `GET /api/audiobooks/book/:bid` och `GET /api/podcasts/episodes/:eid` är kvar. Nästa `…/progress` utan `at`, eller med
  ett `at` som inte är äldre än borttagningen (man lyssnar vidare), tar tillbaka den i hyllan. En gammal offline-position
  gör det inte.
- Efter `watched` ignoreras ett `…/progress` med ett `at` som är äldre än markeringen (`stale: true`), så en
  offlinekö tar inte tillbaka valet. Ett `…/progress` utan `at` gäller däremot alltid (servern kan inte skilja det från
  att man lyssnar vidare): **en klient som spelar boken/avsnittet ska stänga spelaren utan att spara innan den skickar
  `watched`** – webben (`stopSpoken` i `web/js/audio.js`), Expo-appen (`stopsPlayer` i `listencore.ts`), Android-appen
  (`ListenMenuCore.stopsPlayer`) och iOS-appen (`ListenMenu.swift`) gör det.
- Databasen: kolumnen `hidden` (Unix-sekunder, `NULL` = syns) i `book_progress` och `podcast_progress`, läggs till vid start.
- **Android-appen** använder alla fyra från menyn i *Fortsätt lyssna* (utan `uid`) och läser `prev` respektive `position` för Ångra (`ListenMenuCore.kt`, i `test/contracts/apps.json`).
- **iOS/tvOS-appen** använder alla fyra från samma meny, och filmernas `POST /api/items/:id/watched` och `…/continue` från menyn i *Fortsätt titta* och titelsidan (`ListenMenuCore.swift`, `kind: .item`). För filmerna tas läget före från titeln (servern skickar inget `prev`), och `position` i svaret på `{ hide: true }` skickas tillbaka av Ångra.

## Import av tittarhistorik: `/api/import/*` (admin, betrott nät)

Bara webbens administration använder dem (inte apparna). Token, API-nycklar och PIN skickas bara in och syns aldrig i något svar.

- `POST /api/import/preview` `{ source: 'plex'|'jellyfin', mode?: 'api'|'db', url?, token?, apiKey?, user?, dbPath?, pathMap?, pins?: { 'plex:<konto-id>': '1234' } }` →
  `{ id, source, mode, notes: [], total, matched, unmatched, byMethod: { path, id, title }, watched, inProgress, unmatchedSample, profiles: [...] }`.
  Sammanfattningen överst gäller den första profilen (Plex-ägaren). Varje profil: `{ key, name, kind: 'owner'|'home'|'friend'|'user', kid, maxAge, protected, needPin, pinError, partial,
  error, total, matched, unmatched, watched, inProgress, byMethod, link: { id, name } | { skip: true } | null, suggest: { id, name } | null }`. `key` är `plex:<konto-id>` (ägaren = `plex:1`)
  både via servern och databasfilen, `jellyfin:<id>` för Jellyfin. `partial` = bara sedda titlar (delade vänner, hemanvändare utan PIN).
- `POST /api/import/run` `{ id, profiles: [{ key, action: 'link'|'create'|'skip', userId?, name?, maxAge? }], overwrite?, sync?: { on, hours } }` →
  `{ source, profiles: [{ key, name, action, userId, userName, watched, progress, skipped, error }], created: [{ id, name, maxAge }], watched, progress, skipped, users }`.
  Profiler som inte nämns lämnas orörda; `skip` sparas. Nya profiler skapas under administratörens huvudkonto. Den äldre formen `{ id, users: [id…] }` (den första profilens historik på valda användare) fungerar fortfarande.
- `GET /api/import/sync` → `{ on, hours, mode, url, dbPath, configured, tokenSet, last, result, error, running, links: [{ key, name, userId, userName, syncedAt }] }`;
  `PUT /api/import/sync` `{ on?, hours? }` (1–168 timmar); `POST /api/import/sync/run` kör nu och ger samma svar plus `ran`.

## Föräldraöversikt: `/api/parents*`

Bara webben. Huvudkontot (ingen `parent_id`, ingen åldersgräns) ser sina barnprofiler; alla andra får `owner: false` och en tom lista, och 404 på en profil.

- `GET /api/parents` → `{ owner, kids: [{ id, name, maxAge, color, today: { video, audio, titles }, screen (som /api/screentime eller null), now: [{ key, itemId, title, device, remote, paused, position, duration, started }], last: { title, ts } | null }] }` (sekunder).
- `GET /api/parents/:pid?days=7|30` → `{ id, name, maxAge, days, lateHour, perDay: [{ day, video, audio, screen }], totals: { video, audio, plays, titles, late, remote, avgPerDay }, top: [{ id, title, kind, seconds, plays, episodes, last, item }], books: [{ id, title, seconds }], recent: [{ id, ts, ended, itemId|null, showId, title, kind, played, percent, device, remote, late }], screen: { rules, status }, now }`. En serie räknas som en titel i `top`; `item` är kortet (`null` om titeln är borttagen).
- `POST /api/parents/:pid/stop` → `{ stopped }`: stoppar barnets pågående uppspelningar (som administratörens stopp – spelaren får `stop: true` i framstegssvaret).
- `/api/status` → `user.kidProfiles` (nytt fält): antal barnprofiler under huvudkontot, 0 för profiler.
- **Android-appen** (0.7.0) läser också `donateUrl` i `/api/status` (valfritt, toppnivå): visas som *Stöd projektet* i Inställningar bara om det är en https-adress till `paypal.com`/`paypal.me`, aldrig för barnprofiler.
- **Android-appen** (0.7.0) läser `stop` och `screenTime` (`allowed`, `message`, och `left` – annars `remaining` – för *X min kvar idag* i spelaren) i svaret på `POST /api/items/:id/progress` och `user.kid`/`user.canDownload` i `/api/status` (alla valfria i kontraktet). Texten vid Stoppa väljer appen själv som webben (*En vuxen stoppade uppspelningen* för barnprofiler); skärmtidens `message` visas som den är.
## Fjärråtkomst via BraXhn Relay: `/api/relay*` (admin, betrott nät) och apparna genom reläet

**Apparna behöver ingen ändring.** Genom reläet (`https://<reläets domän>`) är API:t exakt detsamma som direkt mot
servern – samma sökvägar, token, kakor, Range/206, HLS, SSE och CORS för `/api/stream/`. Skillnaden är att allt via reläet
räknas som utanför hemmet: `remote: true` i `/api/status`, `adminHere: false`, kvalitetsgränsen utanför hemmet, och
admin-routes ger 403. Sökvägar som börjar med `/_relay/` hör till reläet själv och når aldrig servern. WebSocket används
inte av servern och släpps inte igenom.

Android-appen gör en adress utan schema som ser ut som ett domännamn till `https://` (IP-adresser, datornamn och `*.local` blir `http://…:8420`), och ett 502/504 utan JSON-förklaring (reläet når inte hemservern) visas som det. Den skickar `Accept-Language` med enhetens språk; servern svarar fortfarande på svenska.

Bara webbens administration använder routes nedan. Hemligheten lämnas aldrig ut i något svar.

- `GET /api/relay` → `{ paired, url, publicUrl, serverId, name, insecure, connected, connecting, since, lastError, lastErrorAt, nextRetryAt,
  reconnects, requests, active, bytesIn, bytesOut }`. `insecure` = reläet nås med `http://` på en publik adress. Tider i millisekunder.
- `POST /api/relay/pair` `{ url, code, name? }` → samma som `GET`. `url` = reläets adress (bara origin, `https://` eller `http://`), `code` =
  parningskoden (16 tecken, bindestreck och gemener tillåts). 400 med `error` vid fel kod/adress, 502 när reläet inte nås eller inte kan
  verifieras. En befintlig parning ersätts bara när den nya lyckas (och den gamla glöms då på det gamla reläet).
- `POST /api/relay/reconnect` → anslut direkt igen (samma svar som `GET`).
- `DELETE /api/relay` → `{ ...status, relayForgot }` – tunneln stängs, inställningarna raderas och reläet ombeds glömma servern
  (`relayForgot: false` om reläet inte kunde nås – ta då bort servern på reläets adminsida).

Reläets egna adresser (`relay/server.js`): `GET /_relay/health` (`{ ok, version, push }`), `GET /_relay/admin` (adminsida), `GET /_relay/challenge?server=`,
`GET /_relay/tunnel` (uppgradering, se arkitektur.md, bro 35), `POST /_relay/pair`, `POST /_relay/unpair`, `POST /_relay/push` (push-notiser, se nedan) och adminens API med
`Authorization: Bearer <RELAY_ADMIN_TOKEN>`: `GET /_relay/api/status`, `POST /_relay/api/codes` `{ host? }` → `{ code, expires }`,
`PUT /_relay/api/servers/:id` `{ hosts: [] }`, `DELETE /_relay/api/servers/:id`. Fel token ger **401**; efter 10 fel
från samma IP-adress ger alla anrop **429** – även med rätt token – tills spärren släppt (en ny chans var 3:e sekund).

## Push-notiser till apparna: `/api/push/*` och `/api/admin/push*`

iPhone/iPad-appen får riktiga push-notiser (APNs) via BraXhn Relay: servern ber reläet som den är parad med skicka
(`server/push.js`), och bara reläets operatör har Apples nyckel. Utan relä, eller med ett relä utan nyckel, skickas
ingenting och anropen nedan fungerar ändå (registreringen sparas). Notisen säger bara vad som hänt, aldrig innehåll
från servern som ärendets text.

- `POST /api/push/register` `{ token, env?, platform?, appVersion? }` (appinloggning; webben får 403) → `{ ok: true }`.
  `token` = enhetens APNs-token som hex (64–200 tecken), `env` = `production` (standard, TestFlight och App Store) eller
  `sandbox` (byggen från Xcode), `platform` = `ios` (standard) eller `ipados`, `appVersion` sparas bara med rätt form
  (högst 30 tecken). En token hör till en profil: samma token från en annan profil flyttas dit. Enhetens språk
  (`Accept-Language`) används när profilen inte valt språk. Högst 10 enheter per profil. Anropas efter inloggning,
  profilbyte och vid varje start.
- `DELETE /api/push/register` `{ token? }` → `{ ok: true, removed }`: glömmer enheten som inloggningen registrerade (och
  `token` om den hör till profilen). Utloggning, profilbyte och borttagna enheter glömmer den av sig själva.
- `GET /api/admin/push` (administratör, hemnätet) → `{ relay, push, devices, users, mine }`: `relay` = parad med ett relä,
  `push` = reläet kan skicka (`true`), saknar nyckel eller är för gammalt (`false`), eller gick inte att fråga (`null`);
  antal enheter, profiler med enheter och administratörens egna.
- `POST /api/admin/push/test` → `{ sent, invalid }`: testnotis till administratörens egna enheter. 409 utan enheter, utan
  relä eller när reläet saknar push; 502 när ingen notis kom iväg.

Notisernas data: `{ kind, id? }` bredvid `aps` – `kind: "support"` med ärendets `id` (appen öppnar Mina ärenden),
`kind: "test"` för testnotisen. Supportärenden: den som rapporterade får en notis när teamet svarar eller ändrar status
(`working`, `needinfo`, `fixed` med eller utan version) och när en administratör godkänner, avslår, öppnar igen eller
svarar – inte när det är hen själv som ändrar. Samma ärende ersätter sin förra notis (`collapseId` `support-<id>`).

Reläets väg (`relay/server.js`, se arkitektur.md, bro 35): `POST /_relay/push` med `X-BraXhn-Server`, `X-BraXhn-Time`
(unix-sekunder, högst 5 minuter fel), `X-BraXhn-Nonce` (32 hex, en gång) och `X-BraXhn-Sig` =
HMAC-SHA256(parningens hemlighet, `push1|id|tid|nonce|sha256(kroppen)`). Kroppen: `{ tokens: [{ token, env, topic? }]
(1–100), alert: { title, body }, data?, collapseId?, threadId? }`. Svaret `{ ok, sent, failed, invalid: [token …] }` har
`X-BraXhn-Proof` = HMAC(hemligheten, `push2|id|nonce|sha256(svaret)`); `invalid` = token som Apple svarat 410,
`BadDeviceToken`, `Unregistered` eller `DeviceTokenNotForTopic` på. 401 vid fel signatur, tid eller återanvänd nonce, 400
vid fel kropp (även `topic` som inte är reläets app), 429 över `RELAY_PUSH_RATE` notiser per minut och server, 503 med
`push: false` utan nyckel. `GET /_relay/health` har `push: true|false`.

## Hemma via den publika adressen: `/api/local*`

En app som är sparad med den publika adressen (reläet, en domän via routern) kan gå direkt till servern när den är
hemma. Inget av detta gör någon till "hemma": det avgörs som förut av vilket nät varje förfrågan kommer från
(`isTrusted`/`isLocalReq`). Vinsten kommer av att appen sedan talar med hemadressen, så att förfrågningarna kommer
från hemnätet.

- `GET /api/local` (inloggad: webb eller app, inte media-/bildtoken) → `{ id, here, remote, addrs, n, proof, ttl }`. `addrs` =
  serverns adresser på hemnätet (bara origin, högst fyra: administratörens `LOCAL_URL`/Hemadress, adressen en
  administratör senast öppnade servern på direkt i hemnätet, och utanför Docker nätverkskortens privata IPv4-adresser med
  `PORT`). `here` = förfrågan kommer redan från hemnätet (prova inget). `remote` = servern räknar förfrågan som utanför
  hemmet när den väljer kvalitet (samma som `remote` i `/api/status`; en bevisad publik hemadress räknas som hemma).
  Android- och Expo-appen mäter uppkopplingen och skickar `bw` bara när `remote` är `true` (saknas fältet, hos äldre
  servrar, skickar de inget `bw`). `n`/`proof` = ett nytt prov som gäller `ttl` sekunder (120). `Cache-Control: no-store`.
- `GET <hemadress>/api/local/ping?n=<n>` (utan inloggning) → `{ id, proof }`, **bara när förfrågan kommer från hemnätet**.
  Utifrån och via reläet: 404 (som en okänd adress). Gammalt eller ogiltigt `n`: 400. Appen använder hemadressen bara när
  `id` och `proof` är exakt desamma som i `/api/local` – en annan maskin med samma IP på ett annat nät kan inte svara
  rätt, så appen skickar ingen inloggning dit. Skicka **ingen** `Authorization` till pingen.
- `POST /api/local/handoff` (bara webbens kaka) → `{ code, addrs, ttl }`: en engångskod. Webben öppnar
  `<addrs[0]>/#/login/home/<code>`, Windows-appen `<hemadress>/#/login/home/<code>/<sida>` där `<sida>` är den
  urlkodade sidan man var på (`%23%2Fitem%2F5`); webben går dit efter inloggningen, men bara om den börjar med `#/` och
  inte är inloggningen, profilvalet eller en inbjudan (`homeBack` i `web/js/views/login.js`), annars till startsidan.
  404 när servern inte känner någon hemadress.
- `POST /api/local/redeem` `{ code, confirm? }` (utan inloggning, på hemadressen) → `{ ok }` + `Set-Cookie` med en vanlig
  webbinloggning för samma profil ("håll mig inloggad" som sessionen som skapade koden). Bara från hemnätet (annars 403), en
  gång, inom två minuter (annars 400), och inte från en annan webbplats (`Origin`, som `/api/login`).
  Är webben redan inloggad på hemadressen löses koden ändå in, så att profilen blir kodens (Windows-appen skickar bara en
  kod när profilen där är en annan); gäller koden inte längre stannar man inloggad som förut. Är ett annat hushåll
  inloggat svarar servern 409 `{ code: "other_account", name }` och koden finns kvar; webben frågar och skickar om med
  `confirm: true`.
- Administration: `GET /api/settings` har `localUrl`, `localAddrs`, `localDocker` (servern körs i Docker och ser inte
  sin adress) och `localDetects` (servern letar själv upp nätverkskortens adresser). Säkerhetskontrollen varnar när
  servern nås utifrån (publik adress eller reläet) men inte känner någon hemadress; `PUT /api/settings` `{ localUrl }` (kommaseparerade
  origins, tomt = inget) – 400 för annat än `http(s)://värd[:port]`.

**Expo-appen** (`apps/expo/src/localpick.ts` + `goHomeIfHere` i `api.ts`): när servern öppnats och när appen kommer
tillbaka till förgrunden hämtas `/api/local` från den sparade adressen, alla `addrs` provas samtidigt med 800 ms
tidsgräns, och den första som svarar rätt används för allt (API, strömmar, bilder). Den sparade adressen ändras inte; ett
nätverksfel mot hemadressen går tillbaka till den sparade och gör om anropet. Sparade adresser i hemnätet (privat IP,
`.local`, namn utan punkt) provas inte.

**Android-appen** (telefon, Google TV och bil, `apps/automotive/…/LocalPick.kt` + `Hemma.kt`) gör samma sak, även när
nätet byts (ConnectivityManager). http provas bara till adresser i hemnätet (privat IP, `.local`/`.lan`/`.home`, namn
utan punkt), och hemadressen slutar gälla så fort enhetens nät inte längre är det nät där den bekräftades. Adresser som
lämnas till systemet (nedladdningshanteraren, Google TV:s *Fortsätt titta*, bilens mediaspelare) använder den sparade
adressen.

**iOS/tvOS** (`apps/apple/Shared/LocalPick.swift` + `Hemma.swift`) gör likadant: provet när servern öppnas, när appen
blir aktiv (scenePhase, högst var 30:e s) och när nätet byts (NWPathMonitor); en ändring av nätet gör att hemadressen
slutar gälla innan nästa förfrågan byggs. Filmen som spelas byter till den sparade adressen (samma ström-URL) där den
var. Nedladdningar (bakgrundssessionen) använder den sparade adressen.

**Windows-appen** (`apps/windows/BraXhnTV/Logik/HomePick.cs` + `MainForm.Hemma.cs`) provar på samma sätt när sidan
laddats, direkt efter inloggningen, när fönstret aktiveras och när nätet ändras, och byter hela webbvyn till
hemadressen: med en engångskod (`/api/local/handoff`, med sidan man var på) eller, om webbvyn redan är inloggad där
med samma profil (`user.id` i `GET /api/status` på båda adresserna), direkt till samma sida. När nätet ändras stoppas
webbvyns förfrågningar till hemadressen direkt (kakan skickas inte dit) tills den svarat rätt på ett nytt prov; går det
inte att få ett prov går appen tillbaka till den sparade adressen.

## Önskningarnas nedladdningsstatus: `/api/requests/progress`

`GET /api/requests/progress?ids=1,2` (eller `?kind=movie|show&tmdbId=`, utan parametrar: alla man ser) →
`{ items: { <id>: status }, at }`. Bara önskningar man ser: administratören alla, andra sina egna, barnprofiler inga.
Bara skickade önskningar (`status = 'sent'`) och serier som blivit tillgängliga de senaste 14 dagarna får en status.
Hämtas från Radarr/Sonarr (`/api/v3/queue`, `/movie/:id`, `/series/:id`, `/command`); svaret cachas 15 s på servern.

`status` = `{ state, percent, eta, error, warning, reason, have, total, downloading, queued, missing, service, libraryId, seasons? }`:
`state` är `searching`, `queued`, `downloading`, `paused`, `importing`, `notFound`, `unreleased`, `error`, `gone`
(finns inte längre i Radarr/Sonarr), `available` eller `offline` (Radarr/Sonarr svarar inte). `percent` 0–100,
`eta` sekunder (null = okänd), `error`/`warning` kort text från Radarr/Sonarr (engelska), `reason: 'client'` =
nedladdningsprogrammet (qBittorrent) svarar inte. `have`/`total` = filer som finns/ska finnas (film 0–1 av 1, serie
avsnitt), `downloading`/`queued`/`missing` antal. `libraryId` = titeln i biblioteket (null om den inte finns eller inte
får visas). Serier: `seasons: [{ season, have, total, downloading }]` (säsong 0 räknas inte).

Tillägg: `GET /api/requests` har `all` (true = alla önskningar, administratören) och ger andra än administratören bara
deras egna önskningar (förut alla). `GET /api/requests/search` har `requestId` (den egna önskan, administratören alla).
`GET /api/items/:id` för en serie har `request` (önskans id) när den som frågar önskat serien och den är skickad eller
tillgänglig – webben visar då statusen på seriens sida. Den som önskade får en personlig notis (ntfy/webhook under
Mitt konto) när titeln finns i biblioteket.

Tillägg: `GET /api/requests/popular?kind=movie|show` → veckans populära filmer eller serier hos TMDB, i samma form som
`GET /api/requests/search` (högst 18). Visas som förslag på önskningssidan innan man sökt. Listan från TMDB sparas
6 timmar per typ och språk; statusen (`inLibrary`, `request`, `requestId`, `streaming`) räknas för den som frågar.
Samma fel som sökningen: 403 när profilen inte får önska, 400 utan TMDB-nyckel, 502 när TMDB inte svarar. Träffarna i
båda har `backdrop` (TMDB:s bakgrundsbild i w780, eller null).

Tillägg: `GET /api/requests/suggest?q=` → förslag att önska när sökningen inte hittar det man letar efter (appen visar
dem under träffarna i Sök): `{ movies, shows, podcasts, music, musicNote }`. En typ som inte går (ingen TMDB-nyckel,
Lidarr inte inställt) är `null`; en tjänst som inte svarar ger en tom lista, resten kommer ändå. `movies`/`shows` = som
`GET /api/requests/search` (högst 8). `podcasts` = Apples poddkatalog som `GET /api/podcasts/search` (högst 8) med `art`
som adress på servern (`/api/podcasts/search/art?u=…`) och `added` (poddens id när den redan är tillagd, annars null);
lägg till med `POST /api/podcasts { url: feed }` (hela podden, servern hämtar avsnitten). `music` = album och artister
som `GET /api/music-requests/search`; söker man på en låt kommer först albumet som låten finns på (MusicBrainz
inspelningar → releasegrupp: i första hand ett album, som reserv en singel eller EP), med `song` (låtens titel) och
`single` (true = reserven). Önska med `POST /api/music-requests { kind, mbid }`. `musicNote`: `noAlbum` (låten finns
men inte på något som går att önska), `notInLidarr` (albumet finns inte i Lidarr) eller null. 403 när profilen varken
får önska filmer/serier eller musik (barnprofiler alltid). `q` kortare än 2 tecken ger bara `null`.
`?only=movies|shows|podcasts|music` söker bara den sorten (övriga blir `null`). Varje tjänst har en tidsgräns (15 s, musiken 22 s);
hinner musiken inte blir `music` tom och `musicNote` `slow`.
`GET /api/lidarr/cover` och `GET /api/podcasts/search/art` tar nu också bildtoken (`?t=`), som övriga bilder.

Ändrat beteende: önskas en serie som redan finns i Sonarr men inte bevakas (serien eller alla säsonger obevakade)
bevakas nu alla säsonger utom specialavsnitten och Sonarr söker hela serien (förut: `Fanns redan i Sonarr`, inget
hände). Nya serier läggs till som förut: alla säsonger utom säsong 0 bevakas och alla saknade avsnitt söks.

## Rensning av titlar som ingen tittar på: `/api/admin/cleanup*`

Administration (betrott nät). Avstängd som standard. Servern: `server/cleanup.js`, routes i `server/routes/cleanup.js`.

| Anrop | Svar |
|---|---|
| `GET /api/admin/cleanup` | `{ settings, radarr, sonarr, state: { running, lastRun, lastError, deletedToday }, libraries: [{ id, name, type }], collections: [{ id, name, shared, protected }], list, kept: [{ itemId, title, year, kind, at, user }], deleted: [{ id, kind, tmdbId, title, year, seasons, size, deletedAt, reason, releases, restored }] }` |
| `PUT /api/admin/cleanup` | Ändrar `settings` (fälten nedan, alla valfria) och räknar om listan. Svarar som `GET`. Första gången funktionen slås på blir `mode` alltid `preview`. |
| `POST /api/admin/cleanup/run` | 202 `{ running: true }`: räknar om listan, kontrollerar titlar mot Radarr/Sonarr och raderar det som är klart (bara med `mode: 'delete'`). Fortsätter i bakgrunden; läs läget med `GET`. 400 när funktionen är avstängd. |
| `POST /api/admin/cleanup/keep` | `{ itemId, keep }` – *Behåll alltid* för en film eller serie (ett avsnitt gäller serien). Svarar som `GET …/items/:id`. |
| `GET /api/admin/cleanup/items/:id` | `{ enabled, itemId, keep, listed }` för titelsidan. |
| `PUT /api/admin/cleanup/collections/:id` | `{ protected }` – titlarna i en egen samling (delad eller administratörens) rensas aldrig. |

`settings` = `{ enabled (false), mode ('preview' = bara visa, 'delete'), months (12, 6–36), minAddedMonths (6, 1–60),
libraries (null = alla film- och seriebibliotek utom hemvideor, annars id:n), movies (true), shows (true), minReleases (3, 1–20),
minSeeders (5, 1–100), noticeDays (14, 3–90), maxPerDay (5, 1–50) }`.

`list` = listan *Raderas snart*: `[{ key, kind: 'movie'|'season', itemId, season, title, year, size, added, lastSeen,
library, firstListed, deleteFrom, checked, releases, canRedownload, note }]`. `lastSeen` null = aldrig sedd.
`deleteFrom` = `firstListed + noticeDays` dygn. `canRedownload` = senaste kontrollen mot Radarr/Sonarr lyckades;
annars säger `note` varför titeln inte raderas (inte kopplat, finns inte där, filen hanteras inte av dem, för få utgåvor,
senaste säsongen av en pågående serie, fel).

Villkoren: ingen profil har tittat (uppspelning i `plays`, framsteg och sedd i `progress`, vilket också täcker Trakt,
importer och uppspelning utan nät när den lämnas in) under `months` kalendermånader, räknat från när titeln lades till om
den aldrig setts, och den lades till för minst `minAddedMonths` sedan. Serier rensas per säsong. Aldrig: Min lista,
påbörjade titlar (Fortsätt titta), egna betyg och omdömen, följda serier, skyddade samlingar, *Behåll alltid*, titlar
önskade under perioden, titlar sparade för offline (cachen i `offline.js`), specialavsnitt och den senaste säsongen av en
serie som inte är avslutad (TMDB-status i `calendar_shows`, och Sonarrs `status` vid kontrollen).

Kontrollen (högst ett dygn gammal när titeln raderas): filmen/serien finns i Radarr/Sonarr (TMDB-id, TVDB-id eller
sökvägen), varje fil i biblioteket är filen som Radarr/Sonarr hanterar (`movieFile`, `/episodefile`, efter
`arr_path_map`), och en interaktiv sökning (`GET /api/v3/release?movieId=` respektive `?seriesId=&seasonNumber=`, inget
laddas ner) ger minst `minReleases` utgåvor som Radarr/Sonarr godkänner. En utgåva som bara avvisas för att filen redan
finns (*existing file*, *cutoff*, *not an upgrade*) räknas; torrent kräver minst `minSeeders` delare; för en säsong räknas
bara hela säsongspaket (`fullSeason`).

Radering: filmen avbevakas (`PUT /movie/editor`) och filen tas bort (`DELETE /moviefile/:id`); för en säsong avbevakas
säsongen och avsnitten och avsnittsfilerna tas bort (`DELETE /episodefile/:id`). Titeln blir kvar i Radarr/Sonarr,
obevakad – då lägger import-listor inte till den igen och historiken finns kvar. Rader i biblioteket vars fil är borta tas
bort vid skanningen direkt. En rad i `deleted_titles` och i säkerhetsloggen (`cleanup_deleted`) per titel.

Notiser: händelsen `cleanup` i Notiser (nya titlar på listan, raderade titlar) och webhook-händelsen `library.cleanup`
(`{ action: 'listed'|'deleted', mode, titles: [{ kind, title, year, season, tmdbId, size }] }`). Andra kanaler (t.ex.
e-post) kan haka på `hooks.listed`/`hooks.deleted` i `server/cleanup.js`.

Önskningar: `POST /api/requests` av en titel (eller en serie med säsonger) i `deleted_titles` som inte önskats tillbaka
godkänns direkt och skickas till Radarr/Sonarr, även om profilen annars behöver godkännande – men bara om profilen får
önska, ser biblioteket titeln låg i och klarar åldersgränsen. En gammal önskan av samma titel används igen. Radarr: en
obevakad film utan fil bevakas och söks (`MoviesSearch`) – gäller alla önskningar. Sonarr: de rensade säsongerna bevakas
och söks (`SeasonSearch`). Önskan har `returning: true` och `note` *Godkänd direkt – den fanns här förut*. Tillägg i
`GET /api/requests/search`, `/popular` och `/suggest`: `returning: true` och `returningSeasons` för en rensad titel
(`request` är då null om den gamla önskan inte väntar på svar, och webben visar *Önska tillbaka*).

## Kontraktstestet

`test/contracts/apps.json` beskriver för varje endpoint vad varje app skickar och vilka fält den avkodar, med
typ och om fältet är obligatoriskt. `test/api-contract.test.js` startar en server med filmer, en serie, musik,
en ljudbok, en podd och live-TV, anropar varje endpoint som apparna gör och kontrollerar svaret. Ett fel visar
endpoint, fältets sökväg, förväntad och faktisk typ och vilken app som går sönder, t.ex.:

```
GET /api/dvr – Android-appen (bil och Google TV) går sönder (apps/automotive/…/Live.kt:119)
  • svar.scheduled[1].start: förväntat integer (heltal), fick number (1792853684.939)
```

Formatet beskrivs i [test/contracts/README.md](../test/contracts/README.md).

### När en app börjar läsa något nytt

Ändra kontraktet i samma commit som appkoden:

1. Nytt fält i en `Decodable`-struct eller `@Serializable data class`: lägg till det under typens `required`
   (icke-optional i Swift, eller utan standardvärde i Kotlin) eller `optional` (`T?` i Swift, eller med
   standardvärde/`= null` i Kotlin). Expo-appen (`.expo`, TypeScript): `required` för fält utan `?` och utan
   `| null` i appens typ, annars `optional`. Uppdatera `källa` om raden flyttats.
2. Nytt anrop: lägg till endpointen under `endpoints` med `källa` (fil:rad), ev. `query`/`body` som appen
   skickar och `svar` (en typ, `null` om svaret inte läses, eller `{ "media": "^audio/" }` för strömmar och
   bilder). Lägg sedan till hur anropet provas i `CASES` i testet. Testet misslyckas om de två listorna inte
   stämmer överens.
3. Kör `npm test`. Om testet varnar att en typ aldrig förekom i något svar behöver testbiblioteket fler data
   (`before()` i testet).

Ett obligatoriskt fält i en ny appversion är bara säkert om alla servrar som kan köra appen redan skickar det.
Välj valfritt (med standardvärde) om du är osäker. Det gäller också för fält som läggs till i servern samtidigt.

### Android-appens anrop utanför kontraktet

Android-appen anropar också `POST /api/iptv/vod/:id/play`, `POST /api/iptv/episodes/:eid/play` (`?ss=` vid Fortsätt),
`POST /api/iptv/programs/:pid/catchup?offset=`, `POST /api/iptv/play/:sid/stop` och `POST /api/iptv/progress`. De kräver en
Xtream-källa eller ett catch-up-arkiv som testservern saknar och finns därför inte i kontraktet; appen läser bara `url`,
`direct`, `sid`, `offset`, `duration` och `position` (alla utom `url` valfria). Ändra inte de fälten.

### Valfria tillägg som iOS/tvOS-appen läser

- Startsidans nyare hyllor i `/api/home` (`watchlist`, `recommended`, `customCollections`, `upcoming`, `because`,
  `topRated`, `hiddenGems`, `shortTonight`, `onThisDay`, `genreOfDay`, `listening` och `homeLayout`) avkodas med
  `try?` var för sig (`HomeResponse` i `Models.swift`): saknas ett fält, eller har det oväntad form, blir det bara en
  hylla mindre. De står som inbäddade objekt under `optional` i kontraktet. Appen visar hyllorna i ordningen i
  `homeLayout.order` (id:n som i `server/homeshelves.js`) och hoppar över `homeLayout.hidden`.
- Utvalt (den stora bilden överst): `PUT /api/me/home-layout` tar `heroKids` (`false` = inga barn- och familjetitlar) och
  `heroHide` (bibliotekens id som inte ska synas där). Svaret har också `heroLibs: [{ id, name }]`, biblioteken att välja
  bland. `/api/home` filtrerar `featured` och ger `heroSkip` (id:n bland `rows`, `recommended` och `topRated` som appen
  ska hoppa över när den väljer titlar själv; tom när inget är bortvalt).
- `GET /api/home?web=1` (bara webben) har dessutom `collectionsList` (samma som `/api/collections`) och
  `ownCollections` (samma som `/api/custom-collections`) – två förfrågningar färre vid start. Utan `web=1` är svaret
  oförändrat.
- `/api/status`: `user.kid` (döljer poddar), `user.canDownload` (döljer nedladdning), `remote` (visas under
  Inställningar) och `donateUrl` (bara i egna byggen med `DONATION_LINK`, bara https till PayPal) – alla valfria.
  Inloggningens och profilbytets `user` saknar `kid`, så appen läser `/api/status` efteråt.
- Framstegsanropen (`/api/items/:id/progress`, `/api/audiobooks/book/:bid/progress`,
  `/api/podcasts/episodes/:eid/progress`): appen läser `stop` och `screenTime.allowed`/`screenTime.message`
  (`ProgressReply.ios`) och stoppar spelaren. Stoppa-texten skriver appen själv (servern skickar ingen).
- `/api/items/:id/playback` med `start=<sekunder>` vid fortsättning (förstarten börjar där).
- Felsvar: appen visar `error` för alla statuskoder och har egna texter när det saknas (429, 502–504, 507).
- `POST /api/profiles/switch` svarar `401` med `needPin`/`needPassword` vid fel PIN – appen loggar inte ut på det. Med `verify: true` kontrolleras PIN även när profilen redan är inloggad (Apple TV:s Vem tittar? när appen öppnas)
  svaret (alla andra `401` med apptoken loggar ut).
- Bio-läge: appen läser `GET /api/me/cinema` innan en film startas från början och skickar `cinema=1` bara när
  `trailers > 0` eller `preroll` är på (och `prerollAvailable` inte är `false`). Svarar servern inte (äldre server)
  är bio-läget av. Endpointen saknas i kontraktet tills den finns i servern som testet startar; lägg då till den
  (`Home.swift:76`, `AppModel.swift:275-278`).

## Raspberry Pi-skärmen: `vmax=` och `/api/pi/agent`

- `vmax=h264:1080,vp9:1080,…` i `/api/items/:id/playback`: största bildhöjd per videoformat som klienten avkodar.
  Högre bild (bredden räknas som höjd × 16/9, 5 % marginal) spelas inte direkt eller remuxas, utan kodas om; skälet
  är `vsize` (*enheten spelar {codec} bara upp till {q}p*), och omkodningen sänker då bilden till gränsen även utan
  vald kvalitet (`q` i svaret). Saknas parametern gäller ingen gräns. Pi-skärmen skickar den via `native-ready { caps }`,
  Apple TV HD-appen `vmax=h264:1080,hevc:1080` (`DeviceCaps.swift`).
- Apple-appen skickar `v=h264,hevc,av1` när enheten avkodar AV1 i hårdvara. HEVC märkt `hev1` (eller `dvhe`) i
  MP4/MOV spelas inte direkt till Apples spelare (`avp=1`, `nhls=1`) utan remuxas till fMP4 märkt `hvc1`; märkningen
  läses vid skanningen (`tag` i spårlistan). HLS-mastern har `FRAME-RATE` på varje variant när bildfrekvensen är känd.
- `GET /api/pi/agent` (ingen inloggning): `{ agent: "1.0.3", server: "1.8.2", files: [{ name, size, sha256 }] }` – Pi-skärmens
  program som det ser ut i den här serverversionen. `GET /api/pi/agent/<fil>` lämnar ut en av filerna. Startaren
  (`launcher.py`) lämnas aldrig ut. Filerna är desamma som i förrådet och innehåller inget hemligt.

## Matchningen: förhandsvisning och förlåtande sökning (`/api/items/:id/peek.*`, `/api/items/:id/match`)

- `GET /api/items/:id/peek.mp4?p=<procent>` (administratör, samma krav som matchningen): ett klipp på 20 s ur filen
  (fragmenterad MP4, H.264 360p och första ljudspåret i AAC), `p` procent in (0–95, standard 10; okänd längd: `p` × 6 s).
  För en serie används första avsnittet. `GET /api/items/:id/peek.jpg?p=` ger en bild (270p) från samma ställe.
  Ingen uppspelning: inget i Spelas nu, historiken (`plays`), Fortsätt titta eller hushållets gräns för samtidiga
  strömmar. ffmpeg stoppas när anslutningen stängs. 404 om titeln saknar fil, 429 när tre förhandsvisningar redan pågår.
- `GET /api/items/:id/match?q=&year=` söker nu förlåtande (`server/matchsearch.js`): först som skrivet på serverns språk
  och på engelska, sedan med varianter (ihopskrivet, isärskrivet, utan skiljetecken och artikel, utan år, å/ä/ö som
  a/o, amerikansk stavning) tills en exakt titel hittats, högst 8 TMDB-anrop, och svaren sparas 15 min. Ett årtal i
  `q` ("Lejonkungen (1994)") används som år. Träffarna (högst 12, samma form som förut) sorteras med exakt titel och år
  först, sedan lik titel och popularitet.
## E-post (valfritt): `/api/password/*`, `/api/email/*`, `/api/me/email*` och `/api/admin/email*`

Avstängt som standard (`provider: 'off'`) – då ändras inget i andra svar, och rutterna nedan som skickar mejl svarar 400
med ett förklarande `error`. Guiden för administratören: [docs/epost.md](epost.md). Servern: `server/email.js`
(inställningar, kö, mallar, token), `server/mailin.js` (svar via e-post), `server/mail/` (MIME, SMTP och Microsoft Graph).

**Ändrat i befintliga svar:**
- `GET /api/status` → nytt fält `passwordReset` (bool): webben visar *Glömt lösenordet?* när det är `true`.
- `GET /api/users` (admin) → nya fält `email` (bekräftad adress eller `null`) och `emailPending`. `PUT /api/users/:id`
  tar `email` (tom sträng tar bort; administratörens adress räknas som bekräftad; 400 för profiler).
- `POST /api/invites` (admin) tar `email` (valfri) → svaret har `email` och `emailed`. Kontot som skapas med inbjudan får
  adressen som bekräftad. `GET /api/settings` har `emailInvites` (bool).
- Säkerhetsloggen har nya händelser: `password_reset`, `password_reset_requested`, `password_reset_invalid`,
  `email_added`, `email_verified`, `email_removed`, `support_reply_email`.

**Glömt lösenordet (utan inloggning):**
- `POST /api/password/forgot` `{ login }` (användarnamn eller e-postadress) → alltid `{ ok: true, message }` med samma
  text, oavsett om kontot finns. Mejlet skickas bara till huvudkonton med bekräftad adress (inte profiler, inte konton som
  bara får logga in med enkel inloggning). Högst 5 förfrågningar per IP-adress och 15 minuter (därefter 429) och 3 mejl
  per konto och timme (därefter tyst).
- `POST /api/password/reset/check` `{ token }` → `{ valid, name, need2fa, expires }` eller 404.
- `POST /api/password/reset` `{ token, password, code? }` → `{ ok }`. Länken gäller 30 minuter och en gång (bara SHA-256
  sparas). Med tvåstegsverifiering krävs `code` (eller en reservkod): 401 `{ error, need2fa: true }`. Efter bytet loggas
  hela hushållet ut och lösenorden för musik- och läsappar återkallas. Ingen inloggning sker – logga in med det nya
  lösenordet. Felaktiga länkar räknas som felaktiga inloggningar (IP-spärren).

**Bekräftelse och avregistrering (utan inloggning):**
- `POST /api/email/verify` `{ token }` → `{ ok, email }`. Länken gäller 24 timmar och en gång.
- `GET /api/email/unsubscribe/:token` → 303 till `/#/login/unsub/<token>` (ändrar inget). `POST` samma adress → slutar
  skicka den sortens mejl (RFC 8058, `List-Unsubscribe-Post`). `GET /api/email/optout/:token` → `{ kind, name, subscribed }`.

**Mitt konto:**
- `GET /api/me/email` → `{ available, account, email, verified, pending, prefs: { support, requests, account, digest },
  kinds, passwordReset, needPassword, receive }`. `digest` är `off`, `daily` eller `weekly`.
- `PUT /api/me/email` `{ email, password }` → adressen väntar på bekräftelse (`pending`) och ett mejl skickas (`sent`).
  `password` krävs för alla konton som har ett eget lösenord, även om de är kopplade till enkel inloggning. 400 för profiler.
- `POST /api/me/email/resend`, `DELETE /api/me/email`, `PUT /api/me/email/prefs` `{ support?, requests?, account?, digest? }`.

**Administration (admin, betrott nät):** hemligheterna (klienthemligheten och SMTP-lösenordet) lämnas aldrig ut – bara
`secretSet`/`passSet`.
- `GET /api/admin/email` → `{ provider, from, fromName, graph: { tenant, clientId, mailbox, secretSet, secretOk },
  smtp: { host, port, security, user, passSet, passOk, tlsVerify }, receive, receiveSupported, kinds, allKinds, missing,
  publicUrl, status: { lastOk, lastError, lastErrorAt, sent, failed }, queued, receiving: { lastPoll, lastError, added, rejected } }`.
- `PUT /api/admin/email` med samma fält (och `graph.secret`, `smtp.pass`; tomt behåller det sparade, `graph.clearSecret`
  och `smtp.clearPass` tar bort). `provider`: `off`, `graph` (Microsoft 365) eller `smtp`.
- `POST /api/admin/email/test` `{ to }` → `{ ok, read, to, view }` – skickas direkt (utan kö); `read` = om brevlådan går
  att läsa (`true` eller felet) när svar tas emot. 502 med felet när det inte gick.
- `POST /api/admin/email/poll` (läs svar nu), `POST /api/admin/email/retry` (försök igen med kön), `DELETE /api/admin/email/queue`.

Apparna använder inget av det här: *Glömt lösenordet?* och e-postinställningarna finns i webben.
