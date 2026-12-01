# Backlogg

Teamets arbetslista. Här står vad som pågår, vad som står näst på tur och vad som väntar på ägaren.

**Så hålls den aktuell**

- Läs filen i början av varje arbetspass och uppdatera den i slutet, i samma gren som arbetet.
- Det du börjar på flyttas till *Pågår* med gren och datum. Det som är klart flyttas till *Klart* med version eller
  commit, och raden i *Näst på tur* tas bort.
- *Näst på tur* har högst tio punkter i rangordning. Kommer en ny in åker den sista ner till *Idéer*.
- Ordningen följer nyttan för en familj som använder servern varje dag: först snabb och stabil uppspelning, sedan
  det som saknas mest. Jämför ärligt med Plex, Jellyfin, Emby, Infuse, Spotify/Plexamp och Audiobookshelf.
- Skriv bara det som är kontrollerat i koden eller uppmätt. Är något en gissning, skriv "kontrollera först".
- Det som kräver ägarens konton, hårdvara eller beslut står under *Bara Anton kan göra*.

Underlag: [jamforelse.md](jamforelse.md), [funktioner.md](funktioner.md), [testat.md](testat.md),
[CHANGELOG.md](../CHANGELOG.md) och avsnittet *Testat och otestat* i [README.md](../README.md).

Senast genomgången: 2026-12-01 (version 1.5.3 och det som står under *Ej utgiven* i CHANGELOG).

## Pågår

*(inget just nu)*

## Näst på tur

### 1. Musiken i iPhone- och iPad-appen: sök, artister, spellistor och låtradio

- **Vad:** musikfliken i `apps/apple/Shared/Music.swift` har startsidan (`/api/music/:lib/home`), alla album, albumsidan,
  smarta listor och favoriter. Den saknar sökning i musiken (appens sökfält gäller *Filmer och serier*,
  `Views.swift`), artistsidor, egna spellistor (`/api/music/playlists` används inte) och att starta låtradio
  (`POST /api/music/radio`; appen fortsätter bara en radio som startats i webben). Kontrollerat i koden.
- **Varför:** iPhone är familjens vanligaste telefon. Nu när appen spelar, laddar ner och visar låttexter är det att
  hitta musiken som fattas – det Plexamp är bra på. Expo-appen har spellistor, sökning och radio och kan vara förebild.
- **Filer:** `apps/apple/Shared/Music.swift`, `Views.swift`, `apps/apple/Tests/`, `test/contracts/apps.json`.
- **Klart när:** sök, artistsida, spellistor och *Låtradio* finns i iPhone- och iPad-appen, anropen finns i
  kontraktstestet för iOS och XCTest provar det som går att prova utan vy.
### 1. Blanda en serie i apparna

- **Vad:** webben har *🔀 Blanda* för serier och säsonger sedan 1.5.2, men ingen app skickar `?shuffle=` eller
  `shuffle: true` i framsteget (kontrollerat i koden: inget i `apps/`). Servern och regeln finns redan
  (`server/serieshuffle.js`, `docs/api.md`).
- **Varför:** barnen tittar på Google TV, Apple TV och iPaden, och blandade avsnitt av en favoritserie är bland det
  vanligaste de vill. Plex och Jellyfin har Blanda för serier i sina TV-appar.
- **Filer:** Android-appen (`MainActivity.kt`, `PlayerScreen.kt`), `apps/apple/Shared/Views.swift` och `Player.swift`,
  `apps/expo/src/`; `test/contracts/apps.json`.
- **Klart när:** seriesidan i varje app har *Blanda* (hela serien och säsongen), nästa avsnitt följer den blandade
  ordningen, Fortsätt titta rubbas inte (`shuffle: true`) och kontraktstestet provar anropen för alla appar.

### 2. Ladda ner spellistor
### 2. Musiken i iPhone- och iPad-appen: sök, artister, spellistor och låtradio

- **Vad:** musikfliken i `apps/apple/Shared/Music.swift` har startsidan (`/api/music/:lib/home`), alla album, albumsidan,
  smarta listor och favoriter. Den saknar sökning i musiken (appens sökfält gäller *Filmer och serier*,
  `Views.swift`), artistsidor, egna spellistor (`/api/music/playlists` används inte) och att starta låtradio
  (`POST /api/music/radio`; appen fortsätter bara en radio som startats i webben). Kontrollerat i koden.
- **Varför:** iPhone är familjens vanligaste telefon. Nu när appen spelar, laddar ner och visar låttexter är det att
  hitta musiken som fattas – det Plexamp är bra på. Expo-appen har spellistor, sökning och radio och kan vara förebild.
- **Filer:** `apps/apple/Shared/Music.swift`, `Views.swift`, `apps/apple/Tests/`, `test/contracts/apps.json`.
- **Klart när:** sök, artistsida, spellistor och *Låtradio* finns i iPhone- och iPad-appen, anropen finns i
  kontraktstestet för iOS och XCTest provar det som går att prova utan vy.

### 3. Ladda ner spellistor i iPhone- och Android-appen

- **Vad:** servern har `GET /api/music/playlists/:pid/offline` och `GET /api/music/:lib/smart/:sid/offline` (gren
  `team/spellista-offline-2026-12-01`), och webben (spellistan och den smarta listan) och Expo-appen (egna spellistor)
  har knappen. iPhone- och Android-appens `MusicOfflineCore` laddar bara ner album (kontrollerat i koden), och
  Expo-appen laddar inte ner smarta listor (deras id är text; `DlEntry.id` är ett tal).
- **Varför:** inför en resa gör man en spellista; Plexamp och Spotify laddar ner spellistor. Det är det som saknas för
  att nedladdad musik ska räcka i bilen.
- **Filer:** `apps/apple/Shared/MusicOfflineCore.swift`, `OfflineAudio.swift`, Android-appens `MusicOfflineCore.kt`,
  `OfflineAudio.kt`, `test/contracts/apps.json`; för smarta listor i Expo `apps/expo/src/offlinecore.ts` (nyckel och id).
- **Klart när:** spellistans sida i iPhone- och Android-appen har *Ladda ner*, en låt som redan finns i ett nedladdat
  album kopieras i stället för att hämtas (som `sharedFile` i Expo-appen), och kontraktstestet provar anropet för båda.

## Idéer
**Från granskningen 2026-12-01 (backlogg; Chrome 153 mot testservern, sv, 1280×800, 390×844 och `?tv=1`)**
- Borttaget ur listan ovan som redan gjort: menyn i Fortsätt titta i Android-appen (`WatchMenuCore.kt`, 1.5.3) och
  apparnas kort *Nästa avsnitt* med avsnittets namn (`NextCardCore.kt`, `NextCore.swift`).
- Kontrollerat utan fel: ett dolt avsnitt försvinner ur seriesidan, sökningen och Fortsätt titta, som i stället visar
  nästa avsnitt (S01E03); automatisk uppspelning i TV-läge går S01E01 → S01E03 → S02E01; en dold film syns inte i
  hemmet, sökningen eller biblioteket; en dold låt försvinner ur albumet (*2 låtar*), och efter omladdning hoppar kön
  över den. Låttexten (egen .lrc) markerar rätt rad i 390×844, musikens och videons sovtimer har sina val, och
  videospelarens knappar ryms i 390 px. Inga konsolfel utöver Cast-skriptet över http och `trickplay` 404.
- iPhone-, iPad-, Apple TV- och Android-appens titelsida för en dold titel (filen saknas): servern skickar
  `missing: { since, until }` i `GET /api/items/:id` (`docs/api.md`), men apparna visar Spela och Ladda ner som förut
  och får felet först vid start (nu med rätt råd). Webben och Expo-appen visar raden (`goneBox`, `goneLine`); samma rad i
  `DetailView.swift` och `MainActivity.kt`, och fältet i `test/contracts/apps.json` när apparna läser det.
- Android-appen har inga låttexter (inget `lyrics` i `apps/automotive`); Expo-appen och iPhone-appen har dem. Musiken
  bläddras i bilens och aviseringens mediaspelare (`MusicService.kt`); kontrollera först om telefonen har en egen
  musikvy, annars är det Expo-appen eller Symfonium som gäller där.
**Från arbetspasset 2026-12-01 (sett men inte gjort)**
- Blanda i Expo-appen: tittar man på ett nedladdat avsnitt i Blanda utan nät tar *nästa* det som står näst bland de
  nedladdade i vanlig ordning (`off.nextLocalEpisode` i `screens/Player.tsx`), och det spelas sedan utan nyckel. Ska
  blandningen följa med utan nät (ordningen kan räknas i appen ur nyckeln, `server/shufflecore.js`)?
- Prova Blanda på riktiga enheter (Google TV med fjärrkontrollen, Apple TV, iPhone, Expo): knapparna, nästa avsnitt
  genom en hel säsong och att Fortsätt titta står kvar.
- Prova på riktiga enheter: sovtimer för video och *Tittar du fortfarande?* i alla appar (TV-fjärrkontroller, bilen),
  nedladdad musik (iPhone, Android i bilen, Expo), låttexter (Expo, iPhone). Står under *Bara Anton kan göra*.
- Låttexter: karaokeläget med ordtider finns bara i webben (servern skickar `words`, apparna läser dem inte).
- Musik: spellistor går inte att ladda ner (ingen `/offline` för spellistor på servern).
- iPhone-appen: en låt som misslyckas i nedladdningen tar bort hela albumet (`fileFailed`/`drop` i `OfflineAudio.swift`).
- ~~iPhone-appen: en låt som misslyckas i nedladdningen tar bort hela albumet (`fileFailed`/`drop` i `OfflineAudio.swift`).~~
  Klart (`team/album-delvis-2026-12-01`): i alla tre apparna försöks låten igen med nya länkar och saknas sedan, och
  albumet blir *delvis nedladdat* med *Försök igen*; en avslutad app behåller de klara låtarna (iPhone: `findLost`).
- Server: säkerhetskopian kl. 03 (`VACUUM INTO` i `activity.js` `backupNow`) körs synkront och stoppar händelseslingan
  medan den kopierar.
- En servermodul som importeras utan `CONFIG_DIR` utanför `node --test` uppgraderar `/config` tyst (skyddet i
  `server/db.js` gäller bara med `NODE_TEST_CONTEXT`).


- Uppkopplingens mätning i apparna har små skillnader (2026-11-28): Android/Expo väntar upp till 1,5 s på en pågående
  mätning vid start, iOS aldrig; Android räknar okänt läge som utanför hemmet, iOS som hemma; förvärmningens `bw` hålls
  30 s (Android/Expo, titel+position) mot 20 s (iOS, titel). Gör reglerna lika (`BwCore.kt`, `bwcore.ts`, `BwCore.swift`).

Kortare rader, inte rangordnade. Flytta upp en punkt när den blir aktuell.

**Från granskningen av servern i dygnet-runt-drift 2026-12-01 (testserver, ffmpeg 6.1, 4 kärnor, 2000 + 3 filmer)**
- En skanning som tar bort ~1000 titlar på en gång stoppar händelseslingan 294–323 ms (loggen, *pågående: analysis*).
- Efter SIGTERM ligger stoppade sessioner kvar som `*.gone-*` i omkodningsmappen (2 mappar, 12,5 MB) tills nästa
  start, eftersom `process.exit` kommer före den asynkrona raderingen. Efter SIGKILL av servern lever ffmpeg vidare
  med förälder 1; i Docker tar tini (`-g`) hand om den, men inte vid körning utan container.
- Bildskalningen (`server/imgsize.js`): 2300 förfrågningar efter miniatyrer (400 åt gången, sedan 1500) gav 182 nya
  varianter – resten fick originalet (väntan 300 ms och kön på 300). Alla svar 200, 400 bilder på 455–622 ms,
  `/api/health` max 238 ms, högst 2 ffmpeg samtidigt. Inget fel, men varianterna blir klara långsamt för en stor sida.
- Kontrollerat utan fel: omstart (SIGTERM och SIGKILL) mitt i en omkodning – spelarens nästa segment gav 200 med samma
  adress, framsteget (120 s) fanns kvar efter SIGKILL och omkodningsmappen tömdes vid start; SIGTERM mitt i en
  skanning av 2000 filer (klar på 42 ms) – skanningen fortsatte vid start, 2000 titlar utan dubbletter, alla med
  miniatyr; skanning av 2000 nya filer medan någon tittar – segment median 81 → 84 ms, max 465 → 470 ms, inga stopp,
  `/api/home` median 5 ms; hela biblioteket borta, tom monteringspunkt och omstart utan disk (inget borttaget, id och
  framsteg kvar, uppspelning svarar 404 *Mappen med filen går inte att nå just nu*); två profiler som omkodar samma
  film samtidigt (egna sessioner och framsteg, den enas stopp utan pid rör inte den andra); 200 starter och stopp
  (omkodning, remux, direkt) – RSS 124–180 MB utan att växa, 29–34 öppna filer, ingen ffmpeg kvar, inga fel;
  6000 framsteg från 20 samtidiga klienter på 2,4 s (alla 200, p99 28 ms, inget SQLITE_BUSY, WAL 4,1 MB och borta
  efter stopp); startcachen efter SIGKILL mitt i en kopiering (`1.p0.part` togs bort vid nästa start).

**Från kvalitetsgranskningen av 1.5.2 och 1.5.3 i webben 2026-11-30 (Chrome 153, testserver, sv/en, 1280×800 och 390×844, `?tv=1`)**
- Musiken i paus: *Föregående*, tidslinjens pilar, Home och End behåller pausen (tiden står still 2,5 s), men *Nästa*
  startar uppspelningen (knappen blir *Pausa*, 0:00 → 0:03). Beslut: ska Nästa också behålla pausen? `web/js/audio.js`.
- Kontrollerat utan fel: kortmenyn i Fortsätt lyssna (texter på svenska och engelska, Esc ger fokus tillbaka till ⋮,
  Ta bort flyttar fokus till nästa kort, Ångra ger tillbaka kort och serverläge); speltid och *kvar* på titelsida,
  kort och Fortsätt titta (*1 h 2 min kvar*); seriesidan räknar *2 säsonger · 5 avsnitt* utan specialavsnittet;
  *🔀 Blanda* nås med pilar i TV-läge, tar inte med specialavsnittet, *Tittar du fortfarande?* kommer efter två
  automatiska avsnitt även i Blanda, visar nästa avsnitt i den blandade ordningen, *Fortsätt titta* har fokus och
  fortsätter samma blandning till sista avsnittet, och Fortsätt titta rubbas inte; nedräkningskortet med 5 s
  (*S1 · E2 Episode 2*) i 390; *Spela på…* visar en flik som öppnas medan menyn är öppen efter 1,0–1,1 s och fokus
  stannar kvar vid omfrågningen. Inga konsolfel utöver Cast-skriptet över http och `trickplay` 404 (finns inte i
  testsamlingen). Inte provat: Nedladdat utan nät i webbläsaren (bara `gate` i Node), knappen *Nästa avsnitt ⏭* vid
  eftertexterna (testfilerna saknar eftertexter).

**Från kvalitetsgranskningen av uppspelningen 2026-11-30 (mätt i Chrome 153 mot testservern, belastning 0–3)**
- Uppspelningsvakten (`npm run vakt`, 6 filer, 149 s) gav bild i alla fall och är mycket snabbare än siffrorna i
  [testat.md](testat.md) (mätta under belastning 11–35): start från början 0,14–0,48 s (där 0,20–2,31 s), Fortsätt
  titta 0,23–0,38 s (1,09–2,69 s), spolning utanför bufferten 0,01–0,26 s (0,05–5,57 s), byte av kvalitet
  0,17–0,29 s (0,86–2,75 s), Original 0,09–0,24 s (0,35–2,01 s), ljudspår 0,21 s (1,00 s), undertext 0,05 s (0,02 s).
  Det svarar på idén om rena tidsmätningar från 2026-11-24 (borttagen där); testat.md kan få de nya siffrorna.
- Kontrollerat, inget fel: varje handling som kräver en ny ström startar exakt en ffmpeg (spolning utanför
  bufferten, kvalitet, Original, ljudspår; omkodning, remux och 10-bitars H.264), direktuppspelning spolar utan
  ffmpeg, och inga ffmpeg avslutades med fel i serverloggen. Byte till inbäddad undertext startar två (först från
  platsen, sedan resten från början, som avsett i `server/subreader.js`). Stängd spelare: ffmpeg borta efter 26–31 ms; fliken stängd mitt
  i en omkodning 103–140 ms (`page.close`, navigering bort), hela webbläsarkontexten stängd utan `pagehide` 6,2 s.
  Tio starter i rad: inga kvarlämnade ffmpeg, serverns minne 159 → 162 MB, öppna filer 28–34 (växer inte).
  Konsolen: bara Cast-skriptets kända fel över http (se 2026-11-24).
