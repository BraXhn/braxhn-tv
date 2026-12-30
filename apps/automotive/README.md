# BraXhn TV för Android: bilen (Polestar 4) och Google TV

En Kotlin-app (Jetpack Compose och Media3/ExoPlayer) för bilar med **Android Automotive OS med Google inbyggt**, som Polestar 2/3/4 och Volvo. Samma app fungerar på **Google TV / Android TV** (Chromecast med Google TV, Nvidia Shield, TV-apparater från Sony/Philips/TCL m.fl.) och på vanliga Android-telefoner och surfplattor.

**På Google TV:** installera APK:n (t.ex. med *Downloader*-appen eller `adb install`). Appen syns med en banner på startsidan och styrs med fjärrkontrollen – det som har fokus får en vit ram.

> **Android Auto ≠ Android Automotive.** Android Auto (telefonen speglad till bilskärmen) tillåter inte video alls. Polestar 4 kör Android Automotive OS, där parkerade videoappar är tillåtna.

**Android Auto (telefonen i bilen):** med appen installerad på telefonen syns BraXhn TV bland mediaapparna i Android Auto, med flikarna *Musik*, *Ljudböcker* och *Poddar* (bara ljud – video är inte tillåtet i Android Auto). En app som inte kommer från Google Play visas bara om du slår på *Okända källor*: öppna Android Auto-inställningarna på telefonen, tryck tio gånger på *Version* för att låsa upp utvecklarinställningarna och välj ⋮ → *Utvecklarinställningar* → *Okända källor*. Logga in i appen på telefonen först.

**Google TV – Fortsätt titta:** appen lägger det du håller på med i systemets rad *Fortsätt titta* (Watch Next) när startsidan öppnas. Google TV visar raden bara för appar som Google har godkänt, så för en sideloadad app syns den troligen inte (äldre Android TV-startsidor brukar visa den). Inget annat påverkas om den inte syns.

**Funktioner**
- stor sidomeny anpassad för bilskärmar
- hem med *Fortsätt titta*
- bibliotek och sök
- serier med säsonger
- **speltid före start** på titelsidan: längd, säsonger och avsnitt, tid kvar och när filmen slutar (se nedan)
- val av ljud och undertext
- *Hoppa över sammanfattning*, *Hoppa över intro* och *Nästa avsnitt* under eftertexterna, och kontots val att hoppa över dem av sig självt
- nästa avsnitt efter kontots val *Spela nästa avsnitt automatiskt* (se *Nästa avsnitt* nedan)
- tittarstatus
- **live-TV och inspelningar** (HDHomeRun/IPTV)
- **TV-guide i rutnät** (D-pad: upp/ned mellan kanaler, vänster/höger mellan program – vid kanten bläddrar guiden en timme), filter för favoriter och kanalgrupper, programrutan med *Titta live*, *Från början*, *Spela (catch-up)*, *Spela in* och *Lägg till i favoriter* (per profil)
- **kanalbyte** i live-spelaren med upp/ned (när spelarens knappar är dolda), CH+/CH− och **sifferknapparna** (kanalnumret väljs 1,5 s efter sista siffran)
- **IPTV-filmer och serier** (Xtream) som hyllor under Live-TV, med Fortsätt titta
- **fotobibliotek** (knappar på startsidan, bara de profilen får se): tidslinjen per månad, albumen (mapparna) och fotot i helskärm med svep eller fjärrkontrollens pilar; videoklipp spelas i spelaren. Reglerna: `PhotoCore.kt`, testade i `PhotoCoreTest.kt` (fallen i `test/fixtures/photos.json`, samma som Expo- och iPhone-appen)
- **inspelningar** i flikarna *Kommande*, *Pågår* (titta medan den spelas in) och *Inspelat* med **Hoppa över reklam**
- **egna betyg** (tryck på en stjärna, igen för en halv, en gång till för att ta bort), **extramaterial** och **temamusik** (enligt *Mitt konto* i webben, låg volym, tonas ut) på titelsidan
- **repliksökning**: fliken *Repliker* i sökningen spelar från strax före repliken
- **familjefiltret** och **syntolkning** visas i spelaren; markerade scener hoppas över. *Synka automatiskt* i undertextmenyn för undertextfiler
- byte av ljudspår och undertexter under uppspelning, kapitel. Titelsidan väljer ljudspåret efter profilens språk (`defaultAudio` i titelns svar, som webben), inte filens förvalda spår; väljer man inget eget låter appen servern välja, så att förvärmningen och uppspelningen får samma ström (`StartCore.titleAudio`/`playAudio`)
- **snabb spolning i omkodade filmer**: spolar du utanför det som är laddat startar spelaren om strömmen där du spolade till, med korta stycken där, så att bilden kommer på ungefär en sekund i stället för 3–4 (se nedan)
- musik, **ljudböcker och poddar i bilens mediaspelare** (får användas under körning)
- offline-nedladdning av filmer, avsnitt, ljudböcker, poddavsnitt och **musikalbum** (se *Nedladdat och utan nät*)
- **låttext** till låten som spelas: *Låttext* i sidomenyn medan en låt spelas. Synkad text följer låten (raden markeras 0,2 s före sin tid, rullar du själv följer den inte på 4 s) och ett tryck på en rad spolar dit, som webben och Expo-appen. I bilen bara när bilen står still. Reglerna: `LyricsCore.kt` (JVM-test i `LyricsCoreTest.kt` mot `test/fixtures/lyrics.json`)
- **byt profil** i hushållet (PIN eller huvudkontots lösenord när servern kräver det)
- **Min lista** på titelsidan och som hylla på startsidan
- startsidans hyllor i den ordning du valt i webben (*Anpassa startsidan*), även *Fortsätt lyssna* (spelas i ljudspelaren), *Kommer snart*, *Eftersom du såg …*, egna samlingar m.fl.
- **menyn i *Fortsätt titta***: knappen ⋮ under kortet (eller långtryck på kortet) ger *Markera som sedd*, *Markera som ej påbörjad* (eller *osedd*) och *Ta bort från Fortsätt titta*, med *Ångra* (se nedan)
- **menyn i *Fortsätt lyssna***: knappen ⋮ under kortet (eller långtryck på kortet) ger *Markera som färdig*, *Markera som ej påbörjad* och *Ta bort från Fortsätt lyssna*, med *Ångra* (se nedan)
- **bild-i-bild** på telefon och surfplatta (knappen i spelaren eller hemknappen) och **uppspelningshastighet** 0,75–2×
- **bio-läge**: trailers och förfilm före filmen med *Hoppa över* när det är påslaget under *Mitt konto → Bio-läge* i webben
- **nattläge och tydligare dialog** (Inställningar eller ljudmenyn i spelaren; servern filtrerar ljudet)
- Android Auto (ljud) och Google TV:s *Fortsätt titta*, se ovan
- **feedback och felrapporter** under *Inställningar* med *Mina ärenden* (se *Feedback* nedan)
- **på Google TV: bitström till förstärkaren** (Dolby Digital, Dolby Digital Plus/Atmos, DTS/DTS-HD, Dolby TrueHD spelas orört när förstärkaren tar emot formatet), **HDR10/HDR10+/HLG/Dolby Vision** direkt när TV:n klarar det och **automatisk bildfrekvensväxling** (*Inställningar → Bild och ljud på TV:n*: Av / Bara bildfrekvens / Bildfrekvens och upplösning)
- i bilens mediaspelare och Android Auto: flikarna Musik, Ljudböcker och Poddar (och *Nedladdat* med nedladdade ljudböcker, poddavsnitt och album, även utan nät), **Stationer** (låtradio och stationer från serverns ljudanalys), *Radio: artist* överst på varje artistsida, sökning i musik, ljudböcker och poddar och **röststyrning** ("Hey Google, spela … på BraXhn TV" spelar bästa träffen: låten med sitt album, ett album, en ljudbok eller poddens senaste avsnitt)

