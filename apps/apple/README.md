# BraXhn TV för iPhone, iPad och Apple TV

En och samma SwiftUI-app för iOS/iPadOS 16+ och tvOS 16+.

**Funktioner**
- inloggning mot din server
- hem med *Fortsätt titta*
- bibliotek och sök
- serier med säsonger
- hur lång en titel är utan att starta den (`runtime` och `episodeRuntime` från servern, som webben): titelsidan visar
  filmens eller avsnittets längd (*1 h 52 min*) och, när den är påbörjad och inte sedd, *38 min kvar · slutar 21:47*
  (sluttiden efter enhetens 12/24-timmarsval, uppdateras varje minut). En serie visar *3 säsonger · 24 avsnitt · ca
  45 min per avsnitt* (specialavsnitt räknas inte när det finns vanliga säsonger), och avsnittslistan varje avsnitts
  längd och tid kvar. En äldre server utan fälten ger filens längd som förut. Reglerna: `Shared/RuntimeCore.swift`
- val av ljudspår och undertext
- knappen *Hoppa över intro* och *Nästa avsnitt* (på Apple TV visas den i spelarens egna kontroller)
- hoppar över sammanfattning, intro och eftertexter av sig själv när kontot valt det (`autoSkip` i `/playback`, som
  webben och de andra apparna): *Hoppar över intro… 3* med *Avbryt* i tre sekunder, och nedräkningen väntar när filmen
  är pausad. Varje del hoppas över högst en gång per uppspelning, så den som spolar tillbaka in i introt får bara
  knappen. På Apple TV är *Avbryt* den första av spelarens egna knappar (nås med fjärrkontrollen). En nedladdad titel
  (ingen `/playback`) visar bara knappen. Reglerna: `Shared/SkipCore.swift`, testade i `test/apple-skip.test.js`
- nästa avsnitt efter kontots val *Spela nästa avsnitt automatiskt* (`autoNext` i `/playback`, som webben och de
  andra apparna): när avsnittet är slut visas kortet *Nästa avsnitt om … s* med *Spela nu* och *Avbryt* (på Apple TV
  med fokus på *Spela nu*, och fjärrkontrollens Menu är *Avbryt*). 0 s startar nästa direkt. Är valet av visas kortet
  *Nästa avsnitt* utan nedräkning, med *Spela nu* och *Stäng* (Menu = *Stäng*); spelaren stängs bara när det inte finns
  något nästa avsnitt. En äldre server utan `autoNext` ger 8 s som förut, men en nedladdad titel (ingen `/playback`,
  valet okänt) får kortet utan nedräkning – en barnprofil med valet av får aldrig nästa avsnitt av sig självt. Nästa avsnitt förbereds på servern (`/playback?warm=1`,
  samma fråga som uppspelningen) när eftertexterna börjar och under nedräkningen. Reglerna: `Shared/NextCore.swift`.
  Kortet visar också vad som kommer: bild, *S1 · A2* och namnet (`nextEpisode` i `/api/items/:id`, som webben); en
  äldre server eller en nedladdad titel utan nät visar bara rubriken
- förhandsbilder vid spolning (när servern gjort dem, `trickplay` i `/api/items/:id`): spelarens egen tidslinje har
  ingen plats för egna bilder, så bilden för den nya positionen visas en stund efter en spolning och medan strömmen
  startas om vid målet. Arken hämtas med bildtoken. Reglerna: `Shared/TrickCore.swift`, som webben och de andra apparna
- *Tittar du fortfarande?* efter kontots val (`autoNext.stillWatching` i `/playback`, förval 3, 0 = aldrig; som webben och
  Expo-appen): har nästa avsnitt startat av sig självt så många gånger i rad (nedräkningen i slutet, 0 s eller
  eftertexternas hopp), eller har ingen rört något på `stillWatchingMinutes` minuter (150), visar kortet *Tittar du
  fortfarande?* med *Fortsätt titta* (fokus på Apple TV) och *Stäng* i stället för nästa avsnitt, och eftertexterna
  hoppar inte av sig själva. Räkningen börjar om vid tryck på skärmen och reglagen, fjärrkontrollens knappar och yta,
  paus och spolning (inte appens egna spolningar eller spelarens paus i slutet) och när spelaren öppnas. Reglerna:
  `NextCore.stillWatchingDue` och `NextCore.Streak`, testade i `Tests/NextCoreTests.swift` (samma fall som webben)
  och `test/apple-still-watching.test.js`