- Öppen GOP-remux från början (`oppen`, `oppen-tc` i vakten): i 3 av 4 körningar en `waiting` under de första 2 s
  efter bilden (52–53 bildrutor på 2 s i 24 bilder/s, alltså ett stopp som spelas ikapp), en gång 3 tappade
  bildrutor. Tid till bild ändå 0,23–0,48 s. Kontrollera först om det är första segmentets slut (`ra=`-rensningen i
  `server/tslead.js`) eller hls.js start.

**Från kvalitetsgranskningen 2026-11-30 (kontrollerat i Chrome mot testserver)**
- Kontrollerat, inget fel: ett svar `304` på `/api/image` behåller bildens `Cache-Control: private, max-age=86400`
  (vägens egna huvuden går före `no-store` i `send`, `server/util.js`). I Chrome gav en tvingad kontroll `304` och
  nästa hämtning kom åter ur diskcachen utan anrop till servern. `no-store` på `304` gäller bara svar som saknar egen
  `Cache-Control` (t.ex. JSON med `ETag: 'auto'`).
- Gått igenom utan fel (Chrome, 2026-11-30): albumkö, nästa/föregående (även tre klick i rad), spolning med tangenter,
  mus och under byte av låt, kön, upprepa, omladdning mitt i låt och mitt i bok (plats och hastighet kvar), ljudbok
  över filgränser och snabba hopp mellan filer, kapitel i m4b, bokens slut, byte bok ↔ musik med omladdning. Inga
  konsolfel utöver Cast-skriptet över http. Engelska: ett trettiotal sidor och musikfältets menyer utan svensk text
  utom skälen (rättade, se *Klart*) och administratörens logg.

**Från arbetspasset 2026-11-30 eftermiddag (sett men inte gjort)**
- `episodes` på serier räknar specialavsnitt, medan `seasons` nu inte gör det; `watchedEpisodes` och sedd/osedd räknas på
  samma avsnitt, så en ändring påverkar när en serie räknas som sedd – beslut behövs (`server/http/context.js`).
- Speltid: webben visar sluttid även före start (*Slutar 23:40 om du börjar nu*), apparna bara när titeln är påbörjad
  (`RuntimeCore.swift`/`RuntimeCore.kt` `info`). Fråga Anton om apparna ska göra som webben.
- `episodes` i titellistorna räknar specialavsnitten med (som `watchedEpisodes` och `watched`), men seriesidorna räknar
  bara vanliga avsnitt. Syns där en klient visar `episodes` som text: Expo-appens seriekort (*25 avsnitt*,
  `components/ui.tsx`) och seriesidan utan avsnittslista. Att ändra `episodes` ändrar också när en serie räknas som sedd
  (osedda specialavsnitt) – fråga Anton om specialavsnitten ska räknas där.

**Från arbetspasset 2026-11-30 (sett men inte gjort)**
- Titta tillsammans: Blanda och *Tittar du fortfarande?* gäller bara den som byter avsnitt – `goNext` skickar bara
  `itemId` till rummet (`web/js/player/video.js`). Beslut behövs om frågan ska gälla rummet.
- *Spelas nu* visar enhetsnamn på svenska (*Webbläsare*, *Android-app*) även för engelsk administratör
  (`deviceName` i `server/activity.js`).
- Subsonic: `getNowPlaying` är alltid tom fast kön och scrobble vet vad som spelas; låtradions index byggs om högst var
  20:e sekund (`server/sonic.js` `index()`), så nyss analyserade låtar saknas en stund.
- Startsidan: en barnprofil som bara får se en series specialavsnitt får inget förslag (`/api/home`, kontrollen av
  vanliga säsonger tar inte hänsyn till åldersgränsen), men seriesidan föreslår specialavsnittet.

**Från arbetspasset 2026-11-29 kväll (sett men inte gjort)**
- "Spela på…": servern kunde skicka en händelse när en enhet ansluter eller kopplar ner (`server/remote.js`), så att
  menyn slipper fråga var 1,5:e sekund och TV:n syns direkt. Efter ett fel som stänger anslutningen väntar webben 15 s
  innan den ansluter igen (`startRemote` i `web/js/player/remote.js`) – kortare första väntan gör listan tom kortare.
- Webbens Nedladdat visar inte hur mycket skärmtid som är kvar (`screenGate().left` finns, `views/downloads.js`), och
  `checkScreen` i `web/js/offline.js` har ingen tidsgräns när servern inte svarar.
- Ljudbokens feed-omslag (`/api/feeds/:token/cover/:file` i `server/routes/books.js`) strömmar utan felkontroll:
  försvinner filen avbryts svaret efter `200` i stället för 404.

**Från genomgången 2026-11-29 (backlogg, sett i koden men inte gjort)**
- "Spela på…": en utloggad enhet försvinner redan direkt när inloggningen tas bort med `endSessions` (SSE-anslutningen
  stängs av `dropLive`, `req.on('close')` i `server/remote.js`). Bara en inloggning som går ut av sig själv, eller
  rensas utan `endSessions` (taket och de utgångna i `createSession`, `server/auth.js`), väntar på städningen var 30:e
  sekund (`sweep`). Kontrollera först om det är det dagens agenter såg.

**Från arbetspasset 2026-11-25 (sett men inte gjort)**
- Skärmtid: hls.js hämtar segment i upp till 60 s framåt även när filmen är pausad, och varje segment är ett
  livstecken – kort efter start eller spolning, och med en långsam omkodning, kan några sekunder av pausen räknas
  (inte uppmätt med omkodning; remux hemma fyllde bufferten på 6 s och räknade 0 s).
- Sovtimern i videospelaren tonar ner med `video.volume`; med Nattläge/Tydligare dialog (Web Audio, `player/comfort.js`)
  är nedtoningen inte provad (apparnas sovtimer för video är punkt 3 i *Näst på tur*).
- Engelska i servern, det som är kvar: fel med variabler som saknar nyckel i `web/i18n/en.js` (t.ex. bibliotekets
  mappfel i `server/routes/library.js`, Sonarr/Radarr i `server/routes/health.js`), administratörens tekniska fel
  (ffmpeg, nätet, IPTV) och diskens namn i disklarmet (`server/diskmon.js`, *Konfiguration*). Fältet `weekday` i
  skärmtidens status är kvar på svenska (ingen klient läser det).
- Katalogen har en nyckel per svensk text: *Samlingar* betyder både filmsamlingar (startsidans hylla) och
  samlingsalbum (musiken) men översätts alltid *Compilations* – hyllan heter fel på engelska i webben och i
  `/api/me/home-layout`. Kräver en egen nyckel för hyllan (`web/js/views/home.js`, `server/homeshelves.js`).
- Notislarmens språk följer huvudadministratören; en inställning för larmens språk saknas (`server/notify.js` `adminLang`).
- Öppen GOP: skicka `mse=1` bara när webbläsaren avkodar i mjukvara (`mediaCapabilities.decodingInfo().powerEfficient`
  i `web/js/player/video.js`), så att Chrome med grafikkortsavkodning slipper omkodningen.
- Öppen GOP och spolning med Apples spelare: AVPlayer kan hinna landa på nyckelbilden före målet innan appen märker
  hoppet (macOS-jobbet: 20 s → 16,0 s efter 0,2 s med standardtoleransen). Appen startar då om vid 16 s i stället för
  20 s. Inte mätt med reglaget i `AVPlayerViewController` eller Apple TV:s fjärrkontroll (`apps/apple/Shared/Player.swift`
  `observeSeek`) – prova på enhet.
- Öppen GOP i ExoPlayer (Expo-appen och Android-appen, båda `exo=1`): Fortsätt titta och spolning remuxas mitt i en
  fil med öppen GOP. Media3 börjar avkoda på nyckelbilden (random access indicator i TS) – prova på en riktig telefon
  och Google TV. Android-appen spelar oftast sådana MKV-filer direkt; remux bara vid ljud den inte kan, nattläge m.m.
- Testsamlingens Android-profil saknar `atrack=1`, som appen skickar (ljudspår väljs i spelaren vid direktuppspelning).
  Läggs den till blir `android audio=4` i hela matrisen direktuppspelning i stället för remux – kontrollera
  kontrollerna för direktuppspelning med `CONFORMANCE=full` först (`test/conformance.test.js`).
- Öppen GOP för Apples spelare utan omkodning: H.264 i fMP4 i stället för TS, där nyckelbilden kan märkas som
  synkpunkt. Okänt om AVPlayer då börjar visa bild direkt – prova i macOS-jobbet innan något byggs (`server/stream.js`
  remux har bara fMP4 för HEVC).
- Öppen GOP: åtta prov per fil missar ungefär var tionde fil med många felande nyckelbilder; ett ffmpeg-anrop med
  flera `-ss` skulle halvera provets kostnad (`server/opengop.js`). Chromecast (också MSE) är inte provad med öppen GOP.
- Musik: spolning i elementet efter att nästa buffert startat tappas tyst (`web/js/audio.js`).
- Musikfältets knappar är 34 px på telefon, under 44 px som rekommenderas för fingrar (`.mic` i `web/style.css`).
- Expo-appen: jämn ljudnivå (ReplayGain, fälten `gain`/`albumGain` finns i spåren), övertoning, sovtimer,
  bokmärken, favoriter och spellistor går inte att ändra i appen än (`apps/expo/src/music.ts`, `screens/Music.tsx`).
- Expo-appen saknas i `test/contracts/apps.json`: testet känner bara `ios` och `android` (`APPS`, typnamnens slut,
  `TOK` per app i `test/api-contract.test.js`), så en tredje app kräver ändringar i testet.
- Takten på `/direct` för profiler med skärmtid är inte provad med riktiga appar (AVPlayer, ExoPlayer, Chromecast,
  AirPlay) och inte genom startcachen (`server/pace.js`).

**Från arbetspasset 2026-11-27 (sett men inte gjort)**
- Fortsätt titta mitt i en fil med lång GOP: omkodningen börjar på en jämn sekund och ffmpeg avkodar från nyckelbilden
  före (upp till en hel GOP, ~0,1 s per sekund HEVC 1080p). Att lägga B på nyckelbilden före `hs` när nyckelbilderna är
  kända sparar det – kontrollera först med en riktig film (testfilerna har 2 s GOP).
- Expo-appen frågar `/hls/ready` var 4:e sekund medan strömmen spelar och använder svaret i 8 s. En fråga som skickas
  strax före en spolning kan i sällsynta fall komma fram till servern efter spelarens begäran av målets segment (olika
  anslutningar) och då säga "kodas" – då väntar appen på 6 s-segmentet i stället för att starta om
  (`apps/expo/src/seekcore.ts` `readyFor`). Inte mätt på riktig telefon.
- Expo-appens webbläge spolar utan omstart: Chromes HLS-spelare hämtar segment 0 och 1 i varje ny ström innan den går
  till målet (bryr sig inte om `EXT-X-START` eller `#t=`), och servern startar då om ffmpeg vid 0. Med hls.js i
  webbläget gick det att göra som webbspelaren (`apps/expo/src/screens/Player.tsx`).

**Från genomgången 2026-11-27 (backlogg, sett i koden men inte gjort)**
- Expo-appen hämtar hela serien (`/api/items/<serie>` med alla avsnitt) för att hitta nästa avsnitt, vid varje start
  (och för nedladdade avsnitt när nästa inte är nedladdat; `apps/expo/src/screens/Player.tsx`). Svaret från
  `/api/items/:id` har redan `nextId` (`server/routes/library.js`) – ett anrop mindre och mindre data på mobilnät.

**Från arbetspasset 2026-11-24 (sett men inte gjort)**
- Serverns etiketter för spår och avsnitt utan titel (*Avsnitt N*) är svenska även på engelska.
- Cast-skriptet ger fyra konsolfel per sidladdning över vanlig http (CSP tillåter bara https).

**Uppspelning och stabilitet**
- Anpassningsbar kvalitet i Safari, AVPlayer, ExoPlayer och Chromecast är inte provad på riktigt – ta med i
  uppspelningsvakten där det går.
- Kvarlämnade mappar `*.gone-*` i omkodningsmappen efter avstängning (töms vid nästa start) – städa innan processen
  avslutas.

**Säkerhet och integritet**
- Skärmtiden kan fortfarande kringgås av den som hämtar hela originalfilen snabbt och tittar ur egen kopia. Överväg
  att begränsa hastigheten på `/direct` för profiler med skärmtid.
- Reläets admin: spärren mot felaktiga token hindrar inte nya försök (rätt token släpps igenom även när spärren
  slagit till). Token är minst 16 tecken, så risken är liten.
- Enkel inloggning (OIDC) saknar knapp i apparna.

**Det som saknas jämfört med andra**
- Egna appar för Samsung- och LG-TV, Roku och Fire TV (Plex, Jellyfin och Emby har dem). I dag: webbläsaren och DLNA.
- Automatiska undertexter med tal till text. Går inte utan en modell – strider mot "inga beroenden".
- Röststyrning (Alexa, Google Assistant). Webhooks och API-nycklar finns för Home Assistant.
- Ansiktsigenkänning i foton (Plex har det). Låg nytta här.
- Skicka e-bok till läsplatta med e-post (Audiobookshelf har det). Inget sådant hittat i `server/` eller `web/js/`
  (sökt på kindle, send-to och e-post för e-böcker).
- Expo-appen: live-TV och TV-guide.
- Expo-appen: `NSLocalNetworkUsageDescription` i `app.json` är bara på svenska; iOS visar den när appen ber om hemnätet.
  Ett eget bygge kan få en engelsk variant med `locales` i `app.json` (gäller inte Expo Go).
- Expo-appen: Nedladdat sparar serie/säsong (`sub`) och felmeddelanden som text när posten skapas (`offlinecore.ts`
  `videoEntry`, `offline.ts` `friendly`) – byts språket står de kvar på det gamla. Spara delarna och skriv texten vid
  visning.

## Klart

Nyast först, grupperat efter utgåva. Detaljerna står i [CHANGELOG.md](../CHANGELOG.md).

### Ej utgiven
- 2026-12-01: Blanda rubbar inte det man sett eller påbörjat i vanlig ordning (förut två punkter under *Idéer*), gren
  `team/blanda-framsteg-2026-12-01`: en vanlig rad i `progress` blir aldrig blandad och Blanda flyttar inte dess
  position, och apparnas kö utan nät bär `shuffle: true`. `test/serieshuffle.test.js` (föll före), Expo-, iOS- och
  Android-kärnorna med test.
- 2026-12-01: Blanda en serie i apparna (förut punkt 1 i *Näst på tur*), gren `team/blanda-appar-2026-12-01`: *Blanda*
  och *Blanda säsongen* på seriesidan i Expo-, iPhone/iPad/Apple TV- och Android-appen, nästa avsnitt med
  `?shuffle=<nyckel>` och framsteget med `shuffle: true`. Rena kärnor `shufflecore.ts`, `ShuffleCore.swift` (XCTest)
  och `ShuffleCore.kt` (JVM), anropen i `test/contracts/apps.json`. Inte provat på en riktig enhet.
- 2026-12-01: Musiken i iPhone-, iPad- och Apple TV-appen: sök, artister, spellistor och låtradio (förut punkt 2), gren
  `team/ios-musik-vyer-2026-12-01`. Sökfält i musikfliken (artister, album, låtar), *Artister* och artistsidan
  (populära låtar, album, *Låtradio*), *Spellistor* (öppna, spela, blanda, ny, ta bort låt med svep eller menyn, ta bort
  listan) och låtens meny (*Starta låtradio*, *Lägg till i spellista*). Låtradion fylls på som webbens (20 låtar när tre
  återstår, history 30, exclude 1000, inga dubbletter), även en radio från webben. Kärnan `MusicBrowseCore.swift` med
  XCTest (`MusicBrowseCoreTests`), `test/apple-music-browse.test.js`, tio iOS-anrop i kontraktet (`test/api-contract.test.js`
  grönt). **Inte provat:** kompilering och XCTest (ingen Xcode här – kör `apple.yml`), riktig iPhone/iPad/Apple TV.
  Kvar: byta namn på en spellista och flytta låtar i den (webben kan), Apple TV:s sökfält och snabbmenyer är inte
  provade med fjärrkontrollen.