Appen frågar enheten vilka format den avkodar själv, och servern väljer sedan direkt, remux eller omkodning. Spelaren väntar upp till 60 s på servern, så en omkodning med grafikkort som tar några sekunder att komma igång startas inte om.

**Snabbare start:** spelaren frågar `/playback` samtidigt som titelns uppgifter (`/api/items/:id`) i stället för efter dem och `/api/me/cinema` – frågan behöver inget ur titelns svar (ljudspår och bildundertext kommer från titelsidan, textundertexter väljer spelaren själv, och bio-läget avgör servern: `cinema=1` skickas vid start från början, och servern ger trailers bara för filmer när bio-läget är på). Står fokus kvar en stund (0,7 s) på *Spela*, *Fortsätt*, *Börja om*, nästa avsnitt eller ett avsnitt i listan på Google TV ber appen servern starta strömmen redan då (`/playback?warm=1`, samma fråga som uppspelningen, högst var 15:e sekund per titel och val) – inte för varje knapp man rör sig förbi med fjärrkontrollen. Servern tar över den förvärmda strömmen bara om uppspelningen ger exakt samma ström (kvalitet, ljudspår, adress via hemadressen eller reläet); annars startas en ny, aldrig fel. En ström som aldrig används (spelaren stängd innan titeln kommit, titeln gick inte att hämta) stoppas. Reglerna: `StartCore.kt` (JVM-test i `StartCoreTest.kt`), anropen i `Start.kt`. Uppmätt mot en lokal server med 60 ms fördröjning per anrop: svaret på `/playback` 205–225 ms → cirka 75 ms, och första segmentet av en omkodning cirka 280 ms efter *Spela* när strömmen förvärmts (600–1100 ms utan, på en hårt belastad maskin).

**Uppkopplingen utanför hemmet:** utanför hemmet (inte hemadressen, och servern ser inte förfrågan som hemma) mäter appen hur snabbt servern kan skicka hit och skickar det som `bw` (kbit/s) till `/playback`. Servern listar då steget som ryms först, förstartar det och kodar om en fil som annars skulle remuxas men inte ryms i nätet; utan mätning gäller serverns gissning som förut. Provet är som webbens: 4 MB från `/api/speedtest`, avbrutet efter 1 s, takten räknad efter första tredjedelen. Det görs i bakgrunden efter provet om appen är hemma (när servern öppnas, appen kommer tillbaka och nätet byts – inte för musiktjänsten ensam) och gäller i 10 minuter; under uppspelningen tar spelarens egen mätning på riktiga segment över (ExoPlayers `DefaultBandwidthMeter`), och byts nätet glöms mätningen. Finns ingen färsk mätning när fokus står på *Spela* förvärms inget den gången (servern kan inte förutse valet utan `bw`) och appen mäter i stället; startar uppspelningen utan mätning väntar den högst 1,5 s på en. Förvärmningen och uppspelningen skickar samma `bw` (appen minns förvärmningens värde i 30 s), annars tar servern inte över strömmen. Reglerna: `BwCore.kt` (JVM-test i `BwCoreTest.kt`, också mot en lokal server strypt till 2, 5 och 20 Mbit/s: mätt inom 3 % på cirka 1,2 s), anropen i `Bandwidth.kt`. Uppmätt mot en lokal server bakom en proxy strypt till 5 Mbit/s: en fil på 8 Mbit/s som utan `bw` direktspelas startar med `bw` som omkodning med 480p först i listan.

**Nästa avsnitt:** spelaren följer kontots uppspelningsval i `/playback` (`autoSkip` och `autoNext`), som webben och Expo-appen. Knapparna *Hoppa över sammanfattning*, *Hoppa över intro* och *Nästa avsnitt* (den första minuten av eftertexterna) visas när delen spelas; har kontot valt att hoppa över delen står *Hoppar över intro… 3* med *Avbryt* bredvid knappen i tre sekunder (väntar medan filmen är pausad), och en del som avbrutits eller redan hoppats över hoppas inte över igen. När eftertexterna börjar ber appen servern förbereda nästa avsnitt (`/playback?warm=1`, samma fråga som uppspelningen av nästa avsnitt, högst var 15:e sekund), så att det startar utan en ny omkodning från noll. När avsnittet är slut, som webben och Expo-appen: med *Spela nästa avsnitt automatiskt* på visas kortet *Nästa avsnitt om 8 s* med *Spela nu* och *Avbryt* (nedräkningen följer kontots val, 0–60 s, 0 = nästa avsnitt direkt, och nästa avsnitt hålls förberett medan den går); med valet av visas kortet *Nästa avsnitt* utan nedräkning, med *Spela nu* och *Stäng* – inget startar av sig självt. Finns inget nästa avsnitt stängs spelaren. Kortet visar vad som kommer: avsnittets bild (med appens bildtoken, som andra bilder), *S1 · A2* och namnet, ur `nextEpisode` i `/api/items/:id` – en äldre server eller en nedladdad titel utan nät ger bara seriens namn som förut (`NextCardCore.kt`, JVM-test i `NextCardCoreTest.kt`, samma fall som Expo-appens `nextCard`). På Google TV hamnar fokus på *Spela nu*, så att OK startar nästa avsnitt och pilen åt höger når *Avbryt*. *Avbryt* och *Stäng* lämnar spelaren kvar i slutet; spelar man igen försvinner kortet. Nedräkningen väntar medan appen ligger i bakgrunden. **I bilen** visas inget kort – föraren ska inte få något nytt att läsa, och bilen pausar själv när den rullar (*Körning*) – utan nästa avsnitt startar direkt när valet är på, och spelaren stängs när det är av. En äldre server utan `autoNext` ger kortet med 8 s. **Tittar du fortfarande?** Som webben och Expo-appen: har nästa avsnitt startat av sig självt så många gånger i rad som kontot valt (`autoNext.stillWatching`, *Mitt konto → Uppspelning*, förval 3; 0 = aldrig), eller har ingen rört något på `stillWatchingMinutes` minuter (150), visar kortet i slutet *Tittar du fortfarande?* med *Fortsätt titta* (fokus på Google TV) och *Stäng* i stället för nedräkningen, och eftertexternas automatiska nedräkning startar inte. Räkningen gäller över avsnitten så länge appen kör och börjar om vid varje knapp på fjärrkontrollen, tryck på skärmen (`MainActivity`) och paus eller spolning i spelarens kontroller (`SeekingPlayer`) – inte vid appens egna hopp eller pausen i slutet. I bilen stängs spelaren i stället för kortet. En äldre server utan fälten frågar aldrig. Reglerna: `SkipCore.kt` (JVM-test i `SkipCoreTest.kt` och `StillWatchingTest.kt`, samma fall som Expo-appens `skipcore.ts` och webbens `autoskip.js`; `StillWatchingTest.kt` läser `test/fixtures/still-watching.json`, som `test/android-still-watching.test.js` räknar fram med webbens regel).