- sovtimer för video, som webben och Expo-appen: månen i spelarens överkant (iPhone/iPad) eller menyn *Sovtimer* i
  spelarens menyrad (Apple TV, svep nedåt) ger 15, 30, 45 eller 60 minuter, *när avsnittet (filmen) tar slut*, eller
  av. De sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten syns *Sovtimern pausar om … s*, sedan
  pausas filmen 0,3 s före slutet och positionen sparas (Fortsätt titta börjar där). Timern följer med till nästa
  avsnitt i samma spelare. *När avsnittet tar slut* stoppar i stället för nästa avsnitt: eftertexterna hoppar inte,
  nästa avsnitt förvärms inte och *Tittar du fortfarande?* behöver inte fråga. Går en minuttimer ut medan kortet i
  slutet räknar ner stannar nedräkningen. Timerns egen paus räknas inte som att någon rört spelaren. Musikens och
  talets sovtimer (`SleepTimer` i `Listening.swift`) är en egen och påverkas inte. Reglerna: `Shared/SleepCore.swift`,
  testade i `Tests/SleepCoreTests.swift` mot `test/fixtures/sleep.json` (samma fall som webben och Expo-appen,
  `test/apple-sleep.test.js`)
- skärmtiden kvar i spelaren, som webben, Android- och Expo-appen: för en profil med skärmtid och en gräns i dag visar
  iPhone och iPad *12 min kvar idag* i spelarens överkant (*⏱ 12 min kvar* på en smal skärm), Apple TV när filmen är
  pausad, och de sista fem minuterna syns *Skärmtiden tar slut om 4 min* hela tiden. VoiceOver läser upp varningen när
  den syns och när minuten ändras. Tiden följer `screenTime.left` i svaret på framstegen (var tionde sekund medan filmen
  spelar; en äldre server ger `remaining`) och appens egen räkning utan nät; en paus räknas inte, så tiden står still.
  Reglerna: `Shared/ScreenLeftCore.swift`
- tittarstatus som synkas med webben
- musik: nästa låt laddas 30 s före slutet och ligger klar i spelaren (`AVQueuePlayer`), så den startar utan paus. En
  låt som inte går att spela visar *Låten gick inte att spela – provar nästa.* i minispelaren och nästa provas; efter
  tre i rad stannar musiken med en förklaring. Kön delas med webben och Expo-appen (`/api/me/queue`): den sparas vid
  låtbyte, paus, var 20:e sekund och när appen lämnas, visas pausad när appen startar och tas bort med krysset.
  Reglerna: `Shared/MusicQueueCore.swift`
- låttext: knappen med pratbubblan i minispelaren öppnar texten till låten som spelas (`GET /api/music/tracks/:tid/lyrics`,
  samma som webbens låttextpanel). Synkad text följer låten – raden som sjungs markeras och rullas till mitten, och ett
  tryck på en rad spolar dit; rullar man själv följer texten inte med på fyra sekunder (på Apple TV: efter en
  pilknapp). Vanlig text visas som den är, annars *Ingen låttext* eller *Instrumental – ingen text*. Reglerna:
  `Shared/LyricsCore.swift`, testade i `Tests/LyricsCoreTests.swift` mot `test/fixtures/lyrics.json` (samma fall som
  webben och Expo-appen). Inte provat på en riktig enhet.
- AirPlay och bild-i-bild (iPhone/iPad)
- HDR-filer spelas i HDR på enheter som klarar det, annars tonmappar servern
- live-TV: kanaler med logga och *Nu/Sen*, TV-guide, boka inspelning från ett program, inspelningar (spela, ta bort, avboka)
- fotobibliotek (knappar på startsidan, bara de profilen får se – `/api/photos/libraries`): tidslinjen per månad,
  albumen (mapparna) och fotot i helskärm med svep (pilar på iPhone och iPad) mellan fotona; videoklipp spelas i
  spelaren. Reglerna: `Shared/PhotoCore.swift`, testade i `Tests/PhotoCoreTests.swift` (fallen i
  `test/fixtures/photos.json`, samma som Expo- och Android-appen) och statiskt i `test/expo-photos.test.js`
- byt profil (Inställningar → Byt profil) med PIN
- önska filmer och serier som saknas (`/api/requests`, som webbens Önskningar): från Sök när titeln inte finns, under
  Mer (iPhone/iPad) och Inställningar (Apple TV), bara när profilen får önska (`canRequest`). Träffarna visar *Finns
  redan – titta*, statusen eller nedladdningen för en önskad titel, tjänster ni har där den redan finns, eller *Önska*.
  Mina önskemål visar status och förlopp från Radarr/Sonarr (var 20:e sekund medan sidan är öppen) och *Ta bort* för en
  egen väntande; administratören hemma ser allas och kan godkänna, skicka igen och neka. En push om en egen önskan
  (`kind: request`) öppnar sidan med raden markerad. Reglerna: `Shared/RequestsCore.swift`, testade i
  `Tests/RequestsCoreTests.swift` och `test/apple-requests.test.js`