- 2026-12-01: Ladda ner spellistor i servern, webben och Expo-appen (punkt 3 i *Näst på tur*, resten – iPhone och
  Android – står kvar där), gren `team/spellista-offline-2026-12-01`. `GET /api/music/playlists/:pid/offline` och
  `GET /api/music/:lib/smart/:sid/offline` (`ids=` för fortsättning) med albumets regler; *Spara offline* på spellistan
  och den smarta listan i webben (nyckel `l<id>`/`s<lib>-<id>`, spelas i Nedladdats spelare), *Ladda ner spellistan* i
  Expo-appen (nyckel `l<id>`). En låt som redan finns i en annan nedladdning kopieras på enheten i stället för att hämtas
  (sparas alltså två gånger på disken men laddas ner en gång). `test/music-playlist-offline.test.js`,
  `test/offline-web.test.js`, `test/expo-playlist-offline.test.js`.
- 2026-12-01: Windows-appens sovtimer i den inbyggda spelaren (mpv) gör som webben och de andra apparna (förut en rad
  under *Idéer*), gren `team/windows-sovtimer-2026-12-01`: nedräkning sista minuten, nedtoning av ljud och bild sista
  10 s, paus 0,3 s före slutet, följer med till nästa avsnitt, och nästa avsnitt startar inte när timern gått ut.
  Regeln i `Logik/SleepCore.cs`, xUnit-testet `SleepCoreTest` kör alla fall i `test/fixtures/sleep.json`
  (`test/windows-sleep.test.js`). Inte provat på en riktig Windows-dator (står under *Bara Anton kan göra*).
- 2026-12-01: Säkerhetskopian kl. 03 och en stor WAL-fil stoppar inte längre händelseslingan (förut en rad under
  *Idéer*), gren `team/server-backup-2026-12-01`. `backupNow` körs i en egen tråd med en egen anslutning
  (`inWorker`/`db-worker.js`); `checkWal` stänger av de automatiska kontrollpunkterna över 8 MB och låter tråden föra
  över (och korta) WAL-filen. Kopia 412 MB: 0,76 s stillastående → 2 ms; WAL 413 MB: 0,92 s → 0–1 ms; i testet
  200 MB 447 ms → 6–12 ms och WAL 206 MB 344–564 ms → 6–48 ms, kopian klarar `integrity_check`
  (`test/db-backup.test.js`).
- 2026-12-01: En servermodul som importeras utan `CONFIG_DIR` utanför `node --test` rör inte längre `/config` (förut
  en rad under *Idéer*), samma gren: bara `server/index.js` får `/config` utan att den anges (`server/configdir.js`),
  annars stoppar `db.js`/`logs.js` innan något skrivs (`test/hygiene.test.js`).

- 2026-12-01: En dold titel (filen saknas) ser inte längre spelbar ut (förut punkt 1 i *Näst på tur*), gren
  `team/dold-titel-2026-12-01`. `GET /api/items/:id` har `missing: { since, until }`; webbens och Expo-appens titelsida
  visar *Filen hittades inte vid senaste skanningen … – anslut disken eller flytta tillbaka filen. Titeln och det du sett
  finns kvar i X dagar till.* i stället för Spela, Spela på…, Spara offline och Ladda ner; uppspelning, nedladdning och
  offline ger samma råd (`goneText` i `server/stream.js`), och en fil som försvunnit efter skanningen får *flytta tillbaka
  den, eller kör en ny skanning om den har flyttats eller bytt namn* (`test/scan-missing.test.js`, Chrome 1280×800 och
  390×844). Två rader från *Idéer*: Smart nedladdning räknar inte dolda avsnitt (`syncPlan` i `follows.js`). Den ensamma
  ljudboken vars mapp saknas döljs fortfarande inte, med flit: skyddet *inga ljudböcker hittades* (`deletionBlocked` i
  `audiobooks.js`, samma som för filmer i `util.js`) gäller en tom eller omonterad biblioteksmapp, och att dölja allt där
  skulle efter `missing_keep_days` ta bort hela biblioteket med position och bokmärken. Ett bättre besked i spelaren
  hjälper inte heller: webbens ljudspelare visar inte serverns feltext för en ljudfil.
- 2026-12-01: En låst databas fryser inte längre servern (förut punkt 4 i *Näst på tur*), gren
  `team/server-las-2026-12-01`. Kort `busy_timeout` (100 ms) när servern svarar, och framsteg, lyssningar, skärmtid och
  statistik köas (`later` i `server/db.js`) och skrivs när låset släpper. Ett annat program höll skrivlåset i 4 s:
  `/api/health` från en annan process max 3023 → 62 ms, framsteg 503 efter 3038 ms → 200 på 3–68 ms och sparat
  efteråt, händelseslingan max 3024 → 43 ms; en vanlig skrivning ger 503 efter 106 ms i stället för att vänta
  (`test/db-locked.test.js`).
- 2026-12-01: Omkodningen pausas efter en spelare som försvann direkt efter starten (förut en rad under *Idéer*), samma
  gren: försprånget prövas varje sekund (`noteProgress` i `server/stream.js`). Två segment, sedan inget: förut inte
  pausad efter 15 s (45 segment före, 30,6 MB och växande), nu pausad vid 17 segment före (10,9 MB), stoppad av
  städningen som vanligt; jämn uppspelning pausas och fortsätter som förut (`test/stream-idle.test.js`).

- 2026-12-01: Sedd och framsteg försvinner inte när en del av biblioteket är borta en stund (förut punkt 4 i *Näst på
  tur*), gren `team/sedd-kvar-2026-12-01`. Saknade filmer/avsnitt får `items.missing_since`, döljs och får tillbaka samma
  id när filen finns igen (även flyttad), tas bort efter 30 dagar eller med *Ta bort dem nu* i Hälsokontrollen
  (`test/scan-missing.test.js`).
- 2026-12-01: Samma sak för musik, ljudböcker och e-böcker (förut en rad under *Idéer*), gren
  `team/sedd-kvar-ljud-2026-12-01`: `missing_since` i `tracks`, `albums`, `books` och `ebooks`; spellistor, favoriter,
  lyssningar, betyg, bokposition, bokmärken och läsposition finns kvar och kommer tillbaka med samma id, även i
  musikappar (Subsonic) och OPDS (`test/scan-missing-audio.test.js`).
- 2026-11-30: *Ångra* med fjärrkontrollen (förut punkt 3 i *Näst på tur*), gren `team/angra-tv-2026-11-30`. I TV-läge
  får kortmenyns *Ångra* fokus när meddelandet visas (`toast(…, { focus: true })` i `web/js/core.js`, `undoToast` i
  `web/js/ui/cardmenu.js`); en pil, Bakåt eller tiden (10 s) lämnar det och fokus går till kortet bredvid. `toast`
  flyttar fokus tillbaka innan meddelandet görs `inert`, och `removeCard`s återställning sätter fokus på kortet som kom
  tillbaka. Chrome-test med `?tv=1`, pilar, Menu och Enter för Fortsätt titta och Fortsätt lyssna i
  `test/web-listen-menu.test.js` (föll före rättningen: nio pilar nådde inte Ångra).
- 2026-11-30: *Markera som färdig/ej påbörjad* på boken som spelas står kvar (förut punkt 2 i *Näst på tur*), gren
  `team/markera-spelas-2026-11-30`. Webben, Expo- och Android-appen stänger spelaren utan att spara när det som spelas
  markeras (som iPhone-appen); boksidans och poddsidans knappar också. Servern ignorerade redan offline-sparningar med
  äldre `at` (nu provat); en sparning utan `at` går inte att skilja från att lyssna vidare. Chrome med riktig mp3:
  utläst och ej påbörjad står kvar 20 s senare (före rättningen: inte utläst, position 165). Kvar: Chromecast (se Idéer).
- 2026-11-30: Skärmtid utan nät följer veckodagens regel en ny dag (förut punkt 4 i *Näst på tur*), gren
  `team/skarmtid-veckodag-2026-11-30`. Servern skickar `week` i statusen; webbens `gate`, Expos `screenGate`, Androids
  och iPhones `ScreenClock.gate` tar dagens regel. Före: fredagsstatus (30 min, 19–20) gav lördag 10:00
  `reason: 'window'`; nu 120 min. Test i webben, Expo, Android (JVM, kört lokalt) och iOS (XCTest, körs i `apple.yml`).
- 2026-11-30: Expo-appen: nästa och föregående låt på låsskärmen och i hörlurarna (förut punkt 3 i *Näst på tur*), gren
  `team/expo-las-2026-11-30`. Kontrollerat i `expo-audio` 58.0.12: en `AudioPlayer` säger alltid att nästa/föregående
  saknas (`supportsNextTrack` false i `ios/MediaController.swift` rad 25–31 och `android/.../LockScreenPlayable.kt` rad
  18–21), bara `AudioPlaylist` har dem (`ios/AudioPlaylist.swift` rad 69–75, `android/.../AudioPlaylist.kt` rad 48–49);
  iPhone stänger av spola när nästa/föregående visas (`MediaController.swift` rad 404–412). Musiken spelas nu i en
  `AudioPlaylist` med låten före, låten och låten efter (`apps/expo/src/lockcore.ts`, `music.ts` `loadTrack`/`trackAt`/
  `fillAhead`); förladdningen med två spelare (`preloadNext`) är borta. Android skickar aldrig `didJustFinish` för en
  lista (`AudioPlaylist.kt` rad 235) – slutet räknas ur läget (`listEnded`). iPhones lista rapporterar inga fel, så en
  vakt (`watchStep`/`stallAction`, `music.ts` `watchTick`) hoppar över en låt som inte kommer igång på 10 s (30 s med
  buffring), högst två i rad, och visar nätfel utan kontakt med servern (`/api/screentime`). Appen vet inte om
  telefonen är på mobildata, så gränsen är densamma där. `test/expo-lockscreen.test.js`: 19 tester; 9 föll före
  listan, 3 utan vakten. **Inte provat på riktig telefon** (se *Bara Anton kan göra*).
- 2026-11-30: Expo-appen laddar ner poddavsnitt (förut punkt 7 i *Näst på tur*), gren `team/expo-podd-2026-11-30`.
  `Kind` har `'podcast'` (nyckel `p<id>`, en fil `p<id>.0.audio`) med play-adressen som Android- och iPhone-appen, knapp
  på avsnittets rad, egen rad i Nedladdat, uppspelning från telefonen i `playEpisode` och position/skärmtid utan nät som
  för böckerna (`spokenStartAt`, `accessPath`, under 45 s kvar = lyssnat). Kärnan och `offline.ts`/`music.ts` provade i
  `test/expo-offline.test.js` och `test/expo-spoken.test.js`; inte provat på en riktig telefon.
- 2026-11-30: Musiken i iPhone- och iPad-appen spelar en låt i taget (förut punkt 2 i *Näst på tur*), gren
  `team/ios-musik-2026-11-30`. `MusicPlayer` i `apps/apple/Shared/Music.swift` använder en `AVQueuePlayer` där nästa
  låt läggs in 30 s före slutet (direkt med okänd längd), en låt som inte går att spela visar ett fel i minispelaren och
  nästa provas (högst tre i rad), och kön sparas och hämtas med `/api/me/queue` som i Expo-appen. Reglerna i
  `MusicQueueCore.swift` med XCTest (nytt mål `CoreTests`, jobbet *Rena kärnor* i `apple.yml`),
  `test/apple-music.test.js` (8 tester, alla föll före) och kontraktstestet (`PUT`/`GET`/`DELETE /api/me/queue` för
  iOS). Inte kompilerat här (ingen Mac); glappet mellan låtarna är inte uppmätt på riktig iPhone (står under
  *Bara Anton kan göra*).
- 2026-11-30: Musikappar (Subsonic): okända anrop, låtradio och delad kö (förut punkt 3 i *Näst på tur*), gren
  `team/subsonic-2026-11-30`. Okända metoder svarade HTTP 404 (HEAD dessutom med serverns JSON-fel); nu HTTP 200 med
  Subsonic-fel 0 i XML eller JSON (även `f` i formulärkroppen och HEAD), efter inloggningen. Nya metoder:
  `getSimilarSongs`/`getSimilarSongs2` (`sonic.radio`, startlåten utesluten), `getPlayQueue`/`savePlayQueue` och
  OpenSubsonic `getPlayQueueByIndex`/`savePlayQueueByIndex` (tillägget `indexBasedQueue`) mot samma kö som webben
  (`musicqueue.saveFromApp`, `music_queue.client` för `changedBy`), och `getBookmarks`/`createBookmark`/`deleteBookmark`
  (tabellen `subsonic_bookmarks`). `test/subsonic.test.js`: 3 nya tester och det om okända metoder utökat – alla föll före.
- 2026-11-30: Blanda en serie (förut punkt 6 i *Näst på tur*), gren `team/blanda-serie-2026-11-30`. *🔀 Blanda* på
  seriesidan och *🔀 Blanda säsongen*; ordningen räknas ur en blandnyckel (`server/serieshuffle.js`,
  `GET /api/items/:id/shuffle`, `?shuffle=` på `/api/items/:id`), så nästa avsnitt följer den utan upprepning, även på
  Chromecast. Bibliotekets och samlingarnas Blanda använder samma sak för serier. Framsteg med `shuffle: true`
  (`progress.shuffled`) rubbar inte Fortsätt titta. Apparna läser inte nyckeln än. `test/serieshuffle.test.js`,
  `test/web-shuffle-show.test.js`.
- 2026-11-30: Uppspelningens skäl på profilens språk (förut punkt 9 i *Näst på tur*), gren
  `team/skal-engelska-2026-11-30`. Skälen samlade i `server/reasons.js`, översätts i `server/i18n.js` `reasonsIn` för
  `/api/items/:id/playback` och `/api/activity`; loggen och webhooks behåller svenskan. `test/server-i18n.test.js`.
- 2026-11-29: Luckor efter öppen GOP och Apples spelare, gren `team/uppspelning-rest-2026-11-29`. (1) Safari kodade om
  vid spolning till filmens första GOP i en `tc`-remux; nu `tcRestart` (`web/js/player/hlsconfig.js`) med samma regel
  som `SeekCore.gopRestart` (jämförs med Expo-appens i testet). (2) Testsamlingens `apple-app`/`apple-tv` saknade
  `avp=1`; nytt test jämför profilernas spelarflaggor med `AppModel.capabilities` och Android-appens `Api.capabilities`.
  (3) Android-appen skickar `exo=1`; utan `nhls` gav servern redan remux, så beslutet är detsamma (provat med
  `start`, `force=hls` och `prev`). (4) Det ostadiga bildtestet: ingen förväxling mellan storlekar – originalet
  skickas när skalningen tar mer än 300 ms (`WAIT_MS`), men med dygnslång cache. Återskapat med sex upptagna
  processer (500×750 i stället för 240×360); nu `Cache-Control: no-store` för det svaret och testet frågar igen.
- 2026-11-29: Tre DVR-fel (förut punkt 2–4 i *Näst på tur*), gren `team/dvr-smafel-2026-11-29`. (1) Sen start räknas
  som saknad: `lateOf`/`gapOf(parts, until, from)` i `server/dvr.js` räknar början när första delen startade ≥ 10 s
  efter programmets `start` (inte marginalen före; 10 s för att kontrollen går var 5:e sekund), sparas i
  `recordings.gap_start` (ny kolumn), listan säger *Började X min för sent – resten är inspelad* och notisen
  *Inspelningen började X min för sent … men början saknas*. Uppmätt: programmet började 70 s före bokningen → `gap` och
  `gap_start` 70 s; avbrottet och omstarten i samma testfil ger fortfarande *Avbruten*. (2) `GET /api/dvr` översätter
  `error` och `planText` för engelska profiler (`listIn`/`errorIn`; "… Kunde inte göra MP4: <ffmpeg>" i två delar,
  ffmpegs text lämnas); 14 nya nycklar i `web/i18n/en.js` (11 fel, 3 notiser). Texten sparas fortfarande på svenska, så gamla rader
  översätts också. (3) Kontrollerat: skannern hoppar över dolda filer (`util.js`), så `.hel.ts` blev aldrig en titel,
  och en omstart mitt i ihopläggningen gör om den med `-y`. Resten blev kvar när inspelningen togs bort innan den
  gjorts om (eller när en del försvunnit så att ingen ny ihopläggning görs): nu tas `.hel.ts`/`.delar.txt` bort vid start
  och i `removeRecording`, och `joinParts` slutar om inspelningen tagits bort under tiden. Tester:
  `test/dvr-avbrott.test.js` (3 nya), `test/dvr-sprak.test.js`, `test/dvr-rester.test.js` – alla 6 nya föll före.