**Förhandsbilder vid spolning:** när servern gjort förhandsbilder för titeln (`trickplay` i `/api/items/:id`) visas bilden för platsen ovanför tidslinjen medan någon spolar – också med fjärrkontrollens pilar på Google TV – och en stund efter, liksom medan strömmen startas om vid målet. Arken hämtas med bildtoken (högst tre i minnet). Reglerna: `TrickCore.kt` (JVM-test i `TrickCoreTest.kt`, som läser `test/fixtures/trickplay.json`; `test/expo-trickplay.test.js` jämför fallen med webben och Expo-appen), kopplat i `PlayerScreen.kt`.

**Sovtimer:** månen i spelarens övre rad (inte i bild-i-bild) ger samma val som webben och Expo-appen: *15/30/45/60 minuter*, *När avsnittet (filmen) tar slut* och *Stäng av sovtimern*. Knappen visar minuterna kvar eller *slut*. De sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten syns *Sovtimern pausar om … s* (även när kontrollerna är dolda), och 0,3 s före slutet pausas filmen – positionen skickas direkt, så Fortsätt titta börjar där. Timern följer med till nästa avsnitt (en minuttimer räknar vidare från samma klockslag). *När avsnittet tar slut* stoppar i stället för nästa avsnitt: eftertexternas nedräkning startar inte, nästa avsnitt förvärms inte, och *Tittar du fortfarande?* behöver inte fråga (också i bilen stannar spelaren i slutet). Går en minuttimer ut medan kortet i slutet räknar ner stannar nedräkningen; kortet står kvar med *Spela nu* och *Stäng*. Timerns paus går direkt till spelaren och räknas inte som aktivitet för *Tittar du fortfarande?*. Reglerna: `SleepCore.kt` (JVM-test i `SleepCoreTest.kt`, som läser `test/fixtures/sleep.json`; `test/android-sleep.test.js` jämför fallen med webbens `sleep.js` och Expo-appens `sleepcore.ts`). Musikens sovtimer (`MusicService.kt`) använder samma nedtoning.

**Spolning i en omkodad film:** spelaren startar om strömmen vid målet (`/playback` med `start=` och `prev=<förra strömmens pid>`) i stället för att vänta på att servern kodar ett helt sexsekundersstycke, som webbspelaren. Servern stoppar den gamla omkodningen direkt. Ljudspår, undertext, hastighet och paus behålls, och adressen är den som gäller just då (hemadressen hemma). Ingen omstart när målet redan är laddat, när servern har det klart eller kodar det (`X-Seg-Ready` i segmentens svar), när stycket redan är kort, nära slutet och innan första bilden visats. Alla spolningar går samma väg: tidslinjen, snabbspolning och fjärrkontrollens media- och pilknappar (via `SeekingPlayer` runt ExoPlayer), kapitel, *Hoppa över intro* och familjefiltrets överhoppade scener. Fjärrkontrollens steg (snabbspola framåt/bakåt) samlas: omstarten väntar 0,6 s på nästa tryck och tidslinjen visar målet under tiden, så fem tryck blir en omstart. Reglerna: `SeekCore.kt` (JVM-test i `SeekCoreTest.kt`). Remux, direktuppspelning, live-TV och nedladdat påverkas inte.

**Barnprofiler:** poddar visas inte (servern stänger dem för barn), och när en vuxen trycker *Stoppa* i Föräldraöversikten stannar filmen inom ungefär tio sekunder med beskedet *En vuxen stoppade uppspelningen*. Samma sak när skärmtiden tar slut, med serverns förklaring – även utan nät för en nedladdad titel (se *Nedladdat och utan nät*).

**Skärmtiden i spelaren:** för en profil med skärmtid och en gräns idag visar spelarens överkant *12 min kvar idag* (*⏱ 12 min kvar* på en smal telefon, *1 h 5 min* från en timme), som webben. De sista fem minuterna blir texten gul och en rad under den säger *Skärmtiden tar slut om 4 min*; raden läses upp av TalkBack när minuten ändras. Tiden kommer från serverns svar på framstegen (`screenTime.left`, det som tar slut först av dagens tid och sluttiden; en äldre server utan `left` ger `remaining`) var tionde sekund medan filmen spelar, och direkt när spelaren öppnas från den senast kända statusen. Utan nät räknar appen själv (`ScreenGate`). En paus räknas inte: inga rapporter skickas och tiden kvar står still. **I bilen** visas bara tiden kvar (gul de sista minuterna), ingen varningsrad och ingen uppläsning – bilen spärrar appen och pausar filmen när den rullar (*Körning*), och föraren ska inte få något nytt att läsa. Reglerna: `ScreenLeftCore.kt` (JVM-test i `ScreenLeftCoreTest.kt`, samma fall som webben).

**Menyn i Fortsätt lyssna:** varje ljudbok och poddavsnitt i hyllan *Fortsätt lyssna* på startsidan har knappen ⋮
under kortet, bredvid *Ladda ner* (på Google TV: pil ned från kortet och sedan åt höger; långtryck på OK eller på
skärmen öppnar också menyn). Valen är *Markera som färdig* (boken räknas som utläst, avsnittet som lyssnat),
*Markera som ej påbörjad* (positionen nollställs) och *Ta bort från Fortsätt lyssna* (positionen finns kvar och posten
kommer tillbaka när man lyssnar vidare). Kortet försvinner direkt och startsidan laddas om. En rad överst i hyllan
säger vad som hände, med *Ångra*; på Google TV får *Ångra* fokus, och raden försvinner tio sekunder efter att fokus
lämnat den (eller efter tio sekunder på en pekskärm). Ångra skickar tillbaka läget servern gav före ändringen (`prev`),
som webbens kortmeny. Går anropet inte igenom kommer kortet tillbaka och felet visas. I bilen
gäller samma som för resten av appen: bilen spärrar appen när den rullar (se *Körning*). Anropen:
`POST /api/audiobooks/book/:bid/watched` och `…/continue`, samma för `/api/podcasts/episodes/:eid` (docs/api.md, i
`test/contracts/apps.json`). Reglerna: `ListenMenuCore.kt` (JVM-test i `ListenMenuCoreTest.kt`), vyn i `Extras.kt`.