- Min lista: knapp på titelsidan, hylla på startsidan och egen sida
- startsidans hyllor i din ordning från *Anpassa startsidan* i webben (egna samlingar, Kommer snart, Eftersom du såg …, Topprankat, Dagens genre, Fortsätt lyssna med mera – de hyllor servern har)
- bio-läge: trailers före filmen med *Hoppa över* och *Hoppa över alla* (slås på under Mitt konto i webben)
- nattläge och tydligare dialog (spelarens meny, på Apple TV *Ljudläge* i menyraden, eller Inställningar)
- svenska och engelska efter enhetens språk (andra språk får engelska; serverns egna felmeddelanden är svenska)
- barnprofiler: poddarna döljs (servern har inga poddar för barn), och Föräldraöversiktens *Stoppa* eller slut på
  skärmtiden stoppar spelaren med förklaringen *En vuxen stoppade uppspelningen* (pausar ljudböcker likadant)
- långsam start vid omkodning med grafikkort (~10 s till första bilden): spelaren säger att servern förbereder strömmen
  och försöker själv igen med samma ström – ingen ny omkodning startas
- tydliga felmeddelanden: ingen anslutning, fel adress, certifikatfel, för många försök (429), full disk/databasfel
  (507/503 med serverns förklaring) och en server som inte svarar via BraXhn Relay
- nedladdning visas bara för konton som får ladda ner
- nedladdningar (iPhone/iPad) gäller en server och profil, som i Android- och Expo-appen: varje profil har sin mapp
  (`Downloads/<server>-<profil>/`) och lista, så en barnprofil ser inte vad en vuxen laddat ner, och efter profilbyte
  eller utloggning visas bara den nya profilens. Vilken profil som är inloggad sparas per inloggning, så rätt lista
  visas även när servern inte svarar. En nedladdning som blir klar när en annan profil är inloggad hamnar hos den som
  startade den. *Logga ut* frågar först om något laddats ner från servern och tar då bort allt därifrån (alla
  profiler); loggas appen ut för att servern inte godtar inloggningen längre ligger nedladdningarna kvar och syns igen
  när profilen loggar in. När servern svarar tas allt bort om profilen inte får ladda ner längre, och nedladdade
  titlar som profilen inte får se (403) eller som inte finns kvar (404), högst var sjätte timme
- nedladdningar från äldre versioner (en gemensam lista) flyttas till profilen som var inloggad när appen uppdaterades;
  gick det inte att veta får huvudkontot dem (som Android-appen)
- positioner som inte kommer fram (inget nät, serverfel) sparas per server och profil och skickas med `at` när nätet
  kommer tillbaka, när appen kommer till förgrunden och efter nästa lyckade rapport – filmer, avsnitt, ljudböcker och
  poddar. Servern behåller då ett senare framsteg från en annan enhet (för poddar bara när servern tar emot `at`).
  Reglerna: `Shared/OfflineCore.swift`
- skärmtid utan nät (iPhone/iPad): appen sparar profilens senaste skärmtid från servern (`GET /api/screentime` när
  profilen blir känd, `screenTime` i svaret på framstegen) och räknar själv tiden när en nedladdad film spelas och
  framsteget inte kommer fram. Är dagens tid slut eller klockslaget passerat startar filmen inte, eller stoppas med
  samma besked som servern ger. En ny dag gäller den veckodagens gräns och klockslag (`week` i statusen) utan extra tid. Samma regler som
  Android- och Expo-appen (`ScreenClock` i `Shared/OfflineCore.swift`, sparas i `OfflineScreen` i `Offline.swift`).
  Tiden sparas också som en post per uppspelning (`{ id, at, seconds, audio }`, per server och profil; posten växer
  medan filmen spelar och en ny börjar efter en paus på mer än två minuter eller efter en timme) och lämnas in med
  `POST /api/screentime/offline` när nätet kommer tillbaka, på samma ställen som positionerna. Det som svaret listar
  i `done` tas bort ur kön, och svarets `screenTime` gäller sedan. Servern räknar varje sekund en gång, så en post som
  skickas två gånger räknas inte dubbelt (`ScreenLog` i `Shared/OfflineCore.swift`, `PendingScreenTime` i
  `Offline.swift`)