- 2026-11-29: Nedladdning räknar skärmtid (förut punkt 1 i *Näst på tur*), gren `team/nedladdning-skarmtid-2026-11-29`.
  `/api/stream/:id/download` ger 403 för profiler med skärmtid (`routes/playback.js`) och `/api/status` har
  `user.canDownloadFile`, så webben döljer *Ladda ner*. Spara offline (`offline-file`) är oförändrat. Kontrollerat i
  koden att iOS-, Android- och Expo-appen lämnar in tiden (`POST /api/screentime/offline`); webbens *Nedladdat* gjorde
  det inte och gör det nu (`web/js/offlinescreen.js`, uppmätt: 6 s spelat offline gav 6 s på servern). Alternativet
  att skicka `/download` i takt som `/direct` valdes bort: en nedladdning i 4× takt kostar bara en fjärdedel av
  filmens längd och ger sedan obegränsat tittande. `test/screentime-nedladdning.test.js`.

- 2026-11-29: Startkodens storlek (punkt 10 i *Näst på tur* på grenen `team/backlogg5-2026-11-29`), gren
  `team/webb-profilbyte-2026-11-29`. Biblioteket, hemvideorna, *Min lista* och samlingarna (`views.lib`,
  `views.watchlist`, `views.collection`) flyttade från `views/home.js` till `views/lib.js` (@lazy, i `LAZY` i
  `router.js`), och listan med kortkommandon från `router.js` till `ui/shortcuts.js`. `ui/buttons.js` behövs då inte
  heller vid start. Startens JavaScript 159 992 → 141 080 byte (11 moduler i stället för 12), gränsen kvar på 160 000.
  Playwright, startsidan i Chrome, median av 7 (före/efter, samma maskin under last): 274/289 ms och med CPU×4
  609/602 ms – inom bruset; djuplänk till ett bibliotek 404/334 ms (CPU×4: 766/837 ms), en modul mer men inget som
  syns i bruset. Provat i Chrome: `?`, *Kortkommandon* i menyn, `/`, användarmenyn, biblioteket med och utan filter i
  adressen, *Min lista*. Samlingssidan (`#/collection/<id>`) är inte provad (testdata saknar TMDB-samlingar).
- 2026-11-29: Profilbyte i samma flik (punkt 5 i *Näst på tur* på grenen `team/backlogg5-2026-11-29`), gren
  `team/webb-profilbyte-2026-11-29`. Felet fanns, men bara när profilväljaren ritas medan något spelar: vanliga vägen
  (`#/profiles`) stänger spelarna i `route()` innan väljaren visas, och då går den sista sparningen med den gamla
  profilen. `login.js` stoppade spelarna först efter bytet, och filmens sista sparning gick med `sendBeacon` som inte
  går att vänta på. Nu väntar `stopPlayersSaved()` i `lazy.js` in filmens (vanligt anrop i stället för beacon,
  `closeAllPlayers({ wait })`), ljudbokens/poddens och köns sista sparning (högst 3 s) före bytet. Fyra Chrome-test
  (film och ljudbok, via `#/profiles` och med väljaren ritad medan spelaren går): på `main` föll de två senare
  (positionen saknades på den gamla profilen), nu gröna 3 av 3 körningar, inget 409. Inte gjort: att ett avbrutet byte
  lämnar spelaren pausad – profilväljaren stänger spelaren redan när den öppnas, det är en designfråga.
- 2026-11-29: Pekskärm, tangentbord och telefon i fälten längst ner (punkt 6, 7 och 8 i *Näst på tur* på grenen
  `team/backlogg5-2026-11-29`), gren `team/webb-tillganglig-2026-11-29`. (8) Musikens tidslinje `#mtrack`
  (`web/js/audio.js` `bindTrack`) är ett reglage: `role="slider"`, `tabindex`, `aria-valuenow`/`aria-valuetext`
  (*0:02 av 0:20*), ←/→ 5 s (tal: ljudbokens hopp), Home/End, Page Up/Down, dragning med `pointer`-händelser och
  `touch-action: none`, och fingret träffar 12 px ovanför och under linjen; i början går ← vidare till navigeringen
  (`router.js`). (7) Filmens `#cvol` på pekskärm: ett tryck på `#cmute` (pekaren `touch`/`pen`) öppnar
  reglaget (`.vol.open`), ett till eller ett tryck utanför stänger; `@media (hover:none)` stänger av den halva
  hovringen Chrome ger efter ett tryck; där `volume` inte går att ändra (iOS, provas med ett ljudelement) döljs
  reglaget och knappen växlar ljudet. (6) Musikfältet under 760 px är en rad (titel, spela/pausa, `#mexp`, ✕; 130 px →
  ≤ 70 px) när `hasmini` eller `hasrbar` är satt, `#mexp` fäller ut; `#player.mini`, `#castbar`, `#fbbox` och `#toast`
  flyttas med `--vv-shift` som flikraden, musikfältet och fjärrkontrollen. `test/web-bars-touch.test.js` (7 fall,
  Chrome 390×844 och 1280×800): alla sju föll före ändringen (datorns fall bara för att tidslinjen saknade roll).
  iPhone/iPad (Safari, riktiga tangentbordet och fast volym) är inte provade – iOS härmas i testet.

- 2026-11-29: Fälten längst ner i webben staplas utan att täcka varandra (förut punkt 4 i *Näst på tur*), gren
  `team/webb-falt-2026-11-29`. Musikfältet och filmens lilla fönster låg på samma plats (`bottom: 58px`, båda
  `z-index: 40`), fjärrkontrollen lades 132 px upp som om musikfältet vore 74 px (det är 130 px på en telefon),
  Chromecast-fältet låg på musikfältet, musikfältet gick 5 px in i flikraden (63 px, CSS räknade med 58) och meddelandet
  låg över fjärrkontrollens knappar. Nu staplar `web/js/ui/bars.js` (`stackBars`) flikraden, musikfältet, det lilla
  fönstret, Chromecast-fältet och fjärrkontrollen efter uppmätt höjd, lägger Feedback-knappen och meddelandet ovanför och
  sätter `--bars`, som ger `main` luft längst ner och lägger låttexterna ovanför fälten; de fasta avstånden i
  `style.css` är borta. `test/web-fbbox.test.js`: alla 16 kombinationer (musik, film, fjärrkontroll, Chromecast) i
  Chrome 390×844 och 1280×800 – varje synlig knapps mitt träffar knappen (`elementFromPoint`), inga fält överlappar och
  sidans sista rad hamnar ovanför fälten. Före: 14 av 16 kombinationer fel på datorn och på telefonen gick musikfältets ✕
  inte att klicka (fjärrkontrollen låg över). Chromecast-fältet läggs in av testet (ingen mottagare i testmiljön).
- 2026-11-29: Tre småfel ur *Idéer*, gren `team/smafel2-2026-11-29`. (1) *Den här dagen* visar bilder från 29 februari
  den 28 februari de år som inte är skottår (`memoryDays` i `server/photos.js`; sista dagen i februari, så de stannar i
  samma månad); på skottår på sin egen dag. (2) ntfy på egen server under en undersökväg (`https://värd/ntfy/ämne`)
  skickar nu till `https://värd/ntfy/` med ämnet `ämne` (förut till `https://värd` med ämnet `ntfy/ämne`). (3)
  Feedback-knappen låg bakom musikfältet på telefon (fältet är 130 px, knappen 154 px upp inklusive flikraden); nu
  mäter `place()` i `web/js/feedback.js` fälten längst ner och lägger knappen 14 px ovanför det översta.
  `test/photos.test.js`, `test/integrations.test.js`, `test/web-fbbox.test.js` (Chrome 390×844 och 1280×800); alla
  nya fall föll före ändringen utom datorns, som är ett skydd.
- 2026-11-29: Medietoken och stopp per enhet, gren `team/token-enhet-2026-11-29` (punkt 2 och 3 i backloggen).
  (1) Felet fanns: 300 låttoken (`/api/music/tracks/:tid/play`) från en annan inloggning efter filmens start gjorde
  filmens token ogiltig (401). Nu har ljudets medietoken (musik, ljudböcker, poddar) ett eget tak på 300 per användare
  (`auth.js` `AUDIO_SQL`); taket mot slingor finns kvar (högst 600 per användare) och `endSessions` tar bort som förut.
  (2) Felet fanns: telefonens stopp avslutade TV:ns *Pågår nu* och skärmtiden räknade inte TV:ns nästa livstecken
  efter 15 s utan data. Nu gäller stoppet bara uppspelningen (`pid`, för apparna adressen; `activity.js`
  `notePlayer`/`clientStop`). `test/medietoken-tak.test.js` (3 fall, 1 rött före) och `test/screentime-enhet.test.js`
  (4 fall, 3 röda före).
- 2026-11-29: Ljudböcker och poddavsnitt för nedladdning i iPhone/iPad-appen, med skärmtid utan nät, gren
  `team/apple-ljudoffline-2026-11-29`. Samma regler som Android-appen (`AudioDownloadCore.kt`): bokens filer med `offset`
  ur `GET /api/audiobooks/book/:id/offline` (bara med rätten att ladda ner), avsnittet via `/play`, i filmernas
  bakgrundssession (märkningen `AudioTag`) till profilens mapp med ändelsen efter svarets typ (`AudioExt`, AVPlayer
  känner igen lokala filer på ändelsen). `SpokenPlayer` spelar filerna utan nät, positionen i `PendingPositions` med
  `at` och i appen (`AudioResume`), och skärmtiden utan nät räknas för ljud när regeln gäller ljud – `ScreenClock.addOffline`
  tar nu `audio` (förut skulle ljud ha ätit filmtiden) och posterna går in med `audio: true`. Apple TV laddar inte ner
  (ingen beständig lagring i tvOS). Kontraktet: `OfflineBook.ios`, `GET /api/podcasts/episodes/:eid` för `ios`.
  `test/apple-audio-offline.test.js` (12 fall, röd före: filerna fanns inte). Inte byggt (ingen Xcode här).

- 2026-11-29: Behörighet, tre rester, gren `team/behorighet-rest-2026-11-29`. (1) *Får titta utanför hemmet* av tog
  bort hushållets alla media- och bildtoken, så Chromecast, apparna och omslagen hemma tappade strömmen (401); nu tas
  inga token bort – `remoteDenied` nekar dem utifrån (403) och pågående förfrågningar utifrån stängs som förut.
  (2) Läsappernas lösenord (OPDS) återkallas nu för hushållet vid nytt lösenord, tvåstegsverifiering på, *Logga ut alla
  andra enheter* och administratörens nya lösenord / *logga ut överallt* (`opds.revokeHousehold`); kalenderlänken
  behålls med flit (se `docs/sakerhet.md`). (3) `GET /api/live/programs/:pid` listade andra sändningar från alla
  kanaler; nu bara synliga kanaler som profilen får se. `test/security-review7.test.js` (6 fall, 0 gröna före).
- 2026-11-29: En inspelning som avbryts fortsätter, gren `team/dvr-aterstart-2026-11-29` (punkt 5 i backloggen på
  `team/backlogg4-2026-11-29`). Bröts strömmen sparades det som hunnit spelas in och notisen sa *Inspelning klar*; vid
  omstart startade inspelningen inte igen. Nu startar `startRecording` om i en ny del (`.Namn.del2.ts`) efter 2, 5, 10,
  20, 30 s så länge `stop + pad_after` inte passerats (tunern hålls under pausen), en omstart fortsätter via `tick()`,
  delarna läggs ihop med ffmpegs concat (`joinParts`) och `recordings.gap` + notisen *Inspelningen blev avbruten X min*
  säger hur mycket som saknas. `-rw_timeout` på inspelningen: en källa som står still ger ett nytt försök i stället för
  att hänga. `test/dvr-avbrott.test.js` (3 fall; före: 7,1 s av 24 s inspelat och *klar*, omstart → *misslyckades*).
- 2026-11-29: Spolning i en TS-remux med öppen GOP med Apples spelare mätt och rättat, gren
  `team/oppen-gop-appar-2026-11-29`. AVPlayers egen seek till 20 s utanför bufferten direkt efter starten: bild vid 28,0 s efter
  12,5 s (vanlig buffert), och med `preferredForwardBufferDuration` 3 s ingen bild alls på 150 s (tiden stod vid
  16,0 s för `tc`, 13,4 s för `ra`); inom bufferten 0,3–0,5 s, stängd GOP 0,1–0,3 s. Servern ger nu `gop: 'tc'` till
  AVPlayer, och Apple-appen (`SeekCore.GopWatch`), Expo på iPhone (`gopRestart`) och Safari (`video.js`) startar om
  strömmen vid målet: omkodning, bild vid 20,0 s efter 0,4–0,5 s. Expo på Android skickar `exo=1` och remuxas vid
  Fortsätt titta som förut.
- 2026-11-29: Fortsätt titta på iPhone/Apple TV/Safari mätt med Apples spelare på macOS och rättat, grenar
  `team/avplayer-start-2026-11-29` (fallen) och `team/ios-tsstart-2026-11-29`. Positionen och segmenten var rätt (första
  segmentet det med 14 s, aldrig segment 0), men i en TS-remux med öppen GOP kom bilden först vid 26,0 s (`tc`) och
  24,9 s (`ra`) – lika med och utan appens seek, med seek-tolerans 0, med bara `xs` och med `ra=0` i alla segment;
  stängd GOP i TS och HEVC i fMP4 gick bra. Orsaken är alltså avkodningen från en nyckelbild som inte är IDR, inte seek,
  tidsstämplar eller EXT-X-START. Nu omkodar `decide()` Fortsätt titta i filer med `gop` `tc` eller `ra` för `nhls=1` och
  `avp=1` (ny parameter från Apple-appen, behövs för Apple TV): bild vid 14,0 s efter 0,7–0,9 s. Appens seek efter `xs` flyttade
  starten bakåt till nyckelbilden före (12,0 s i stället för 14,0 s i stängd GOP); `SeekCore.needsSeek` hoppar nu över den
  när spellistan själv börjar vid positionen.
- 2026-11-29: Skärmtiden kan inte kringgås med en egen klient (punkt 3 i *Näst på tur*), gren
  `team/skarmtid-rest-2026-11-29`. Uppmätt före rättningen med en egen klient (`test/screentime-takt.test.js`): 100 s
  HLS hämtat i förväg på 0,2 s räknades som 0 s, samma sak med "står still" före varje segment, och en musikvideo på
  200 MB (10 min) kom på 0,7 s. Nu en hink per profil i sekunder video som fylls på med räknad skärmtid (`pace.js`
  `take`/`pacer`, `screentime.js` `countedMs`) för `/direct`, HLS, inspelningar och musikvideor: 100 s kostar 19–20 s
  (hinken 24 s i testet), en spelare i realtid väntar högst 60 ms och räknas 24 av 24 s. Live-TV och IPTV (catch-up,
  VOD) stoppar ffmpeg direkt vid `endSessions` (`noteRoot`/`rootsGone` i `auth.js`, `test/iptv.test.js`, rött före).
  Webbens skärmtidstext nämner musik och tid utan nät. **Inte provat:** riktiga appar och Chromecast mot takten för HLS.
- 2026-11-29: Övriga ändringar från en flik från före ett profilbyte (punkt 5 och 6 i *Näst på tur* på
  `team/smafel2-2026-11-29`), gren `team/profil-skriv-2026-11-29`. I stället för `uid` i varje route skickar webben
  rubriken `X-Profile` på alla ändrande anrop (`api()`/`profileHeaders()` i `web/js/core.js`, musikspelarens egna anrop i
  `audio.js` och `cast.js`) och routern svarar 409 `other_profile` innan routen körs (`server/http/router.js`, undantag
  utloggning) – betyg, sedd, Min lista, ljudbokens och e-bokens bokmärken, spelade låtar och kön, och allt framtida. Kön
  svarar med `code` och `saveQueue` laddar om fliken. Byte i samma flik laddar inte om (`switchingHere`).
  `test/web-write-profile.test.js` (10 fall, 7 röda före).
- 2026-11-29: Framsteg sparas inte längre på fel profil, gren `team/framsteg-profil-2026-11-29` (punkten *Framsteg kan
  sparas på fel profil, och tappas tyst efter utloggning* från backloggen 2026-11-29). Webben skickar `uid` med
  framstegen (`postProgress` i `web/js/core.js`: video.js, native.js, audio.js; läsaren, IPTV och knapparna via `api()`,
  synken utan nät i offline.js), servern svarar 409 `other_profile` (`otherProfile` i `server/http/context.js`) och fliken laddas
  om som den nya profilen; 401 ger inloggningen. `test/web-progress-profile.test.js` (7 fall, 5 röda före).
- 2026-11-29: Återkallad inloggning slår igenom direkt, gren `team/session-tok-2026-11-29`. `DELETE /api/me/sessions/:sid`,
  utloggning och profilbyte lämnade enhetens mediatoken (24 h) och bildtoken (7 dygn) kvar; pågående strömmar
  (originalfilen) fortsatte efter alla sätt att logga ut, även borttaget konto; hemadressens engångskod gick att lösa in
  efter utloggning. Nu `sessions.parent` + `endSessions`/`trackLive`/`onSessionsEnded` (`server/auth.js`), ffmpeg stoppas
  när alla inloggningar som hämtat från den är borta, `recheckStreams` vid lägre åldersgräns och färre bibliotek,
  strömmar utifrån stängs när fjärråtkomst stängs av. `test/security-review6.test.js` (12 fall, 0 av 11 gröna före).