**Menyn i Fortsätt titta:** varje film och avsnitt i hyllan *Fortsätt titta* på startsidan har knappen ⋮ till höger
under kortet (på Google TV: pil ned från kortet; långtryck på OK eller på skärmen öppnar också menyn). Valen är samma
som i webbens kortmeny: *Markera som sedd*, *Markera som ej påbörjad* (positionen nollställs; för en sedd film man ser
om heter valet *Markera som osedd*) och *Ta bort från Fortsätt titta* (positionen nollställs utan att titeln räknas som
sedd; för ett avsnitt döljs serien tills man tittar på den igen). Kortet försvinner direkt och startsidan laddas om,
och Google TV:s egen rad Fortsätt titta följer med. Raden med *Ångra* fungerar som i *Fortsätt lyssna*. Servern skickar
inte läget före ändringen för filmer, så Ångra skickar tillbaka kortets markering och position (`/watched` och sedan
`/continue` med `hide: false` och positionen), som webben; efter *Ta bort* används positionen i serverns svar. Titelsidans
knapp *Markera sedd/osedd* finns kvar. I bilen spärrar bilen appen när den rullar (se *Körning*). Anropen:
`POST /api/items/:id/watched` och `POST /api/items/:id/continue` (i `test/contracts/apps.json`). Reglerna:
`WatchMenuCore.kt` (JVM-test i `WatchMenuCoreTest.kt`), vyn i `Extras.kt` (`WatchMenu`, `WatchShelf`).
**Speltid före start:** titelsidan visar hur lång titeln är utan att man startar den: *1 h 52 min* för en film eller ett avsnitt, *3 säsonger · 24 avsnitt · ca 45 min per avsnitt* för en serie. Är filmen eller avsnittet påbörjat (mer än 30 s, samma gräns som *Fortsätt*) och inte sett står *38 min kvar · slutar 21:47* under; klockslaget följer enhetens 24-timmarsinställning (*9:47 PM* med 12-timmarsklocka) och uppdateras medan sidan är öppen. Avsnittslistan visar längd och tid kvar (utan sluttid), och filmkorten i hyllorna längden efter året – samma vyer på Google TV, telefonen och i bilen (bilen spärrar appen när den rullar, se *Körning*). Längden är serverns `runtime` (filmer och avsnitt) och `episodeRuntime` (seriens median), avrundad till närmaste minut; tid kvar = `runtime − position`, avrundad uppåt. Säsonger och avsnitt räknas ur seriens avsnitt utan specialavsnitt när det finns vanliga säsonger (som webben), annars `seasons` och `episodes`. Okänd längd visar ingenting, och en äldre server utan `runtime` ger filens `duration` som förut. Reglerna: `RuntimeCore.kt` (JVM-test i `RuntimeCoreTest.kt`, med midnatt, sommartid och vintertid), texterna i `strings.xml` (svenska och engelska).

## Nedladdat och utan nät

Nedladdade filmer och avsnitt spelas från filen under *Inställningar → Nedladdat för offline*, även helt utan nät.
Ljudböcker och poddavsnitt laddas ner med *Ladda ner* under kortet i *Fortsätt lyssna* på startsidan, eller med knappen
*Ladda ner* bredvid sovtimern när boken eller avsnittet spelas i bilens mediaspelare, Android Auto eller aviseringen.
Musik laddas ner per album med *Ladda ner albumet* på samma plats när en låt ur albumet spelas (se *Musik* nedan).

- **Per profil:** det nedladdade gäller den server och profil som laddade ner det (en mapp per server och profil), som
  i Expo-appen. En barnprofil på samma telefon ser inte vad en vuxen laddat ner, och tvärtom – inte heller en
  nedladdning som pågår: förloppet och felen gäller profilen, så två profiler kan ladda ner samma titel samtidigt.
- **Utloggning:** *Logga ut* frågar först när något är nedladdat från servern, och tar sedan bort allt nedladdat från
  servern (alla profiler) – det går att ladda ner igen efter inloggningen. Väntande positioner skickas innan.
  Blir inloggningen ogiltig (servern svarar 401) tas inget bort; det syns igen när samma profil loggar in.
- **När servern svarar igen:** får kontot inte ladda ner längre tas allt som profilen laddat ner bort. Nedladdade
  titlar som profilen inte får se längre eller som inte finns kvar (servern svarar 403 eller 404) tas bort, högst var
  sjätte timme. *Nedladdat för offline* säger vad som togs bort.
- **Nedladdningar från appversion 0.7.0 och äldre** (en gemensam lista) flyttas vid uppdateringen till den profil som
  var inloggad – så fort servern har sagt vilken profil det är. Till dess visas de som förut för samma inloggning, även
  utan nät. Var ingen inloggad, eller byttes inloggningen innan servern hann svara, får huvudkontot dem (`owner` i
  `/api/profiles`) när någon i hushållet loggar in. Inga filer tas bort vid uppdateringen.

- **Var du är:** med nät skickas positionen till servern som vanligt. Svarar servern inte sparas positionen i appen,
  per server och profil, med tidpunkten (`at`), och skickas i ordning när nätet är tillbaka, när appen öppnas och efter
  nästa lyckade anrop. En senare position från en annan enhet vinner, och en position som redan kommit fram räknas inte
  två gånger. *Spela* där börjar där du slutade.
- **Ljudböcker och poddavsnitt:** en bok laddas ner med alla sina filer (`GET /api/audiobooks/book/:id/offline`, en
  fil per ljudfil med var den börjar i boken, `offset`), ett poddavsnitt med sin play-adress. Systemets
  nedladdningshanterare hämtar filerna till profilens mapp, och bilden sparas bredvid. De spelas i ljudspelaren
  (`MusicService.kt`) från filerna, även i bilens mediaspelare och Android Auto: under *Ljudböcker* och *Poddar* som
  vanligt, och i mappen *Nedladdat* i roten, som är det enda som syns när servern inte svarar. Sökningen hittar det
  nedladdade utan nät. Med nät börjar boken på serverns position (den kan vara från webben), utan nät där den slutade
  i appen; väntar en position härifrån på att skickas gäller den. Kommer positionen inte fram (tunnel, dålig täckning)
  läggs den i samma kö och skickas med tidpunkten (`at`) senare, för böcker och poddar som för filmer. Utan rätten att
  ladda ner visas ingen knapp, och servern svarar 403 för böcker; appen kontrollerar rätten även för poddar (deras
  play-adress gör det inte).