- ljudböcker och poddavsnitt för nedladdning (iPhone/iPad), som Android-appen: *Ladda ner* på ljudbokens sida och i
  poddavsnittets meny (håll inne på raden), bara för konton som får ladda ner. En bok laddas ner med alla sina filer
  (`GET /api/audiobooks/book/:id/offline`, filerna med `offset`), ett avsnitt med play-adressen
  (`/api/podcasts/episodes/:id/play`), i bakgrunden i filmernas session och till profilens mapp
  (`Downloads/<server>-<profil>/b12.0.mp3`, `p7.0.m4a` med ändelsen efter svarets typ, och omslaget). Det nedladdade
  syns under *Nedladdat* överst i Lyssna och i Inställningar → Nedladdat, och spelas från enheten även när servern inte
  svarar; en bok som är nedladdad spelas alltid från enheten. Den börjar där profilen var: en position härifrån som
  väntar på att skickas, annars serverns (högst 4 s väntan), annars den senaste i appen. Positionen går i kön med `at`
  som förut. Skärmtiden utan nät räknas för ljud när profilens regel gäller ljud (`audio` i statusen): starten och
  *Spela* stoppas när tiden är slut, och tiden lämnas in med `audio: true`. Utan rätten att ladda ner, när profilen
  inte får ha boken (403/404, högst var sjätte timme) och vid *Logga ut* tas det bort, och vid profilbyte slutar en
  nedladdad bok spela. Apple TV laddar inte ner: tvOS har ingen beständig lagring för appar (systemet kan tömma
  cachen när appen inte körs) och Apple TV står hemma på nätet, så nyttan är liten. Reglerna:
  `Shared/AudioOfflineCore.swift`, filerna: `Shared/OfflineAudio.swift`, testade statiskt i
  `test/apple-audio-offline.test.js`
- musik för nedladdning (iPhone/iPad), som Expo-appen: *Ladda ner albumet* på albumsidan, bara för konton som får ladda
  ner. Albumet hämtas med `GET /api/music/albums/:id/offline` (en adress med egen mediatoken per låt) i samma
  bakgrundssession och profilmapp som böckerna (`a3.0.flac`, `a3.1.m4a` med ändelsen efter svarets typ, och omslaget)
  och syns under *Musik* i Nedladdat, med förloppet medan det laddas ner. En nedladdad låt spelas från filen i den vanliga
  musikkön (`trackURL` tar filen före `/play`, även för förladdningen), också medan resten av albumet laddas ner. Svarar
  servern inte går kön till nästa nedladdade låt; finns ingen stannar musiken med *Ingen kontakt med servern – bara
  nedladdade låtar spelas utan nät.* `/played` som inte når fram för en nedladdad låt sparas med starttiden och lämnas in
  med `POST /api/music/plays` när servern svarar (`PendingListens`, högst 200 åt gången, inte äldre än 60 dygn).
  Skärmtiden: tiden en fil spelar räknas alltid i appen som ljud (servern räknar bara strömmar) var 15:e sekund och vid
  paus, lämnas in med `POST /api/screentime/offline`, och musiken stannar med skärmtidens besked när tiden är slut –
  före start frågas servern om en vuxen gett mer tid. Borttagning (rätten att ladda ner, 403/404, *Logga ut*) som för
  böckerna. Reglerna: `Shared/MusicOfflineCore.swift` (XCTest i `Tests/MusicOfflineCoreTests.swift`), lyssningarna och
  raden i Nedladdat: `Shared/MusicOffline.swift`, testade statiskt i `test/apple-music-offline.test.js`
  - **Delvis nedladdat album:** en låt som inte går att hämta tar inte bort de andra (en bok gör det fortfarande – den
    behöver alla filer). Låten försöks igen med nya länkar ur `/api/music/albums/:id/offline` högst tre gånger och
    saknas sedan; en låt som inte finns på servern längre saknas direkt. Albumet hamnar i Nedladdat med de låtar som
    finns, *Delvis nedladdat: 9 av 10 låtar* och *Försök igen* (hämtar de saknade; albumet och de klara låtarna ligger
    kvar under tiden). Gick ingen låt att hämta tas albumet bort med ett besked. Avslutas appen mitt i ett album finns de
    klara låtarna kvar, och låtarna som inte har någon uppgift i bakgrundssessionen får nya länkar (`findLost`, 15 s
    efter start; utan nät när servern svarar igen). Reglerna: `AlbumFetch` i `Shared/MusicOfflineCore.swift`
    (XCTest `testDelvisNedladdatAlbum`), appen: `fileFailed`, `relink`, `settle` och `retryAlbum` i `Shared/OfflineAudio.swift`
- Fortsätt lyssna: håll inne en ljudbok eller ett poddavsnitt (Apple TV: håll inne Välj) för *Markera som färdig*,
  *Markera som ej påbörjad* och *Ta bort från Fortsätt lyssna* – på startsidans hylla, i Lyssna (Fortsätt lyssna, alla
  böcker och poddavsnitten) och som knappar på bokens sida. Kortet försvinner direkt och startsidan, Lyssna, boken och
  podden laddas om. Efteråt syns en rad ovanför flikarna med vad som hände och *Ångra* i 8 s (på Apple TV får *Ångra*
  fokus); Ångra gör samma steg som webbens kortmeny och gäller bara inloggningen som gjorde valet. Ta bort behåller
  positionen och boken kommer tillbaka när man lyssnar vidare. Spelas boken eller avsnittet när det markeras som färdigt
  eller ej påbörjat stoppas det utan att positionen sparas. Anropen: `POST /api/audiobooks/book/:id/watched` och `…/continue` och samma för
  `/api/podcasts/episodes/:id` (docs/api.md). Reglerna: `Shared/ListenMenuCore.swift` (XCTest i
  `Tests/ListenMenuCoreTests.swift`), vyerna: `Shared/ListenMenu.swift`, testade i `test/apple-listen-menu.test.js`