- 2026-11-29: Windows-appen: spelarraden kom bara fram vid paus (sedan 1.4.3), gren `team/windows-rad-2026-11-29`.
  Orsaken (kodgranskning, inte provad i Windows): `WindowAt.BelongsTo` jämförde `GetAncestor(GA_ROOTOWNER)` med
  appens fönster, men GA_ROOTOWNER följer bara ägaren för WS_POPUP-fönster och WinForms-fönster är aldrig WS_POPUP
  (kontrollerat i IL för `Control/Form.CreateParams` i WinForms 8.0.34). Muslagret, som täcker hela bilden, räknades
  därför som ett annat programs fönster och ingen rörelse räknades – inte heller av reserven i 9ffcc17. Nu
  `Spelarrad.OwnedBy` (GA_ROOT + GW_OWNER, testad i `MusenTest` med ett påhittat fönsterträd), reserven går varje
  tick, muslagret och raderna ignorerar `WM_DPICHANGED` (skalades om fel på en skärm med annan DPI) och loggen säger
  en gång per titel om musen räknades eller vilket fönster som låg i vägen.
- 2026-11-29: iOS/tvOS-appen hoppar över intro, sammanfattning och eftertexter av sig själv (`autoSkip`, förut punkt 3
  i *Näst på tur*) och kortet *Nästa avsnitt* visar bild, *S1 · A2* och namnet (iOS-delen av förra punkt 4), gren
  `team/apple-skip-2026-11-29`. `Shared/SkipCore.swift` (bara Foundation) har webbens `skipPlan` och nedräkningen
  (3 s, väntar vid paus, varje del en gång); `Player.swift` visar *Hoppar över intro… 3* med *Avbryt* (Apple TV:
  *Avbryt* först bland spelarens knappar). `NextEpisode` och `NextCore.number`/`imagePath` i `NextCore.swift`.
  Kontraktet har `AutoSkip.ios` och `NextEpisode.ios`. `test/apple-skip.test.js` (föll i 6 av 6 före) jämför planen
  med webbens `skipPlan` i 720 fall. Kvar: bygget i GitHub Actions och prov på riktig iPad och Apple TV.

- 2026-11-29: Kortet *Nästa avsnitt* i Android- och Expo-appen visar vad som kommer (punkt 4, iOS kvar), gren
  `team/app-nastakort-2026-11-29`. `NextEpisode` och `NextCardCore.card` (`NextCardCore.kt`, JVM-test
  `NextCardCoreTest.kt`, 5 fall; 3 föll med en `card` som alltid ger null) och `nextCard` i `skipcore.ts` (2 nya fall i
  `test/expo-skip.test.js`, samma fall): bild, nummer och namn bara när `nextEpisode.id` är avsnittet *Spela nu*
  startar, bilden bara som relativ `/api/`-adress (med bildtoken och `w=320`), säsong 0 = *Specialavsnitt · N*. Allt i
  `NextEpisode` är valfritt i Kotlin, så att ett konstigt fält aldrig stoppar titelns svar. `NextEpisode.android` i
  kontraktet (fel typ på `image` ger fel i `api-contract`). Expo i webbläget (Chrome 390×844, riktig server): kortet
  visar bilden (`/api/image/<id>/thumb?w=320&t=…`, 200), *S1 · A2* och *Andra*. **Inte provat:** Android-bygget
  (görs i GitHub Actions), Google TV, bilen och Expo på en riktig telefon.
- 2026-11-29: 401 mitt i en film och spelarens historikpost (Idéer, "kontrollera först"), gren
  `team/webb-401-2026-11-29`. Bekräftat i Chrome: ett 401 på ett bakgrundsanrop via `api()` (t.ex. `/api/screentime`,
  `/api/remote/state`) satte `#/login` och `route()` stängde filmen. Riktiga orsaker till 401 är bara en ogiltig session
  (utgången, utloggad, återkallad med *Logga ut alla andra enheter*, nytt lösenord, administratörens *utloggad överallt*)
  och ett anrop som var på väg när en annan flik bytte profil; skärmtid och förälderns stopp kommer i framstegssvaret
  (`stop`), inte som 401, och reläet svarar aldrig webbläsaren med 401. Nu frågar `api()` `/api/status` med samma
  kaka (`checkSession()`, delad för samtidiga 401): gäller sessionen misslyckas bara anropet, borta → stopp och
  inloggningen med ett besked, annan profil → omladdning. `overlay.js`: spelarens gamla historikpost hoppas över
  (Bakåt), en navigering som krockar med `history.back()` går fram igen, och Framåt till posten ger helskärm.
  `test/web-session-401.test.js` (5 fall, alla föll före). Möjligt kvar: att detta förklarar att videon försvann i
  Chrome-testet under last 2026-11-28 är inte visat (testet hade ingen utloggning).

- 2026-11-28: Stängd direktuppspelning stoppade samma titel på profilens andra enheter (punkt 7 i
  `team/backlogg3-2026-11-28`), gren `team/direct-pid-2026-11-28`. `/playback` ger `/direct` ett eget `pid`
  (`…/direct?pid=` eller `?t=…&pid=`), så webbens `closePlayer` (nu med `keepalive`) och `pagehide` stoppar bara den
  egna uppspelningen; Windows-appens `finish` (`native.js`) skickar också `pid`. Vid överlämning till Chromecast
  skickar `closePlayer` `replaced=1` (uppspelningen fortsätter där; förut ett vanligt stopp för HLS och inget för
  direkt). Stopp utan `pid` (apparna) hoppar
  över en HLS-session som en annan adress hämtat segment från de senaste 60 s (`stopUserSessions`, `s.ip` i
  `serveSegment`); admin, förälder och skärmtid stoppar allt som förut. `test/direct-pid.test.js` (föll i 4 av 5 fall
  före): direkt + HLS med samma profil, appstopp från annan och samma adress, Chrome (`pid`, `keepalive`, `pagehide`).
  Kvar: `act.clientStop`/`screen.stopped` gäller profil + titel, inte enhet (se Idéer).

- 2026-11-28: Expo-appen minns ljudboken och poddavsnittet i kön (backloggens punkt 6 i `team/backlogg3-2026-11-28`),
  gren `team/expo-spoken-2026-11-28`. `apps/expo/src/music.ts`: en bok eller ett avsnitt som startar ger
  `PUT /api/me/queue` med `spoken` (`spokenQueue`, efter en musikkö som är på väg) i stället för `DELETE`;
  `restoreQueue` med `spoken` visar titeln pausad (`restoreSpoken`, positionen under 30 s före slutet ger 0 som
  webben) utan `/play`, ljudfil eller `/progress` förrän Spela; hopp flyttar bara platsen; ✕ tar bort kön.
  `test/expo-spoken.test.js` (9 fall, `music.ts` med låtsad `expo-audio`): 7 faller på `main`, alla går igenom nu.
  Webbläget med Playwright mot en egen server (390×844, Chrome): bok vid 154 s → omladdning visar den pausad på 154 s,
  inga ström-, `/play`- eller `/progress`-anrop på 20 s, 15 s bakåt ger 139 s, Spela fortsätter därifrån; webbappens
  minispelare visar boken. **Inte provat:** riktig telefon (Expo Go), låsskärmen, nedladdad bok utanför Node-testet.
- 2026-11-28: iOS/tvOS-appen mäter uppkopplingen utanför hemmet och skickar `bw` (punkt 1, Android och Expo kvar),
  gren `team/apple-bw-2026-11-28`. `BwCore.swift` (bara Foundation, statiskt test `test/apple-bw.test.js`): utanför
  hemmet = `remote` i `/api/status` och inte via hemadressen; provet som webbens `sample()` (4 MB, högst 1 s, takten
  efter första tredjedelen) i bakgrunden när appen öppnas, kommer tillbaka och när nätet byts, aldrig medan starten
  väntar; AVPlayers `observedBitrate` ersätter provet; en mätning gäller 10 minuter och bara på samma nät och server.
  Förvärmningen och uppspelningen skickar samma `bw` (förvärmningens värde i 20 s, även inget – appen förvärmer
  också utan mätning, till skillnad från webben). Kontraktet har `bw` i `/playback` och `warm=1` för `ios` och `GET /api/speedtest`. Inte byggt här
  (Swift kompileras i GitHub Actions), inte provat på enhet, via reläet eller med `tc`.
- 2026-11-28: Android- och Expo-appen mäter uppkopplingen utanför hemmet och skickar `bw` (punkt 1, iOS kvar), gren
  `team/app-bw-2026-11-28`.
- 2026-11-28: Skärmtiden räknar musik, färdiga inspelningar och musikvideor på servern (punkt 2 i backloggen från
  `team/backlogg3-2026-11-28`), gren `team/skarmtid-ljud-2026-11-28`. Fel: låtarnas `/stream` anropade aldrig
  `heartbeat`, `/api/dvr/recordings/:rid/stream` räknade inget (bara webbens `screentime/ping`), och pingens regex
  `^[a-z]:\d{1,12}$` gjorde webbens `mv:<id>` till `x:0`. Nu `listen`/`listenTick` i `screentime.js` (låten räknas
  från hämtningen tills den tar slut, ett livstecken var 10:e s via `countListen` i `http/context.js`; ny låt medan en
  annan räknas börjar där förra slutar, högst `LISTEN_LEAD` = 90 s fram), `countStream(c, 'r:<id>')` och takt
  (`pace.js`) för inspelningar, `countStream(c, 'mv:<id>')` för musikvideor och pingnyckeln `^[a-z]{1,2}:\d{1,12}$`.
  `test/screentime-ljud.test.js` (8 fall; de tre mot riktig server föll före: 0 s för en låt på 2 s, 0 s för en
  inspelning, 2,3 s i stället för 1,1 s för två musikvideor). **Inte provat:** riktiga appar (ExoPlayer, AVPlayer,
  Expo) och Chromecast. Kvar: paus mitt i en låt räknas som spelad till låtens slut (servern ser inte pausen), och
  låten som spelas när tiden tar slut spelas klart (nästa nekas).
- 2026-11-28: Uppspelningstestet i Chrome under last (punkt 4), gren `team/test-stabil-2026-11-28`. Mätt med
  `test/web-chrome-playback.test.js` medan två–fyra processer belastade maskinen (node-slingor, ibland två
  ffmpeg-omkodningar i 1080p). Före: 15 körningar, 6 med fel – 1 av 1 utan last (*Laddar…* blinkade efter
  spolningen), 2 av 10 med lätt last (remuxfallet: en waiting och 18 tappade bildrutor när avkodaren inte hann), 3 av 4
  med tung last plus 1 av 10 med lätt (GOP-spolningen: målet låg i ett hål mellan två buffrade delar). Efter: 8 av 8
  utan fel (5 tung, 3 lätt). Rättat: GOP-fallet väntar tills målet och 2,5 s efter ligger i samma buffrade del;
  remuxfallet räknar bara väntan med tom buffert och tillåter 10 % tappade bildrutor (den inbyggda spelaren tappade två
  tredjedelar); kvalitetsmenyfallet väntar tills spelarens historikpost är borta innan sidan byts. Spelaren: *· Laddar…*
  efter tiden först efter 1,5 s väntan (`player/controls.js`, nytt fall i testet). Felet där videon försvann
  (`reading 'currentTime'`, 143 s) syntes inte i 23 körningar; `__gone()`/`__playerLog` i `test/helpers/chrome.js`
  visar nu vem som stängde spelaren, och GOP-fallet ger upp direkt i stället för efter 143 s.
- 2026-11-28: Android-appen följer *Spela nästa avsnitt automatiskt* (punkt 1, iOS kvar), gren
  `team/android-nasta-2026-11-28`. `SkipCore.kt` (JVM-test `SkipCoreTest.kt`, samma fall som `test/expo-skip.test.js`):
  knapparna och nedräkningen för sammanfattning, intro och eftertexter (`autoSkip`), `next` som webbens `nextPlan` och
  `atEnd` (på = kortet med nedräkning, 0 s = direkt; av = kortet utan nedräkning; inget nästa = stäng; i bilen inget
  kort, av = stäng). Nästa avsnitt förvärms när
  eftertexterna börjar och under kortet (`Start.warm`, samma fråga som uppspelningen). `autoSkip`/`autoNext` i
  kontraktet. Inte byggt lokalt (ingen Android SDK) och inte provat på riktig enhet.
- 2026-11-28: iOS/tvOS-appen följer *Spela nästa avsnitt automatiskt* (iOS-delen av punkt 1), gren
  `team/apple-nasta-2026-11-28`. Fel: `ended()` i `Player.swift` startade alltid nästa avsnitt och läste inte
  `autoNext`. Nu `NextCore.swift` (bara Foundation): `plan` = webbens `nextPlan` (0–60 s, decimaler kapas, 8 s utan
  `autoNext`; `countdown` som heltal, decimaltal eller text), `end` som Android-appens `SkipCore.atEnd`: inget nästa
  avsnitt → spelaren stängs, på och 0 s → direkt, på → kortet *Nästa avsnitt om N s* med *Spela nu*/*Avbryt*, av eller
  okänt (nedladdad titel utan `/playback`) → kortet *Nästa avsnitt* utan nedräkning med *Spela nu*/*Stäng*
  (`NextCard`; Apple TV: fokus på *Spela nu*, `onExitCommand` = Avbryt/Stäng, spelarvyn tas bort medan kortet syns). Förvärmning med `Start.warm(…, start: 0)` när
  eftertexterna börjar och varje sekund i nedräkningen (samma fråga som `load(…, cinema: true)`). Knapparna för
  sammanfattning och eftertexter fanns redan. `test/apple-next.test.js` (6 fall; fallet för `ended()` faller på main),
  `autoNext` i `Playback.ios` i kontraktet. **Inte provat:** kompilering (bara i `apple.yml`) och riktig enhet.
- 2026-11-28: iOS/tvOS-appen visar skärmtiden kvar och varningen (iOS-delen av punkt 4), samma gren.
  `ScreenLeftCore.swift` (bara Foundation) = webbens `playerLeft` och Android-appens `ScreenLeftCore.kt`: `left` ur
  framstegssvaret (`remaining` från en äldre server), utan nät `ScreenClock.gate`; *12 min kvar idag* (*⏱ 12 min kvar*
  på en smal skärm) i iPhone/iPads överkant, på Apple TV när filmen är pausad; *Skärmtiden tar slut om N min* de sista
  fem minuterna; VoiceOver-uppläsning (`UIAccessibility.post(.announcement)`) när varningen syns och när minuten ändras.
  `reportProgress` ger spelaren `screenTime` (`onScreen`, även på Apple TV), `ScreenStatus` tar emot `allowed` och
  `left`. `test/apple-screenleft.test.js` (6 fall, webbens `playerLeft` jämförd var 7:e sekund upp till ett dygn),
  `left` i `ScreenStatus.ios` i kontraktet. **Inte provat:** kompilering, riktig enhet, VoiceOver och mätningen i Safari.
- 2026-11-28: Webbspelaren: kortet i slutet visar vilket avsnitt som kommer (förut punkt 6), gren
  `team/webb-mini-2026-11-28`. `/api/items/:id` har `nextEpisode` (`{ id, title, season, episode, image }`; bilden är
  stillbilden, annars seriens bakgrund eller affisch) och `nextCard` i `video.js` ritar bild, *S1 · A2* och namnet.
  *Spela nu* får fokus (pilarna går till *Avbryt*, Enter startar), kortet går kant i kant med 12 px marginal under
  500 px. `test/web-next-card.test.js` i Chrome (1280×800 och 390×844): 3 fall, alla föll före ändringen. Kortet kommer
  fortfarande först när avsnittet är slut, inte redan vid eftertexterna.
- 2026-11-28: Ljudbok eller poddavsnitt finns kvar i minispelaren efter omladdning (förut punkt 5), samma gren.
  `PUT /api/me/queue` med `spoken: { kind, id }` (kolumnen `music_queue.spoken`), `GET` svarar med profilens position
  ur framstegen. Webben visar boken pausad (`restoreSpoken`, `M.resume` + `M.spoken`): ingen fil laddas och inget
  framsteg skickas (skärmtid, lyssnad tid) förrän Spela; hopp flyttar bara platsen. `test/web-spoken-queue.test.js`:
  API (rätt position per profil, inte för en annan, inga poddar för barn, felaktiga värden) och Chrome (omladdning,
  inga anrop före Spela, fortsätter där, ✕ tar bort); de tre fallen föll före ändringen. Expo-appen tar fortfarande bort
  kön när en bok startar och visar inte boken efter omstart.