- **Musik:** när en låt spelas står *Ladda ner albumet* bredvid sovtimern i bilens mediaspelare, Android Auto och
  aviseringen på telefonen och Google TV (bara med rätten att ladda ner; knappen visar förloppet och sedan *Albumet
  är nedladdat*). Knappen sitter där för att appens egna vyer inte har någon musik – album finns bara i
  mediaspelarens bläddring – och knappen vid det som spelas redan används för böcker och poddar och fungerar i alla
  mediaspelare. Knappar på en mapp i bläddringen (Android Autos *custom browse actions*) finns inte i alla bilar och
  har inte provats. Albumet hämtas med `GET /api/music/albums/:aid/offline` (en mediatoken per låt, servern kodar om format som
  enheten inte spelar direkt) till profilens mapp, en fil per låt, med omslaget bredvid. Nedladdade album står i
  mappen *Nedladdat* (samma mapp-id som under *Album*, så albumet fungerar likadant med och utan nät) och under
  *Inställningar → Nedladdat för offline* med *Spela* (hela albumet från första låten) och *Ta bort*.
  - **Samma kö:** en nedladdad låt spelas från filen var den än står i kön (album, spellista, favoriter, sökning) –
    också medan resten av albumet laddas ner: varje låt kan spelas så fort den är hämtad.
  - **Utan nät:** albumet byggs från det som finns på enheten, och när en låt inte går att hämta (servern svarar inte)
    går kön till nästa nedladdade låt; med upprepning börjar den om från början. Finns ingen visas *Ingen kontakt med
    servern – bara nedladdade låtar spelas utan nät.* Ett svar från servern (t.ex. skärmtiden) eller en trasig fil
    hoppas inte över.
  - **Lyssningar:** servern räknar en lyssning när en låt startar (`POST /api/music/tracks/:tid/played`). Svarar den
    inte och låten spelas från en fil sparas lyssningen med starttiden och lämnas in med `POST /api/music/plays` när
    servern svarar igen (samma kö som positionerna, högst 200 per anrop). Samma låt inom 30 s räknas en gång, högst
    2000 sparas, och lyssningar äldre än 60 dagar skickas inte (servern hoppar över dem). En äldre server utan anropet
    (404) får inga fler försök förrän appen startas om; lyssningarna finns kvar.
  - **Skärmtid:** servern räknar musik medan strömmen hämtas, men ser inte när en fil spelas. Tiden en nedladdad låt
    spelar räknas därför i appen som ljud (`audio: true`), var 15:e sekund och vid paus, och lämnas in med
    `POST /api/screentime/offline` – med nät direkt, annars senare. Är tiden slut (enligt senaste statusen och det som
    räknats i appen) pausas spelaren med samma besked som servern ger, och en nedladdad låt startar inte.
  - **Filändelse:** filerna laddas ner som `a<album>.<n>.audio` och får rätt ändelse (`.mp3`, `.flac`, `.m4a`, `.opus`
    …) efter filens första byte, i andra hand svarets Content-Type – som Expo-appen. Detsamma gäller nya nedladdningar
    av ljudböcker och poddavsnitt; äldre nedladdningar behåller `.audio` (ExoPlayer känner igen formatet ändå).
  - **Delvis nedladdat:** en låt som systemets nedladdningshanterare inte får hem tar inte bort albumet (en bok gör det
    fortfarande – den behöver alla filer). Låten försöks igen med en ny länk ur `/api/music/albums/:aid/offline`
    (tokenen är kortlivad) högst tre gånger och saknas sedan; en låt som inte finns på servern längre saknas direkt.
    Albumet blir klart med de låtar som finns och står under *Inställningar → Nedladdat för offline* som *Delvis
    nedladdat: 9 av 10 låtar* med *Försök igen*. Gick ingen låt att hämta tas albumet bort. Avslutas appen fortsätter
    nedladdningshanteraren, och bevakningen tar vid när appen startar; en låt som väntade på en ny länk får den då.
    Reglerna: `AlbumFetch` i `MusicOfflineCore.kt` (JVM-test `delvisNedladdatAlbum`), appen: `poll`, `relink` och
    `retryAlbum` i `OfflineAudio.kt`.
  - Spellistor går inte att ladda ner: servern har bara albumets `/offline`.
- **Ett anrop åt gången:** utan nät tar varje försök upp till 15 s. Spelaren startar inget nytt framstegsanrop medan
  ett pågår (tiden räknas med i nästa), och ljudspelaren lägger positionen direkt i kön då.
- **Skärmtid med nät:** som vanlig uppspelning – servern räknar tiden och kan säga stopp, även för en nedladdad fil.
  Ljudspelaren pausar då och visar beskedet som undertitel i mediaspelaren.
- **Skärmtid utan nät:** appen använder den senaste statusen från servern (tid kvar i dag och klockslagen, hämtas när
  startsidan öppnas och var tionde sekund under uppspelning) och räknar själv tiden som spelas utan nät. När tiden är
  slut eller klockslaget passerat stoppar spelaren med samma besked som servern ger, och filmen startar inte. För en
  nedladdad bok eller ett poddavsnitt räknas tiden som ljud (`audio: true`) och bara när profilens regel gäller ljud.
- **Skärmtiden lämnas in i efterhand:** appen sparar en post per uppspelning utan nät (`{ id, at, seconds, audio }`,
  `ScreenClock` i `OfflineCore.kt`; en paus eller en timme ger en ny post, posten växer med samma id) och skickar dem
  till `POST /api/screentime/offline` när nätet kommer tillbaka, samtidigt som positionskön (`OfflineSync.kt`). Det
  servern listar i `done` tas bort (utom en post som vuxit under tiden), och svarets `screenTime` blir den nya
  statusen. Poster som servern inte fått räknas fortsatt av från tiden kvar, även efter en ny status. Summan per dag
  som äldre appversioner sparade blir poster sist på den dagen (fram till uppdateringen om det var i dag). En server
  utan anropet (äldre version, svarar 404) får inga fler försök förrän appen startas om.

Det här **kan inte** upprätthållas utan nät:

- Tiden som spelats utan nät syns i föräldraöversikten och på andra enheter först när appen har fått nät och lämnat in
  den. En ljudbok eller podd som strömmas (inte nedladdad) spelar inte utan nät, så den räknas inte heller där.
- En ny dag utan nät gäller den veckodagens gräns och klockslag ur den senaste statusen (`week`), utan extra tid –
  ändringar som en vuxen gjort efteråt känner appen inte till förrän den har nät igen. Mot en äldre server utan `week`
  gäller samma dagliga gräns och klockslag som senast.
- En vuxen kan inte stoppa uppspelningen på distans, och en åldersgräns som sänkts gäller nedladdade titlar först när
  servern svarar.
- Enhetens klocka går att ställa om. Dagen och klockslagen följer enhetens tidszon (servern använder sin egen).
- Startar appen utan nät gäller den profil som senast var inloggad – byta profil kräver servern.

