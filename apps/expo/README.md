# BraXhn TV för Expo Go

En app för iPhone och Android som körs i [Expo Go](https://expo.dev/go), utan Mac, Xcode eller utvecklarkonto.
Den ser ut som webbappen på en telefon och använder samma server och API som de andra apparna.

Den här appen är till för att prova på en riktig telefon. iPhone-appen i `apps/apple` och Android-appen i
`apps/automotive` är de fullständiga apparna.

## Kör den på telefonen

Du behöver en dator med [Node.js](https://nodejs.org) 20 eller senare, och appen **Expo Go** på telefonen (App Store
eller Google Play).

```
cd apps/expo
npm install
npx expo start
```

Skanna QR-koden som visas: med kameran på iPhone, med Expo Go på Android. Telefonen och datorn ska vara på samma
nät. Går det inte (gästnät, brandvägg) kan du starta med `npx expo start --tunnel`.

I appen väljer du **Lägg till server** och anger serverns adress, till exempel `192.168.1.10` (blir
`http://192.168.1.10:8420`) eller `tv.example.com` (blir `https://`), och loggar in med ditt vanliga konto.

## Språk

Appen finns på svenska och engelska. Den följer telefonens språk: svenska om telefonen är på svenska, annars engelska
(samma regel som Android-appen). Under **Konto → Språk** kan du välja *Telefonens språk*, *Svenska* eller *English*;
valet sparas i telefonen och appen ritas om direkt (du hamnar på *Konto* igen).

- Appen skickar `Accept-Language` (`sv` eller `en`) med varje anrop, så serverns felmeddelanden och hyllnamn kommer på
  samma språk. Har profilen ett eget språk i webben (*Mitt konto → Språk*) gäller det för serverns texter.
- Datum och tal följer språket: på engelska telefonens egen engelska variant (`en-US` ger t.ex. 1,200), annars `en-GB`;
  på svenska `sv-SE` (1,2 GB).
- De fasta smarta listornas namn (*Mest spelat senaste 30 dagarna* …) skickar servern på svenska; appen översätter dem
  efter listans id, som webben.
- Kvar på svenska: sidans namn i den tekniska informationen i en felrapport (till utvecklarna), och text som sparats i
  Nedladdat innan språket byttes (serie/säsong under titeln och ett gammalt felmeddelande).
- Telefonens språk läses med `Intl` (inget extra paket). Det är **inte provat i Expo Go** på en telefon på engelska,
  bara i webbläget med webbläsaren på engelska.

## Servrar

- Har du **en** sparad server öppnas den direkt när appen startar.
- Har du **flera** frågar appen vilken du vill öppna. Samma server med två olika konton räknas som två.
- Under **Konto** finns *Lägg till server* och, när du har flera, *Byt server*. I listan tar du bort en server med
  papperskorgen.
- *Logga ut* tar bort inloggningen men behåller servern i listan. Nästa gång frågar appen bara efter lösenordet.
- **Hemma via den publika adressen:** har du sparat reläets eller domänens adress provar appen serverns adress på
  hemnätet (`/api/local`, högst 0,8 s) när servern öppnas och när appen kommer tillbaka till förgrunden. Svarar den rätt
  går allt direkt dit, med hemmets kvalitet – under **Konto** står då *Hemma: direkt via …*. Svarar den inte längre går
  appen tillbaka till den sparade adressen. Den sparade adressen ändras aldrig.

## Profiler

- Har kontot flera profiler visar appen **Vem tittar?** direkt efter inloggningen, med en ruta per profil (initial och
  profilens färg, som i webbappen). *Fortsätt som …* behåller den profil man loggade in med.
- En profil med PIN frågar efter den. Från en barnprofil till en profil med högre åldersgräns utan PIN frågar appen
  efter huvudkontots lösenord, som webben.
- Under **Konto** finns *Byt profil* när kontot har flera profiler. Rutan uppe till höger har profilens färg.
- Barnprofilens begränsningar (åldersgräns, bibliotek, skärmtid) sköter servern: appen använder bara profilens egen
  inloggning. Servern tar bort den gamla inloggningen vid profilbyte, så appen sparar en inloggning per server – den
  valda profilens – i den säkra lagringen. Nästa start öppnar samma profil.
- Profiler skapas och ändras i webbgränssnittet.

## Bilder

Bilder hämtas med en egen bildtoken som gäller en vecka. Appen sparar den i den säkra lagringen per server och profil
och tar en ny först när det är mindre än ett dygn kvar, eller när servern svarar att den inte gäller (till exempel om
den knuffats ut: servern sparar högst 50 per användare). Då ritas bilderna om med den nya.

Expo Go kör bara den senaste Expo-versionen. Säger Expo Go att projektet är för gammalt: `npx expo install expo@latest`
och sedan `npx expo install --fix`.

## Vad som finns

- Flera servrar och inloggning, även med tvåstegsverifiering. Inloggningarna sparas i telefonens säkra lagring.
- Profilbyte (*Vem tittar?*) med PIN, och barnprofiler som bara ser det de får se.
- Startsidan med *Fortsätt titta*, *Fortsätt lyssna* (ljudböcker och poddavsnitt, samma meny som på ljudbokssidan), *Min lista* och nyligen tillagt per bibliotek.
- Bibliotek (filmer och serier) sorterade efter titel, senast tillagt eller år, och sökning.
- Titelsidan: Spela, Fortsätt, Börja om, Markera som sedd, Min lista, säsonger och avsnitt.
- Spelaren: telefonens egen spelare med helskärm och bild-i-bild. Den fortsätter där du slutade, skickar framsteg
  till servern och har knappar för att hoppa över sammanfattning och intro och för nästa avsnitt när eftertexterna
  börjar. Har kontot valt att hoppa över automatiskt (*Mitt konto → Uppspelning* i webben) visas först en nedräkning
  på tre sekunder med *Avbryt* (den väntar medan filmen är pausad). När avsnittet är slut visas *Nästa avsnitt om … s*
  med *Spela nu* och *Avbryt*, efter kontots val för nästa avsnitt (av: kortet utan nedräkning; 0 s: direkt). Kortet
  visar vad som kommer: avsnittets bild, *S1 · A2* och namnet (`nextEpisode` i `/api/items/:id`; en äldre server
  eller en nedladdad titel utan nät ger bara seriens namn och numret som förut). När
  eftertexterna börjar och under nedräkningen förbereder servern redan nästa avsnitt (`warm=1` med samma fråga som
  starten), så att det startar fortare. Samma regler som webbspelaren. Spolar du långt i en film som servern kodar om
  startar appen om strömmen där du spolade till, så att bilden kommer på ungefär en sekund (se *Spolning* nedan).
- Musik, ljudböcker och poddar med minispelare, helskärmsspelare, kö som delas med webben och låsskärmens reglage.
- Nedladdning av filmer, avsnitt, ljudböcker och poddavsnitt som spelas utan nät (se *Nedladdat* nedan).
- Live-TV (knappen *Live-TV* på startsidan, när profilen har kanaler att se): kanallistan med logotyp, programmet som går
  nu med hur långt det kommit och nästa program, kanalens TV-guide tolv timmar framåt och telefonens egen spelare för
  kanalen. Samma API som webben (`/api/live/channels`, `/api/live/guide`, `POST /api/live/:cid/play`). Knappen visas
  efter `liveTv` i `/api/status`, som räknar med barnprofilens åldersgräns; en äldre server utan fältet: när
  kanallistan har något. Får profilen inte se live-TV visas serverns förklaring. Reglerna (nu/sedan när listan blivit
  gammal, framsteg): `src/livecore.ts`, testade i `test/expo-live.test.js`. Inspelningar finns inte här än.
- Fotobiblioteken (en knapp per bibliotek på startsidan, bara de profilen får se – `/api/photos/libraries`): tidslinjen
  per månad (fotona hämtas när månaden kommer i bild), albumen (bibliotekets mappar, med omslag och antal) och fotot i
  helskärm med svep mellan fotona i månaden eller mappen. Ett videoklipp spelas i spelaren. Bilderna hämtas i den
  storlek som behövs (`?w=`, serverns fasta bredder). Samma regler som iPhone- och Android-appen: `src/photocore.ts`,
  fallen i `test/fixtures/photos.json`, testade i `test/expo-photos.test.js`. Favoriter, *Den här dagen*, bildspel
  och information om fotot finns i webben.
- Feedback och felrapporter (se *Feedback* nedan).
- Svenska och engelska efter telefonens språk, eller valt under *Konto* (se *Språk* ovan).

## Spolning i en omkodad film

Spolar du utanför det som redan är laddat i en film som servern kodar om, ber appen servern starta om strömmen där du
spolade till (`/playback` med `start=` och `prev=<förra strömmens pid>`), som webbspelaren. Servern ger då korta stycken
just där (1 s med processorn) och stoppar den gamla omkodningen direkt, i stället för att först koda ett helt
sexsekundersstycke. Ljudspåret är detsamma, en pausad film förblir pausad, och spåren som valts i telefonens spelare
väljs igen. Ingen omstart när målet redan är laddat, när servern redan har kodat dit (gissat ur var omkodningen började
och hur långt spelaren laddat – appen ser inte serverns svar), nära slutet, när stycket redan är kort och innan första
bilden visats. Direktuppspelning och remux spolar som förut – utom på iPhone i en remux av en fil med öppen GOP
(servern svarar med `gop`): där kom bilden först 12 s efter en spolning utanför det laddade (mätt med Apples spelare
på macOS), så appen startar om strömmen vid målet och servern kodar om därifrån (`gopRestart`).

Telefonens spelare märker spolningen som ett hopp i positionen (mätt var 0,25 s, `src/seekcore.ts`). Appen skickar
`nhls=1` även på Android, så att spellistan säger var uppspelningen börjar (`EXT-X-START`) och spelaren inte först
hämtar början av filmen – det gör också att *Fortsätt titta* börjar direkt på rätt ställe. Den säger också vilken
spelare telefonen har, `avp=1` på iPhone och `exo=1` på Android: servern kodar om *Fortsätt titta* i filer med öppen
GOP för Apples spelare men inte för Androids (ExoPlayer börjar avkoda på nyckelbilden enligt Media3:s källkod –
inte provat på en telefon). **I webbläget görs ingen
omstart:** Chromes egen HLS-spelare hämtar alltid de två första styckena i en ny ström innan den går till målet, och
då blev spolningen långsammare (uppmätt 2,4–2,8 s → 2,9–3,7 s till bild).

Uppmätt mot servern som telefonens spelare gör (börjar där spellistan säger, 1080p H.264 10 bitar, 4 kärnor):
segmentet med målet kom efter 2,1–2,4 s förut och 0,67–0,80 s med omstarten (12 spolningar var); avkodningen i
telefonen kommer till. **Inte provat på en riktig iPhone eller Android-telefon.**

## Feedback

Under *Konto* finns *Skicka feedback* och *Mina ärenden* – samma som knappen *Feedback* i webben och samma anrop
(`/api/support`). Formuläret har typen (*Förslag eller synpunkt* / *Något fungerar inte*), *Gäller* (förvalt efter
skärmen du var på innan du öppnade Konto: titelsidan → Film och serier, spelaren → Uppspelning, musik → Musik,
ljudböcker och poddar → Ljudböcker och poddar), meddelandet och krysset för teknisk information. *Visa vad som skickas
med* frågar servern (`POST /api/support/context`) och visar exakt det som sparas. Appen skickar sitt namn (`Expo`),
versionen ur `app.json`, plattformen (t.ex. `android 14`), sidan, skärmstorleken, språket, titeln som senast spelades och
det senaste uppspelningsfelet (en halvtimme) – inga token, adresser eller namn. Servern lägger till sin version och den
senaste uppspelningen ur tittarhistoriken.

En vanlig användares ärende får beskedet *Ärendet är mottaget och väntar på granskning.* – en administratör läser det
innan det går till utvecklarna. *Mina ärenden* visar status och svar, och när teamet ber om mer information finns en ruta
för svaret (som också granskas). Visar spelaren att en titel inte gick att spela finns *Rapportera felet*, som öppnar
formuläret med *Något fungerar inte* och *Uppspelning* förvalt (inte när skärmtiden tog slut eller en vuxen stoppade).
Servrar före 1.3.0 har inte feedback; appen säger det i stället för ett 404-fel.

## Musik, ljudböcker och poddar

Fliken **Musik** har en rad med bibliotek överst: varje musikbibliotek, varje ljudboksbibliotek och *Poddar* (bara om
profilen har poddar – barnprofiler får inga av servern). Tryck på ett musik- eller ljudboksbibliotek på startsidan så
hamnar du också här.

- **Musik:** *Översikt* (spelat nyligen, smarta listor, nytt i biblioteket, favoriter), *Album* (sortera efter artist,
  titel, senast tillagda eller år), *Artister* och *Spellistor* (egna och smarta). Sökrutan söker bland artister,
  album och låtar. Albumsidan och artistsidan har *Spela*, *Blanda* och *Låtradio*. Varje låt har en meny (⋮) med
  *Spela härnäst*, *Lägg sist i kön*, *Gå till albumet* och *Gå till artisten*.
- **Minispelaren** ligger ovanför flikraden och längst ner på album-, artist-, spellist-, bok- och poddsidorna. Tryck
  på den för **helskärmsspelaren**: stort omslag, tidslinje att dra i, föregående/nästa, blanda resten av kön,
  upprepa, och kön (tryck för att hoppa dit, ✕ för att ta bort). Pilen ner minimerar, ✕ stänger spelaren.
- **Låttext** i helskärmsspelaren (knappen *Låttext* bredvid kön): samma text som webbens låttextpanel
  (`GET /api/music/tracks/:tid/lyrics` – egen .lrc-fil, taggar eller LRCLIB). Synkad text följer låten: raden som
  sjungs markeras och rullas till mitten, tidigare rader tonas ner, och ett tryck på en rad spolar dit. Rullar du själv
  följer texten inte med på fyra sekunder. Vanlig text visas som den är, och saknas text står *Ingen låttext*
  (*Instrumental – ingen text* när LRCLIB säger att låten är instrumental). Går texten inte att hämta (till exempel utan
  nät) står det, med *Försök igen*. Servern tolkar LRC (tider, `[offset:]`); appen läser svaret och väljer rad i
  `src/lyricscore.ts`, testad i repots `test/expo-lyrics.test.js` mot `test/fixtures/lyrics.json` (samma rad som webben
  i varje fall). Inte provat på en riktig telefon.
- **Sovtimer** (månen överst i helskärmsspelaren), som webbens ljudspelare: *15/30/45/60 minuter*, *När låten (kapitlet,
  avsnittet) tar slut* och *Stäng av sovtimern*. Knappen visar minuterna kvar eller *slut*. De sista tio sekunderna tonas
  ljudet ner, sista minuten står *Sovtimern pausar om … s* under titeln, och sedan pausas spelaren (platsen i boken eller
  avsnittet sparas). Går telefonen vidare till nästa låt precis innan pausen pausas den ändå; *Nästa* mitt i en låt
  gör det inte. Reglerna: `audioSleepEnd`/`sleepSwitched` i `src/sleepcore.ts` och `setAudioSleep`/`sleepStep` i
  `src/music.ts`, testade i repots `test/expo-audio-sleep.test.js`. Inte provat på en riktig telefon (nedtoningen kräver
  att telefonens spelarlista tar emot volymen).
- **Favorit** (hjärtat vid låtens namn i helskärmsspelaren): sparas på servern som webbens hjärta och syns i
  *Favoriter*. Går det inte att spara blir hjärtat som förut och felet står under titeln (`test/expo-music-favorite.test.js`).
- **Kön delas med webben.** Den sparas på servern för profilen – vid låtbyte, paus, spolning, var 20:e sekund och när
  appen går i bakgrunden. När appen startar visas den pausad där du var, och samma kö syns i webbappen (och tvärtom).
  En kö som bara visas skrivs inte, så den enhet du senast spelade på vinner. Stänger du spelaren med ✕ tas kön bort.
  Byter du profil eller loggar ut sparas kön på den gamla profilen och spelaren stängs.
- **Ljudboken eller poddavsnittet står kvar.** När en bok eller ett avsnitt startar ersätter det kön på servern
  (`PUT /api/me/queue` med `spoken`). När appen startar igen – eller i webbappen, på en annan enhet – visas det pausat
  på platsen där profilen slutade (under 30 sekunder kvar: från början). Ingen ljudfil laddas och inget räknas
  (skärmtid, lyssnad tid) förrän du trycker Spela; hopp bakåt och framåt flyttar bara platsen. En nedladdad bok spelas
  från telefonen när du trycker Spela. ✕ tar bort den ur kön.
- **Nästa låt laddas i förväg** (en andra spelare, när under 30 sekunder återstår), så att bytet går fort. Det är inte
  helt glapplöst som i webben: det kan bli ett kort uppehåll mellan låtarna.
- **Ljudformat:** appen säger till servern vad telefonen spelar (iPhone: MP3, AAC, FLAC; Android: dessutom Opus och
  Vorbis). Annat kodar servern om, och då spolar appen genom att be om en ny ström från rätt ställe.
- **Ljudböcker:** *Fortsätt lyssna* och alla böcker. Håll inne en bok i *Fortsätt lyssna* (eller tryck ⋮) för *Markera som färdig*, *Markera som ej påbörjad* och *Ta bort från Fortsätt lyssna*, med *Ångra*. Boksidan har *Fortsätt från …*, *Börja om* och kapitlen. Platsen
  sparas på servern var 15:e sekund, vid paus och när appen går i bakgrunden, så boken fortsätter där du slutade –
  även i webben och de andra apparna. Helskärmsspelaren har 15 s bakåt, 30 s framåt, hastighet (0,8–2×) och kapitel.
- **Poddar:** poddarna och de senaste avsnitten; tryck på ett avsnitt för att spela det där du slutade. Knappen längst
  till höger på avsnittet laddar ner det (se *Nedladdat*). Poddar läggs till i webbgränssnittet.
- **Skärmtid:** säger servern stopp (skärmtiden är slut eller en vuxen stoppade) pausar spelaren och visar varför.
  För en profil med skärmtid och en gräns idag visar spelaren *12 min kvar idag* (*⏱ 12 min kvar* på en smal skärm,
  *1 h 5 min* från en timme), som webben: i appens överkant innan bilden kommer och när filmen är pausad (telefonens
  egna reglage syns inte för appen). De sista fem minuterna syns varningen *Skärmtiden tar slut om 4 min* hela tiden,
  även när filmen spelar, och läses upp när minuten ändras. Tiden kommer från serverns svar på framstegen
  (`screenTime.left`, var tionde sekund medan filmen spelar), direkt när spelaren öppnas från den senast kända statusen,
  och utan nät från appens egen räkning. En paus räknas inte: tiden kvar står still. Reglerna och texterna:
  `src/screenleft.ts` (testas i repots `test/expo-screenleft.test.js`, med samma svar som webben för varje sekund).
- Startar du en film eller ett avsnitt pausas musiken.

### Låsskärm, hörlurar och bakgrund

Appen ber om att få spela i bakgrunden och med ljudet avstängt (`setAudioModeAsync` med `shouldPlayInBackground`,
`playsInSilentMode` och `interruptionMode: 'doNotMix'`) och visar titel, artist, album och omslag på låsskärmen
(`setActiveForLockScreen`). På låsskärmen och i hörlurarna fungerar spela/pausa, för musik nästa och föregående låt och
för böcker och poddar spola −15/+30 s. `expo-audio` visar nästa/föregående bara för sin spelarlista (`AudioPlaylist`),
så musiken spelas i en sådan med låten före, låten och låten efter (`src/lockcore.ts`, testas i repots
`test/expo-lockscreen.test.js`). Med nästa/föregående visar iPhone inte spolknapparna för musik.

Det här är **inte provat på en riktig telefon**, bara i webbläget (Chrome, där låsskärmen motsvaras av webbläsarens
mediakontroller). Det här vet vi från Expos dokumentation för SDK 58:

- `expo-audio` finns i Expo Go, så musiken spelar där.
- Bakgrundsljud kräver inställningar i själva appen: `UIBackgroundModes: audio` på iPhone och en förgrundstjänst
  (`FOREGROUND_SERVICE_MEDIA_PLAYBACK`) på Android. Dem lägger insticksmodulen `expo-audio` i `app.json` till, men
  bara i ett **eget bygge** (`npx expo prebuild` / EAS Build). I Expo Go gäller Expo Gos egna inställningar, så om
  musiken fortsätter med låst skärm där är inte kontrollerat. Utan låsskärmskontrollerna stoppar Android ljudet efter
  ungefär tre minuter i bakgrunden.
- Insticksmodulen är inställd utan mikrofon (`microphonePermission: false`, `recordAudioAndroid: false`).

## Nedladdat (utan nät)

Ladda ner filmer, avsnitt, album, ljudböcker och poddavsnitt till telefonen och titta eller lyssna utan nät – på resan,
i bilen eller i flygplanet.
Kräver att kontot och profilen får ladda ner (rätten ställs in i webbgränssnittet). Utan den visas ingen knapp.

- **Ladda ner** finns på titelsidan för filmer och avsnitt, som *Ladda ner säsong N* för en hel säsong, och som en liten
  knapp på varje avsnitt (i senast valda kvalitet). Boksidan har *Ladda ner boken* och albumsidan *Ladda ner albumet*.
  Poddavsnitt har en liten knapp på
  raden (i poddens lista och bland *Nya avsnitt*): tryck igen för att pausa eller fortsätta, och på bocken för att ta bort.
- **Kvalitet:** 480p (minst, räcker på telefonen), 720p, 1080p eller full upplösning, med ungefärlig storlek och hur mycket
  plats som finns kvar. Servern gör en mobilanpassad MP4 (H.264/AAC) – *Servern förbereder filen 40 %* syns medan den
  arbetar, sedan *Laddar ner 300 MB av 1,2 GB*. En ljudbok och ett albums låtar laddas ner i ett ljudformat telefonen
  spelar (ALAC och liknande kodas om av servern), ett poddavsnitt som filen poddens server har.
- **Pausa, Fortsätt, Avbryt och Försök igen** på titelsidan och i Nedladdat. Försvinner nätet väntar nedladdningen och
  fortsätter av sig själv.
- **Hemma går det fortare:** när appen har bekräftat serverns hemadress (se *Servrar*) hämtas filen därifrån. Lämnar
  du hemmet mitt i fortsätter den från den sparade adressen.
- **Nedladdat** (under **Konto → Visa Nedladdat**) fungerar helt utan nät: filmer, serier (per serie och säsong),
  musik (album), ljudböcker och poddavsnitt med omslag, var du är, storlek, *Ta bort* och *Ta bort allt*, och hur mycket plats det tar och hur mycket
  som är ledigt. Startar appen utan kontakt med servern öppnas Nedladdat direkt, med *Försök igen*.
- **Spelaren** spelar den nedladdade filen även när du har nät (sparar data). Undertexter som fanns som text på servern
  laddas ner med filmen och visas ovanpå bilden; knappen uppe till höger byter spår eller stänger av. Undertexterna syns
  inte i telefonens egen helskärm eller i bild-i-bild (expo-video kan inte lägga till egna undertextfiler). Utan nät går
  spelaren vidare till nästa *nedladdade* avsnitt.
- **Musik:** en nedladdad låt spelas från telefonen i den vanliga musikspelaren och kön – var du än startar den (albumet,
  en spellista, favoriterna, låtradion eller albumet i Nedladdat) och även med nät. Låtar som redan är klara spelas från
  filen medan resten av albumet laddas ner. Utan nät hoppar kön över låtar som inte är nedladdade; finns ingen kvar står
  det *bara nedladdade låtar spelas utan nät*. Varje lyssning utan nät sparas med tiden den började och lämnas in när
  servern svarar (`POST /api/music/plays`), så att den syns i historiken, de smarta listorna och hos ListenBrainz/Last.fm
  med rätt tid. Nedladdat visar hur många som väntar. Spellistor går inte att ladda ner än (servern saknar en väg för
  det, som `/api/music/albums/:id/offline` för album).
- **Delvis nedladdat album:** en låt som inte går att hämta tar inte bort de andra. Den försöks igen med nya länkar
  (låtens token är kortlivad) högst tre gånger och räknas sedan som saknad; en låt som tagits bort på servern saknas
  direkt. Albumet blir klart med de låtar som finns och står i Nedladdat som *Delvis nedladdat: 9 av 10 låtar* med
  *Försök igen* (även på albumsidan), som hämtar bara de saknade. Saknade låtar strömmas med nät och hoppas över utan.
  Gick ingen låt alls att hämta stannar albumet med *Försök igen*. Inget nät, ett nej från servern (403) eller full
  telefon stoppar albumet som förut, och de klara låtarna ligger kvar. Stängs appen mitt i fortsätter albumet när servern
  svarar igen. Reglerna: `trackFault`, `trackFailed`, `trackGone`, `albumTodo` och `retryAlbum` i `offlinecore.ts`
  (testade i `test/expo-music-offline.test.js`).
- **Var du är:** med nät skickas positionen till servern som vanligt. Utan nät sparas den i telefonen och skickas med
  tidpunkten (`at`) när servern svarar igen – en senare position från en annan enhet vinner. Nedladdat visar hur många
  som väntar. Ett poddavsnitt med under 45 sekunder kvar räknas som lyssnat och en bok med under 30 sekunder (eller 2 %)
  kvar som utläst, som på servern – de börjar om nästa gång.
- **Ljudfilerna** får en ändelse efter innehållet (`.mp3`, `.m4b`, `.ogg` …), eftersom iPhonens spelare känner igen
  filen på ändelsen. Äldre nedladdningar med `.audio` byter namn när listan öppnas, eller spelas som förut om det inte går.
  Med nät börjar en nedladdad bok eller ett nedladdat avsnitt där servern säger (kanske från webben).
- **Per server och profil:** varje profil har sina egna nedladdningar. Byter du profil syns den profilens. **Logga ut**
  frågar först och tar sedan bort allt som laddats ner från servern; att ta bort servern ur listan gör samma sak.

### Barnprofiler, skärmtid och familjefiltret

Servern bestämmer, som för allt annat. Det här gäller:

- **Vad som får laddas ner** kontrolleras av servern när du trycker: rätten att ladda ner, åldersgränsen, biblioteken
  och familjefiltret (en titel med tystade svordomar laddas inte ner när filtret är påtvingat – den kan bara strömmas).
  Appen visar serverns förklaring.
- **När servern svarar igen** kontrollerar appen de nedladdade titlarna (högst var sjätte timme): en titel som profilen
  inte längre får se tas bort, och får kontot inte ladda ner längre tas allt bort. Nedladdat säger vad som togs bort.
- **Skärmtid med nät:** som vanlig uppspelning – servern räknar tiden och kan säga stopp, även för en nedladdad fil.
- **Skärmtid utan nät:** appen använder den senaste statusen från servern (tid kvar i dag och klockslagen) och räknar
  själv tiden som spelas utan nät. När tiden är slut eller klockslaget passerat pausar spelaren med en förklaring, och
  filmen startar inte. Ljudböcker, poddavsnitt och nedladdad musik räknas som ljud (bara när skärmtiden gäller ljud).
  Nedladdad musik räknas i telefonen även med nät, eftersom servern räknar musik medan strömmen hämtas och en fil inte
  hämtas – tiden lämnas in på samma sätt. Tiden sparas som
  en post per uppspelning (när den började, hur länge, film eller ljud) och
  lämnas in när nätet kommer tillbaka (`POST /api/screentime/offline`, tillsammans med positionerna). Servern räknar
  den på dagen den spelades och bara en gång, så den syns i föräldraöversikten och minskar tiden kvar på andra enheter.
  Det servern tagit emot tas bort ur telefonen; tills dess räknas det av från tiden kvar. *Ta bort allt* i Nedladdat tar
  inte bort tid som inte lämnats in.

Det här **kan inte** upprätthållas utan nät:

- Tiden som spelats utan nät räknas på servern först när nätet är tillbaka. Tills dess vet andra enheter inte om den.
- En ny dag utan nät gäller den veckodagens gräns och klockslag ur den senaste statusen (`week`), utan extra tid –
  ändringar som en vuxen gjort efteråt känner appen inte till förrän den har nät igen. Mot en äldre server utan `week`
  gäller samma dagliga gräns och klockslag som senast.
- En vuxen kan inte stoppa uppspelningen på distans, och en åldersgräns som sänkts gäller nedladdade titlar först när
  servern svarar.
- Telefonens klocka går att ställa om.
- Startar appen utan nät visas nedladdningarna för den profil som senast var inloggad – byta profil kräver servern.

### Bakgrund: Expo Go mot eget bygge

Nedladdningen använder `expo-file-system` (`DownloadTask`). Det här står i Expos dokumentation för SDK 58 – **inget av det
är provat på en riktig telefon**:

- **iPhone:** nedladdningen körs i en bakgrundssession (`sessionType: 'background'`, standard), så filen ska laddas
  vidare när appen ligger i bakgrunden. I ett eget bygge är det appens egen session; om det fungerar likadant inuti Expo
  Go är inte kontrollerat. Stängs appen helt (eller av systemet) kommer appen inte
  åt den pågående nedladdningen igen; den börjar om, om den inte pausats (då sparas iPhones läge och den fortsätter).
- **Android:** filen hämtas av appen själv (OkHttp) och fortsätter så länge appen lever. Android kan stoppa appen en
  stund efter att den hamnat i bakgrunden – det finns ingen förgrundstjänst för nedladdningar, varken i Expo Go eller i ett
  eget bygge med den här koden. Nästa gång appen öppnas fortsätter filen där den slutade (Range från filens längd, med en
  ny länk från servern).
- Länken till filen gäller ett dygn. Har en pausad nedladdning legat längre börjar den om med en ny länk.

## Snabb start

- Appen skickar startpositionen till servern, så att strömmen förbereds på rätt ställe (korta segment där).
- När fingret landar på en Spela-knapp ber appen servern starta strömmen direkt (`warm=1`), innan du släpper.
- Spelaren frågar `/playback` samtidigt som titelns uppgifter (`/api/items/:id`) i stället för efter, som webben.
  Frågan är samma som förvärmningen (utan ljudspår – servern väljer profilens förval), så den tar över den förvärmda
  strömmen. Valde servern ett annat ljudspår än titelns förval frågar appen igen med ljudspåret, och servern stoppar
  den första strömmen. En ström som aldrig används (spelaren stängd, titeln gick inte att hämta) stoppas. Reglerna:
  `src/startcore.ts` (testas i `test/expo-start.test.js`). Uppmätt i webbläget med 80 ms fördröjning per anrop: svaret
  på `/playback` kommer cirka 90 ms tidigare (en rundresa).
- Utanför hemmet (inte hemadressen, och servern ser inte förfrågan som hemma) mäter appen uppkopplingen och skickar
  den som `bw` (kbit/s) till `/playback`, så att servern listar och förstartar steget som ryms – och kodar om en fil
  som annars skulle remuxas men inte ryms i nätet. Utan mätning gäller serverns gissning som förut. Provet är som
  webbens (4 MB från `/api/speedtest`, avbrutet efter 1 s, takten efter första tredjedelen) och görs med
  `XMLHttpRequest`, eftersom React Natives `fetch` inte ger svaret bit för bit. Det görs i bakgrunden när appen öppnas
  eller kommer tillbaka och när en titelsida öppnas, och gäller i 10 minuter. Utan färsk mätning förvärms inget (appen
  mäter i stället), och uppspelningen väntar högst 1,5 s på en mätning. Förvärmningen och uppspelningen skickar samma
  `bw`. Reglerna: `src/bwcore.ts` (testas i `test/expo-bw.test.js`, också mot en lokal server strypt till 2, 5 och
  20 Mbit/s: mätt inom 1 % på cirka 1,2 s).

## Begränsningar

- Expo Go spelar video med telefonens egen spelare. MKV, DTS och liknande kan den inte spela direkt, så servern
  packar om eller kodar om dem – precis som för webbappen. För att spela allt direkt krävs en egen spelare, och en
  sådan går inte att ladda i Expo Go.
- Live-TV finns, men inte inspelningar och IPTV-filmer och serier. Nedladdning finns (se *Nedladdat*), men utan automatisk synk av följda serier
  (`/api/offline/sync`, som Android-appen har) och utan spellistor. Musik, ljudböcker och poddar finns (se ovan), men utan
  helt glapplösa låtbyten och utan jämn ljudnivå (ReplayGain), övertoning,
  bokmärken och redigering av spellistor – det finns i webben.
- Undertexter och val av ljudspår sköts av telefonens spelare, för de spår som strömmen innehåller.
- Mätningen av uppkopplingen utanför hemmet uppdateras inte från segmenten under uppspelningen (expo-video ger ingen
  mätning av takten, som ExoPlayer i Android-appen) och glöms inte när telefonen byter nät, bara efter 10 minuter.

## Utveckling

- `npm run typecheck` kontrollerar typerna.
- `npx expo export --platform web` bygger appen för webben, vilket går igenom all kod. Samma två steg körs i GitHub
  Actions (`.github/workflows/expo.yml`).
- Koden: `App.tsx` (vilken server, inloggat eller inte, profilväljaren, sidorna), `src/api.ts` (sparade servrar, serveranrop, fel, adresser), `src/theme.ts`
  (webbappens färger och mått), `src/components/ui.tsx` (knappar, kort, hyllor) och `src/screens/` (`Profiles.tsx` är
  *Vem tittar?*). Ljudet: `src/music.ts` (spelarna, kön mot `/api/me/queue`, böckernas och poddarnas position –
  utanför React), `src/components/audio.tsx` (omslag, låtrader, minispelaren), `src/screens/Music.tsx` (fliken Musik,
  album, artist, spellista), `src/screens/Books.tsx` (ljudböcker och poddar) och `src/screens/NowPlaying.tsx`
  (helskärmsspelaren). Nedladdat: `src/offlinecore.ts` (logiken utan filsystem: poster, kö, väntande positioner,
  undertexter, skärmtid utan nät – bara `i18n.ts` importeras), `src/offline.ts` (filerna, `DownloadTask`, serveranropen),
  `src/components/download.tsx` (knapparna) och `src/screens/Downloads.tsx` (Nedladdat). Feedback: `src/feedback.ts`
  (texter, var man är, senaste uppspelningen, anropen) och `src/screens/Feedback.tsx` (formuläret och Mina ärenden).
  Spolning i en omkodning: `src/seekcore.ts` (reglerna, testas i repots `test/expo-seek.test.js`) och `src/screens/Player.tsx`.
  Sammanfattning, intro, eftertexter och kortet för nästa avsnitt: `src/skipcore.ts` (reglerna, samma som webbens
  `web/js/player/autoskip.js`, och `nextCard` för kortets bild, nummer och namn; testas i repots `test/expo-skip.test.js`,
  som jämför med webben) och `src/screens/Player.tsx`. *Tittar du fortfarande?*: `stillWatchingDue` och
  `pauseIsActivity` i `src/skipcore.ts` (`test/expo-still-watching.test.js`, jämför med webben); räkningen (`AUTO`)
  ligger i `Player.tsx` och gäller över avsnitten.
  Sovtimern (månen i spelaren): `src/sleepcore.ts` (val, nedtoning, nedräkning och vad som händer i slutet, samma som
  webbens `web/js/player/sleep.js`; testas i repots `test/expo-sleep.test.js`, som jämför med webben).
  Skärmtiden kvar i spelaren: `src/screenleft.ts` (testas i `test/expo-screenleft.test.js`).
  Förhandsbilder vid spolning: `src/trickcore.ts` (vilken ruta i serverns ark som gäller för en tid, som webben; testas
  i repots `test/expo-trickplay.test.js` mot `test/fixtures/trickplay.json`). Telefonens egna reglage har ingen plats
  för bilden, så `Player.tsx` visar den för den nya positionen en stund efter en spolning och medan strömmen startas om
  vid målet. Bara när titeln har förhandsbilder (`trickplay` i `/api/items/:id`).
- **Texter:** skriv all text som syns på svenska i `t('…')` från `src/i18n.ts` (variabler `t('Säsong {n}', { n })`,
  plural `tn(n, '1 avsnitt', '{n} avsnitt')`) och lägg den engelska raden i `src/i18n-en.ts`. Finns texten redan i
  webbens `web/i18n/en.js` ska den engelska vara exakt densamma. Text som ska följa språket får inte ligga i en konstant
  på modulnivå – gör en funktion (som `KIND()` i `src/feedback.ts`). `test/expo-i18n.test.js` (`node --test
  test/expo-i18n.test.js` i repots rot) letar svensk text utanför `t()` i alla `.ts`/`.tsx` (strängar och JSX-text, med
  uttryckliga undantag i testet), kräver en engelsk rad för varje `t()` och ingen oanvänd, samma `{platshållare}`, samma
  engelska som webben för delade texter, och provar språkvalet, plural och tal i Node.
- Testerna för nedladdningen ligger i repots `test/expo-offline.test.js` och körs med Node (22.18 eller senare läser
  TypeScript): `node --test test/expo-offline.test.js` i repots rot. `offlinecore.ts` testas direkt, `offline.ts` med ett
  låtsat filsystem och en låtsad server (`test/helpers/expo-loader.mjs`, `expo-fakes.mjs`) – telefonens riktiga filsystem
  och nedladdning provas inte där. `test/expo-spoken.test.js` provar boken och avsnittet i kön (`music.ts` med en
  låtsad `expo-audio`), `test/expo-music-offline.test.js` nedladdade album, låtarna i kön utan nät, lyssningarna och
  skärmtiden för musiken.
- Paket utöver mallen: `expo-audio` (ljudspelaren, låsskärmen och bakgrundsljudet) och `expo-file-system` (filerna i
  Nedladdat och nedladdningen med paus, fortsätt och förlopp – ingår i Expo Go). Lägg till paket med
  `npx expo install`, så att versionen passar Expo SDK.
- I webbläget (`npx expo start --web` eller exporten) måste appen och servern ha samma adress, eftersom servern inte
  tillåter anrop från andra webbplatser till `/api/`. Lägg exporten bakom en enkel proxy som skickar `/api/` vidare
  till servern. Telefonen i Expo Go påverkas inte.