- 2026-11-28: Skärmtiden räknar inte tiden mellan två uppspelningar (förut i Idéer), gren
  `team/skarmtid-glapp-2026-11-28`. Bekräftat i Chrome (webbspelaren, `/direct` och remux): 10 s film, stäng, 20 s,
  10 s av en annan film gav 41 s för 20,8 s bild, samma film igen likaså; efter rättningen 21 och 20 s. Pausen var
  inget fel: 3 s paus gav 40 s för 40,4 s bild och 70 s paus 30 s för 30,4 s, före och efter. `heartbeat` räknar nu per
  ström (`CAP` 45 s gäller bara mellan livstecken från samma ström), `POST /api/stream/:id/stop` gör nästa start av
  samma titel till en ny uppspelning (efter 15 s utan data), och en stillastående rapport efter en lång paus blir
  startpunkt (förut tappades upp till 10 s när data skickats en stund in i pausen). Tre nya fall i
  `test/screentime-follows.test.js`, bland dem fusk med stopp under hämtning och stillastående rapporter.
- 2026-11-28: iOS-appen lämnar in skärmtiden från tid utan nät (punkt 6, Android och Expo kvar), gren
  `team/apple-skarmtid-2026-11-28`. En post per uppspelning `{ id, at, seconds, audio }` per server och profil
  (`ScreenLog` i `OfflineCore.swift`): posten växer medan filmen spelar, en ny börjar efter mer än 120 s uppehåll eller
  en timme, och id:t (`<uppspelning>-<at>`) återanvänds aldrig. `PendingScreenTime` i `Offline.swift` skickar kön
  (högst 200 per anrop) när `PendingPositions.flush` körs (nätet tillbaka, förgrunden, profilen känd, efter ett lyckat
  framsteg) och före utloggning, tar bort det som `done` listar om posten inte vuxit under tiden och sparar svarets
  `screenTime`. Statiska fall i `apple-offline.test.js`, iOS i kontraktet för `POST /api/screentime/offline`. Samma
  regler speglade i JavaScript mot serverns `addOffline`: 30 min spelat med en paus och en inlämning mitt i gav 1800 s
  på servern, samma poster igen 0 s. Inte provat: kompilering (bara i `apple.yml`) och riktig iPhone i flygplansläge.
- 2026-11-28: Expo-appen lämnar in skärmtid från tid utan nät (Expo-delen av punkt 5), gren
  `team/expo-skarmtid-2026-11-28`. Fel: `freshScreen` ersatte summan per dag (`off`) med serverns status, så tiden
  försvann när nätet kom tillbaka, och *Ta bort allt* tömde den. Nu: poster `{ id, at, seconds, audio }` per
  uppspelning (växer inom 3 s från förra slutet, ny post efter paus och efter en timme, högst 45 s per livstecken,
  äldre än 60 dagar sparas inte), `POST /api/screentime/offline` i `syncPending()` efter positionerna (högst 200 åt
  gången, `device` = slumpat id per profil i `list.json`), `done` tas bort utom en post som vuxit (`sent`), svarets
  `screenTime` gäller. Gamla `off` → en post vid midnatt den dagen. `test/expo-offline.test.js` 18 → 23 fall
  (sommartid, vintertid, midnatt, svar medan posten växer, 200-gränsen, flytten); de nya fallen faller på main (6 av 23).
  **Inte provat:** riktig telefon i flygplansläge; webbläget har inget filsystem och ingen nedladdning.
- 2026-11-28: Expo-appen: sammanfattning, eftertexter och nedräkning till nästa avsnitt (förut punkt 4), samma gren.
  `src/skipcore.ts` (`skipPlan`, `nextPlan`, `SKIP_DELAY`) är webbens `autoskip.js` i TypeScript, och
  `test/expo-skip.test.js` jämför dem fall för fall. `Player.tsx`: knapp per del, nedräkning 3 s med *Avbryt* som väntar
  vid paus, kortet *Nästa avsnitt om … s* / *Nästa avsnitt* med *Spela nu*, `warmPlay(next.id, next.start)` när
  eftertexterna börjar, under kortets nedräkning och vid `onPressIn` (inte för ett nedladdat nästa avsnitt). Webbläget i
  Chrome (Playwright, 390×844, två avsnitt på 40 s): sammanfattningen hoppades över efter nedräkningen, introt bara med
  knappen, `warm=1` för avsnitt 2 när eftertexterna började och samma frågesträng i uppspelningen 9,6 s senare,
  kortet räknade 5 → 3 → avsnitt 2; med automatisk överhoppning av eftertexter väntade nedräkningen under 2,5 s paus;
  avsnitt 2 utan nästa stängde spelaren. **Inte provat:** telefonens egen spelare (helskärm, bild-i-bild).
- 2026-11-28: Spolning i Safari på iPhone och iPad startar om vid målet (förut punkt 1), gren
  `team/webb-safari-2026-11-28`. `web/js/player/nativeseek.js` (`watchNativeSeeks`): `seeking`, `v.buffered`,
  medialistans segment och `/hls/ready` (var 4:e s medan filmen spelar) → `seekRestart` → `load(t)` med `holdTime` och
  `/playback?start=&prev=` (`nhls=1` → `xs`, `EXT-X-START`). Prov: låtsad video med regler (i bufferten, servern har
  målet, för gammalt svar, före första bilden, början och slutet) och mot servern (ny ström med `xs=57`,
  `EXT-X-START`, 1 s-segment vid 57 s, den gamla stoppad) i `test/fast-resume.test.js`; i Chrome med Safaris
  användaragent (`test/web-chrome-playback.test.js`, faller utan ändringen) gav spolning till 150 s bild efter 0,51–0,75 s.
  **Inte provat:** riktig Safari (WebKit saknas här, Playwrights WebKit är inte installerat), iPhone, iPad – Antons
  prov står under *Bara Anton kan göra*.
  Samma gren: utan uppmätt bandbredd listar mastern steget som ryms i 6 Mbit/s först (förut taket), samma som hls.js
  startgissning – webbens startsteg och det förstartade är nu desamma även utan `bw` (`stream-smooth.test.js`).
  Apparna utan `bw` får också det steget först.

- 2026-11-28: iOS/tvOS-appen startar fortare (förut punkt 3, sista delen efter Android och Expo), gren
  `team/apple-start-2026-11-28`. `/playback` går samtidigt som `/api/items/:id` (`StartCore.together` i
  `StartCore.swift`, bara Foundation); en ström som aldrig används (titeln gick inte att hämta, spelaren stängdes eller
  byttes) stoppas med `pid`. `cinema=1` vid start från början i stället för att först läsa `/api/me/cinema`
  (`cinemaEnabled` och `CinemaPrefs` borttagna). Förvärmning (`warm=1`, exakt uppspelningens fråga, `Start.query`) när
  fokus stått 0,7 s på Spela, Fortsätt, Börja om, nästa avsnitt eller ett avsnitt (`warmOnFocus` i `Start.swift`), och
  på iPhone/iPad en gång när titelsidan öppnas. Ljudspåret på titelsidan: profilens `defaultAudio` (förut filens
  förvalda spår), och förvalet skickas inte – servern väljer, samma regel som Android (`titleAudio`/`playAudio`).
  Kontrakt: `warm=1` och `stop?pid=` för ios, `defaultAudio` i `MediaItem.ios`. Test: `test/apple-start.test.js`
  (7 fall, statiskt; 4 föll före ändringen). Mätt mot en lokal server med appens frågor (engelska förvalt i filen,
  profilen vill ha svenska): förvärmd ström togs över 4/4 (tvOS/iOS, från början och vid 20 s), `audioSelected` =
  svenska utan `audio` i frågan, eget val `audio=1` gav engelska. Inte provat: kompilering (bara i `apple.yml`),
  riktig Apple TV/iPhone och tiden till första bilden.
- 2026-11-28: Skärmtiden kvar och varningen i Android- och Expo-appens spelare (punkt 5, iOS kvar), gren
  `team/skarmtid-kvar-2026-11-28`. Reglerna som webbens `playerLeft`: `ScreenLeftCore.kt` (JVM-test
  `ScreenLeftCoreTest.kt`, 6 fall, körda i ett eget Gradle-projekt) och `src/screenleft.ts`
  (`test/expo-screenleft.test.js`, samma svar som webben för varje sjunde sekund upp till tre timmar). Bilen visar bara
  tiden kvar, ingen varningsrad eller uppläsning. Android har `left` i kontraktet (`ScreenTimeState.android`).
  Expo i webbläget (Chrome via Playwright, 390×844 och 1280×800, svenska och engelska): varningen syns medan filmen
  spelar, tiden kvar när den är pausad, och en paus på 60 s gav 0 s skärmtid på servern.
  **Inte provat:** Android-bygget (bara GitHub Actions), riktig telefon, Google TV och bil.
- 2026-11-28: Korta titlar blir inte sedda för tidigt, gren `team/sett-kort-2026-11-28`. `isWatched` i
  `server/resume.js` (eftertexterna har börjat, annars högst 8 % kvar) ersätter `< 120 s kvar` i `/progress`, IPTV,
  Expo (`offlinecore.ts`) och Android (`OfflineCore.kt` `Watched`). `test/watched.test.js` (3/5/22/120 min, även mot
  servern) och `OfflineCoreTest.kt` föll före ändringen.
- 2026-11-28: Utanför hemmet förstartas omkodningen redan vid `/playback` (förut punkt 5), gren
  `team/abr-forstart-2026-11-28`. Med automatisk kvalitet startar `/playback` ffmpeg för steget som mastern listar
  först (`abrStartQuery` i `stream.js`, samma ordning som `serveAbrMaster`). Uppmätt i `test/fast-resume.test.js`
  (720p 10 bitar → 480p, processorn, 120 ms per rundresa, fyra körningar på en delad maskin): `/playback` → första
  segmentet på median 385–600 ms mot 715–960 ms utan förstart (350–400 ms snabbare varje gång). hls.js väljer samma startsteg som mastern listar först när webben skickat `bw` (testat i
  Chromium mot den inbäddade hls.js för 1,5–30 Mbit/s). Väljer spelaren ett annat steg stoppas det förstartade i samma
  ögonblick som det stegets ffmpeg startar (aldrig två samtidigt vid mätning var 10:e ms). Genom reläet: `relay.test.js`. **Inte provat:** riktig
  mobilanslutning, Safari/AVPlayer/ExoPlayer på enhet. Utan `bw` listades taket först (rättat samma dag, se ovan).
- 2026-11-28: Nästa avsnitt förvärms medan eftertexterna går (förut punkt 1), gren `team/nasta-avsnitt-2026-11-28`.
  Webbspelaren anropar `warmPlay(nextId, 0)` när eftertexterna börjar (`markers`), när kortet i `onEnded` visas och
  under dess nedräkning, och vid pekare/fokus på `#pnext` och *Spela nu* (`warmNext`). `warm()` i `stream.js`
  undantar profilens egen omkodning som är inne på sina sista 120 s (`endsSoon`), förvärmer omkodning bara när det
  finns plats under `limits()` och behåller samma förvärmda ström när samma val frågas igen. Chrome, median av tre
  (klick → första bild): remux 175–285 → 94–144 ms, omkodning 624–1122 → 298–360 ms
  (`test/web-next-episode.test.js`); reglerna i `test/fast-resume.test.js`.
- 2026-11-28: iOS/tvOS-appen frågar servern vad som är kodat (förut punkt 4) och räknar skärmtid utan nät, gren
  `team/apple-ready-2026-11-28`. Spolning: `GET /api/stream/:id/hls/ready` var 4:e sekund medan en omkodning spelar
  (`askReady` i `Player.swift`), svaret gäller 8 s och bara om det frågades före spolningen (`readyFor`/`readyFrom` i
  `SeekCore.swift`, samma regler som Expo); gissningen ur bufferten är kvar som reserv. Omstarten väntar 0,6 s på nästa
  steg bara på Apple TV, 0,3 s på iPhone/iPad (reglaget ger ett hopp per mätning). Skärmtid: fel – nedladdningar
  spelades utan gräns utan nät (inget räknades, `reportProgress` läste bara `stop`). Nu: senaste statusen per server
  och profil (`GET /api/screentime` när profilen blir känd, `screenTime` i framstegssvaret), tiden räknas när
  framsteget inte kommer fram och spelaren stoppar med serverns besked, även före start (`ScreenClock` i
  `OfflineCore.swift` som Androids, `OfflineScreen` i `Offline.swift`). Statiska fall i `apple-seek.test.js` och
  `apple-offline.test.js`, iOS i kontraktet för `/hls/ready` och `/api/screentime`. Inte provat: kompilering (bara i
  `apple.yml`), riktig iPhone i flygplansläge och spolning med Apple TV:s fjärrkontroll.
- 2026-11-28: Android- och Expo-appen startar fortare (punkt 6, iOS kvar), gren `team/app-start-2026-11-28`.
  `/playback` går samtidigt som `/api/items/:id` (Android `StartCore.together`, Expo `startcore.ts`
  `startPlayback`); en ström som aldrig används stoppas med `pid`. Android skickar `cinema=1` vid start från början i
  stället för att först läsa `/api/me/cinema`, och förvärmer (`warm=1`, exakt samma fråga) när fokus stått 0,7 s på en
  Spela-knapp eller ett avsnitt (`warmOnFocus`). Expo tar det tidiga svaret när `audioSelected` = titelns
  `defaultAudio`, annars ny fråga med `prev`. Kontraktet: `GET /api/items/:id/playback?warm=1` för Android,
  `/api/me/cinema` borttagen för Android. Test: `StartCoreTest.kt` (JVM, 7 fall), `test/expo-start.test.js`; mätt mot
  lokal server med fördröjning (Android 205–225 → ~75 ms till svaret, förvärmd ström togs över 8/8) och Expo-webbygget
  i Chrome (`/playback` skickad före titelns svar; svaret 220–230 → 134–145 ms). Inte provat på riktig enhet;
  Android-bygget bara i CI.
- 2026-11-27: Webbspelaren stoppar omkodningen när fliken eller TV-webbläsaren stängs (förut punkt 2), gren
  `team/flik-stopp-2026-11-27`. `pagehide` utan `persisted` skickar `/api/stream/:id/stop?pid=&gone=1` med
  `sendBeacon` (reserv: `fetch` med `keepalive`); inte vid bfcache, utan `pid` eller via AirPlay. `gone=1` gör att en
  sen segmentbegäran från den stängda sidan får 409 i stället för att starta en ny ffmpeg (`noteDropped` i
  `stream.js`). Service workern låter POST/PUT/DELETE gå direkt till nätet (`addRoutes`): utan det försvann stoppet
  vid omladdning i 3 av 4 körningar. `test/web-leave-stop.test.js` (Chrome: stängd flik, omladdning, bfcache),
  fall i `stream-smooth.test.js` och `relay.test.js`. Kvar: webbläsare utan statiska vägval (Safari, Firefox, äldre
  TV-webbläsare) kan fortfarande tappa stoppet vid omladdning – då städar servern efter 60 s som förut.
- 2026-11-27: iOS/tvOS-appen: nedladdningar per server och profil, och positioner utan nät, gren
  `team/apple-offline-2026-11-27`. Lista och mapp per profil (`Downloads/<server>-<profil>/`), profilen sparad per
  inloggning (fingeravtryck) så att rätt lista syns utan nät, flytt av de gamla nedladdningarna (Android-appens regler,
  huvudkontot när det inte går att veta), nedladdning som blir klar hamnar hos profilen som startade den, *Logga ut*
  frågar och tar bort serverns nedladdningar, borttagning när profilen inte får ladda ner eller se titeln (403/404,
  var sjätte timme) och en kö med `at` för filmer, avsnitt, ljudböcker och poddar. Reglerna i `OfflineCore.swift`
  (bara Foundation); `test/apple-offline.test.js` (9 fall, statiskt). `OfflineCore.swift` kompilerad och provad med
  Swift 6.0.3 på Linux (48 kontroller, bl.a. Android-testets fall för flytten), `Offline.swift` typkontrollerad där
  med påhittade SwiftUI/Network-typer. **Inte provat:** bygget i `apple.yml` och en riktig iPad.