Logiken ligger i `OfflineCore.kt` (ingen Android, testad på JVM i `OfflineCoreTest.kt`: kön med filmer, ljudböcker och
poddar, `at`, ordning, ny dag, sommartid och vintertid, fönster över midnatt, en post med `audio: true` från en
nedladdad bok), `DownloadCore.kt` (vem som ser vad, flytten från 0.7.0, borttagning vid 403/404, förlopp och fel per
profil, testad i `DownloadCoreTest.kt`), `AudioDownloadCore.kt` (bokens filer och `offset`, albumets låtar, var
uppspelningen börjar, tiden som spelats, testad i `AudioDownloadCoreTest.kt`) och `MusicOfflineCore.kt` (låtens fil även
under nedladdning, nästa nedladdade låt utan nät, lyssningarna, filändelsen, testad i `MusicOfflineCoreTest.kt`), lagringen och anropen i `OfflineSync.kt`, `Offline.kt` och
`OfflineAudio.kt`. Samma regler som Expo-appen (`apps/expo/src/offlinecore.ts`, `offline.ts`, `music.ts`).

Spelarna läser filerna med Media3:s `DefaultDataSource` (filer och http). Förut fick de bara en http-källa, som inte
kan öppna en fil (`file://`) – en nedladdad film borde då inte ha gått att spela; det har inte provats på en enhet.

## Feedback

Under *Inställningar → Feedback* finns *Skicka feedback* och *Mina ärenden* – samma som knappen *Feedback* i webben och
samma anrop (`/api/support`, i `test/contracts/apps.json`). Formuläret har typen, *Gäller* (förvalt efter skärmen du var
på: titelsidan och biblioteket → Film och serier, spelaren → Uppspelning, live-TV och inspelningar → Live-TV), meddelandet
och krysset för teknisk information med *Visa vad som skickas med* (servern visar exakt det som sparas). Appen skickar
sitt namn (`Android`), versionen, plattformen (t.ex. `Android 14 (API 34) · TV · Chromecast HD`), skärmens namn, storlek
och språk, titeln som senast spelades och spelarens senaste fel – inga token, adresser eller namn. En vanlig användare får
*Ärendet är mottaget och väntar på granskning.*; en administratör läser ärendet innan det går till utvecklarna.
*Mina ärenden* visar status och svar, och man kan svara när teamet ber om mer information. Går en titel inte att spela
finns *Rapportera felet* i spelaren.

- **Google TV:** allt nås med fjärrkontrollen (vit ram runt det som har fokus); texten skrivs med TV:ns tangentbord.
- **I bilen:** bara *Mina ärenden*, att läsa – inget formulär, inga svar och ingen *Rapportera felet*. Bilen spärrar
  dessutom hela appen när den rullar (se *Körning*), så listan syns bara när bilen står still.

Reglerna utan Android (förvalet, bilen, plattformen och skärmen i serverns form) ligger i `FeedbackCore.kt`, testade på
JVM i `FeedbackCoreTest.kt`; vyerna och anropen i `Feedback.kt`.

## Serveradress, https och BraXhn Relay

- **Hemma:** IP-adressen eller datornamnet, t.ex. `192.168.1.10` – appen lägger till `http://` och port 8420.
- **Utanför hemmet (bilen, mobilnätet):** en https-adress – från BraXhn Relay, Let's Encrypt eller din egen omvända proxy. Skriver du bara ett domännamn, t.ex. `tv.example.com`, använder appen `https://`. Inloggning, strömning, bilder och nedladdning går genom samma adress.
- **Eget (självsignerat) certifikat:** appen godkänner bara certifikat som enheten litar på. Installera ditt certifikat (eller din egen CA) under *Inställningar → Säkerhet → Kryptering och användaruppgifter* på telefonen, så fungerar det. Certifikatkontrollen går inte att stänga av. Nedladdning för offline går via Androids nedladdningshanterare, som kanske inte litar på ett eget certifikat – använd då http hemma.
- **Hemma men sparad med den publika adressen** (reläet eller en domän): appen frågar servern efter dess adress på hemnätet och provar den i bakgrunden (högst 0,8 s) när servern öppnas, när appen kommer tillbaka till förgrunden och när nätet byts. Svarar den rätt går anrop, strömmar och bilder direkt dit – hemmets kvalitet och ingen omväg via reläet – och *Inställningar* visar *Hemma: direkt via 192.168.1.10:8420*. Utanför hemmet, eller när hemadressen slutar svara, används den sparade adressen igen. Den sparade adressen ändras aldrig. Nedladdningar, Google TV:s *Fortsätt titta* och bilens mediaspelare får alltid den sparade adressen, eftersom systemet hämtar dem även när appen inte kör. Servern måste känna sin hemadress (se *Hemma men via den publika adressen* i huvud-README).
- **Säkerhet:** inloggningen skickas bara till den sparade adressen eller till en hemadress som bevisat att den är just den här servern (provet besvaras bara på hemnätet). http provas bara mot adresser i hemnätet, provet skickas utan inloggning, och byts nätet slutar appen använda hemadressen innan nästa förfrågan. Klartext är tillåten i `network_security_config.xml` för alla adresser, eftersom Android inte kan begränsa det till IP-intervall – se kommentaren där.
- Felmeddelanden säger vad som är fel: servern hittades inte, kunde inte ansluta, certifikatet godkänns inte eller att reläet inte når hemservern.

**Stöd projektet:** längst ner i Inställningar finns raden *Stöd projektet* när servern anger en donationslänk (PayPal). Den öppnar länken i webbläsaren – inget annat, inga påminnelser, och den visas aldrig för barnprofiler. Saknar enheten webbläsare (bilen, vissa TV-apparater) visas adressen.

**Bildtoken:** bilderna hämtas med en kortlivad bildtoken i adressen (kontots token skickas aldrig i en adress).
Den sparas per server och profil i appens privata inställningar, som inloggningen, och förnyas bara när mindre än ett
dygn är kvar eller när servern svarar 401 på en bild (högst en kontroll i minuten). Servern sparar högst 50 bildtoken
per användare, så en ny vid varje start skulle knuffa ut andra enheters och deras bilder skulle sluta visas. De
sparade tas bort vid utloggning. Reglerna: `ImageTokenCore.kt` (JVM-test i `ImageTokenCoreTest.kt`), samma som iOS-
och Expo-appen.

**Språk:** appen följer enhetens språk – svenska på en svensk telefon, TV eller bil, annars engelska. Texterna ligger i `app/src/main/res/values/strings.xml` (engelska, standard) och `app/src/main/res/values-sv/strings.xml` (svenska), med samma ordval som webben (`web/i18n/en.js`). Ny text läggs i båda filerna och hämtas med `tr(R.string.…)` i Compose eller `str(R.string.…)` utanför (se `Strings.kt`); `test/android-i18n.test.js` stoppar svensk text i Kotlin-koden och kontrollerar att filerna stämmer överens. Texter från servern (felmeddelanden, namn på egna samlingar, inspelningarnas krockbesked) visas som servern skickar dem, alltså på svenska än så länge. Appen skickar enhetens språk i `Accept-Language`.