- Fortsätt titta: håll inne en film eller ett avsnitt på startsidans hylla (Apple TV: håll inne Välj) för *Markera som
  sedd*, *Markera som osedd* (sedd) eller *Markera som ej påbörjad* (påbörjad) och *Ta bort från Fortsätt titta*, som
  webbens kortmeny. Titelsidan har samma knappar utom *Ta bort* (där gör den samma sak som *ej påbörjad*). Ett avsnitt
  gäller bara avsnittet; *Ta bort* döljer serien i hyllan tills man tittar igen, som i webben. Ångra som för
  Fortsätt lyssna: läget före (sedd och position) tas från kortet, eftersom servern inte skickar det för filmer, och
  efter *Ta bort* skickas positionen ur svaret tillbaka. Fel visas som andra fel i appen. Anropen:
  `POST /api/items/:id/watched` och `…/continue`. Samma kärna (`Shared/ListenMenuCore.swift`, `kind: .item`), hyllan:
  `ContinueShelf` i `Shared/Home.swift`
- feedback och felrapporter (Inställningar → *Skicka feedback* och *Mina ärenden*), som knappen *Feedback* i webben:
  typ, *Gäller* (förvalt efter skärmen du var på), meddelande och teknisk information med *Visa vad som skickas med*.
  *Mina ärenden* visar status och teamets svar, och där svarar du när teamet ber om mer information. Går en film inte
  att spela finns *Rapportera felet* i spelaren. På Apple TV skrivs texten med tvOS tangentbord (eller iPhone och
  diktering). En administratör läser ärendet innan det skickas vidare
- bildtoken (bilder laddas via adress med `?t=`) sparas i nyckelringen per server och profil och förnyas bara när
  mindre än ett dygn är kvar eller servern svarar 401 på en bild (affischer, titelsidans bakgrund, omslag, ljudböcker,
  poddar och kanallogor) – en ny token vid varje start skulle knuffa ut andra apparnas (servern sparar högst 50 per
  användare)
- snabb spolning i en omkodad film: spolar du utanför det som är laddat startar appen om strömmen vid målet, med korta
  segment där (`/playback` med `start` och `prev`, servern stoppar den gamla omkodningen), som webben och de andra
  apparna. Ljudspår, undertext, hastighet och paus behålls. På Apple TV samlas klicken åt höger/vänster: omstarten
  väntar 0,6 s på nästa klick; på iPhone/iPad väntar den 0,3 s (reglaget som drar ger ett hopp var 0,25 s). AVPlayer
  visar inte serverns `X-Seg-Ready`, så appen frågar `GET /api/stream/:id/hls/ready` var 4:e sekund medan filmen
  spelar (som Expo-appen) och använder svaret om det är högst 8 s gammalt och frågades före spolningen. Utan svar
  (äldre server, inget nät) gissar den ur bufferten vad servern redan kodat. Apple TV skickar inte `nhls=1` (då blir Dolby Digital i TS AAC), så appen lägger själv till `xs` i
  strömmens adress och spelaren börjar vid målet (`EXT-X-START`). Reglerna: `Shared/SeekCore.swift`
- *Rapportera felet* även i live-TV-spelaren
- snabbare start: titelns uppgifter och `/playback` hämtas samtidigt (inte efter varandra), och bio-läget (`cinema=1`
  vid start från början) avgör servern – appen frågar inte `/api/me/cinema` först. På Apple TV förbereder servern
  strömmen när fokus stått 0,7 s på *Spela*, *Fortsätt*, *Börja om*, nästa avsnitt eller ett avsnitt
  (`/playback?warm=1`), på iPhone/iPad när titelsidan öppnas – med exakt samma fråga som uppspelningen, så att den
  tar över strömmen. En ström som aldrig används (spelaren stängdes, titeln gick inte att hämta) stoppas med `pid`.
  Ljudspåret på titelsidan är profilens förval (`defaultAudio`) och skickas inte till servern – den väljer profilens
  språk; ett eget val skickas. Samma regler som Android-appen. Reglerna: `Shared/StartCore.swift`, anropen:
  `Shared/Start.swift`
- uppkopplingen utanför hemmet: när servern ser anslutningen som *utanför hemmet* och appen inte går via
  hemadressen mäter appen i bakgrunden hur snabbt servern kan skicka hit (4 MB från `/api/speedtest`, högst 1 s,
  takten efter första tredjedelen – som webben) när appen öppnas, kommer tillbaka och när nätet byts. Under
  uppspelningen ersätts provet av AVPlayers egen mätning (`accessLog`, `observedBitrate`). Takten skickas som `bw`
  till `/playback`, så att servern listar ett startsteg som ryms först (AVPlayer börjar på första varianten) och
  förbereder just det. En mätning gäller i 10 minuter och bara på samma nät; utan färsk mätning skickas inget och
  starten väntar aldrig på provet (då gäller serverns gissning). Förvärmningen och uppspelningen skickar samma `bw`
  (förvärmningens värde i 20 s, även inget). Hemma mäts ingenting. Reglerna: `Shared/BwCore.swift`, anropen:
  `Shared/Bandwidth.swift`