- 2026-11-27: Tidslinjen står på målet när webbspelaren startar om strömmen, gren `team/webb-spola-2026-11-27`.
  `holdTime()` i `web/js/player/video.js` låter videons `currentTime` ge målet från `load()` tills den nya strömmen har
  data där (eller spelar), så tidslinjen, tiden, skärmläsaren, Casta, fjärrstyrningen, minispelaren och ett nytt byte
  utgår från målet; spolningsbilden vid målet visas över den svarta videon och "Förbereder…" först efter 1,5 s.
  Gäller alla `load()` i en ström som redan spelat (spolning i omkodning, kvalitet, ljud, nattläge, H.264-reserv,
  byte till omkodning vid öppen GOP); `guardSeeks` läser samma mål. `test/web-chrome-playback.test.js` läser
  tidslinjen var 50:e ms vid spolningen och vid ett kvalitetsbyte med fördröjd server (2,5 s): förut 0 s i 200–250 ms,
  nu aldrig under målet, väntetexten efter ~1,55 s. **Inte provat:** Safari/AirPlay (egen HLS, `v.src`), riktig
  Chromecast, och första starten (Fortsätt titta) som visar "Förbereder…" som förut.
- 2026-11-27: Android-appen – sparad bildtoken och nedladdningar per profil, gren `team/android-tok-2026-11-27`.
  Bildtoken sparas per server och profil i de privata inställningarna (`ImageTokenBook` i `ImageTokenCore.kt`, JSON
  `{ tokens: { userId: { token, until } }, last }` under `img <server>`), förnyas när mindre än ett dygn är kvar eller
  efter 401 på en bild (`Api.imageFailed` från Coils `Home.images`, högst en gång i minuten) och tas bort vid
  utloggning; start, inloggning och profilbyte tar inte längre en ny. `TokenResponse` har `ttl` (kontraktet också).
  Förlopp och fel för nedladdningar nycklas per profil (`DownloadKey`/`DownloadProgress` i `DownloadCore.kt`), och
  följer med när nedladdningar från 0.7.0 flyttas till en profil. JVM-test: `ImageTokenCoreTest.kt` (9) och
  `DownloadCoreTest.kt` (11, varav 2 nya) gröna lokalt. **Inte provat:** `Api.kt`, `Offline.kt` och `Hemma.kt` är
  inte kompilerade här (ingen Android SDK) och appen inte körd på telefon, TV eller bil.
- 2026-11-27: Småfel, gren `team/smafel-2026-11-27`. Poddavsnittens framsteg tar emot `at` med samma regel som filmer,
  ljudböcker och e-böcker (gemensam `syncAt` i `server/util.js`); testat i `test/books-podcasts.test.js` och
  `test/offline-web.test.js`. Lokalt datum i inspelningens metadata och exporters filnamn var redan rättat 2026-11-25
  (`util.localDate`, `test/security-review5.test.js`); raden låg kvar. Skärmtidens och aktivitetens egna kopior av
  datumfunktionen använder nu `util.localDate`.
- 2026-11-27: Expo-appen frågar servern vad som är kodat vid spolning (commit `8d49b54`). `/api/stream/:id/hls/ready`
  (samma svar som `X-Seg-Ready`, startar aldrig någon omkodning) var 4:e sekund medan strömmen spelar; svaret används
  i 8 s (`readyFor` i `apps/expo/src/seekcore.ts`), annars gissar appen som förut. `prev` och `replaced=1` står i
  `docs/api.md`. **Inte provat:** riktig telefon.
- 2026-11-27: Snabb spolning i en omkodning i iOS/tvOS-appen, gren `team/apple-spola-2026-11-27`. Reglerna i
  `Shared/SeekCore.swift` (bara Foundation, samma gränser som Expo/Android): ett hopp i positionen utanför bufferten
  startar om strömmen vid målet med `/playback?start=&prev=` efter 0,6 s utan nytt steg (`seekRestart` i
  `Player.swift`), med samma ljudspår, undertext, hastighet och paus; en inaktuell ström stoppas med `replaced=1`.
  Apple TV skickar inte `nhls` (Dolby Digital i TS skulle bli AAC), så appen lägger själv till `xs` i strömmens adress
  (`SeekCore.withStart`) och spellistorna får `EXT-X-START` – provat mot servern i `test/fast-resume.test.js` (nytt
  fall, 12 gröna). Även *Rapportera felet* i live-spelaren och `imageFailed` från titelsidans bakgrund, musik,
  ljudböcker, poddar, kanallogor och *Kommer snart*. `test/apple-seek.test.js` (2 statiska fall) jämför gränserna med
  Expo/Android; kontraktet har en variant med `start` och `prev` för iOS. **Inte provat:** appen är inte kompilerad
  här (ingen Xcode, ingen Swift) och inte körd på iPhone, iPad eller Apple TV.

### 1.5.0

- 2026-11-27: Expo-appen på engelska, gren `team/expo-engelska-2026-11-27`. `src/i18n.ts` (`t`, `tn`, `fmtNum`,
  språkval efter telefonen via `Intl` – svenska → sv, annars en – och *Konto → Språk*, sparat i telefonen) och
  `src/i18n-en.ts` med 380 texter, varav 156 med exakt webbens engelska. `Accept-Language` till servern, datum och tal
  efter språket, plural med `Intl.PluralRules`, smarta listornas namn efter id. `test/expo-i18n.test.js` (7 fall: ingen
  svensk text utanför `t()` – 286 fynd på main –, katalogen mot koden och webben, språkval/plural/tal i Node);
  `test/expo-offline.test.js` kör nu på svenska uttryckligen. Webbläget mot en egen server med Playwright (390×844,
  Chrome på engelska): start, film, serie, musik, album, helskärmsspelare, Konto, Nedladdat (bara webbens besked – med
  en tillfällig byggvariant, eftersom Nedladdat inte nås i webbläget), Feedback och Mina ärenden utan svensk text, byte
  till svenska och tillbaka. **Inte provat:** Expo Go på en riktig telefon på engelska (att `Intl` ger telefonens språk
  i Hermes på iPhone och Android), Nedladdat med riktiga nedladdningar på engelska.
- 2026-11-27: Feedback och Mina ärenden i iOS/tvOS-appen och sparad bildtoken, gren `team/apple-feedback-2026-11-27`.
  Samma formulär och *Mina ärenden* som Expo och Android, under *Inställningar* och som *Rapportera felet* i spelaren;
  på Apple TV med tvOS tangentbord (`Shared/Feedback.swift` med reglerna i `FeedbackCore`, `Shared/FeedbackViews.swift`;
  sidan för *Gäller* sätts med `.feedbackPage(…)` i `Views.swift` och `Player.swift`). Bildtoken sparas i nyckelringen
  per server och profil (`ImageTokenBook` i `AppModel.swift`, `{ tokens: { userId: { token, until } }, last }`), förnyas
  när mindre än ett dygn är kvar eller efter 401 på ett affischkort (`imageFailed`), och tas bort vid utloggning; start,
  inloggning och profilbyte tar inte längre en ny. Kontraktet har iOS-appens fem nya anrop och `ttl` i
  `TokenResponse.ios` (148 fall gröna); `test/apple-i18n.test.js` (3 fall) kontrollerar de engelska texterna.
  **Inte provat:** appen är inte kompilerad här (ingen Xcode) och inte körd på iPhone, iPad eller Apple TV.
- 2026-11-27: Feedback och Mina ärenden i Expo- och Android-appen, gren `team/app-feedback-2026-11-27`. Samma dialog
  som webben (typ, *Gäller* förvalt efter skärmen man var på, meddelande, teknisk information med *Visa vad som skickas
  med* från `POST /api/support/context`) och *Mina ärenden* med status, svar och svar på teamets fråga. Expo: under
  *Konto* och *Rapportera felet* i spelaren när uppspelningen inte kunde startas (`src/feedback.ts`,
  `src/screens/Feedback.tsx`). Android: under *Inställningar*, med fjärrkontroll på TV; i bilen bara *Mina ärenden* att
  läsa; *Rapportera felet* i spelaren utom i bilen (`Feedback.kt`, `FeedbackCore.kt` med `FeedbackCoreTest.kt`, 6 fall
  på JVM). Servern: `buildContext` tar emot `context.client` (appens namn, version och plattform) och sparar det som
  `app` – fel form tas bort, versionen får inte vara en IP-adress (`test/support.test.js`, fall 12). Kontraktet har
  Android-appens fem nya anrop. Expo i webbläget mot en egen server med Playwright (390×844). **Inte provat:** på riktig
  telefon, Google TV eller bil; Android-appen är inte kompilerad här (ingen Android SDK).
- 2026-11-27: Spolning i en omkodning i Expo- och Android-appen, gren `team/app-spola-2026-11-27`. Samma regler som
  webben (`seekcore.ts`, `SeekCore.kt`): spolning utanför bufferten startar om strömmen vid målet med `start=` och
  `prev=`. Expo märker spolningen som ett hopp i positionen (var 0,25 s), gissar vad servern har kodat och skickar
  `nhls=1` även på Android (`EXT-X-START`); inte i webbläget (Chromes HLS hämtar början först – uppmätt 2,4–2,8 s →
  2,9–3,7 s, långsammare). Android: `SeekingPlayer` (ForwardingPlayer runt ExoPlayer) fångar tidslinjen, snabbspolning
  och fjärrkontrollen före ExoPlayer, `X-Seg-Ready` läses med en `TransferListener`, fjärrkontrollens steg samlas
  (0,6 s). Uppmätt mot servern som en spelare som följer `EXT-X-START` (1080p H.264 10 bitar, 4 kärnor): segmentet med
  målet 2,1–2,4 s → 0,67–0,80 s. `test/expo-seek.test.js`, `SeekCoreTest.kt` (körd med Gradle på JVM här), kontraktet
  har `prev` och `/stop?pid=&replaced=1`. **Inte provat:** riktig telefon, Google TV, bil; Android-appen är inte
  kompilerad här (ingen Android SDK).
- 2026-11-27: Spolning i en omkodning och tidig `/playback`, gren `team/spola-2026-11-27`. Spolning utanför bufferten
  laddar om strömmen från målet med korta segment där (`seekRestart`/`seekRestarts`, `prev=` → `dropPlayback`,
  `X-Seg-Ready`); `play()` skickar `/playback` samtidigt som titelns uppgifter hämtas (`earlyPlayback`/`earlyFits`).
  Uppmätt i Chrome, 1080p H.264 10 bitar, 4 kärnor (last 2–6, mest mätningens egen ffmpeg): spolning 2,7–4,6 s → 0,86–1,06 s
  till bild; vakten (640×360) 1,0–2,1 s → 0,26–0,56 s. `/playback` skickas 12–64 ms innan titelns uppgifter är klara
  (förut 20–40 ms efter). `test/fast-resume.test.js`, `test/stream-smooth.test.js`, `test/web-chrome-playback.test.js`.
  **Inte provat:** grafikkort (2 s-segment vid målet), Safari, apparna.
- 2026-11-27: Omkodningens start, gren `team/tcstart-2026-11-27`. Med processorn är första segmentet där uppspelningen
  börjar 1 s (`h1=1` i adressen, `transcodeStarts` i `server/stream.js`); väntan på segment vaknar när nästa fil skapas
  (`dirChange`); en stoppad session startar inte om ffmpeg för en begäran som väntade (förut kodade den vidare i upp
  till en minut och tog processorn från nästa start). Uppmätt 1080p, 4 kärnor, ingen annan last: servern 0,67–1,3 s →
  0,45–0,7 s till första segment, Chrome 1,0–2,0 s → 0,7–1,0 s till första bild (H.264 10 bitar och HEVC → H.264, från
  början och mitt i). Bilden efter 4 s är bit för bit densamma. Grafikkortet behåller 2 s (inte provat med riktigt
  grafikkort). Prövat och inte behållet (siffror i `docs/arkitektur.md`): servering medan segmentet skrivs (hls.js
  lägger bara in hela segment, och lokalt tar överföringen 5–20 ms), `ultrafast`/`zerolatency` för början, mindre
  `-probesize`.
- 2026-11-26: Undertexter i offline-filen, gren `team/offline-undertext-2026-11-26`. Fel: `server/offline.js` kodade
  med `-sn`, så nedladdade filmer saknade undertexter i filen – apparna ritade egna ovanpå, som inte syns i telefonens
  helskärm, bild-i-bild eller AirPlay/Chromecast. Nu läggs textundertexterna (inbäddade, externa `.sv.srt` och
  nedladdade) in som `mov_text` med språk, namn, kontots förval och familjefiltrets maskning; grundfilen kodas en gång
  och varianterna muxas utan omkodning. Bildundertexter följer inte med. `test/offline-subs.test.js` (6 fall med
  ffprobe). **Inte provat:** att iPhone/Android/AirPlay/Chromecast faktiskt visar spåren från en nedladdad fil.
- 2026-11-26: Android-appen: nedladdningar per server och profil, borttagning vid utloggning och vid 403/404, och
  ljudböckers och poddars positioner i kön utan nät, gren `team/android-profil-2026-11-26`. Fel: `Offline.kt` hade en
  gemensam lista och mapp (`DownloadRecord` utan profil), så en barnprofil såg en vuxens nedladdningar, och allt låg kvar
  efter utloggning; `MusicService.saveSpoken` släppte positionen när anropet inte kom fram (`runCatching`).
  `PlayerScreen.report` startade ett nytt framstegsanrop var tionde sekund även när förra (15 s tidsgräns) pågick.
  Nu: `offline/<server>-<profil>/` och `list.<server>-<profil>` (reglerna i `DownloadCore.kt`), flytten av nedladdningar
  från 0.7.0 till profilen som var inloggad (eller huvudkontot), fråga vid *Logga ut*, `Downloads.online` efter
  `Session.refresh` (allt bort när `canDownload` är falskt, 403/404 var sjätte timme), kön med `kind` (film, bok, podd)
  och ett anrop åt gången i spelaren och ljudspelaren. `DownloadCoreTest.kt` (9 fall) och två nya i
  `OfflineCoreTest.kt`. Inte provat: kompilering av `Api.kt`, `MainActivity.kt`, `MusicService.kt` och
  `PlayerScreen.kt` (`Offline.kt`, `OfflineSync.kt` och `Net.kt` kompilerade mot Android 14:s klasser), uppdatering
  från 0.7.0 på riktig enhet.
- 2026-11-26: Android-appen: positioner och skärmtid utan nät (samma regler som Expo-appen), gren
  `team/android-offline-2026-11-26`. Fel: `PlayerScreen.report` gjorde inget när `/api/items/:id` inte svarade (nedladdad
  titel utan nät), och `Api.reportProgress` släppte positionen vid nätfel; skärmtiden kollades bara i serverns svar.
  Nu: kö per server och profil (`OfflineSync.kt`), skickas i ordning med `at` när nätet kommer tillbaka
  (`registerDefaultNetworkCallback`), i `onResume`, efter `Session.refresh` och efter ett lyckat framsteg; senaste
  skärmtidsstatusen (`GET /api/screentime`, `screenTime` i framstegssvaret) och tiden utan nät räknas i appen och
  stoppar med serverns besked. Nedladdat börjar där man slutade. `OfflineCoreTest.kt` (16 fall på JVM) körs nu i
  `android-automotive.yml` (`testReleaseUnitTest`). Ljudböcker och poddar kan inte laddas ner i Android-appen, så de
  berörs inte. Inte provat: kompilering av hela appen (`OfflineSync.kt` kompilerad mot Android 14:s klasser, inte
  `PlayerScreen.kt`), riktig enhet i flygplansläge.
- 2026-11-26: Hemma via den publika adressen i iOS/tvOS-appen (förut punkt 5), gren `team/apple-hemma-2026-11-26`.
  Samma regler som Expo- och Android-appen: `/api/local` från den sparade adressen, alla hemadresser provas samtidigt
  (800 ms, utan inloggning, kakor och omdirigeringar), används bara när `id` och `proof` stämmer exakt. Provet görs när
  servern öppnas, när appen blir aktiv (scenePhase, högst var 30:e s) och när nätet byts (NWPathMonitor); hemadressen
  slutar gälla innan nästa förfrågan när nätet ändrats. Nätverksfel → den sparade adressen och nytt försök (API; filmen
  byter adress där den var). http provas bara mot adresser i hemnätet; nedladdningar går via den sparade adressen.
  Inställningar visar *Hemma: direkt via …*. ATS: `NSAllowsArbitraryLoads` fanns redan; `NSAllowsLocalNetworking` lades
  med flit inte till (den stänger av `NSAllowsArbitraryLoads`). **Inte provat:** kompilering (ingen Xcode här – bygg med
  `apple.yml`), riktig iPhone/Apple TV, frågan om lokalt nätverk, *Klart när* (Apple TV hemma med reläets adress spelar
  med `remote: false`).

### 1.4.4