**Körning:** appen saknar avsiktligt markeringen *distraction optimized*. Bilen lägger därför en spärr över appen när den börjar rulla, och appen pausar uppspelningen direkt (krav från Google).

## Bygga

Utan dator: `.github/workflows/android-automotive.yml` bygger appen i GitHub. Ladda ner filerna under *Actions → senaste körningen → Artifacts → braxhn-tv-automotive*. Där finns två varianter av samma app:

| Fil | Till vad |
|---|---|
| `app-vanlig-release.apk` | Google TV, telefon och surfplatta (och bilen med adb, se nedan) |
| `app-vanlig-release.aab` | Google Play för TV och telefon (används inte än) |
| `app-bil-release.aab` | **Google Plays spår för Android Automotive OS** (bilen). Kräver bil, så den går inte att installera på något annat |

Båda varianterna har samma kod och samma app-id (`net.braxhn.tv`). Bilens AAB har versionsnumret 1 000 000 + den vanliga, eftersom Google Play kräver olika nummer på allt som laddas upp till samma app. Höj `APP_VERSION_CODE` i `app/build.gradle.kts` före varje ny uppladdning.

Utan hemligheterna nedan signeras allt med en debug-nyckel, som förut. Det fungerar för adb och Google TV, men Google Play tar inte emot det. Finns bara en av de två hemligheterna stoppas bygget med ett fel som säger vad som saknas.

Lokalt med Android Studio: öppna mappen `apps/automotive`, välj varianten *vanligDebug* (eller *bilDebug*) under *Build Variants* och kör *Build → Build APK*.

**Mål-API:** appen byggs för Android 16 (`targetSdk 36`), som Google Play kräver för nya appar och uppdateringar sedan 31 augusti 2026. Appen ritar därför under system- och bilens fält (edge-to-edge), och innehållet läggs innanför dem (`safeDrawingPadding` i `MainActivity`). Bakåt går bara via `BackHandler`, som fungerar likadant med Android 16:s prediktiva bakåt.

## Google Play (bilen): steg för steg med bara en iPhone

Det här lägger appen i Google Plays **interna testning** för bilar, så att du kan installera den från Play Butik i Polestarn. Ingen annan ser appen. Du behöver ett Google Play-utvecklarkonto (25 USD en gång), en webbläsare (Safari på iPhone går bra, men Play Console fungerar bäst med *Begär datorwebbplats* i Safari: tryck på *aA* i adressfältet) och en Android-telefon att låna i fem minuter.

### 1. Verifiera kontot på en Android-telefon (en gång)

Google kräver att ägaren till ett nytt personligt konto visar att hen har tillgång till en riktig Android-telefon. Det går inte med iPhone, och bilen räknas inte.

1. Låna en Android-telefon med Android 10 eller senare som inte är rootad (en väns eller familjemedlems duger; samma telefon kan verifiera flera konton).
2. Öppna Play Console i webbläsaren (play.google.com/console) med kontot som äger utvecklarkontot. På *Startsidan* finns uppgiften att verifiera en enhet: välj *Visa detaljer*. Där finns en QR-kod som leder till appen *Google Play Console*.
3. Installera appen *Google Play Console* på den lånade telefonen, logga in med **ditt** Google-konto (samma som utvecklarkontot), välj utvecklarkontot och tryck på *Verifiera*. Det tar under en minut.
4. Logga ut ur Play Console-appen och ta bort ditt Google-konto från telefonen (*Inställningar → Konton*) innan du lämnar tillbaka den.

När uppgiften är klar försvinner den från startsidan. *Obekräftat:* Google skriver att verifieringen krävs innan appen kan göras tillgänglig på Google Play, men inte uttryckligen om det gäller intern testning. Gör den först, så slipper du stopp senare.

### 2. Skapa uppladdningsnyckeln i GitHub (en gång, i mobilen)

Google Play tar bara emot en AAB som är signerad med din egen nyckel. Jobbet `.github/workflows/android-uppladdningsnyckel.yml` skapar den åt dig, så att ingen dator behövs. Gör så här i GitHub-appen eller i Safari på github.com (i Safari: *Begär datorwebbplats* om menyerna inte syns):

1. **Välj ett lösenord** på minst 12 tecken och spara det i din lösenordshanterare (till exempel iCloud-nyckelringen). Förlorar du det kan du inte signera nya versioner med samma nyckel.
2. Öppna repot → *Settings → Secrets and variables → Actions → New repository secret*. Namn: `BRAXHN_KEYSTORE_PASSWORD`, värde: lösenordet. Spara.
3. Öppna *Actions → Android-app: skapa uppladdningsnyckel för Google Play → Run workflow → Run workflow*. Vänta tills körningen är grön (under en minut). Saknas lösenordet stannar jobbet med ett fel som säger det.
4. Öppna körningen och ladda ner artefakten **braxhn-uppladdningsnyckel** längst ner. Du får en zip-fil i appen Filer; tryck på den så packas den upp till `BRAXHN_KEYSTORE_B64.txt`.
5. Öppna textfilen, markera **all** text och kopiera.
6. Skapa en till hemlighet: namn `BRAXHN_KEYSTORE_B64`, värde: texten du kopierade. Spara.
7. **Ta bort artefakten** i körningen (papperskorgen bredvid den) och textfilen i Filer. Repot är publikt, så andra inloggade på GitHub kan hämta artefakten tills den tas bort (annars försvinner den efter en dag). Nyckeln är krypterad med ditt lösenord, men låt den inte ligga kvar.

Två hemligheter räcker: aliaset är `braxhn` och nyckelns lösenord är samma som filens. (`BRAXHN_KEY_ALIAS` och `BRAXHN_KEY_PASSWORD` behövs bara för en nyckel du gjort på annat sätt.) Kör inte nyckeljobbet igen när nyckeln väl används i Google Play: en ny nyckel ersätter inte den gamla där. Tappar du bort nyckeln eller lösenordet kan du be Google återställa uppladdningsnyckeln i Play Console (*Testa och släpp → Appintegritet → Appsignering*), eftersom Google har den riktiga signeringsnyckeln (se steg 4).

### 3. Bygg och hämta bilens AAB

1. *Actions → Android-app för bil och Google TV (APK) → Run workflow* (gren `main`), eller vänta på bygget som startar av sig självt när appen ändras på `main`.
2. När körningen är grön: ladda ner artefakten **braxhn-tv-automotive** och packa upp den i Filer.
3. Filen till bilen heter **`app-bil-release.aab`**. Bygget har kontrollerat att den kräver bil och inte är debug-signerad.

### 4. Lägg upp appen i Play Console