## Bygga och installera (kräver en Mac)

1. Installera **Xcode** (gratis i App Store) och **XcodeGen**:
   ```bash
   brew install xcodegen
   ```
2. Generera projektet:
   ```bash
   cd apps/apple
   xcodegen generate
   open BraXhnTV.xcodeproj
   ```
3. I Xcode, gå till target **BraXhnTV-iOS** (eller **BraXhnTV-tvOS**) → *Signing & Capabilities* och välj ditt **Team**. Det fungerar med ett gratis Apple-ID.
4. Anslut iPhone/iPad med kabel, eller välj din Apple TV under *Window → Devices and Simulators* (para ihop den via *Inställningar → Fjärrappar och enheter* på Apple TV). Tryck **▶ Run**.
5. Starta appen och ange serveradressen, t.ex. `192.168.1.10:8420` eller `https://tv.dindomän.se`.
   Utan `http://`/`https://` provar appen själv: en IP-adress eller ett namn i hemnätet (`tower`, `nas.local`) med
   `http://` och port 8420 först, ett domännamn (t.ex. BraXhn Relay, `tv.dindomän.se`) med `https://` först.
   Via BraXhn Relay fungerar inloggning, strömning, bilder och AirPlay som hemma, men servern ser anslutningen som
   *utanför hemmet* (syns under Inställningar) och kvaliteten kan vara begränsad.

### Hemma men sparad med den publika adressen

Är appen sparad med reläets adress eller en domän och står hemma, frågar den servern efter dess adress på hemnätet och
provar den i bakgrunden (högst 0,8 s) när servern öppnas, när appen kommer tillbaka till förgrunden och när nätet byts.
Svarar den rätt går anrop, filmer, musik och bilder direkt dit – hemmets kvalitet och ingen omväg via reläet – och
*Inställningar* visar *Hemma: direkt via http://192.168.1.10:8420*. Utanför hemmet, eller när hemadressen slutar svara,
används den sparade adressen igen (filmen som spelas fortsätter där den var). Den sparade adressen ändras aldrig.
Nedladdningar på iPhone/iPad hämtas alltid via den sparade adressen, eftersom de fortsätter i bakgrunden, kanske på ett
annat nät. Servern måste känna sin hemadress (se *Hemma men via den publika adressen* i huvud-README).

Första gången frågar iPhone/iPad om appen får hitta enheter i det lokala nätverket. Svarar du nej används alltid den
sparade adressen (ändras under *Inställningar → Integritet och säkerhet → Lokalt nätverk*).

**Säkerhet:** inloggningen, bildtoken och strömlänkar går bara till den sparade adressen eller till en hemadress som
bevisat att den är just den här servern (provet besvaras bara på hemnätet). http provas bara mot adresser i hemnätet,
provet skickas utan inloggning och följer inga omdirigeringar, och byts nätet slutar appen använda hemadressen innan
nästa förfrågan. Koden: `Shared/LocalPick.swift` (valet, bara Foundation) och `Shared/Hemma.swift` (när och vart).

### Raden "Stöd projektet" (bara egna byggen)

Apples regler (App Store Review Guidelines 3.2.1(vi)) tillåter bara donationer till godkända ideella organisationer.
Raden *Stöd projektet* under Inställningar finns därför bara när appen byggs med Swift-flaggan `DONATION_LINK`, som är
**av** som standard. Slå på den i ditt eget bygge genom att lägga till under `settings: base:` i `project.yml`:

```yaml
    SWIFT_ACTIVE_COMPILATION_CONDITIONS: "$(inherited) DONATION_LINK"
```

(eller `xcodebuild … SWIFT_ACTIVE_COMPILATION_CONDITIONS='$(inherited) DONATION_LINK'`). Länken kommer från serverns
`donateUrl` i `/api/status` och visas bara om den är `https://` till paypal.com eller paypal.me – aldrig för
barnprofiler, aldrig på Apple TV och aldrig som en ruta. Sätt inte flaggan i ett bygge som skickas till App Store eller TestFlight.

## CarPlay (musik, poddar och ljudböcker i bilen)

iPhone-appen har en CarPlay-app (`Shared/CarPlay.swift`, reglerna i `Shared/CarPlayCore.swift` med XCTest i
`Tests/CarPlayCoreTests.swift`, statiska kontroller i `test/apple-carplay.test.js`). Fyra flikar:

- **Fortsätt lyssna**: det som ligger i spelaren först, sedan påbörjade ljudböcker och poddavsnitt (`listening` i
  `/api/home`, samma som startsidans hylla).
- **Musik**: Album, Artister, Spellistor (egna och smarta), Favoriter och Nedladdat, och under dem *Spelat nyligen*
  och *Nytt* (`/api/music/:lib/home`). Albumet, artisten och listan visar låtarna med *Blanda* först.
- **Poddar**: *Senaste avsnitten* och prenumerationerna; podden visar avsnitten nyaste först med *Ny*, *Spelad* eller
  tiden kvar. Finns inte för barnprofiler (som i appen).
- **Ljudböcker**: *Fortsätt lyssna* och *Alla böcker*; en bok spelas från där man var.

Raderna har omslag (appens bildhämtning med bildtoken, eller omslaget som sparades med en nedladdning) och högst så
många rader och avsnitt som bilen tillåter (`CPListTemplate.maximumItemCount` och `maximumSectionCount`). Ett tryck
spelar i appens egna spelare (`MusicPlayer` och `SpokenPlayer`), så kön, Fortsätt lyssna, framstegen till servern,
nedladdade filer, låsskärmen och knapparna fungerar som i appen. *Spelas nu* är CarPlays egen (`CPNowPlayingTemplate`)
med hastighet för ljudböcker och poddar, blanda och upprepa för musik och *Kö* för låtarna som kommer. Svarar inte
servern visar flikarna det som är nedladdat (böcker, avsnitt och album). Är appen inte inloggad står *Öppna BraXhn TV på
telefonen och logga in.* i bilen. Video finns inte i CarPlay: Apple tillåter det inte (en film kan bara visas med
AirPlay när bilen står parkerad och bara om biltillverkaren har slagit på det).

**Bilen visar appen först när Apple har gett rätten `com.apple.developer.carplay-audio`.** Utan rätten fungerar appen som
förut – CarPlay-scenen finns i Info.plist men syns inte i bilen. Rätten får inte finnas i signeringen innan Apple gett
den (då stoppar exporten till App Store Connect), så den läggs bara till när repots variabel `CARPLAY_AUDIO` är `1`.
Gör så här:

1. Ansök på <https://developer.apple.com/contact/carplay/> (inloggad med utvecklarkontot): välj **Audio** som typ av
   app och beskriv att BraXhn TV spelar musik, poddar och ljudböcker från ens egen server. Apple svarar via e-post,
   ofta efter några dagar eller veckor.
2. När Apple godkänt: gå till <https://developer.apple.com/account/resources/identifiers/list>, öppna app-id:t
   `net.braxhn.tv`, fliken **Additional Capabilities** (eller *Capabilities*), bocka i **CarPlay Audio App** och spara.
3. Sätt variabeln: GitHub → repot → *Settings → Secrets and variables → Actions → Variables → New repository variable*,
   namn `CARPLAY_AUDIO`, värde `1`.
4. Kör `apple-release.yml` som vanligt. Arkivet signeras då med rätten (raden `com.apple.developer.carplay-audio` läggs
   till i `iOS/BraXhnTV.entitlements` i byggsteget), och exporten skapar en App Store-profil som har den. `apple.yml`
   (jobbet *Arkiv för iPhone/iPad med push-rätten*) kontrollerar att rätten finns när variabeln är `1` och saknas annars.
   Rätten följer med samma signering som push-notiserna, så Push Notifications behöver vara påslaget på app-id:t (det
   slår släppflödet på själv).
5. Prova i bilen med TestFlight-bygget: anslut iPhonen till CarPlay, så syns BraXhn TV bland ljudapparna.

I ett eget Xcode-bygge (t.ex. för CarPlay-simulatorn: *I/O → External Displays → CarPlay* i iPhone-simulatorn) lägger
du till `com.apple.developer.carplay-audio: true` under `entitlements: properties:` i `project.yml` lokalt och kör
`xcodegen generate` – checka inte in raden, variabeln ovan sköter släppflödet. På en riktig iPhone kräver även ett eget
bygge att rätten är påslagen för ditt app-id.

## Om Apples signering

| Konto | Kostnad | Giltighet |
|---|---|---|
| Gratis Apple-ID | 0 kr | Appen fungerar i **7 dagar**, sedan installerar du om från Xcode. Max 3 egna appar per enhet. |
| Apple Developer Program | 99 USD/år | Appen gäller i ett år. Du kan dela den via **TestFlight** med familj och vänner, upp till 100 interna testare. |

**App Store och TestFlight:** se [APPSTORE.md](APPSTORE.md). Workflowet `apple-release.yml` signerar och laddar upp
appen med en nyckel från App Store Connect. iPhone, iPad och Apple TV har samma app-id (`net.braxhn.tv`), så de blir
en app i butiken. En Apple TV-app som installerats från Xcode med det gamla app-id:t (`net.braxhn.tv.appletv`) blir
en ny app – ta bort den gamla.