- 2026-11-26: Hårdvaruomkodning – provet i Administration (förut punkt 2), gren `team/hwprov-2026-11-26`.
  *Administration → Hårdvaruomkodning → Prova omkodningen* (`server/hwprobe.js`, `web/js/views/admin-hwprobe.js`,
  `/api/admin/hwprobe`): genererad testbild, H.264/HEVC/HEVC 10 bitar i 1080p och 4K med `HWACCEL` och med processorn,
  *grafikkortet används / processorn används / fungerar inte*, bildrutor/s och gånger realtid, förklaring per felkod och
  ffmpegs felrad. Lägsta prioritet, vägrar vid två eller fler omkodningar. Senaste resultatet sparas och ligger i
  diagnostikpaketet. `test/hwprobe.test.js` (felrader från NVENC, VAAPI och QSV, rutten, riktigt prov med processorn).
  Inte provat: riktig NVENC, VAAPI eller QSV – felraderna utan hårdvara är fångade här, övriga är kända rader ur ffmpeg
  och felrapporter, och hastighetsmätningen med grafikkort är inte körd (se *Bara Anton kan göra*).
- 2026-11-26: Expo-appen: nedladdning för offline (förut punkt 4), gren `team/expo-offline-2026-11-26`. Film, avsnitt,
  hel säsong och ljudbok med kvalitet (480p–full upplösning, uppskattad storlek), förlopp, paus, fortsätt, avbryt och
  försök igen; hemadressen används när den är bekräftad. *Nedladdat* (Konto) fungerar utan nät och öppnas direkt när
  servern inte svarar vid start. Spelaren spelar den lokala filen med nedladdade textundertexter ritade ovanpå
  (inte i telefonens helskärm). Positioner utan nät skickas med `at`; skärmtiden följer senaste status och räknar tiden
  utan nät i telefonen. Per server och profil, tas bort vid utloggning (frågar först); titlar som profilen inte får se
  längre tas bort när servern svarar. Nytt paket `expo-file-system`. `test/expo-offline.test.js` (18 fall, logiken och
  `offline.ts` med låtsat filsystem och server). **Inte provat:** riktig telefon, flygplansläge, bakgrundsnedladdning i
  Expo Go och eget bygge – *Klart när* (film i flygplansläge, positionen syns på servern efteråt) väntar på Anton.

### 1.4.2

- 2026-11-26: Hemma via den publika adressen i Android-appen (telefon, Google TV, bil; punkt 6 för Android), gren
  `team/android-hemma-2026-11-26`. Samma regler som Expo-appen: `/api/local` från den sparade adressen, alla hemadresser
  provas samtidigt (800 ms, utan inloggning, utan omdirigeringar), används bara när `id` och `proof` stämmer exakt.
  Provet görs när servern öppnas, i förgrunden (högst var 30:e s) och när nätet byts; hemadressen slutar gälla när
  enhetens nät inte är det där den bekräftades. Nätverksfel → den sparade adressen och nytt försök (API, Media3 via en
  egen DataSource, Coil). http provas bara mot adresser i hemnätet. Inställningar visar *Hemma: direkt via …*.
  `app/src/test/…/LocalPickTest.kt` (10 fall, körda på JVM här; körs inte i workflowet). Inte provat: kompilering av hela
  appen (ingen Android SDK – `LocalPick.kt` och `Hemma.kt` kompilerade mot Media3 1.4.1, Coil 2.7.0 och Android 14:s
  klasser), riktig telefon, Google TV och bil, riktigt hemnät med relä.

### 1.4.1

- 2026-11-25: Hemma via den publika adressen (förut punkt 1, ärende #2), gren `team/hemma-2026-11-25`. Servern ger
  inloggade sina hemadresser och ett prov som bara besvaras på hemnätet (`/api/local*`, `server/localaddr.js`); Expo-appen
  går direkt till hemadressen när den svarar rätt, webben har *Mitt konto → Snabbare hemma* (byte till hemadressen med
  engångskod). `isTrusted` är oförändrad – samma publika IP räknas med flit inte som hemma (CGNAT, gästnät, VPN).
  `test/local-home.test.js`. Inte provat: riktigt hemnät med relä, riktig telefon, https-sida → http-hemadress i Chrome
  med *Alltid säkra anslutningar*. Kvar: iOS/tvOS och Android (punkt 6).
- 2026-11-25: Öppen GOP – spolning inom bufferten utan avkodningsfel i Chrome. Orsaken: Chrome avkodar om från
  nyckelbilden före målet, och bilderna som hänvisar till GOP:en innan var bara borttagna i segment hämtade med `ra=`.
  Spelaren tömmer nu bufferten från segmentet innan webbläsaren spolar (`guardSeeks` i `video.js`), och filer som måste
  omkodas mitt i (`tc`) byter direkt. Vakten: 0 fel (förut fel vid varje spolning 8 s framåt), raden i `KANDA` borttagen.
  Inte provat: Chrome med grafikkortsavkodning, Firefox.
- 2026-11-25: Kön i reläets tunnel (`server/tunnelq.js`, ärende #2): små svar väntade 2–6 s bakom en film, ljudbok eller
  hastighetsprovet (4 MB per ström i en enda TCP-anslutning). Nu ~0,2 s kö; bara servern ändrad, reläet behöver inte
  byggas om. Mätt med strypt tunnel på loopback, inte på en riktig VPS.
- 2026-11-25: Uppspelningsvakt i riktig Chrome (`npm run vakt`, `test/vakt.mjs`) – sex filer × elva fall (start, Fortsätt
  titta, paus, spolning inom och utanför bufferten, kvalitet, ljud, undertext) med tid till bild, avkodningsfel och
  tappade bildrutor; körs före varje stabil utgåva och stoppar den vid fel. Siffrorna i `docs/testat.md`.

### 1.4.0

- 2026-11-25: Sovtimer i videospelaren (15/30/45/60 min eller *När avsnittet tar slut*, nedtoning, paus som sparar
  positionen, följer med till nästa avsnitt, fjärrkontroll) och skärmtiden i webbspelaren (*X min kvar idag*, varning de
  sista fem minuterna). Paus räknades som skärmtid: vid direktuppspelning upp till 20 s per paus (Chrome: 6 s
  uppspelning + 60 s paus = 20 s räknat, nu 7 s; `streamMeter`), och en paus under 45 s helt när filmen startade igen
  (rapport vid start, `heartbeat`). Pilarna i dialoger från spelaren fungerar (`router.js`). Inte gjort: Safari och
  apparna (se *Näst på tur* 10).
- 2026-11-25: Feedback – notis till administratören när något väntar (utan text och namn, högst en i timmen),
  *Öppna igen* för avslutade ärenden, gallring efter 180 dagar; API-nycklar går att ändra.
- 2026-11-25: Engelska i serverns texter – felmeddelanden, skärmtid,
  åldersgräns, nedladdning, startsidans hyllnamn, *Avsnitt N*, spårens och versionernas namn, notiserna och
  offlinesidan följer profilens språk (annars kakan/`Accept-Language`) med webbens katalog (`server/i18n.js`,
  `test/server-i18n.test.js`).
- 2026-11-25: Expo-appen – musik, ljudböcker och poddar: fliken *Musik* (översikt, album, artister, spellistor,
  sökning, ljudböcker, poddar), albumsida, minispelare och helskärmsspelare med `expo-audio`; kön delas med webben via
  `/api/me/queue` och visas pausad efter omstart; ljudböcker och avsnitt fortsätter där man slutade. Visat i
  webbläget (Chrome 390×844); bakgrundsljud och låsskärm inte provade på riktig telefon (se *Bara Anton kan göra*).
- 2026-11-25: Expo-appen – *Vem tittar?* efter inloggningen och *Byt profil* under
  Konto, med PIN och huvudkontots lösenord som i webben; barnprofiler ser bara det de får se. Bildtoken sparas per
  server och profil och förnyas bara när den snart går ut eller servern svarar 401.
- 2026-11-25: Småfel – tak för medietoken, vitlista för biblioteksvar (inga sökvägar till andra än administratörer),
  lokal dag i inbjudan och diagnostik, kvalitetsetiketter efter språket, Original går att välja igen efter ett byte
  till omkodning, musikens tid efter en omkodad låt som spolats, testerna tömmer musikkön.
- 2026-11-25: Android-appen på engelska och svenska efter telefonens språk – texterna i
  `res/values/strings.xml` (engelska, standard) och `res/values-sv/strings.xml`, ordval som webben;
  `test/android-i18n.test.js` hindrar svensk text i Kotlin-koden. Bygget i GitHub Actions går igenom; inte provad på riktig telefon, TV eller bil.
- 2026-11-25 (i `:edge`): Femte granskningen av servern – sökvägar bara för administratörer, takt på originalfilen för
  profiler med skärmtid, tak för bildtoken, reläets spärr först, lokalt datum i inspelningar och exporter.
- 2026-11-25: Musikkön och platsen sparas per profil på servern och finns kvar efter omladdning; Föregående och
  spolning vid låtbyte rättade; musikfältet med ikoner som ryms på telefon.
- 2026-11-25: Öppen GOP känns igen på servern (remux från början, omkodning vid Fortsätt titta och spolning);
  kvalitetsmenyn efter källans upplösning; spårens namn efter språket i spelaren, Chromecast och fjärrstyrningen.

### Äldre än 1.4.0

- 1.3.0 (2026-11-24): backloggen, feedback och felrapporter med granskning under *Administration → Support*, öppen GOP
  i webben (Fortsätt titta och spolning fastnar inte), fjärde granskningen av servern, webben på TV och telefon och
  musikspelarens minne, hopp i kön och dåligt nät.
- 1.2.2 och tidigare: se [CHANGELOG.md](../CHANGELOG.md).

## Bara Anton kan göra

**Konton, GitHub och beslut**

- Ge teamet serverns adress utifrån och en API-nyckel med behörigheten *Support* (utan *Bara från hemnätet*), så att
  godkända ärenden kan hämtas.
- Läs den nya formuleringen i `PRIVACY.md` om feedback och felrapporter.
- **Supporttråd på Unraid-forumet:** skapa tråden och skicka länken, så att `<Support>` i `braxhn-tv.xml` och
  `braxhn-tv-nvidia.xml` kan peka dit (i dag pekar den på GitHub-ärenden).
- **Skicka in mallen till Community Applications.**
- **Gör paketet publikt** (containerimagen på GitHub).
- **Slå på Private vulnerability reporting** i repots inställningar på GitHub.
- **Ta bort grenarna `android-engelska` och `windows-prov`** på GitHub (Android-appen på engelska kom i 1.4.0 och
  Windows-appen i 1.4.1). Kontrollera först: 2026-11-27 hade `windows-prov` bara en commit vars ändring redan finns på
  `main` (`fec6612`, samma som iOS-feedbacken), men `android-engelska` hade en ny commit som inte finns på `main`
  (`c5170ae`, Android: bildtoken och nedladdningarnas förlopp per profil) – slå ihop eller flytta den först.
- **CarPlay:** ansök om tillståndet hos Apple om det ska byggas.

**Hårdvara hemma**

- **Kör hårdvaruprovet med NVENC** på Unraid-servern: *Administration → Hårdvaruomkodning → Prova omkodningen* när
  ingen tittar. Skicka en skärmbild, eller diagnostikpaketet (*Hälsokontroll*, `hardware.json` → `probe`). Står det
  *Fungerar inte* för H.264: följ förklaringen och prova igen. Blir 10-bitars HEVC eller 4K långsammare än 1 × vill
  vi veta det. Med grafikkortet är första segmentet fortfarande 2 s – siffrorna avgör om det också kan bli 1 s.
- **Docker-imagen för arm64** är byggd i GitHub Actions men inte provad på en arm-maskin (t.ex. en Raspberry Pi 4/5).

**Riktiga enheter**

- **Windows-appens sovtimer** (den inbyggda spelaren): välj 15 minuter i kugghjulet, spola så att det är drygt en
  minut kvar (eller välj *När avsnittet eller filmen är slut* och spola nära slutet). Syns *Sovtimern pausar om N s*
  bredvid kugghjulet och som text på bilden när raderna är dolda, tonas ljudet och bilden ner de sista 10 sekunderna,
  pausas filmen och kommer volymen tillbaka efteråt? Med *Ljud orört till förstärkaren* och ett AC3/DTS-spår tonas bara bilden ner.
- **Prova iOS-appens nedladdningar per profil** på iPad: installera den nya versionen över den gamla med en
  nedladdad film (filmen ska finnas kvar för samma profil), byt till en barnprofil (ska inte se den), titta en stund
  på en nedladdad film i flygplansläge, slå av flygplansläget (positionen ska synas i webben) och logga ut (frågan,
  sedan borta).
- **iPhone (Safari):** börja på en film, stäng, öppna igen – fortsätter den på rätt ställe direkt? Spola långt fram i
  en film som kodas om och säg ungefär hur länge det tar innan bilden kommer (sedan *Ej utgiven* startar webben om
  strömmen vid målet även i Safari – förut 3–4,5 s; fastnar bilden, hoppar den tillbaka eller syns *Förbereder…* länge
  vill vi veta det).
- **Appen för iPhone, iPad och Apple TV** (bygg med `apple.yml`): Fortsätt titta och spolning långt fram i en omkodad
  film (även med fjärrkontrollen), *Skicka feedback* och *Mina ärenden*, att bilderna kommer tillbaka efter en stund,
  och *Hemma: direkt via …* med reläets adress.
- **Hoppa över av sig själv och kortet *Nästa avsnitt* i appen för iPhone, iPad och Apple TV** (bygg med `apple.yml`):
  slå på *Hoppa över intro* i kontot, spela ett avsnitt med hittat intro och kontrollera *Hoppar över intro… 3*, att
  nedräkningen väntar vid paus, att *Avbryt* fungerar (på Apple TV med fjärrkontrollen: Avbryt ska gå att välja direkt)
  och att introt inte hoppas över igen efter en spolning bakåt. Låt avsnittet ta slut: kortet ska visa bild, *S1 · A2*
  och namnet.
- **Musiken i appen för iPhone och iPad** (bygg med `apple.yml`): spela ett album och lyssna på övergången mellan
  två låtar, med skärmen på och med låst skärm i mer än tre minuter – blir det en paus, och hur lång? Tryck *Nästa*
  nära slutet av en låt (ska starta direkt). Pausa, öppna webben (kön ska stå där på samma ställe), stäng appen helt
  och öppna igen (kön ska stå pausad). Slå på flygplansläget mitt i en låt och vänta: felet ska synas i minispelaren.
- **Expo-appen i Expo Go** på en riktig iPhone och Android-telefon (`apps/expo/README.md`), på svenska och med
  telefonen på engelska:
  - musik med låst skärm i mer än tre minuter, hörlurarnas knappar och omslaget på låsskärmen; nästa och föregående
    låt på låsskärmen, i hörlurarna och i bilens Bluetooth (även med låtradio och när kön är slut), att titel och omslag
    byts med låten, att bytet till nästa låt är kort, och att en bok fortfarande har spola 15/30 s;
  - nedladdning: ladda ner en film (480p) och en ljudbok, slå på flygplansläget, starta om appen (den ska öppna
    *Nedladdat*), titta en stund, slå av flygplansläget och kontrollera att positionen syns i webben; lås också skärmen
    under en nedladdning i några minuter;
  - spolning långt fram i en omkodad film, och *Skicka feedback*.
- **Android-appen utan nät:** ladda ner en film, slå på flygplansläget, spela en stund från *Inställningar →
  Nedladdat för offline*, stäng och spela igen (ska fortsätta där du var), slå av flygplansläget och kontrollera att
  positionen syns i webben. Med en barnprofil med lite tid kvar: filmen ska stoppa med serverns besked utan nät.
- **Android-appens nedladdningar per profil:** installera den nya versionen över 0.7.0 med en nedladdad film
  (filmen ska finnas kvar för samma profil), byt till en barnprofil (ska inte se den), logga ut (frågan, sedan borta),
  och lyssna på en ljudbok i bilen genom en tunnel (positionen ska synas i webben efteråt).
- **Android-appen på Google TV:** spolning med fjärrkontrollen i en omkodad film (fem tryck i rad), *Skicka feedback*
  med fjärrkontrollen, och appen på engelska.
- **Snabbare hemma** med reläets adress: *Mitt konto → Öppna hemadressen* i webben, och apparna (Konto/Inställningar
  visar *Hemma: direkt via …*). Står det ingen hemadress: öppna servern en gång på dess IP-adress eller ange den under
  *Administration → Hemadressen*.
- **Hack i Chrome** med de filer som frös förut (version 1.2.2 eller senare).
- Det som i övrigt kräver riktig hårdvara eller konton står i *Testat och otestat* i README: Chromecast och AirPlay,
  Android Auto, Let's Encrypt med en publik domän, BraXhn Relay på en riktig VPS, riktiga IPTV-leverantörer, passkeys
  på telefon och Windows-appen på en riktig dator.