1. **Skapa appen:** *Alla appar → Skapa app*. Namn *BraXhn TV*, standardspråk svenska, *App*, *Gratis*, godkänn villkoren.
2. **Lägg till bilen:** *Testa och släpp → Avancerade inställningar → Formfaktorer → Lägg till formfaktor → Android Automotive OS*. Välj att använda **ett eget spår för Android Automotive OS** (inte samma spår som för mobilen) och godkänn granskningspolicyn för bilappar.
3. **Testare:** *Testa och släpp → Testning → Intern testning*. Välj **Android Automotive OS** i listan över formfaktorer högst upp. Under fliken *Testare*: skapa en e-postlista med din egen Gmail-adress (samma Google-konto som är inloggat i bilen) och spara.
4. **Ladda upp:** *Skapa ny version*. Första gången frågar Play Console om appsignering: välj att **låta Google skapa och hantera signeringsnyckeln** (Play App Signing). Din nyckel från steg 2 blir då bara uppladdningsnyckel. Ladda upp `app-bil-release.aab`, skriv något i versionsinformationen, tryck *Nästa* och *Spara och publicera*.
5. Play Console kan be dig fylla i saker under *Policy och program → Appinnehåll* (till exempel sekretesspolicy, målgrupp, annonser) innan versionen går ut. Följ listan där. Sekretesspolicyn finns i repot: `PRIVACY.md`.
6. **Gå med i testet:** under *Testare* finns en länk (*Kopiera länk*). Öppna den i Safari på iPhonen, logga in med samma Google-konto som bilen och tryck *Accept invite* / *Bli testare*.

Intern testning granskas inte mot Googles kvalitetsregler för bilappar och kan nå testarna inom några minuter.

### 5. Installera i bilen

1. Kontrollera att bilen är inloggad med samma Google-konto som testaren (Polestar: profilen i bilen).
2. Öppna *Google Play* i bilen och sök efter *BraXhn TV*, eller titta under *Mina appar*. Installera.
3. Nya versioner: höj `APP_VERSION_CODE`, bygg (steg 3) och ladda upp till samma interna test (steg 4.4). Bilen uppdaterar appen som vanligt via Play Butik.

*Obekräftat:* det är inte provat på just en Polestar 4 hur snabbt en intern testversion syns i bilens Play Butik, eller om den bara syns via sökningen. Ge det en stund efter att du gått med i testet. Har du tidigare installerat en debug-signerad APK med adb i bilen måste den avinstalleras först (annan signatur).

### 6. Publicera för alla (senare)

Ett personligt konto som skapats efter 13 november 2023 måste först köra ett **slutet test med minst 12 testare som är med i 14 dagar i följd** innan Google släpper fram appen till produktion. Intern testning (det här) kräver inte det. Till produktion granskas appen dessutom mot Googles regler för bilappar: bland annat skärmbilder från bilen (två stående 800×1280 och två liggande 1024×786 enligt Googles sida), att videon pausas när bilen rullar (appen gör det) och att appen går att använda utan systemets bakåtknapp. *Obekräftat:* om granskningen godtar att en parkerad videoapp också visar musik och poddar i bilens mediaspelare medan bilen rullar (`MusicService`); Google kallar ljud under körning för videoappar en betafunktion för utvalda partner.

**Det här kräver Plays bilspår** (Googles sidor *Distribute to cars*, *Android Automotive OS: Meet Google Play feature requirements* och *Build video apps for Android Automotive OS* på developer.android.com):
- `android.hardware.type.automotive` i manifesten. För en parkerad app i bilens eget spår får den vara `true`, `false` eller utelämnad, för en mediaapp `true` eller utelämnad. Bilens variant har `true` (`app/src/bil/AndroidManifest.xml`), så den uppfyller båda.
- Inga krav (`required="true"`, uttryckligen eller underförstått) på `android.hardware.wifi`, `android.hardware.screen.portrait`, `android.hardware.screen.landscape` eller `android.hardware.camera`. Appen har `false` för alla (och för pekskärm, telefoni, Bluetooth, mikrofon och leanback).
- Ingen aktivitet får vara märkt `distractionOptimized` (då avvisas appen); appen pausar videon i `onPause` när bilen spärrar skärmen.
- Videoappar markeras med `android:appCategory="video"`.
- Mål-API minst 35 för bilappar (36 för telefon), se ovan.
- `automotive_app_desc.xml` krävs inte för en parkerad videoapp. Filen som finns gäller Android Auto (telefonen) och tas bort i bilens variant, som Google anvisar.
- Samma app-id för bil och telefon går bra och är det Google rekommenderar; det egna bilspåret hålls isär från mobilens spår.

## Installera i bilen

**A. Utvecklarläge och adb (gratis, om bilen tillåter det)**
1. Öppna *Inställningar → System → Om* i bilen och tryck sju gånger på versionsnumret för att låsa upp utvecklaralternativ.
2. Slå på *USB-felsökning*, eller *trådlös felsökning* om det finns.
3. Anslut från en dator: `adb install braxhn-tv.apk`.

Tillverkare kan stänga av utvecklarläget, och stora uppdateringar (OTA) kan återställa det. Det här är inte verifierat på just din Polestar 4.

**B. Google Play intern testning (pålitligast, 25 USD en gång)**
Se *Google Play (bilen): steg för steg med bara en iPhone* ovan. Använd `app-bil-release.aab`.

**Tips:** bilen når servern via mobilnätet, så den behöver en **publik HTTPS-adress**. Se *Titta utanför hemmet* i huvud-README. Kvaliteten begränsas automatiskt när bilen inte är på hemnätet.

## Status

Koden är skriven och granskad men har **inte kompilerats** där den skapades, eftersom miljön saknade Android SDK. Kör GitHub-workflowet eller bygg i Android Studio för att verifiera. Enhetstester på JVM (`app/src/test`: valet av hemadress, uppspelning utan nät, nedladdningar per profil, nedladdade ljudböcker och poddavsnitt, bildtoken, feedbackens regler, menyerna i Fortsätt titta och Fortsätt lyssna, spolningen i en omkodning och skärmtiden kvar i spelaren): `gradle testVanligReleaseUnitTest` – körs av workflowet före bygget. Serverns svar på appens anrop kontrolleras av kontraktstestet (`test/api-contract.test.js`).

**Inte provat på riktig enhet (appversion 0.8.0):** edge-to-edge och prediktiv bakåt med targetSdk 36 (bilen, Google TV och en Android 16-telefon), installationen från Plays interna test i bilen, spolningen i en omkodning (omstarten vid målet, fjärrkontrollens steg, bilen), att 60 s räcker mot NVENC på en riktig server, Stoppa från Föräldraöversikten och skärmtidens stopp, fokus och Bakåt med en riktig Google TV-fjärrkontroll, https via BraXhn Relay från bilen och ett självsignerat certifikat som installerats på telefonen.