## Top Shelf på Apple TV

Top Shelf (raden högst upp när appen är markerad på hemskärmen) visar bara den fasta bilden i
`App Icon & Top Shelf Image`, inte *Fortsätt titta*. Ett dynamiskt Top Shelf kräver ett eget tillägg
(TV Top Shelf Extension) som själv hämtar listan från servern. Tillägget kör i en egen process och kommer inte åt
appens inloggning utan en **App Group** eller delad nyckelring – och det kräver att du lägger till den förmågan
under *Signing & Capabilities* för både appen och tillägget, med ett eget app-id för tillägget. Med ett gratis
Apple-ID räcker inte alltid de app-id som får skapas per vecka, och misslyckas signeringen av tillägget går inte
appen att installera alls. Därför är det inte byggt – hellre en app som alltid går att installera.

## Kontrollera att koden bygger

Workflowet `.github/workflows/apple.yml` kompilerar båda målen på GitHubs macOS-maskiner vid varje push, utan signering. Koden är skriven och granskad, men **har inte kompilerats** i miljön där den skapades eftersom Xcode saknades där. Kör workflowet, eller bygg i Xcode, och rätta eventuella kompileringsfel.

Målet `CoreTests` (macOS, XCTest, utan app och simulator) provar de rena kärnorna; i dag musikens kö
(`Shared/MusicQueueCore.swift`, testerna i `Tests/MusicQueueCoreTests.swift`), speltiden före start
(`Shared/RuntimeCore.swift`, `Tests/RuntimeCoreTests.swift`), nästa avsnitt med *Tittar du fortfarande?*
(`Shared/NextCore.swift`, `Tests/NextCoreTests.swift`) och videons sovtimer (`Shared/SleepCore.swift`,
`Tests/SleepCoreTests.swift`, som läser `test/fixtures/sleep.json` i repot). Workflowet kör det i jobbet *Rena
(`Shared/RuntimeCore.swift`, `Tests/RuntimeCoreTests.swift`) och nästa avsnitt med *Tittar du fortfarande?*
(`Shared/NextCore.swift`, `Tests/NextCoreTests.swift`), låttexten (`Shared/LyricsCore.swift`, `Tests/LyricsCoreTests.swift`)
och nedladdad musik (`Shared/MusicOfflineCore.swift` med böckernas `Shared/AudioOfflineCore.swift`,
`Tests/MusicOfflineCoreTests.swift`) och förhandsbilderna vid spolning (`Shared/TrickCore.swift`, `Tests/TrickCoreTests.swift`,
som läser `test/fixtures/trickplay.json`). Workflowet kör det i jobbet *Rena
kärnor*, och lokalt: `xcodegen generate && xcodebuild -project BraXhnTV.xcodeproj -scheme CoreTests -destination
platform=macOS test`. En ny kärna läggs till under `sources` i målet i `project.yml`.

Valet av hemadress (`LocalPick`), Feedbacks regler (`FeedbackCore` i `Feedback.swift`),
de sparade bildtoken (`ImageTokenBook` sist i `AppModel.swift`), spolningen (`SeekCore`) och nedladdningarna per profil
med kön för positioner och skärmtiden utan nät (`OfflineCore.swift`) är rena typer utan nät och
vyer, så att ett testmål kan läggas till för dem utan att något annat behöver ändras. `test/apple-i18n.test.js` (Node,
utan Xcode) kontrollerar att varje svensk text i koden har en engelsk rad i `en.lproj/Localizable.strings` och att
Feedbacks områden är serverns; `test/apple-seek.test.js` att spolningens gränser och frågan till `/hls/ready` är
desamma som i Expo- och Android-appen; `test/apple-offline.test.js` att nedladdningarnas, köns och skärmtidens regler
är Android-appens och att appen använder dem (profilens lista, utloggningen, kön med `at`, skärmtiden i
nedladdningsspelaren, serverns besked och kön som lämnar in tiden utan nät); `test/apple-next.test.js` att nästa
avsnitt följer kontots val med webbens regler och förvärms med samma fråga; `test/apple-screenleft.test.js` att tiden
kvar och varningen räknas och skrivs som i webben och Android-appen; `test/apple-bw.test.js` att uppkopplingen mäts
som i webben, bara utanför hemmet, och att förvärmningen och uppspelningen skickar samma `bw`. `test/apple-music.test.js` att musikens
förladdning, fel och kö följer Expo-appens och serverns regler och att spelaren använder dem; `test/apple-music-offline.test.js`
att nedladdad musik följer Expo-appens regler (filen i kön, nästa nedladdade låt utan nät, lyssningar och skärmtid). Nästa avsnitt (`NextCore.swift`) och tiden kvar
(`ScreenLeftCore.swift`) och uppkopplingen (`BwCore.swift`) är också rena typer.
