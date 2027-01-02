# Ändringar

## Ej utgiven

## 1.8.3 – 2027-01-02
- **Välj vad som visas i Utvalt**, den stora bilden överst på startsidan. Under *Anpassa startsidan* kan du ta bort barn- och
  familjetitlar och välja vilka bibliotek som får synas där. Valet gäller bara din profil, på alla enheter. Hyllorna är
  som förut.

## 1.8.2 – 2027-01-02
- **BraXhn Relay finns som färdig Docker-image:** `ghcr.io/braxhn/braxhn-relay`. Du behöver inte längre bygga reläet själv, och
  det uppdateras med `docker compose pull && docker compose up -d`. Har du ett relä sedan tidigare: se *Uppdatera* i
  reläets README.
- **Filmer delade i två filer som heter "[1]" och "[2]" blir en film**, till exempel "Prinsessan och grodan 2009 [1].avi" och
  "[2].avi". Förut låg de som två versioner. Det gäller när varje fil är högst en timme lång, så att två hela kopior av
  samma film inte slås ihop. Filmer som redan finns i biblioteket rättas när servern startar.

## 1.8.1 – 2027-01-02
- **Säkerhetsgenomgång av hela projektet.** Servern, webben, reläet och apparna är granskade, och det som hittades är
  rättat med egna tester. Uppdatera gärna snart, särskilt om fler än du har konto på servern eller om du kör ett eget relä.
  - Poddar: en podds server kan inte längre få en webbsida att öppnas på din servers adress.
  - Preparerade undertexter, ljudfiler, tv-guider, kanallistor och e-böcker kan inte längre låsa servern.
  - Konto: byte av e-postadress kräver alltid lösenordet om kontot har ett, nya reservkoder kräver koden från
    autentiseringsappen, och spärren efter felaktiga lösenord gäller överallt där lösenordet frågas efter.
    Pågående uppspelning stoppas när kontot tas bort.
  - Barnprofiler: inspelningsregler gäller bara kanaler som barnet får se.
  - Hemlänken byter inte konto utan att fråga när någon annan är inloggad i webbläsaren.
  - Reläet (1.0.1): en parad server eller en utomstående kan inte längre stoppa det för andra. Kör du ett eget relä
    behöver du uppdatera det.
  - iPhone, iPad och Apple TV går aldrig över från https till http för en publik adress.
  - Raspberry Pi: uppdateringar som hämtas utan https jämförs med versionen på GitHub innan de körs. Uppstartsskriptet
    är säkrare, men det kommer bara med en ny avbild.
  - Expo-appen: säkerhetsrättningar i paketen.

## 1.8.0 – 2027-01-01
- **Lugnare och enklare texter.** Emojis i menyer, knappar, tomma sidor och statusrader är borta. Där en bild behövs
  används samma sorts ritade ikoner överallt, så att de ser likadana ut på alla enheter. Meningar som hängde ihop med
  tankstreck är omskrivna till vanliga meningar i webben, apparna, servern, reläet, Unraid-mallarna och guiderna, på
  svenska och engelska. Emoji-reaktionerna på Ögonblick finns kvar.

## 1.7.14 – 2026-12-31
- **Sök undertext hittar svenska.** Söktes svenska och engelska samtidigt fyllde de engelska hela listan, eftersom de har
  många fler nedladdningar. Nu frågas språk med få träffar en gång till för sig, varje valt språk får plats i listan, och
  svenska visas överst när appen är på svenska. Det gäller även den automatiska hämtningen.

## 1.7.13 – 2026-12-31
- **Lägg till en enskild kanal i Live-TV.** Under Administration → Live-TV och inspelning (och IPTV → Källor) finns
  knappen *Lägg till en kanal*: skriv ett namn och kanalens strömadress, till exempel en .m3u8-adress, och välj gärna
  logga, grupp, nummer och EPG-id för TV-guiden. Kanalen hamnar under *Mina kanaler* och fungerar som andra kanaler:
  Live-TV, TV-guiden, inspelning, favoriter och appar. Servern provar strömmen först och säger till om adressen inte
  svarar eller inte är en videoström – du kan spara ändå. *Uppdatera* tar aldrig bort dina egna kanaler.
- **TV-guiden visar det som går nu direkt efter den första hämtningen.** Förut kunde *Nu* saknas i kanallistan i upp
  till tio minuter om någon öppnat Live-TV innan guiden hämtats.
- **Live-TV syns i webbens meny direkt** när en färdig källa eller HDHomeRun läggs till, utan att sidan behöver laddas om.
- **Live-TV på iPhone och iPad: knapparna krockar inte längre.** Stäng och kanalnamnet ligger nu ovanför bilden i
  stället för ovanpå spelarens egna knappar för bild-i-bild och AirPlay.
- **Radera mitt konto i iPhone-, iPad- och Apple TV-appen.** Under Inställningar, direkt under Logga ut. Appen
  förklarar vad som raderas, du bekräftar med ditt lösenord, och sedan loggar appen ut och tar bort det som laddats ner.
  Samma regler som på webben: administratörer och profiler raderas av någon annan, och barnprofiler ser inte knappen.
  Konton som skapats med enkel inloggning (och inte har något eget lösenord) bekräftar nu med kontots namn, även på webben.
- App Store-texterna uppdaterade, och ny guide för extern test i TestFlight (`apps/apple/appstore/TESTFLIGHT.md`).
- **PIN-koden för profiler: bara siffror och sifferknappsats.** I webben visar telefonen nu sifferknappsatsen när du
  skriver en profils PIN, och bokstäver och andra tecken försvinner direkt (högst 8 siffror). I appen på iPhone, iPad och
  Apple TV skriver du PIN:en på en egen knappsats som på låsskärmen, utan tangentbord. Vid fel PIN töms koden så att du
  kan försöka igen.

## 1.7.12 – 2026-12-30
- **Matchning i Administration: sidan stannar där du var** (ärende #9). Efter Matcha eller Fel titel? laddas bara
  listan om, inte hela sidan, så du slipper rulla ner igen.
- **Matchningen: "Visa filen" och en sökning som förlåter stavfel** (ärende #10). Under Omatchade titlar och Osäkra
  matchningar och i dialogen Matcha/Fel titel? finns knappen *Visa filen*: ett kort klipp ur filen, en bit in, spelas
  tyst bredvid raden eller förslagen, och du kan hoppa framåt och bakåt för att se vilken film det är. Det räknas inte
  som att någon tittat. Sökningen hittar nu även titlar som skrivits isär ("Lejon Kungen" hittar Lejonkungen), utan å,
  ä och ö, med skiljetecken eller fel år, och söker på både svenska och engelska.
- **Rensning av filmer och serier som ingen tittar på (frivilligt).** Under Administration finns ett nytt avsnitt där du
  kan låta servern ta bort filmer och hela säsonger som ingen i hushållet tittat på på ett antal månader. Det är avstängt
  från början och visar först bara listan *Raderas snart* – inget raderas förrän du väljer *Radera*. En titel tas bara
  bort om Radarr eller Sonarr kan ladda ner den igen (minst 3 utgåvor de själva godkänner), aldrig om den finns i någons
  Min lista eller Fortsätt titta, har betyg, ligger i en skyddad samling eller är markerad *Behåll alltid* (knapp i listan
  och på titelsidan), och aldrig den senaste säsongen av en serie som fortfarande pågår. Den tas bort tidigast 14 dagar
  efter att den kom med i listan, högst 5 per dygn. Önskar någon titeln igen godkänns önskan direkt.
- **E-post (valfritt).** Servern kan nu skicka mejl: en länk när någon glömt lösenordet, inbjudningar, svar och ny
  status i supportärenden, när en önskning finns i biblioteket, en sammanfattning av nya filmer och serier varje dag
  eller vecka och besked om viktiga händelser för kontot. Med Microsoft 365 (till exempel support@braxhn.net) går det
  också att svara på mejlet om ett ärende, så hamnar svaret i ärendet. Slå på det under Administration → E-post, och
  välj vilka mejl du vill ha under Mitt konto → E-post. Utan e-post fungerar allt som förut. Guide: docs/epost.md.

## 1.7.11 – 2026-12-30
- **Spelas nu visar allt som strömmas från servern, från alla profiler.** Förut syntes bara filmer och serier, musik
  från webben och apparna, ljudböcker och poddar. Nu syns även live-TV (kanal och programmet som sänds, och var och en
  som tittar på samma kanal), inspelningar (även medan de spelas in), IPTV (filmer, serier och tidigare program),
  musik från musikappar som Symfonium och från Chromecast, AirPlay och CarPlay, musikvideor, ögonblick, delade länkar
  och smart-TV via DLNA. Det gäller widgeten och andra system med en API-nyckel och Spelas nu under Statistik.
- **CarPlay i iPhone-appen: musik, poddar och ljudböcker i bilen.** Fyra flikar – Fortsätt lyssna, Musik, Poddar och
  Ljudböcker – med omslag, och CarPlays egen Spelas nu med hastighet för böcker och poddar och blanda och upprepa för
  musik. Allt spelas som i appen: kön, var du var i boken och det du laddat ner (det syns även utan nät). Video går inte
  i CarPlay, Apple tillåter det inte. **Bilen visar appen först när Apple har gett appen rätten för CarPlay** – fram
  till dess fungerar appen precis som förut (se apps/apple/README.md, CarPlay).
- **Välj undertext innan filmen startar, och sök en på nätet om den saknas** (iPhone, iPad och Apple TV), som i Plex.
  På titelsidan finns nu alltid Ljud och text, även när filmen saknar undertexter, med Sök undertext…. För en serie
  väljer du under Spela-knappen, eller håller inne på ett avsnitt. Undertexten du hämtar är vald när filmen startar.
- **Sök undertext… finns nu även i spelaren på Apple TV** (i undertextmenyn). Filmen pausas medan du söker, och den
  hämtade undertexten slås på direkt.
- **Bättre sökning efter undertexter** i apparna och på webben: välj upp till åtta språk eller alla språk, och sök med en
  annan titel när filmen inte hittas. Träffar som passar filen exakt (✓) visas först, och du ser varifrån undertexten
  kommer, om den är för hörselskadade eller tvingad och bildfrekvensen. Saknas en nyckel till OpenSubtitles, eller
  svarar tjänsten inte, står det vad du kan göra.
- **Android-appen kan läggas upp på Google Play för bilen.** Appen byggs nu för Android 16, som Google Play kräver, och
  det byggs en särskild fil för bilar med Android Automotive OS (som Polestar 4). Nyckeln som Google Play kräver kan
  skapas direkt i GitHub, utan dator. Steg för steg med bara en iPhone står i `apps/automotive/README.md`.
- **Stäng syns igen medan en film laddar** (iPhone/iPad). Titelns bakgrundsbild gjorde spelaren bredare än skärmen,
  så att Stäng och tidslinjens kanter hamnade utanför och spelaren inte gick att stänga utan att starta om appen.
- **Filmer och avsnitt från apparna syns i Spelas nu, statistiken och widgeten även när servern tappat bort dem.** Startades
  servern om, var pausen längre än en kvart eller spelades trailers först, försvann filmen ur Spelas nu för resten av
  tittandet fast den spelade vidare, och tiden räknades inte. Nedladdade filmer i appen på iPhone, iPad och Android räknades
  inte alls. Nu tar servern upp uppspelningen igen så fort appen rapporterar var den är, och nedladdade filmer står som
  *Nedladdad*. Apple TV står nu som Apple TV i stället för iPhone/iPad-app. Gäller appar som redan är installerade.

## 1.7.10 – 2026-12-30
- **4K HDR-filmer startar snabbare och buffrar mindre** (iPhone, iPad och Apple TV med HDR-skärm). Räckte nätet inte
  riktigt för 4K bytte spelaren till en version i 1080p som servern måste koda om, och den omkodningen gick
  långsammare än filmen spelas. Nu skickas filmen orörd, som i Plex.
- **Stäng går alltid att nå medan en film laddar** (iPhone och iPad): knappen ligger kvar uppe till vänster även när
  reglagen är dolda, så att en start som dröjer går att avbryta direkt.

## 1.7.9 – 2026-12-30
- **Sökningen efter poddar och musik i Önska ger svar igen** (Apple TV, iPhone och iPad). Den väntade på musiktjänsten
  även när du sökte efter en podd och hann inte svara, och då blev sidan tom. Nu söks bara det du valt, och går
  sökningen inte visas varför, med Försök igen.
- **Rätta fel titel direkt i appen på iPhone, iPad och Apple TV.** Har en film eller serie fått fel namn, bild och
  beskrivning kan en administratör trycka på Fel titel? på titelsidan, söka på titel och år och välja rätt. Valet låses
  så att det inte ändras vid nästa skanning, och kan låsas upp igen i samma ruta. Andra användare ser inte knappen.
- **Filmer med undertext startar mycket snabbare på Apple TV, iPhone och iPad.** Undertexter från Blu-ray (de som är
  bilder) visas nu av appen ovanpå filmen, som i Plex. Servern behöver inte längre koda om filmen för att få in texten, så
  en 4K-film i HDR startar lika snabbt med undertext som utan, och bilden behåller HDR. Kräver appen i den här versionen.
- **När servern ändå måste lägga in undertexten i bilden** (äldre appar och DVD-undertexter) görs det i högst 1080p, så
  att filmen startar fortare och spelar utan att stanna. Undertexten hamnar nu också rätt på 4K-filmer och blir inte grå
  i HDR-filmer.

## 1.7.8 – 2026-12-29
- **Dolby-ljud på iPhone och iPad även i MKV-filer med H.264.** Förut blev Dolby Digital, Dolby Digital Plus och Atmos
  stereo när filmen inte kunde spelas direkt. Nu följer surroundljudet med orört, till exempel till en hemmabio via
  AirPlay eller till hörlurar med rumsligt ljud. Kräver appen i den här versionen.
- **Fortsätt titta startar snabbare i vissa filmer på Apple TV, iPhone och iPad.** Filmer som förut kodades om när man
  fortsatte mitt i (eller spolade) spelas nu utan omkodning.
- **Förhandsbilder i Apple TV:s tidslinje** när du spolar med fjärrkontrollen, och snabbspolning framåt och bakåt.
  Bilderna görs första gången en film spelas, så de syns från andra gången. Gäller inte än filmer i HDR, HEVC eller
  med Dolby-ljud på iPhone och iPad.
- **Hem tar dig hem** (Apple TV, iPhone och iPad): klickar du på fliken du redan står i, till exempel Hem inne på en
  film, kommer du tillbaka till flikens första sida.
- **Platsen står kvar i biblioteket** (Apple TV, iPhone och iPad): backar man från en film eller serie hamnar man där
  man var, i stället för överst tills man rörde fjärrkontrollen.
- **Önska poddar och musik på sidan Önskningar** (Apple TV, iPhone och iPad): välj Poddar eller Musik bredvid Filmer
  och Serier och sök. Det du skrev i Sök följer med när du går från Sök till Önskningar, så att förslagen syns direkt.
- **Film i flera filer blir en film.** En film som är delad i två eller flera filer (till exempel *CD01* och *CD02*,
  *disc 1*, *part 2* eller *del 1*) visas nu som en film med hela längden, och delarna spelas i följd. Spola, Fortsätt
  titta och undertexterna gäller hela filmen. Delar som redan låg i biblioteket som egna titlar slås ihop av sig själva,
  och det man sett följer med.
- **Rätt fil väljs.** Finns samma film i flera filer väljs nu den som är hela filmen: en hel fil eller alla delar går
  före en ensam del, och bland dem den vars längd stämmer med filmen. Titelsidan visar den filens längd och tid kvar
  (förut kunde det stå 46 min för en film på 92 min).
- **Välj version själv.** Har en film flera versioner kan du välja vilken fil som spelas på titelsidan, både i webben
  och i iPhone-, iPad- och Apple TV-appen (*Version: 1080p · 1 h 32 min*). Valet sparas för din profil, så Fortsätt
  titta fortsätter i samma version på alla enheter.
- En film i flera delar laddas ner en del i taget (*Ladda ner del 1*, *del 2*). Spara offline ger hela filmen i en fil.

## 1.7.7 – 2026-12-29
- **Rätt tid kvar på titelsidan.** För vissa äldre filer var längden i biblioteket fel (Shrek 2 stod som 46 min fast
  den är 92 min), så titelsidan visade för lite tid kvar och filmen kunde räknas som sedd för tidigt. Längden rättas nu
  av sig själv med spelarens längd första gången filmen spelas.

## 1.7.6 – 2026-12-29
- **Uppspelningen i iPhone-, iPad- och Apple TV-appen tål nätavbrott.** Försvinner nätet mitt i en film står det
  *Anslutningen bröts* och filmen fortsätter själv där den var när nätet är tillbaka (appen försöker i upp till fem
  minuter innan felet visas), som i Plex.
- **Apple TV byter till filmens bildfrekvens även när filmen inte spelas direkt** (MKV och omkodning), om *Anpassa
  innehåll → Bildfrekvens* är på i Apple TV:s inställningar. Förut stod skärmen kvar på 60 Hz, och film i 24 bilder per
  sekund rycker då lite hela tiden.
- HEVC-filer i MP4 som Apple inte spelar direkt (märkta *hev1*) spelas nu utan omkodning och utan att filmen först ger
  fel. Gäller filer som läses in eller ändras efter uppdateringen.
- iPhone och iPad med AV1 i hårdvara (iPhone 15 Pro och senare, iPad med M-chip) spelar AV1-filer direkt i stället för
  att servern kodar om dem. Apple TV HD får 4K-filer omkodade till 1080p direkt, i stället för att filmen först ger fel.
- **Välj undertextens storlek** (Liten, Normal, Stor, Störst) i spelaren på Apple TV (svep nedåt → Textstorlek) och på
  iPhone och iPad (Ljud och undertexter). Valet sparas på enheten.

## 1.7.5 – 2026-12-29
- **Apple TV frågar Vem tittar? varje gång appen öppnas**, om hushållet har flera profiler, så att barn inte av
  misstag hamnar i en vuxen profil. En profil med PIN kräver alltid PIN, även om den var vald förra gången – ge därför
  de vuxna profilerna en PIN under Profiler i webben.
- **Minispelaren på Apple TV** har knappar i tv-storlek som går att välja med fjärrkontrollen (de låg ihoptryckta
  ovanpå varandra), och listorna slutar ovanför den. Samma rättelse för ljudböcker och poddar. Nu spelas har inte
  längre texterna under knapparna.
- **Biblioteket på Apple TV.** Bibliotekets namn ligger inte längre kvar ovanpå affischerna utan står i en rad överst
  med Sök i biblioteket och Sortera och filtrera (nås med uppåt från första raden), bokstäverna A–Ö längst till höger
  hoppar till vald bokstav, och filmer i samma samling (t.ex. Dumma mej 1–4) visas som ett kort som öppnar samlingen i
  utgivningsordning. Samlingarna och sökningen finns även på iPhone och iPad.
- **Önska direkt från Sök, även poddar och musik.** På Apple TV finns knappen Önska överst i Sök (och kvar under Inställningar). Hittar sökningen inte det du letar efter visas förslag att önska under träffarna, i appen på Apple TV, iPhone och iPad: filmer, serier, poddar och musik. En podd läggs till hela, med avsnitten. Söker du på en låt önskas albumet den finns på, och finns låten bara som singel eller EP önskas den i stället. En serie som redan finns hos Sonarr men inte bevakas får nu alla säsonger bevakade.

## 1.7.4 – 2026-12-29
- **Apple TV somnar inte mitt i musiken.** Medan musik, en ljudbok eller en podd spelar och Nu spelas eller låttexten
  visas startar varken skärmsläckaren eller viloläget. När du pausar eller stänger gäller de vanliga tiderna igen.
- **Blanda på Apple TV och i webben.** På Apple TV finns Blanda nu också i minispelaren, knapparna i Nu spelas syns
  tydligt när de är markerade och det står under knapparna om låtarna blandas och upprepas. Blanda och upprepa går även
  att välja i Apple TV:s egen Nu spelas. Webbens musikspelare har fått en Blanda-knapp; tryck igen för att få tillbaka
  den vanliga ordningen.
- **Önska-sidan i ny form, i appen och i webben.** Stor sökruta med Filmer/Serier som söker medan du skriver, veckans
  populära titlar som förslag innan du sökt, och träffarna som affischer med en bricka som visar läget (Önska, Önskad,
  Laddas ner 45 %, Finns – titta, På Netflix). Ett tryck på en affisch visar bakgrundsbild, beskrivning och en stor
  Önska-knapp. Mina önskemål är kort med affisch, statusfärg och förlopp, i grupperna Pågår, Väntar på svar, Klara och
  Nekade (administratören har det som väntar först). På iPhone känns det i handen när en önskan gått iväg.
- **Färdiga TV-källor och antennguide:** under Live-TV i administrationen finns *Lägg till färdig källa* med *Free-TV
  (Sverige)* (bara kanaler som är gratis, t.ex. SVT och Kunskapskanalen) och *iptv-org (Sverige)* (fler öppna strömmar,
  med en varning om att rättigheterna kan variera). Källan läggs till som en vanlig lista med TV-guide, uppdateras varje
  dygn och visar inga vuxenkanaler. *Antenn-TV med HDHomeRun* förklarar hur du ser SVT:s kanaler gratis via antenn och
  lägger till HDHomeRun. Kanalnamn från guider med [taggar] kopplas nu också ihop med rätt kanal.

## 1.7.3 – 2026-12-29
- **Önska filmer och serier i iPhone-, iPad- och Apple TV-appen**, som i webben. Hittar Sök inte det du letar efter
  kan du önska det direkt; sidan Önskningar finns också under Mer (iPhone och iPad) och Inställningar (Apple TV). Där
  syns om titeln redan finns, redan är önskad eller finns på en tjänst ni har, och under Mina önskemål hur det går,
  med nedladdningens förlopp. En väntande önskan går att ta bort, och administratören kan godkänna eller neka. En
  notis om en egen önskan öppnar sidan, och för betrodda profiler står det *Godkänns direkt*.
- **Betrodda användare:** under Administration → Användare → Rättigheter (och i inbjudningar) kan du markera en
  användare som betrodd. Hens önskemål om filmer, serier, musik och böcker skickas då vidare direkt utan att du behöver
  godkänna dem, och det gäller även kontots profiler.
- **Notiser om önskemål:** den som önskat en film eller serie får en push-notis i appen när önskan godkänns (eller
  avböjs), när den har hittats och nedladdningen börjat, och när den finns att titta på. Når pushen inte fram (till exempel när
  push inte är inställt) visar appen samma notis själv när den tittar efter nyheter i bakgrunden.
- **Inbjudan öppnas i iPhone- och iPad-appen.** På inbjudningssidan finns knappen *Öppna i BraXhn TV-appen*: appen fyller i serverns adress själv och visar *Skapa ditt konto* (namn och lösenord två gånger). Är appen redan inloggad frågar den först. Dialogen där administratören skapar inbjudan berättar det.
- **Omdömen som familjen ser och svarar på.** På film- och seriesidan (webben, iPhone, iPad och Apple TV) kan du
  skriva ett omdöme med 1–5 stjärnor (halva går bra) och en kort text. Alla som får se titeln ser snittet och omdömena
  och kan svara i en tråd som en chatt; den som skrev och de som svarat får en notis. Barnprofiler läser men skriver
  inte. De egna betygen är fortfarande privata.

## 1.7.2 – 2026-12-28
- **Undertexter synkas automatiskt i iPhone-, iPad- och Apple TV-appen**, som i webben. När du slår på en nedladdad
  undertext som inte är synkad synkar appen den mot ljudet (om Synka automatiskt är på under Mitt konto →
  Uppspelning) och visar förloppet i en liten rad. Under Ljud och undertexter står hur undertexten flyttats, med
  knapparna Synka automatiskt och Ångra, och på iPhone och iPad Spara för tidsjusteringen, som då gäller alla som
  tittar. Barnprofiler kan inte ändra synken.
- TestFlight-bygget slår nu på push-notiser för appen av sig självt (i 1.7.1 stoppades det av ett fel i anropet till Apple).

## 1.7.1 – 2026-12-27
- **Filmer i 4K HDR startar i iPhone- och iPad-appen** (ärende #6). Om telefonen inte vill spela HDR just då, kom
  felet "URL som inte stöds" och filmen startade inte. Servern erbjuder nu också en vanlig version (högst 1080p, utan
  HDR) som telefonen kan välja, och appen byter själv till omkodning om felet ändå kommer. Serverns del hjälper även
  äldre versioner av appen.
- **Anpassa startsidan i iPhone-, iPad- och Apple TV-appen** (ärende #7). Knappen längst ned på startsidan (eller
  Anpassa i raden överst) visar alla hyllor: visa eller dölj dem, dra dem i den ordning du vill, stäng av den stora
  bilden överst eller återställ. Valen sparas på servern och gäller också i webben och på dina andra enheter.
- **Notis när ditt feedbackärende uppdateras.** När teamet svarar eller ändrar status, eller en administratör svarar,
  godkänner eller öppnar ärendet igen, visar iPhone- och iPad-appen en notis, till exempel "Ditt ärende är åtgärdat i
  1.7.1". Appen frågar om lov först när du har skickat ett ärende eller öppnar Mina ärenden. Ett tryck öppnar ärendet,
  Mina ärenden visar en prick vid det som är nytt och fliken Mer en siffra. Webbens Feedback-knapp räknar med
  uppdateringarna, och Apple TV visar siffran under Inställningar → Feedback.
- **Push-notiser via BraXhn Relay.** Är servern parad med ett relä som har en push-nyckel kommer notisen direkt, även
  när appen är stängd. Annars kontrollerar appen själv när den öppnas, var femte minut och i bakgrunden. Notisen säger
  bara vad som hänt, aldrig vad ärendet handlar om. Administration → Fjärråtkomst via relä visar om push fungerar och
  har knappen *Skicka testnotis till mig*.
- BraXhn Relay kan skicka push-notiser till apparna när den som driver reläet har lagt in en APNs-nyckel
  (`APNS_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID`). Reläet behöver byggas om för det.
- iPhone och iPad: när musiken eller ljudboken är pausad har minispelaren ett kryss som stänger den.

## 1.7.0 – 2026-12-27
- **iPhone- och iPad-appen är omgjord.** Nytt utseende med en stor bild överst på startsidan och hyllor som Fortsätt
  titta, Nytt i varje bibliotek, Min lista och Kommer snart. Titelsidan har en tydlig Spela-knapp, säsonger och
  avsnitt med bilder, skådespelare och liknande titlar. Biblioteket fyller skärmen och kan sorteras och filtreras, och
  sök visar senaste sökningar och personer. Bilderna sparas i appen, så att rullningen går mjukt. Appen är alltid mörk.
- Fem flikar på iPhone och iPad: Hem, Sök, Musik, Lyssna och Mer (Live-TV, Nedladdat och Inställningar).

### Spelaren i iPhone- och iPad-appen
- Egna reglage i stället för Apples, så att inget längre ligger ovanpå titeln eller knapparna. Stor spela/paus med
  ±10 sekunder, tidslinje med kapitel och förhandsbild, dubbeltryck för att hoppa och svep för ljusstyrka och volym.
- Inga tekniska ord på skärmen. Ljudspåren heter till exempel "Engelska · 5.1", och detaljerna om strömmen står under
  Information, där du också väljer kvalitet.
- Ljud och undertexter i en egen panel med Sök undertext…, tidsjustering, Nattläge och Tydligare dialog.
- Hastighet, sovtimer, kapitel, nästa avsnitt, fyll skärmen, AirPlay och bild-i-bild (startar också när du lägger
  undan appen). Låsskärmen visar titel och bild och har egna knappar.
- Går filen inte att spela direkt byter spelaren själv till omkodning, och en ström som bryts mitt i filmen fortsätter
  där den var. Felen säger vad du ska göra och har Försök igen.

### Musik, ljudböcker och nedladdat i iPhone- och iPad-appen
- Ny albumsida där knapparna aldrig bryts mitt i ord, nya sidor för artister, spellistor och smarta listor, och Spela
  härnäst och Lägg sist i kön på varje låt.
- Nu spelas i helskärm med omslagets färger, kö som går att ordna om, låttext, AirPlay och sovtimer. Dra upp
  minispelaren för att öppna den.
- Samtal och utdragna hörlurar pausar, och uppspelningen fortsätter efter samtalet. Spolning från låsskärmen.
- Ljudböcker visar kapitel, tid kvar vid vald hastighet (0,75–3×), sovtimer till kapitlets slut och Markera som
  lyssnad.
- Nedladdat visar hur mycket som används och är ledigt. Filmnedladdningar kan pausas och fortsättas.

### Apple TV
- Samma utseende som i iPhone-appen: bakgrunden når ut till kanterna och knapparnas text syns hel.

### TMDB
- TMDB:s logotyp och texten "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or
  otherwise approved by TMDB." finns under Om BraXhn TV i webben (Mitt konto), iPhone- och Apple TV-appen och
  Windows-appen, och i README.
- Uppgifter och bilder från TMDB förnyas efter ungefär fem månader och tas bort efter sex om de inte gick att förnya.
  Titeln går då tillbaka till filnamnet eller NFO-filen. Sett, framsteg, betyg, Min lista, egna bilder och låsta fält
  rörs aldrig.

### Undertexter
- Subdl och Podnapisi används som reserv när OpenSubtitles inte hittar något. Undertexter därifrån synkas alltid mot
  ljudet. Automatisk hämtning kräver fortfarande en nyckel till OpenSubtitles eller Subdl (Administration →
  Inställningar).

### App Store
- App Store-sidan, skärmbilderna och integritetsuppgifterna fylls i från repot. Byggena till TestFlight görs med
  Xcode 27 och får rätt version och byggnummer.

### Språk
- Engelska: hyllan "New in <bibliotek>" och de smarta musiklistornas namn följer profilens språk.

## 1.6.0 – 2026-12-26
- **Apple-appen förberedd för App Store och TestFlight.** Ett nytt flöde i GitHub signerar och laddar upp
  iPhone/iPad- och Apple TV-appen, med version från servern. iPhone, iPad och Apple TV är nu samma app i butiken.
  Integritetspolicy och text till Apples granskning finns. Det du gör själv står i `apps/apple/APPSTORE.md`.

### Undertexter
- Saknade undertexter hämtas automatiskt från OpenSubtitles när en nyckel finns, både vid skanning och när du börjar
  titta. Undertexter som inte är exakta träffar synkas mot ljudet, och de som inte gick att synka säkert märks
  "kanske inte synkad". Har du stängt av automatisk hämtning slås den på en gång vid uppdateringen.
- Nytt "Sök undertext…" under ⚙ i webbspelaren, även när titeln saknar undertexter. Den hämtade slås på direkt.
- Administration visar hur många undertexter som hämtats och synkats. "Bara exakta träffar" är nu av som standard.

### Apparna hemma
- Apparna (Android, Expo, iPhone och Apple TV) avgör nu hemma eller borta på samma sätt. Innan servern har svarat
  gissar appen inte, och då väljer servern själv. Det ger inte längre långsam start eller omkodad film hemma medan
  provet pågår.
- Expo-appen hämtar inte längre hela serien varje gång ett avsnitt startar för att hitta nästa avsnitt. Det sparar
  data på mobilnätet.
- Nästa avsnitt i Expo-appen börjar från början, som på webben och i Android-appen.
- Det automatiska testet av apparnas kontakt med servern täcker nu även Expo-appen, så att serverändringar som skulle
  slå sönder den märks direkt.

### Drift dygnet runt
- När många titlar tas bort vid en skanning (t.ex. över tusen filmer vars filer saknats länge) tas de bort lite i
  taget, så att filmer som spelas inte hackar.
- När servern stängs av tas omkodningarnas tillfälliga mappar bort, i stället för att bli kvar på disken.
- På sidor med väldigt många nya affischer görs alla bilder i rätt storlek, inte bara de första 300. Resten görs i
  lugn takt efteråt.
- Servern, nödsidan och återställningsverktyget använder aldrig den riktiga /config av misstag när de körs i ett test
  eller ett skript.

### Språk
- Engelska: fler felmeddelanden från servern (bibliotekets mappar, Sonarr/Radarr, inspelningar, hämtningar) och
  avsnitt utan namn i Spelas nu och kalendern visas nu på engelska i stället för svenska.
- Hyllan Samlingar heter "Collections" på engelska. Musikens samlingsskivor heter nu "Samlingsalbum".
- Larmen till mobilen skickas på det språk du väljer under Administration → Notiser. Disklarmet är helt på det
  språket.
- Statistik, årssammanfattning och artistkort skriver "gånger", "personer" och "album" rätt på båda språken. I appen
  visas nedladdade avsnitt på det språk appen har just nu.

### Förhandsbilder vid spolning
- Apparna för iPhone, iPad, Apple TV, Android, Google TV och Expo visar nu förhandsbilder när man spolar, som webben
  och Windows-appen redan gör.
- På Android och Google TV syns bilden ovanför tidslinjen medan man spolar, också med fjärrkontrollens pilar.
- På iPhone, Apple TV och i Expo-appen syns bilden för det nya stället en kort stund efter spolningen och medan filmen
  laddas där.

### Enkel inloggning i apparna
- Logga in med till exempel Authentik eller Authelia direkt i iPhone-, iPad-, Android- och Expo-appen. Inloggningen
  sker i webbläsaren och appen blir inloggad när du kommer tillbaka.
- Har du redan ett konto med samma namn, eller kräver kontot en kod från autentiseringsappen, gör du det i webbläsaren
  som vanligt. Sedan skickas du tillbaka till appen.
- Windows-appen: inloggningen hos leverantören hamnar inte längre i webbläsaren när man skickar formuläret där.

### Musik i apparna
- Spellistor kan laddas ner för att lyssna utan nät (servern; långa listor hämtas i delar). Apparna visar det inte än.
- Android-appen visar låttexten till låten som spelas: Låttext i sidomenyn, och texten följer låten och spolar när du
  trycker på en rad.
- Expo-appen har fått sovtimer i ljudspelaren: 15–60 minuter eller när låten, kapitlet eller avsnittet tar slut.
  Ljudet tonas ner innan spelaren pausar.
- Expo-appen: tryck på hjärtat vid låtens namn för att spara den bland favoriterna.

### Live-TV och foton i apparna
- Expo-appen har fått live-TV: kanallistan med vad som går nu och sedan, kanalens TV-guide och uppspelning.
  Barnprofiler ser bara de kanaler de får se.
- Fotobiblioteken finns nu i iPhone-, Android- och Expo-appen: bläddra per månad eller i album och visa fotona i
  helskärm.

### Webbspelaren och Spela på…
- "Spela på…" visar en TV eller dator direkt när den ansluter, i stället för efter några sekunder.
- Efter ett avbrott ansluter webben igen inom någon sekund i stället för efter 15 sekunder.
- Chrome och Edge som spelar video med grafikkortet slipper onödig omkodning av vissa filer när man fortsätter titta.

## 1.5.9 – 2026-12-21
- **Hela projektet genomtestat med testbottar.** 59 av 61 bekräftade fel är rättade. Viktigast: hemma via domänen,
  tunneln eller reläet blir det nu full kvalitet utan onödig omkodning, och ett barnkonto kan inte längre skapa en
  profil utan åldersgräns.

### Säkerhet och API
- Ett barnkonto (till exempel från en inbjudan med åldersgräns) kan inte längre skapa en profil utan åldersgräns för
  att se filmer för äldre. Profilerna får aldrig högre gräns än kontot, och befintliga profiler rättas när servern
  startar.
- För stora förfrågningar får appar och webbläsare inte längre att hänga i flera sekunder.
- Hälsokontrollen svarar "För stor förfrågan" i stället för "Internt fel".
- Felaktiga värden (till exempel ett namn som inte är text) ger ett begripligt fel i stället för "Internt fel", och
  inget konto eller ingen nyckel får namnet "[object Object]".
- Barnprofiler ser rätt antal titlar i biblioteken.
- Att ta bort en användare eller utloggad enhet som inte finns ger nu "Finns inte" och skrivs inte i loggen.
- Felsvar för ogiltiga adresser och saknade bilder har nu en text.

### Uppspelning
- Hemma via domänen, tunneln eller reläet blir det nu full kvalitet. När Windows-appen hemma når serverns hemadress,
  eller webbens Öppna hemadressen används hemma, lär sig servern hemmets publika adress. Uppspelning därifrån (även
  webben och PWA:n) räknas då som hemma för kvaliteten, så filmer omkodas inte längre i onödan. Det gäller bara
  kvaliteten och aldrig inloggning eller administration. Adresserna och när de senast bevisades syns under
  Administration → Hemadressen, där de kan glömmas. De glöms av sig själva efter 14 dagar.
- Via VPN (med "räkna VPN-nätet som hemma") och betrodda nät spelas filmer nu i hemmets kvalitet, som administrationen
  redan räknade dem.
- Windows-appen och Pi-skärmen spelar nu AVI, MPEG, TS, WMV och FLV direkt utan omkodning. Windows-appen spelar också
  H.264 i 10 bitar direkt.
- Tydligare skäl i spelaren: "uppkopplingen räcker inte för originalfilen" och "bithastigheten sänks till nivån för
  1080p", i stället för "formatet stöds inte direkt".
- Undertexter utan språk heter "Okänt språk" i stället för "Root".
- Flera omkodade uppspelningar på samma konto stoppar inte längre varandra så att alla får fel. Går kontot över sin
  gräns får bara den nya uppspelningen ett begripligt fel.
- Upprepade uppspelningsstarter startar inte en mängd omkodningar, och oanvända omkodningsmappar tas bort direkt.
- Omkodningar stoppas när servern stannar, även om den kraschar.
- Mindre rättning: en felaktig byteförfrågan (Range) ger hela filen i stället för ett fel.

### Webben
- Smarta spellistor: fält, villkor och sortering visas på engelska när profilen är på engelska.
- Webben på engelska: '1 book', 'Movie', 'Code', 'Choose the right movie' och 'file' i stället för svenska ord.
- Det lilla videofönstret på mobilen har nu en knapp för att förstora spelaren igen. Ett tryck på titeln förstorar
  också.
- Musikspelaren längst ner är en egen del av sidan för skärmläsare ("Musikspelare").
- Fel bok? och Fel artist? visar felet på engelska när profilen är på engelska, till exempel "Search failed: … too
  many requests – paused". Det gäller också senaste felet för musikmetadata i Administration.
- TV-guiden utan kanaler visar "Inga kanaler ännu" med en knapp till Administration. Det första klockslaget klipps
  inte längre.
- Årssammanfattningen visar samma bild som biblioteket för filmer utan affisch.
- "Vem tittar?" visar inte längre förra profilens musikspelare. Kön visas när du har valt profil.
- När du skapar det första kontot säger rubriken och flikens titel "Skapa administratörskonto".

### Bibliotek
- Ljudböcker: en bok som redan är dold räknas inte längre i skyddet mot att många böcker tas bort på en gång. Förut
  kunde en omdöpt bok synas två gånger.
- Ljudböcker och e-böcker: döper du om en bokmapp eller en e-boksfil följer läsposition, lyssnarposition och bokmärken
  med (om ingen annan bok som saknas har samma storlek).
- Musik: samlingsskivor (compilation-taggen) utan albumartist blir ett album av "Various Artists". En låt med "feat."
  eller en annan artist i samma mapp och med samma albumtitel hamnar i samma album, i stället för att albumet delas
  upp.
- Musik: döper du om en låtfil följer betyg, bokmärken från musikappar och låttext med, precis som favoriter och
  spellistor.
- DLNA: videoklipp i fotobiblioteket går inte längre att nå via DLNA.
- Två serier med samma namn går att skilja åt: året visas på seriekortet och i DLNA, till exempel "Doctor Who (2005)".
- Poddar: avsnitt utan guid, eller där guid tagits bort ur flödet, blir inte längre dubbletter när ljudadressen
  ändras.
- Serier: döper du om en fil så att avsnittets namn finns i filnamnet, ersätter det namnet "Avsnitt 2" om avsnittet
  inte fått något annat namn.
- NFO: tar du bort en NFO-fil försvinner också dess år, handling och genre. Åldersgränsen ligger kvar.
- Foton: en fil som inte är en bild (till exempel en trasig kopia som heter .jpg) visas inte längre som en tom grå
  ruta. Skanningen varnar för den i stället.

### Drift och administration
- Kopian av databasen som sparas före en uppgradering kan nu bara läsas av servern. Förut kunde alla som kom åt
  appdata-mappen läsa den. Äldre kopior rättas vid nästa start.
- Nödsidan visar säkerhetskopiornas tid i svensk tid i stället för UTC.
- En METRICS_TOKEN som är kortare än 8 tecken (eller har mellanslag) fungerade aldrig, och inget sa det. Nu varnar
  loggen, Drift och säkerhetskontrollen.
- Inställningar: ett felskrivet skanningsintervall (till exempel -5 eller "abc") stängde tyst av den automatiska
  skanningen. Nu får du ett besked och inget ändras. Samma sak för språk som inte finns i listan.
- Live-TV: lokala M3U- och XMLTV-filer fungerar nu också när konfigurationsmappen inte är /config.
- Unraid-mallarna låser inte längre "x264-preset" och "Max omkodningar". Tomt betyder automatiskt: superfast för 4K
  och ett tak som passar processorn. Hårdvaruomkodning kan väljas som auto. Har du redan installerat från mallen
  ligger de gamla värdena kvar. Töm fälten om du vill ha de automatiska.
- Reläets beskrivning sa att rättning av metadata alltid kräver tvåstegsverifiering. Det gör det bara om du slagit på
  det. Texten är rättad, och CURATE_ANYWHERE och CURATE_REQUIRE_2FA står nu i listan över miljövariabler.
- Blev en säkerhetskopia inte återställd för att filen var trasig syns det nu i säkerhetskontrollen och under
  Statistik → Säkerhetskopior. Förut stod det bara i loggen. Gamla rester efter återställningar städas bort.
- Diagnostikpaketet tar inte längre med dina egna domännamn, Trakt-klient-id, länkar eller mappnamn (om du inte
  kryssat i mappnamn). Domänen döljs också i loggen.
- Felmeddelanden på enkel svenska: en kanal som inte går att starta säger till exempel att den inte finns hos
  leverantören (404) och vad du kan göra. En mapp för extern säkerhetskopia som inte går att skriva i förklaras utan
  teknisk text. Notisadressen säger att både http:// och https:// fungerar.
- Inspelningar: efter en omstart fortsätter inspelningarna som pågick, i stället för att en bokning som väntade (ofta
  på en trasig kanal) tar tunern. En trasig kanal släpper tunern mellan försöken. Misslyckas en inspelning står det
  varför, i stället för "tom fil".

### Apparna
- Windows-appen: byter till serverns hemadress direkt efter inloggningen och stannar på sidan du hade öppen, i stället
  för att hamna på startsidan. Är du redan inloggad där med samma profil behövs ingen ny engångskod.
- Windows-appen: när nätet ändras slutar appen använda hemadressen direkt, tills servern visat att det verkligen är
  den. Annars går appen tillbaka till den vanliga adressen.
- Expo-appen: provar bara adresser i hemnätet, aldrig telefonen själv eller en publik adress utan https (samma regler
  som de andra apparna).
- Administration: säger tydligt när servern körs i Docker och inte känner sin adress på hemnätet, och vad du ska
  skriva in (t.ex. http://192.168.1.10:8420). Säkerhetskontrollen varnar också. Unraid-mallen har ett nytt valfritt
  fält: Hemadress.

### Testsviten
- Testsviten är stabilare: testet för ändrad NFO och bildfärg och testet för snabbstart av musik kunde fallera när
  datorn var hårt belastad. Nu gör de det inte längre.
- Syntaxkontrollen (npm run verify) kontrollerar nu också Pi-agentens inställningssida och alla stilmallar, inte bara
  webbens.
- Testerna städar efter sig och lämnar inga tillfälliga mappar kvar i /tmp. Sätt BXTV_KEEP_TMP=1 om du vill behålla
  dem för felsökning.

## 1.5.8 – 2026-12-17
- **Windows-appen spelar orört hemma.** Appen var sparad med serverns publika adress och räknades därför alltid som
  utanför hemmet – även hemma – så filmerna omkodades (HEVC, HDR→SDR) och startade långsamt eller hackade. Nu märker
  appen när datorn är på hemnätet och öppnar serverns hemadress (bevisad med serverns id och ett prov, samma regler
  som iPhone- och Android-appen); filmerna spelas då orörda, oftast i den inbyggda spelaren. Servern behöver känna till
  sin hemadress (Administration → BraXhn Relay → Hemadress). Kan stängas av i appens meny.

## 1.5.7 – 2026-12-14
- **Windows: hörlurarnas och tangentbordets medieknappar.** Spela/paus, nästa och spola från AirPods och andra
  Bluetooth-hörlurar, medietangenterna och Windows medieruta styr nu både webbspelaren (musik, ljudböcker, poddar och
  filmer) och den inbyggda spelaren, även när appens fönster inte är i förgrunden. Medierutan visar titel och artist.
  Förut lämnade appen det åt WebView2, som inte kopplar webbens Media Session till Windows. Appen registrerar sig nu
  själv i Windows medieruta (`apps/windows/BraXhnTV/MediaControls.cs`, `Logik/MediaKeys.cs`), och skriptet i
  serverns sidor (`Inject.cs`) berättar vad som spelas och kör knapparna. `test/windows-medieknappar.test.js` och
  `MediaKeysTest.cs`.
- **Windows-appen: litet fönster för den inbyggda spelaren.** Knappen uppe till höger i spelaren (eller **P**) krymper
  filmen till ett hörn nere till höger, så att du kan bläddra i biblioteket medan den spelar. Klicka på bilden eller
  på knappen i hörnet för att göra den stor igen.

## 1.5.6 – 2026-12-09
- **Säkerhetsgenomgång.** Inloggning: enkel inloggning (OIDC) kräver kontots egen tvåstegsverifiering, och länken
  som kopplar ett befintligt konto gäller bara i webbläsaren som påbörjade inloggningen. Byte till en
  administratörsprofil kräver PIN eller huvudkontots lösenord. Ett godkännande med kod försvinner när godkännarens
  inloggning tas bort. Klientens adress: ett hopp i `X-Forwarded-For` som inte går att tolka räknas aldrig som hemma,
  gissningsspärrarna räknar påhittade hemadresser på avsändaren (även för Mitt konto, OPDS, Subsonic och `/metrics`),
  kontospärren växer vidare efter en lång spärr, och en TOTP-kod kan inte återanvändas under Mitt konto. Det första
  kontot kan inte skapas via Dockers vidarebefordran utan proxy, och säkerhetskontrollen varnar för sådana
  förfrågningar. Data: exporten tar inte med Trakt-nycklar eller aviseringsnycklar, en önskan som någon annan gjort
  visar inte vem, sökvägar i inspelningar och skanningens varningar bara för administratören, hushållets önskningar och
  lyssningsstatistik för administratören bara hemma (eller med administration utifrån), `Cache-Control: private` på
  filer från biblioteket, Subsonic-artistbilder kontrolleras mot biblioteksbehörigheten och senaste sökningar sparas per
  profil. Poddar: flöden tolkas i linjär tid (ett elakt flöde kunde låsa servern), nedladdade avsnitt har ett tak
  (50 GB, minst 5 GB ledigt) och en podd kan uppdateras en gång i minuten. Readarr-omslag hämtas med samma skydd som
  poddar (inga interna adresser, högst 5 MB). Drift: databasen, nycklarna och säkerhetskopiorna får rättigheten 0600,
  `entrypoint.sh` följer inga symboliska länkar när den byter ägare, reläets administratörsnyckel sparas inte i
  webbläsaren, Windows-appen använder aldrig en libmpv utan kontrollsumma och låter bara sina egna sidor styra
  serverlistan, Android-appens MusicService tar bara emot betrodda appar, och Pi-agenten nekar förfrågningar med fel
  `Host` (skydd mot DNS-rebinding). Se `docs/sakerhet.md`.
- **Raspberry Pi 4 som TV-box.** En egen avbild för minneskortet (`BraXhnTV-Pi4-<version>.img.xz`, byggs av flödet
  *Raspberry Pi-avbild* med pi-gen på Raspberry Pi OS Lite Trixie, 64 bitar) gör en Pi 4 till en TV-box: Chromium i
  kioskläge (cage) med webbappens TV-läge, TV:ns fjärrkontroll via HDMI-CEC (OK, Tillbaka, pilar, play/paus, siffror
  för inloggningskoden; blå knappen öppnar skärmens inställningar), och en egen spelare (mpv) för filmer och serier
  med hårdvaruavkodning – 4K HEVC direkt, H.264 upp till 1080p. Spelaren har en egen spelarrad (spola, ljud och
  undertext, nästa avsnitt med nedräkning, *Spela i webbläsarens spelare*), byter TV:ns upplösning och bildfrekvens
  efter filmen och kan skicka Dolby Digital/DTS/TrueHD orört till förstärkaren. Första starten frågar efter wifi
  (tangentbord på skärmen) och server, som skärmen letar efter själv i hemnätet; allt kan också skrivas i förväg i
  `braxhn.txt` på startpartitionen. Skärmens program hämtas från servern (`GET /api/pi/agent`), provas och läggs
  tillbaka till förra versionen om det inte startar. Webben pratar med skärmen över samma `native-*`-meddelanden som
  Windows-appen (`native.js`, nu via `http://127.0.0.1:8771` på Pi:n). Servern förstår en ny förmåga, `vmax=` (största
  bildhöjd per format), så att 4K H.264 kodas om till 1080p för Pi:n med skälet *enheten spelar H.264 bara upp till
  1080p*. HDR tonmappas till SDR. Inte provad på en riktig Raspberry Pi än. `apps/pi/README.md`,
  `test/pi-native.test.js` och `apps/pi/test/test_agent.py` (riktig mpv utan bild).

## 1.5.5 – 2026-12-04
- **Önskningarna visar nedladdningen.** En önskan gick från *Laddas ner* direkt till *Finns att titta på*, utan att
  man såg om något hände. Nu hämtas statusen från Radarrs och Sonarrs egen kö och titel (ingen koppling direkt till
  qBittorrent): *Söker…*, *Väntar på nedladdning*, *Laddas ner – 64 %, klar om 12 min*, *Nedladdningen är pausad*,
  *Läggs in i biblioteket…*, *Hittades inte än – Radarr letar vidare*, *Inte utgiven än*, *Fel: …* (kort text från
  Radarr/Sonarr, eller att nedladdningsprogrammet inte svarar) och *Finns nu* med länk. Serier visar *3 av 10 avsnitt
  klara, 2 laddas ner* och ofärdiga säsonger, även på seriens sida medan avsnitt fortfarande laddas ner, och i dialogen
  i Strömmande för en önskad titel. Sidan uppdateras var 20:e sekund medan den syns; servern cachar svaren 15 s och en
  lätt kontroll var 90:e sekund (bara när något är på väg) skannar biblioteket om Radarr/Sonarr har filen men webhooken
  inte hörts av. Radarrs/Sonarrs id sparas med önskan (ny kolumn `requests.arr_id`, äldre önskningar slås upp på
  TMDB-id). Tolkningen av köposterna är rena funktioner i `server/arrqueue.js` (kan användas för Lidarr).
  `test/arr-status.test.js` (låtsad Radarr/Sonarr) och `test/web-requests-status.test.js` (riktig Chrome, 1280×800 och
  390×844). Nytt API: `GET /api/requests/progress` (docs/api.md).
- **Var och en ser bara sina egna önskningar.** Önskningssidan visade alla önskningar för alla vuxna (med namn). Nu ser
  administratören alla (*Alla önskemål*) och andra sina egna (*Mina önskemål*); sökningen visar fortfarande om en
  titel redan är önskad.
- **Den som önskade får en notis när titeln finns.** Tidigare gick notisen bara till administratören. Nu får den som
  önskade också en, till sin egen notisadress (ntfy eller webhook under Mitt konto), på sitt språk.
- **Önska musik med Lidarr.** Album och artister kan nu önskas som filmer och serier. På musiksidan (*+ Önska musik*,
  eller *Önska* när sökningen inte hittar något) och under *Önskningar* (typ *Album* eller *Artist*) söker du i Lidarr;
  det som redan finns i musikbiblioteket visas med *Finns – lyssna*. Efter godkännande (direkt för administratörer
  eller med automatiskt godkännande) läggs albumet till i Lidarr – med artisten om den saknas, utan att artistens
  andra album bevakas – eller artisten med alla album, och Lidarr söker och laddar ner med sin nedladdningsklient.
  *Önskningar* visar läget ur Lidarrs kö (söker, laddas ner med procent och tid kvar, pausad, importeras, hittades
  inte än, fel – tolkat av `server/arrqueue.js` som för Radarr/Sonarr); var och en ser sina egna musikönskningar,
  administratören alla. Lidarrs
  webhook (`/api/webhook/lidarr`, samma nyckel som Sonarr/Radarr) skannar musikbiblioteket direkt, och önskan blir
  *Finns att lyssna på* när albumet finns där. Inställningen (adress, API-nyckel som aldrig visas igen,
  kvalitetsprofil, metadataprofil och rotmapp hämtade från Lidarr, anslutningstest) finns under Administration →
  *Sonarr, Radarr och Trakt*, eller `LIDARR_URL`/`LIDARR_API_KEY`; sökvägar översätts som för Sonarr/Radarr
  (`/music=/media/Musik`). Musikönskningarna ligger i en ny tabell (`music_requests`) – de befintliga önskningarna
  rörs inte. Barnprofiler kan inte önska. Testat mot ett låtsas-Lidarr (`test/lidarr.test.js`), inte mot ett riktigt.
- **Önska böcker via Readarr.** Familjen kan nu önska e-böcker och ljudböcker som filmerna och serierna. Under
  Administration → *Readarr (böcker)* fyller du i en eller två Readarr-instanser (en för e-böcker, en för
  ljudböcker): adress, API-nyckel (visas aldrig igen), kvalitetsprofil, metadataprofil och rotmapp, som hämtas från
  Readarr med *Testa och hämta från Readarr*. Knappen *Önska en bok* finns på ljudboks- och e-bokssidorna och på
  Önskningar: man söker (Readarr slår upp böcker och författare), väljer e-bok eller ljudbok och ser om boken redan
  finns. Önskan godkänns som filmerna (direkt för administratören eller med automatiskt godkännande) och skickas då
  till Readarr: författaren läggs till om hon saknas, men bara den önskade boken bevakas och söks. Bokönskningarna
  visas i samma lista med status ur Readarrs kö (söker, laddas ner med procent och tid kvar, läggs in, fel), och
  Readarrs webhook (`/api/webhook/readarr`, samma nyckel och sökvägsmappning som Sonarr/Radarr) skannar rätt bibliotek
  så att önskan blir *Finns i biblioteket*. Barnprofiler kan inte önska böcker. Readarr underhålls inte längre av sina
  utvecklare och kan sluta fungera; en fork med samma API (`/api/v1`) fungerar också. Ny kod i `server/readarr.js`,
  `server/routes/readarr.js`, `web/js/bookrequest.js` och `web/js/views/admin-readarr.js`; önskningarna sparas i
  tabellen `book_requests`. Köstatusen tolkas med `server/arrqueue.js` (samma som Radarr/Sonarr). Testat mot en
  låtsad Readarr (`test/readarr.test.js`, `test/web-bookrequest.test.js` i Chrome), inte mot en riktig Readarr.

## 1.5.4 – 2026-12-01
- **Windows-appens sovtimer tonar ner och räknar ner som webben.** Sovtimern i den inbyggda spelaren (mpv) pausade
  tvärt när tiden var ute. Nu gör den som webbspelaren och de andra apparna: sista minuten står *Sovtimern pausar om
  N s* i spelarraden (och som text på bilden när raderna är dolda), de sista 10 sekunderna tonas mpv:s volym ner och
  bilden mörknar (mpv:s ljusstyrka), och 0,3 s före slutet pausas filmen (Fortsätt titta börjar där, volymen och
  ljusstyrkan blir som förut). Timern följer med till nästa avsnitt och stängs av när spelaren stängs; *när avsnittet
  är slut* pausar strax före slutet i stället för att stänga spelaren, och går timern ut medan kortet räknar ner till
  nästa avsnitt startar det inte. Valen är nu 15, 30, 45 och 60 minuter som i webben (90 är borta). Volymen som sparas
  är den före nedtoningen. Regeln är en ren klass (`apps/windows/BraXhnTV/Logik/SleepCore.cs`) och xUnit-testet
  `SleepCoreTest` kör alla fall i `test/fixtures/sleep.json` (samma som webben, Expo och iPhone-appen);
  `test/windows-sleep.test.js` kontrollerar hur spelaren använder den. Inte provat på en riktig Windows-dator.
- **Den nattliga säkerhetskopian och en stor WAL-fil får inte längre servern att stå still.** Kopian kl. 03
  (`VACUUM INTO`, även knapparna i Administration) gjordes i serverns egen databasanslutning, och under tiden svarade
  servern inte alls – strömmar hackade för den som tittade. Nu görs den i en egen tråd med en egen anslutning
  (`inWorker` i `server/db.js`, `server/db-worker.js`); två samtidiga blir en. Samma sak för WAL-filen: efter en lång
  läsning (en export, själva kopian) förde serverns första skrivning över hela filen på en gång. Nu stängs de
  automatiska kontrollpunkterna av när filen passerar 8 MB och tråden gör jobbet (kortar också filen över 64 MB);
  ett fel i tråden slår på dem igen. Kopian före en uppgradering är fortfarande synkron (den görs före starten).
  Uppmätt här (ext4, 4 kärnor): kopia av 412 MB 0,73–0,76 s stillastående → 2 ms, WAL 413 MB 0,91–0,93 s → 0–1 ms;
  i testet (200 MB) kopian 390–447 ms → 6–12 ms och WAL 206 MB 344–564 ms → 6–48 ms, `/api/health` från en annan
  process högst 47–81 ms under kopian, skrivningar fortsätter och kopian klarar `integrity_check`
  (`test/db-backup.test.js`).
- **En servermodul som provas utan `CONFIG_DIR` rör inte längre `/config`.** Att importera `server/db.js` kör
  migreringarna, så ett skript eller `node -e "import('./server/…')"` på maskinen där servern kör uppgraderade den
  riktiga databasen tyst (skyddet gällde bara under `node --test`). Nu får bara servern själv (`server/index.js`, som
  `npm start` och Docker-imagen kör) `/config` utan att den anges; annars stoppar `db.js` och `logs.js` med *CONFIG_DIR
  saknas – bara servern …* innan något skrivs (`server/configdir.js`). Ett eget verktyg sätter `CONFIG_DIR=/config`
  uttryckligen. Docker-imagen sätter redan `CONFIG_DIR=/config`. `test/hygiene.test.js` (en förladdad vakt stoppar
  allt som försöker skriva under `/config`; före ändringen försökte `db.js` skapa `/config/images`).
- **Ett album som bara delvis gick att ladda ner finns kvar (iPhone, Android och Expo).** I iPhone-appen tog en låt som
  misslyckades bort hela albumet, även låtar som redan spelades från fil, och avslutades appen medan albumet laddades
  ner försvann de klara låtarna efter omstarten. I Android-appen tog en låt som misslyckades i nedladdningshanteraren
  också bort allt, och i Expo-appen stannade albumet med ett fel (en låt som tagits bort på servern stoppade det helt).
  Nu tar en låt som inte går att hämta inte bort de andra: den försöks igen med nya länkar ur
  `GET /api/music/albums/:aid/offline` (låtens token är kortlivad) högst tre gånger och räknas sedan som saknad, och en
  låt som inte finns på servern längre saknas direkt. Albumet blir klart med de låtar som finns och visas i Nedladdat
  som *Delvis nedladdat: 9 av 10 låtar* med *Försök igen*, som hämtar bara de saknade (albumet och de klara låtarna ligger
  kvar under tiden). Saknade låtar strömmas med nät och hoppas över utan. Gick ingen låt alls att hämta tas albumet bort
  (iPhone, Android) eller stannar med *Försök igen* (Expo). Avslutas iPhone-appen mitt i ett album finns de klara
  låtarna kvar och resten får nya länkar när appen startar (utan nät: när servern svarar igen); Android och Expo
  fortsatte redan. Böckerna är oförändrade: en bok behöver alla filer. Reglerna är desamma i alla tre (`AlbumFetch` i
  `MusicOfflineCore.swift` och `MusicOfflineCore.kt`, `trackFailed`/`retryAlbum` i `offlinecore.ts`) och provas med
  XCTest (`testDelvisNedladdatAlbum`), JVM (`delvisNedladdatAlbum`) och Node (`test/expo-music-offline.test.js` kör
  nedladdningen med låtsade filer: före ändringen kom den tredje låten aldrig efter att den andra misslyckats).
  Swift-koden och Android-appen är inte byggda här (bara Android-delarna mot låtsade Android-klasser), och inget är
  provat på en enhet.
- **Windows-appens inbyggda spelare frågar *Tittar du fortfarande?*.** Förut startade nästa avsnitt i mpv hur länge som
  helst: webben räknade inte de automatiska starterna där och såg inga tangenter eller musrörelser i spelarens fönster.
  Nu räknas nästa avsnitt som startar av sig självt (när avsnittet tar slut, och när kortets nedräkning under
  eftertexterna startar det – appen skickar `auto` med `native-next`), och appen skickar `native-activity` till webben
  när någon trycker en tangent, rör musen, klickar eller öppnar en meny i spelaren (högst var femte sekund). När
  frågan ska komma enligt kontots val startar nästa avsnitt inte: spelaren stängs och frågan visas på sidan med
  *Fortsätt titta* (fokus) och *Stäng*. Regeln är webbens (`nativeNext` i `web/js/player/nativeplan.js`, med
  `stillWatchingDue`). Sovtimern i den inbyggda spelaren är appens egen och fanns redan (pausar efter 15–90 minuter,
  *när avsnittet är slut* går tillbaka till sidan). Bevisat i Chrome med en låtsad app
  (`test/windows-native-still.test.js`: före ändringen startade det tredje automatiska avsnittet och räkningen stod på
  0), `test/windows-native.test.js` och xUnit-testet `PlayerUiTest` (körs i `windows.yml`). C#-delen är inte
  kompilerad eller provad på en riktig Windows-dator här.
- **Ladda ner musik i Android-appen (bilen, Android Auto, telefonen och Google TV).** När en låt spelas i bilens
  mediaspelare, Android Auto eller aviseringen står knappen *Ladda ner albumet* bredvid sovtimern (bara med rätten att
  ladda ner); förloppet syns på knappen. Albumet hämtas med `GET /api/music/albums/:aid/offline` (en mediatoken per
  låt) av systemets nedladdningshanterare till profilens mapp, med omslaget bredvid. Varje låt spelas från filen i den
  vanliga kön så fort den är hämtad, även medan resten av albumet laddas ner, och får rätt filändelse (`.mp3`, `.flac`,
  `.m4a` …) efter filens början – också nya nedladdningar av ljudböcker och poddavsnitt. Albumen syns i mappen
  *Nedladdat* (det enda som syns när servern inte svarar) och under *Inställningar → Nedladdat för offline* med *Spela*
  och *Ta bort*. Utan nät går kön vidare till nästa nedladdade låt (en blandad kö spelar det som finns), och finns
  ingen säger spelaren *Ingen kontakt med servern – bara nedladdade låtar spelas utan nät.* Lyssningar utan nät sparas
  med starttiden och lämnas in med `POST /api/music/plays` när servern svarar (samma låt inom 30 s räknas en gång,
  äldre än 60 dagar skickas inte). Servern ser inte när en fil spelas, så tiden räknas i appen som skärmtid för ljud
  (lämnas in med `POST /api/screentime/offline`) och spelaren stoppar när tiden är slut. Reglerna: `MusicOfflineCore.kt`
  och `AudioPlan.album` i `AudioDownloadCore.kt`, samma som Expo-appen (`offlinecore.ts`), JVM-test i
  `MusicOfflineCoreTest.kt`. De nya anropen finns i `test/contracts/apps.json` och provas av `test/api-contract.test.js`
  (även låtarnas nedladdningsadresser utan inloggning). Inte byggt med Android SDK här (`android-automotive.yml`) och
  inte provat i en bil eller på en enhet.
- **iPhone- och iPad-appen laddar ner musik.** Albumsidan har *Ladda ner albumet* (bara för konton som får ladda ner),
  och Nedladdat en ny del *Musik* med albumen: omslag, antal låtar och storlek, förloppet medan albumet laddas ner,
  tryck för att spela och svep för att ta bort. Låtarna hämtas med `GET /api/music/albums/:id/offline` i bakgrunden, i
  samma session och profilmapp som ljudböckerna (`a3.0.flac`, `a3.1.m4a`: ändelsen efter svarets typ, `AudioExt`), och
  omslaget sparas. En nedladdad låt spelas från filen i den vanliga musikkön och förladdas som fil, var kön än startas
  och även med nät – också medan resten av albumet laddas ner. Svarar servern inte hoppar kön till nästa nedladdade låt
  (*Ingen kontakt med servern – spelar nästa nedladdade låt.*), och finns ingen stannar musiken med en förklaring i
  stället för att prova tre låtar och ge upp. Lyssningar utan nät sparas med tiden låten startade och lämnas in med
  `POST /api/music/plays` när servern svarar (samma ställen som positionerna, före *Logga ut*; äldre än 60 dygn skickas
  inte, servern tar inte emot dem). Skärmtiden för nedladdad musik räknas som ljud i appen (var 15:e sekund och vid paus),
  lämnas in med `POST /api/screentime/offline` och stoppar musiken med skärmtidens besked när tiden är slut, som för
  nedladdade böcker; servern frågas först om en vuxen gett mer tid. Kontot får inte ladda ner längre, eller profilen får
  inte se albumet (403/404): albumet tas bort som böckerna. Apple TV laddar inte ner. Reglerna i
  `apps/apple/Shared/MusicOfflineCore.swift` (som Expo-appens `albumEntry`, `trackFile`, `nextLocalIndex` och
  `addListen`) provas med XCTest i `Tests/MusicOfflineCoreTests.swift` (målet `CoreTests`, som nu också bygger
  `AudioOfflineCore.swift`) och statiskt i `test/apple-music-offline.test.js`; kontraktstestet läser albumets
  offline-svar, laddar ner låtarna med dess adresser och lämnar in en lyssning för iOS. Inte kompilerat eller provat på
  en riktig enhet här.
- **En låst databas fryser inte längre servern.** När ett annat program höll databasen låst (sqlite3 i terminalen, ett
  säkerhetskopieringsverktyg, en andra container mot samma `/config`) väntade varje skrivning 3 s med hela servern
  stilla: inga segment till någon, och hälsokontrollen svarade inte. Nu väntar en skrivning högst 100 ms
  (`DB_BUSY_MS`), och framsteg, lyssningar, skärmtid och statistik ställs i kö och sparas i samma ordning när låset
  släpper – spelarna får svar direkt. Andra ändringar (inställningar, markera som sedd) svarar *Databasen är låst av ett
  annat program – försök igen om en stund* direkt i stället för efter 3 s. Uppmätt med låset hållet 4 s från en annan
  process: hälsokontrollen max 3023 → 62 ms, framsteg 503 efter 3038 ms → 200 på högst 68 ms (sparat när låset
  släppte), händelseslingan stod still högst 43 ms i stället för 3024 ms. Serverns egna säkerhetskopior läser bara och
  låser inte databasen för skrivning.
- **Omkodningen stannar efter en spelare som försvann direkt efter starten.** Gränsen för hur långt ffmpeg får ligga
  före (15 segment) prövades bara när ett segment begärdes, så om spelaren försvann efter de första segmenten kodade
  ffmpeg i full fart tills städningen stoppade den efter en minut (uppmätt förut: 84 segment, 107 MB). Nu prövas
  gränsen varje sekund: i testet pausades ffmpeg vid 17 segment före (10,9 MB) i stället för att efter 15 s ligga 45
  segment före (30,6 MB) och fortsätta. Vanlig uppspelning, förvärmning och snabbstart fungerar som förut.
- **Sovtimer i iPhone-, iPad- och Apple TV-appens videospelare.** Samma val som webbspelaren och Expo-appen: 15, 30,
  45 eller 60 minuter, *när avsnittet (filmen) tar slut*, eller av – på iPhone och iPad under månen i spelarens
  överkant, på Apple TV i menyn *Sovtimer* i spelarens menyrad (svep nedåt), där rubriken säger hur länge det är kvar.
  De sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten syns *Sovtimern pausar om … s*, sedan
  pausas filmen 0,3 s före slutet och positionen skickas till servern direkt (Fortsätt titta börjar där). Timern följer
  med till nästa avsnitt. *När avsnittet tar slut* stoppar i stället för nästa avsnitt: eftertexternas nedräkning
  startar inte, nästa avsnitt förvärms inte och *Tittar du fortfarande?* behöver inte fråga; en film stannar i slutet i
  stället för att spelaren stängs. Går en minuttimer ut medan kortet i slutet räknar ner, stannar nedräkningen och
  kortet står kvar med *Spela nu* och *Stäng*. Timerns egen paus räknas inte som att någon rört spelaren. Musikens
  sovtimer påverkas inte. Svenska och engelska, samma text som webben. Reglerna är `apps/apple/Shared/SleepCore.swift`;
  `test/fixtures/sleep.json` (540 fall för tiden kvar, 194 steg, 32 slut m.m.) räknas fram med webbens `sleep.js` och
  Expo-appens `sleepcore.ts` och kontrolleras mot båda i `test/apple-sleep.test.js` och mot appen i
  `apps/apple/Tests/SleepCoreTests.swift` (XCTest i `apple.yml`). Inte kompilerat eller provat på en riktig enhet här.
- **Låttexter i Expo-appen och iPhone/iPad/Apple TV-appen.** Samma text som webbens låttextpanel
  (`GET /api/music/tracks/:tid/lyrics`: egen .lrc-fil, taggar eller LRCLIB). Expo-appen: knappen *Låttext* i
  helskärmsspelaren. iPhone-appen: knappen med pratbubblan i minispelaren. Synkad text följer låten – raden som sjungs
  markeras 0,2 s före sin tid och rullas till mitten, och ett tryck på en rad spolar dit, som i webben; rullar man själv
  följer texten inte med på fyra sekunder. Vanlig text visas som den är, och saknas text står *Ingen låttext*
  (*Instrumental – ingen text*). Servern tolkar LRC (tider, `[offset:]`); apparna läser svaret och väljer rad i
  `apps/expo/src/lyricscore.ts` och `apps/apple/Shared/LyricsCore.swift`. Båda provas mot den nya delade fixturen
  `test/fixtures/lyrics.json` (12 LRC-texter, 47 positioner, 10 trasiga svar), som `test/expo-lyrics.test.js`
  kontrollerar mot serverns `parseLrc` och webbens `lineAt`; iPhone-appens fall körs i XCTest (`LyricsCoreTests.swift`,
  `apple.yml`). Kontraktstestet läser nu också `/lyrics` för iOS, med en .lrc-fil bredvid testlåten. Svenska och
  engelska. Inte provat på riktiga enheter.
- **Sedd och framsteg försvinner inte längre när filer är borta en stund.** Förut tog skanningen bort titlar direkt
  när färre än hälften av filerna saknades (en disk som inte monterats, en mapp som flyttats), och sedd, position,
  Min lista och betyg försvann med dem; när filerna kom tillbaka blev de nya titlar. Uppmätt: 980 av 2000 filmmappar
  borta gav 980 borttagna titlar utan varning. Nu står titeln kvar dold (inte i biblioteket, sökningen, Fortsätt
  titta eller Min lista) och får tillbaka samma id och allt som hörde till den när filen finns igen – på samma plats
  eller flyttad till en annan mapp (samma storlek och filnamn eller titel). Skanningen säger hur många filer som inte
  hittades, och *Hälsokontroll* visar *Titlar vars fil saknas* med *Ta bort dem nu* och hur många dagar de står kvar
  (förval 30). Nytt: `items.missing_since` (migreras vid start), `POST /api/admin/health/gone/purge`,
  `PUT /api/admin/health/gone/settings` och fältet `gone` i `GET /api/admin/health` (`test/scan-missing.test.js`).
- **Spellistor, favoriter, bokposition och läsposition försvinner inte heller när musik eller böcker är borta en
  stund.** Samma sak gällde musik, ljudböcker och e-böcker: en låt vars fil saknades togs bort och spellistor,
  favoriter, lyssningar, betyg och bokmärken i musikappar följde med; en ljudbok tog med sig position och bokmärken, en
  e-bok läsposition, bokmärken och markeringar. Nu döljs de på samma sätt (inte i listor, sökning, startsidan, *Fortsätt
  lyssna*, *Fortsätt läsa*, smarta spellistor, radio, DLNA, musikappar via Subsonic eller läsappar via OPDS) och får
  tillbaka samma id när filen finns igen, på samma plats eller flyttad (samma storlek och filnamn; för ljudböcker
  mappens namn och filernas storlek). Album och artister vars alla låtar saknas döljs men tas inte bort. En spellista
  med saknade låtar visar bara dem som finns; ändras den i webben eller i en musikapp står de saknade kvar på sina
  platser (`songIndexToRemove` gäller listan appen ser). *Hälsokontroll* visar dem under *Titlar vars fil saknas*
  med antal per sort, och *Ta bort dem nu* och antalet dagar gäller dem också. Nytt: `missing_since` i `tracks`,
  `albums`, `books` och `ebooks` (migreras vid start), `gone.counts` och sorterna `track`, `book` och `ebook` i
  `gone.items` (`test/scan-missing-audio.test.js`). Poddavsnitt påverkades inte (de hämtas från flödet, inte från
  en skannad mapp).
- **Skärmtid: midnatt som sluttid stoppar inte längre allt.** Gav extra tid en sluttid vid midnatt (till exempel
  23:00 med en timme extra) skickade servern sluttiden `00:00`, och webbens *Nedladdat* och apparna läste det som
  dygnets början: utan nät stoppades all uppspelning resten av dagen. Samma sak för en veckodag med regeln *till 00:00*
  (i veckans regler, och på servern själv när regeln saknade *från*: den dagen gick det inte att titta alls). Nu skickar
  servern `24:00`, och webben, Expo-appen, Android-appen och iPhone-appen läser både `24:00` och `00:00` som midnatt i
  slutet av dagen (`docs/api.md`). Äldre Android- och iPhone-appar läser `24:00` som ingen sluttid i stället för att
  stoppa allt.
- **Skärmtid utan nät: tiden kvar till sluttiden räknas i riktig tid i webben och Expo-appen.** Webbens *Nedladdat*
  och Expo-appen räknade i väggklockans minuter, Android- och iPhone-appen i riktig tid, så natten klockan ställs om
  skilde det en timme för ett fönster över 02–03 (22:00–04:00: klockan 01:30 den 29 mars är det 1,5 timme kvar, inte
  2,5; den 25 oktober 3,5 timmar). Nu räknar alla fyra, och serverns `left`, i riktig tid. Prövat med midnatt, 29 mars
  och 25 oktober 2026 och fönster över midnatt: `test/screentime-nedladdning.test.js`, `test/expo-offline.test.js`,
  `OfflineCoreTest.kt` (JVM, kört lokalt) och `apps/apple/Tests/OfflineCoreTests.swift` (XCTest, körs i `apple.yml`).
- **Sovtimern stoppar nästa avsnitt även när tiden går ut på kortet i slutet.** Gick en minuttimer (15–60 minuter) ut
  medan kortet i slutet av ett avsnitt räknade ner till nästa avsnitt, stängdes bara timern av och nästa avsnitt
  startade ändå – utan timer. Nu stoppas nedräkningen (också eftertexternas), kortet står kvar med *Spela nu* och
  *Stäng*, och meddelandet *Sovtimern pausade uppspelningen* visas, som Expo-appen gör. Sovtimerns ruta säger
  *avsnittet pausas* för ett avsnitt i stället för alltid *filmen pausas* (svenska och engelska). `web/js/player/sleep.js`
  (`onExpire`), `test/web-sleep-next.test.js` och `test/web-next-card.test.js` (Chrome), som faller före rättningen.
- **Småfel i webben från granskningen 2026-11-30.**
  - Poddavsnittets kort i Fortsätt lyssna klippte tiden kvar (*Testpodden · 40 m…* i både 1280 och 390 px). Nu står
    *40 min kvar* på en egen rad under poddens namn, och skärmläsarens namn för kortet har tiden kvar.
  - Sluttiden efter midnatt säger *i morgon*: 23:30 med 1 h 2 min kvar ger *slutar i morgon 00:32* (engelska *ends
    tomorrow at 00:32*), och *Slutar i morgon 00:32 om du börjar nu*. Dagen räknas i kalendern, så det stämmer över
    sommartid/vintertid och månads- och årsskiften. Samma regel i Expo-appen (`endClock` i `web/js/core.js` och
    `apps/expo/src/lengthcore.ts`, jämförs fall för fall i `test/expo-length.test.js`).
  - *Spela på…*: en enhet som redan spelar något (också en pausad, återställd ljudbok) hade undermenyn *Spela här i
    stället*, och "här" lästes som telefonen man håller i. Nu står det vad som spelas och var: *Spela Alfa på
    Vardagsrummet i stället för Mio min Mio*.
  - Boksidan i TV-läge (`?tv=1`) ger fokus till *▶ Lyssna*/*▶ Fortsätt* i stället för författarlänken.
  - Markeras en ljudbok eller ett poddavsnitt som färdigt eller ej påbörjat (eller tas bort ur Fortsätt lyssna) medan
    det castas till Chromecast, stoppas castningen utan att spara, som `stopSpoken` gör med ljudspelaren. Förut sparade
    mottagaren positionen igen inom 10 s eller vid paus och valet ångrades. Logiken provad i `test/web-cast-stop.test.js`,
    inte mot en riktig Chromecast.
  - CHANGELOG: tre upprepade rader från en sammanslagning under 1.5.3 är borttagna.
  - `test/web-smafel.test.js` (Chrome, svenska och engelska, 1280×800 och 390×844) faller före rättningen.
- **Expo-appen laddar ner musik.** Albumsidan har *Ladda ner albumet*, och Nedladdat en del *Musik* med albumen (omslag,
  antal låtar, storlek, spela och ta bort). Låtarna hämtas med `GET /api/music/albums/:id/offline` (rätten att ladda
  ner, ett ljudformat telefonen spelar, nya länkar per låt vid varje försök) och får ändelse efter innehållet som
  böckerna. En nedladdad låt spelas från telefonen i den vanliga musikspelaren och kön, var den än startas och även med
  nät – också medan resten av albumet laddas ner. Utan nät hoppar kön över låtar som inte är nedladdade, och finns ingen
  kvar säger appen det. Lyssningar utan nät sparas med tiden låten startade och lämnas in när servern svarar, med det
  nya `POST /api/music/plays` (räknas som `/played` men med egen tid och utan "spelas nu", samma lyssning två gånger
  räknas en gång), så att de syns i historiken och hos ListenBrainz/Last.fm. Skärmtiden för nedladdad musik räknas som
  ljud i telefonen (servern räknar musik medan strömmen hämtas, en fil hämtas inte) och spelaren pausar när tiden är
  slut. Spellistor går inte att ladda ner än: servern har ingen väg för det. `test/expo-music-offline.test.js` och
  `test/scrobble.test.js`. Inte provat på en riktig telefon.
- **Sovtimer i Android-appens videospelare (Google TV och bilen).** Månen i spelarens övre rad ger samma val som
  webbspelaren och Expo-appen: 15, 30, 45 eller 60 minuter, *när avsnittet (filmen) tar slut*, eller av; knappen visar
  minuterna kvar eller *slut*. De sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten syns
  *Sovtimern pausar om … s*, och 0,3 s före slutet pausas filmen (positionen skickas direkt, Fortsätt titta börjar
  där). Timern följer med till nästa avsnitt. *När avsnittet tar slut* stoppar i stället för nästa avsnitt: eftertexternas
  nedräkning startar inte, nästa avsnitt förvärms inte och *Tittar du fortfarande?* behöver inte fråga. Går en
  minuttimer ut medan kortet i slutet räknar ner stannar nedräkningen. Timerns egen paus räknas inte som att någon
  rört spelaren. Musikens sovtimer använder samma nedtoning. Svenska och engelska, samma text som webben. Reglerna är
  `SleepCore.kt`; `SleepCoreTest.kt` (JVM, kört lokalt) läser `test/fixtures/sleep.json` (542 fall), som
  `test/android-sleep.test.js` kontrollerar mot webbens `sleep.js` och Expo-appens `sleepcore.ts`. Själva spelaren
  är inte provad på en riktig TV eller bil.
- **Sovtimer i Expo-appens videospelare.** Månen i spelaren ger samma val som webbspelaren: 15, 30, 45 eller 60
  minuter, *när avsnittet (filmen) tar slut*, eller av. De sista tio sekunderna tonas ljudet ner och bilden mörknar,
  sista minuten syns *Sovtimern pausar om … s*, sedan pausas filmen och Fortsätt titta börjar där. Timern följer med
  till nästa avsnitt. *När avsnittet tar slut* stoppar i stället för att nästa avsnitt startar: eftertexternas
  nedräkning startar inte, nästa avsnitt förvärms inte och *Tittar du fortfarande?* behöver inte fråga. Går en
  minuttimer ut medan kortet i slutet räknar ner, stannar nedräkningen. Timerns egen paus räknas inte som att någon
  rört spelaren. Svenska och engelska, samma text som webben. Reglerna är `apps/expo/src/sleepcore.ts`;
  `test/expo-sleep.test.js` jämför `sleepLeft`/`sleepFade` med webbens `sleep.js` (432 + 8 fall) och provar hur
  timern samspelar med nästa avsnitt och *Tittar du fortfarande?*. Inte provat på en riktig telefon.
- **En titel vars fil saknas ger ett begripligt fel i stället för *Internt fel*.** Titelsidan för en film eller ett
  avsnitt utan sökväg gav 500 (`path.basename` på `null`), och uppspelningen, originalfilen och HLS-strömmarna likaså.
  Nu visas titelsidan (`file` är `null`), och uppspelning ger 404 med *Filen finns inte längre – kör en ny skanning av
  biblioteket*. Samma fel när filen är borttagen från disken men raden finns kvar (mellan två skanningar, eller när
  skanningens raderingsskydd behåller raden); saknas hela biblioteksmappen står det i stället att disken ska anslutas,
  eftersom en ny skanning då inte tar bort något. Förut startade spelaren ffmpeg på en fil som inte fanns och fick 500
  på första segmentet. Kontrollen görs asynkront i `/playback` (`fileGone` i `server/http/context.js`), så att en disk
  som vaknar inte stoppar servern. `test/missing-file.test.js`.
- **Android-appen (Google TV, telefonen) frågar *Tittar du fortfarande?*.** Som webbspelaren och Expo-appen: har nästa
  avsnitt startat av sig självt så många gånger i rad som kontot valt (*Mitt konto → Uppspelning*, förval 3), eller
  har ingen rört något på två och en halv timme, visar kortet i slutet *Tittar du fortfarande?* med *Fortsätt titta*
  och *Stäng* i stället för nedräkningen till nästa avsnitt. Eftertexternas automatiska nedräkning startar då inte
  heller, avsnittet spelar klart. Räkningen börjar om vid varje knapp på fjärrkontrollen, tryck på skärmen och paus
  eller spolning i spelarens kontroller – inte vid appens egna hopp (intro, kapitel, familjefiltret) eller pausen i
  slutet. *Fortsätt titta* har fokus på Google TV. I bilen, där inget kort visas, stängs spelaren i stället för att
  starta nästa avsnitt. Svenska och engelska, samma text som webben. Regeln är `SkipCore.stillWatchingDue`; JVM-testet
  `StillWatchingTest.kt` kör 560 fall ur `test/fixtures/still-watching.json`, som `test/android-still-watching.test.js`
  räknar fram med webbens `stillWatchingDue`. Inte provat på en riktig Google TV eller telefon.
- **iPhone-, iPad- och Apple TV-appen frågar *Tittar du fortfarande?*.** Som webbspelaren och Expo-appen: har nästa
  avsnitt startat av sig självt så många gånger i rad som kontot valt (*Mitt konto → Uppspelning*, förval 3), eller har
  ingen rört något på två och en halv timme, visar kortet i slutet *Tittar du fortfarande?* med *Fortsätt titta* (har
  fokus på Apple TV) och *Stäng* i stället för nästa avsnitt. Eftertexternas automatiska hopp startar då inte heller,
  avsnittet spelar klart. Förut startade appen nästa avsnitt utan slut. Räkningen börjar om vid tryck på skärmen och
  spelarens reglage, fjärrkontrollens knappar och yta, paus och spolning (inte appens egna spolningar eller pausen i
  slutet) och när spelaren öppnas. Svenska och engelska. Regeln i `NextCore.swift` (`stillWatchingDue`, `Streak`) med
  XCTest i `Tests/NextCoreTests.swift` (målet `CoreTests`), vars fall `test/apple-still-watching.test.js` räknar om
  mot webbens modul. Inte kompilerat här och inte provat på en riktig iPhone, iPad eller Apple TV.
- **Ångra går att nå med fjärrkontrollen.** I TV-läge (`?tv=1`) gick kortmenyns *Ångra* (*Ta bort från Fortsätt titta*,
  *Ta bort från Fortsätt lyssna*, *Markera som sedd/färdig* m.fl.) inte att nå med pilarna, och efter Ångra hamnade
  fokus utanför sidan så att nästa pil gick till första kortet. Nu får *Ångra* fokus när meddelandet visas med
  fjärrkontrollen (som Android- och Apple TV-appen), Enter ångrar och fokus står på kortet som kom tillbaka. En pil,
  Bakåt eller tiden (10 s) lämnar meddelandet och fokus går till kortet bredvid det borttagna. Meddelandet tappar inte
  längre fokus till sidan när det göms med fokus i sig (gäller alla meddelanden med knapp). Chrome-test med bara pilar,
  Menu och Enter i `test/web-listen-menu.test.js`.
- **Markera som färdig eller ej påbörjad på boken som spelas står kvar.** Markerades en ljudbok eller ett poddavsnitt
  i Fortsätt lyssna medan det spelades i webbens musikfält, sparade spelaren positionen igen inom 15 s och valet
  ångrades tyst (uppmätt: utläst → *inte utläst, position 165* och kortet tillbaka efter 20 s). Nu stängs spelaren
  först, utan att spara, och kön glöms – som i iPhone-appen. Stängd i stället för pausad: kortet lämnar hyllan, och en
  pausad bok skulle komma tillbaka vid första tryck på Spela. *Ångra* fungerar som förut (boken går att starta igen
  från kortet). Samma sak på boksidan (*Markera som utläst/oläst*) och poddsidan (✓/↺ vid avsnittet). Expo- och
  Android-appen hade samma fel och gör nu likadant (`stopsPlayer` i `apps/expo/src/listencore.ts` och
  `ListenMenuCore.kt`; Android stänger spelaren i `MusicService` med ett eget kommando). Servern ignorerade redan en
  offline-sparning med ett `at` äldre än markeringen; nu provat för böcker och poddavsnitt. Chrome-test med en riktig
  mp3 som spelas: utläst och ej påbörjad står kvar 20 s senare (`test/web-listen-menu.test.js`), samt
  `test/expo-listen.test.js`, `test/listen-actions.test.js` och `ListenMenuCoreTest.kt`. Android-appen är inte provad
  på en enhet.
- **Skärmtid utan nät: en ny veckodag följer den dagens regel.** Har skärmtiden egna regler per veckodag fick
  Nedladdat i webben och apparna gårdagens regel en ny dag utan nät: en fredag med 30 minuter 19:00–20:00 stoppade
  lördag 10:00 fast lördagen hade en egen regel, och en strängare söndag släpptes igenom med lördagens. Nu skickar
  servern veckans regler i skärmtidens status (`week`, sju dagar utan extra tid, `docs/api.md`) och webben
  (`web/js/offlinescreen.js`), Expo-appen, Android-appen och iPhone-appen räknar en ny dag med den veckodagens gräns
  och klockslag, även flera dagar i rad. Mot en äldre server som förut. Prövat med fredag → lördag, söndag → måndag,
  midnatt och nätterna då sommartiden börjar (29 mars) och slutar (25 oktober 2026):
  `test/screentime-nedladdning.test.js`, `test/expo-offline.test.js`, `OfflineCoreTest.kt` och
  `apps/apple/Tests/OfflineCoreTests.swift` (iPhone-appens kärna provas nu i CoreTests).

## 1.5.3 – 2026-11-30
- **Expo-appen frågar *Tittar du fortfarande?*.** Som webbspelaren: har nästa avsnitt startat av sig självt så många
  gånger i rad som kontot valt (*Mitt konto → Uppspelning*, förval 3), eller har ingen rört något på två och en halv
  timme, visar kortet i slutet *Tittar du fortfarande?* med *Fortsätt titta* och *Stäng* i stället för nedräkningen
  till nästa avsnitt. Eftertexternas automatiska nedräkning startar då inte heller, avsnittet spelar klart. Räkningen
  börjar om vid tryck på skärmen eller spelarens knappar, paus och spolning (också med fjärrkontrollen, och med
  låsskärmens knappar) och när man själv startar en titel. *Fortsätt titta* har fokus på TV. Svenska och engelska.
  Samma regel som webben (`stillWatchingDue` i `apps/expo/src/skipcore.ts`), `test/expo-still-watching.test.js`
  jämför med webbens modul fall för fall. Inte provat på en riktig telefon eller TV.
- **Korten säger rätt antal säsonger.** Titellistorna (korten, sök, startsidan och apparna) räknade specialavsnitten
  (säsong 0) som en säsong, så en serie med 2 säsonger och ett specialavsnitt stod som *3 säsonger* på kortet men *2
  säsonger* på seriesidan. Nu räknar `seasons` som seriesidan: specialavsnitt bara när serien inte har några vanliga
  säsonger. Filtret *Minst/Högst säsonger* följer samma regel (en serie med bara specialavsnitt har nu 1 säsong i
  stället för 0). Filtret och sorteringen på längd för serier använde snittet av alla avsnitt, specialavsnitt
  inräknade; nu samma längd per avsnitt som visas (`episodeRuntime`, medianen av de vanliga avsnitten, annars TMDB:s).
  Sortering på längd i ett seriebibliotek med 1 000 serier × 10 avsnitt: 20 ms (9 ms före). `episodes` räknar
  fortfarande alla avsnitt, eftersom *sedd* och antalet osedda räknas på dem. `test/runtime.test.js`.
- **Expo-appen: Fortsätt lyssna på startsidan och tid kvar i Nedladdat.** Startsidan visar påbörjade ljudböcker och
  poddavsnitt under Fortsätt titta, som webben och iPhone-appen, med samma meny som ljudbokssidan (håll inne eller
  tryck ⋮: *Markera som färdig*, *Markera som ej påbörjad*, *Ta bort från Fortsätt lyssna*, med *Ångra*). Boken
  öppnar boksidan, poddavsnittet spelas direkt. Nedladdat visar *34 min kvar* som titelsidan i stället för *fortsätt
  från 10:00*. `test/expo-listen.test.js`, `test/expo-length.test.js`.
- **Android-appen (Google TV, bilen, telefonen): menyn i Fortsätt titta.** Filmer och avsnitt i hyllan Fortsätt titta
  gick bara att markera som sedda på titelsidan. Nu har varje kort en knapp ⋮ under sig (och långtryck på kortet) med
  samma val som webbens kortmeny: *Markera som sedd*, *Markera som ej påbörjad* (*Markera som osedd* för en sedd film
  man ser om) och *Ta bort från Fortsätt titta* (för ett avsnitt döljs serien tills man tittar igen). Kortet försvinner
  direkt, startsidan laddas om och en rad överst i hyllan säger vad som hände, med *Ångra* (på Google TV får *Ångra*
  fokus). Ångra lägger tillbaka markeringen och positionen som kortet hade, som webben. Google TV:s egen rad Fortsätt
  titta följer med när startsidan laddas om. I bilen spärrar bilen appen när den rullar, som förut. Reglerna i
  `WatchMenuCore.kt` (JVM-test i `WatchMenuCoreTest.kt`), Android-appens nya anrop `POST /api/items/:id/continue` i
  kontraktet (`test/contracts/apps.json`) och Ångra mot servern i `test/card-actions.test.js`.
- **iPhone, iPad och Apple TV: samma val i Fortsätt titta som i webben.** Filmer och avsnitt i Fortsätt titta gick inte
  att ta bort ur hyllan i Apple-appen, och knappen *Markera sedd* på titelsidan sa ingenting när den inte fungerade. Håll
  nu inne kortet i Fortsätt titta på startsidan (Apple TV: håll inne Välj) för *Markera som sedd*, *Markera som
  osedd* eller *ej påbörjad* och *Ta bort från Fortsätt titta*. Titelsidan har *Markera som sedd/osedd* och, när filmen
  är påbörjad, *Markera som ej påbörjad*. Ett avsnitt gäller bara avsnittet, som i webben. Kortet försvinner direkt och
  raden ovanför flikarna visar vad som hände med *Ångra* i 8 sekunder: Ångra ger tillbaka sedd/osedd och positionen,
  också efter *Ta bort*, som nollställer positionen för filmer. Gick det inte visas felet, och kortet kommer tillbaka.
  Samma regler som Fortsätt lyssna (`ListenMenuCore.swift`, XCTest i CoreTests). Svenska och engelska.
  `test/apple-listen-menu.test.js` (Ångra-stegen för filmer, avsnitt och nästa avsnitt mot en riktig server),
  `POST /api/items/:id/continue` för iOS i kontraktet. Inte provat på en riktig iPhone eller Apple TV.
- **Fortsätt lyssna: markera som färdig, ej påbörjad eller ta bort.** Ljudböcker och poddavsnitt i Fortsätt lyssna gick
  inte att ta bort ur hyllan. Nu har korten samma meny (⋮, högerklick, långtryck eller Menu-tangenten) som filmerna:
  *Markera som färdig* (boken räknas som utläst och dyker inte upp igen), *Markera som ej påbörjad* (positionen
  nollställs) och *Ta bort från Fortsätt lyssna* (boken döljs men positionen finns kvar och den kommer tillbaka när man
  lyssnar vidare). Alla tre går att ångra. Menyn finns på startsidan (böcker och poddavsnitt) och på ljudbokssidans hylla,
  och i Expo-appen på ljudbokssidan (håll inne en bok eller tryck ⋮). Bara den egna profilen påverkas. Servern gör jobbet,
  så Fortsätt lyssna i alla appar följer valen. Knapparna *Markera som utläst/oläst* på boksidan använder samma
  markering och räknas inte längre som skärmtid. Nya anrop `POST /api/audiobooks/book/:bid/watched` och `…/continue`
  (och samma för `/api/podcasts/episodes/:eid`) med samma kroppar som filmernas, se docs/api.md.
  `test/listen-actions.test.js`, `test/web-listen-menu.test.js` (Chrome), `test/expo-listen.test.js`.
- **Man ser hur lång en film eller serie är innan man startar den.** Titelsidan för en film eller ett avsnitt visar
  speltiden ("1 h 52 min") och en rad med "38 min kvar · slutar 21:47" när man har börjat, annars "Slutar 23:40 om du
  börjar nu". Sluttiden följer klockan medan sidan är öppen. Seriesidan visar "2 säsonger · 6 avsnitt · ca 44 min per
  avsnitt" (förut bara antalet avsnitt), och avsnittslistan "44 min · 34 min kvar" i stället för den svårlästa
  "10:00 kvar: 34:27". Avsnittssidan visade ingen längd alls, nu gör den det. Filmkorten i hyllor och bibliotek har
  speltiden på en egen rad under året, och för en påbörjad film tiden kvar. På samma rad som året kortades texten av i
  telefonens smala kort. Avsnittskort har tiden kvar bara i skärmläsarens namn (raden med numret ryms inte). Okänd
  längd visas inte. Expo-appens titelsida och avsnittslista visar samma sak med samma texter (`src/lengthcore.ts`).
  Skärmbilder i Chrome 1280×800 och 390×844. `test/ui-components.test.js`, `test/expo-length.test.js`.
- **Servern skickar hur lång en titel är, så att webben och apparna kan visa det före start.** Nya valfria fält:
  `runtime` (sekunder) på filmer och avsnitt – filens längd i första hand, annars TMDB:s speltid – och
  `episodeRuntime` på serier, medianen av de vanliga avsnittens längd (specialavsnitt räknas inte), annars TMDB:s
  avsnittslängd. Okänd längd skickas inte. TMDB:s längder sparas nu (`items.tmdb_runtime`) när metadata hämtas.
  Seriernas median räknas i en fråga per lista och sparas en stund i minnet: hela biblioteket med 3 000 serier ×
  30 avsnitt tar 55 ms (46 ms före ändringen), första gången efter en skanning 170 ms. `test/runtime.test.js`,
  docs/api.md.
- **Android-appen (Google TV, bilen, telefonen): menyn i Fortsätt lyssna.** Varje ljudbok och poddavsnitt i hyllan
  har en knapp ⋮ under kortet (och långtryck på kortet) med *Markera som färdig*, *Markera som ej påbörjad* och *Ta bort
  från Fortsätt lyssna*. Kortet försvinner direkt, startsidan laddas om och en rad överst i hyllan säger vad som hände,
  med *Ångra* (på Google TV får *Ångra* fokus). Android-appen hade ingen sådan meny för filmer i Fortsätt titta, bara
  *Markera sedd* på titelsidan, så menyn är ny och minimal. I bilen spärrar bilen appen när den rullar, som förut.
  Reglerna i `ListenMenuCore.kt` (JVM-test i `ListenMenuCoreTest.kt`), anropen i kontraktet (`test/contracts/apps.json`).
- **iPhone, iPad och Apple TV: samma val i Fortsätt lyssna.** Ljudböcker och poddavsnitt gick inte att ta bort ur
  hyllan i Apple-appen. Håll nu inne kortet (Apple TV: håll inne Välj) för *Markera som färdig*, *Markera som ej
  påbörjad* och *Ta bort från Fortsätt lyssna* – på startsidan, i Lyssna och på poddavsnitten, och som knappar på
  bokens sida. Kortet försvinner direkt, och en rad ovanför flikarna visar vad som hände med *Ångra* i 8 sekunder.
  Spelas boken när den markeras stoppas den, annars skulle nästa sparade position ta tillbaka den. Svenska och
  engelska. `test/apple-listen-menu.test.js` (Ångra-stegen mot en riktig server) och XCTest för reglerna.
- **Android-appen (Google TV och bilen) visar hur lång en film eller serie är utan att man startar den.** Titelsidan
  visar *1 h 52 min* för en film eller ett avsnitt och *3 säsonger · 24 avsnitt · ca 45 min per avsnitt* för en serie
  (säsonger och avsnitt räknas utan specialavsnitt när det finns vanliga säsonger, som webben). Är filmen påbörjad
  och inte sedd står *38 min kvar · slutar 21:47* under, med klockslaget efter enhetens 24-timmarsinställning (*9:47
  PM* med 12-timmarsklocka). Avsnittslistan visar varje avsnitts längd och tid kvar, och filmkorten i hyllorna
  längden efter året. Längden avrundas till närmaste minut (förut kapades den), tid kvar uppåt. Okänd längd visar
  ingenting, och en äldre server utan `runtime` ger filens längd som förut. Reglerna i `RuntimeCore.kt` (JVM-test i
  `RuntimeCoreTest.kt`, sju fall med midnatt, sommartid och vintertid), svenska och engelska texter.
  `test/contracts/apps.json`: `runtime`, `episodeRuntime` och `seasons` i Android-appens MediaItem.

- **iPhone-, iPad- och Apple TV-appen visar hur lång en film eller serie är före start.** Titelsidan visar filmens
  eller avsnittets längd (*1 h 52 min*), och när den är påbörjad och inte sedd också *38 min kvar · slutar 21:47*
  (sluttiden efter enhetens 12- eller 24-timmarsklocka, uppdateras varje minut). En serie visar *3 säsonger ·
  24 avsnitt · ca 45 min per avsnitt* – specialavsnitt räknas inte när serien har vanliga säsonger, som webben – och
  avsnittslistan varje avsnitts längd och tid kvar. Förut syntes bara filens längd, och för en serie bara antalet
  avsnitt. Bygger på serverns `runtime` och `episodeRuntime`; en äldre server ger filens längd som förut. Formateringen
  ligger i den rena kärnan `Shared/RuntimeCore.swift` med XCTest i målet CoreTests (`Tests/RuntimeCoreTests.swift`),
  på svenska och engelska. `test/apple-runtime.test.js`, `test/contracts/apps.json` (MediaItem.ios: `runtime`,
  `episodeRuntime`, `seasons`; radhänvisningarna i Models.swift rättade).

## 1.5.2 – 2026-11-30
- **HDR-filer spelar på en SDR-skärm även när ffmpeg saknar zscale.** Tonmappningen med processorn krävde filtret
  zscale (libzimg). ffmpeg utan det – till exempel Homebrews ffmpeg på macOS – gav "No such filter: 'zscale'" vid
  varje försök, och spelaren fick HTTP 500 om och om igen: HDR-filer gick inte att se alls på en enhet utan HDR
  (testsamlingens macOS-jobb, körning 46382462717). Nu används då en tabell per färgkanal (`lutrgb`) med samma
  Hable-kurva, och servern skriver en varning vid start. Bilden blir nästan densamma (medelluminans 77 mot 84 av 255
  på samma testbild), men mättade färger kan skifta lite. Gäller också nedladdning för offline, ögonblick och
  sammanfattningar. Docker-imagen har zscale och påverkas inte. `test/fast-start.test.js`.
- **HEVC-remux till Apples spelare: initsegmentet följer hvc1-regeln även för Matroska-filer.** Vid remux av HEVC i
  fMP4 behåller ffmpeg källans hvcC, och från Matroska (de flesta HEVC- och HDR-filer) är parameteruppsättningarna där
  inte markerade som kompletta, fast posten heter `hvc1` – det kräver ISO/IEC 14496-15 för `hvc1` och `dvh1`.
  Servern markerade dem bara när den själv bytte taggen (ffmpeg 5.1 skriver `hev1`); nu alltid. Uppmätt lokalt:
  HDR10- och 8-bitars HEVC ur Matroska gav `hvc1` utan markering i alla fyra listorna (VPS, SPS, PPS, SEI). Om det här
  ensamt får HDR att spela i Apples spelare är inte visat (macOS-jobbet). `test/fast-start.test.js`.
- **Expo-appen: nästa och föregående låt på låsskärmen och i hörlurarna.** Låsskärmen hade bara spola ±10 s för musik,
  så man fick låsa upp telefonen för att byta låt. Nu ger låsskärmen, hörlurarnas knappar och bilens Bluetooth nästa och
  föregående låt i kön, även med låtradio och upprepa, och titel och omslag byts med låten. Ljudböcker och poddar har
  kvar spola 15 s bakåt och 30 s framåt. Nästa låt laddas i förväg i telefonens spelarlista, så bytet blir kort även
  när man byter låt med låst skärm. Kommer en låt inte igång inom 10 sekunder (30 medan den laddar) visas felet och
  nästa låt spelas, högst två gånger i rad, sedan stannar spelaren med felet; utan kontakt med servern visas i stället
  ett nätfel och ingen låt hoppas över. Inte provat på en riktig telefon än. `test/expo-lockscreen.test.js`.
- **Expo-appen laddar ner poddavsnitt.** Som Android- och iPhone-appen: en liten knapp på avsnittets rad (i poddens lista
  och bland *Nya avsnitt*) laddar ner avsnittet, visar förloppet, pausar och fortsätter, och tar bort det. Nedladdat har
  en egen rad *Poddavsnitt* med poddens bild, och avsnittet spelas från telefonen även med nät. Utan nät sparas platsen i
  telefonen och skickas med tidpunkten när servern svarar igen (en senare plats från en annan enhet vinner), och tiden
  räknas som ljud i skärmtiden och lämnas in efteråt – som för ljudböckerna. Med nät börjar avsnittet där servern säger
  (kanske från webben). Under 45 sekunder kvar räknas som lyssnat, som på servern, så att avsnittet börjar om nästa gång.
  Servern säger nej direkt när skärmtiden är slut, och ett avsnitt som profilen inte får ha längre tas bort när servern
  svarar. Samma sak gäller nu också nedladdade böcker: en ny plats efter *utläst* börjar där i stället för från början.
  `test/expo-offline.test.js`, `test/expo-spoken.test.js`.
- **Expo-appen: nedladdade ljudböcker och poddavsnitt får rätt filändelse.** Filerna hette `.audio`, men iPhonens
  spelare känner igen en fil på ändelsen. Nu får filen `.mp3`, `.m4a`, `.m4b`, `.aac`, `.flac`, `.ogg`, `.opus` eller
  `.wav` efter hur den börjar (reserv `.mp3`, som iPhone-appen). Böcker och avsnitt som redan är nedladdade byter namn
  när Nedladdat öppnas; går det inte spelas de som förut. En nedladdad bok som spelas till slut utan nät blir *utläst*
  i telefonen och på servern när nätet är tillbaka, och börjar om nästa gång.
- **Musiken i appen för iPhone, iPad och Apple TV: nästa låt ligger klar, fel syns och kön delas med webben.** Förut
  hämtade appen nästa låt först när förra slutat, så det blev en paus mellan varje låt, och gick en låt inte att spela
  stannade musiken utan förklaring. Nu laddas nästa låt 30 sekunder före slutet (direkt om längden inte är känd) och
  ligger klar i spelaren (`AVQueuePlayer`), så den tar vid utan att laddas – även *Nästa*. Går en låt inte att spela
  står *Låten gick inte att spela – provar nästa.* i minispelaren och nästa låt startar; efter tre i rad stannar musiken
  med *Kontrollera nätet och tryck på Spela igen*. Kön sparas på servern som i webben och Expo-appen (`/api/me/queue`:
  vid låtbyte, paus, var 20:e sekund och när appen lämnas) och visas pausad på samma ställe när appen startar – börja i
  webben och fortsätt i telefonen, eller tvärtom. Upprepning och låtradio från webben följer med, krysset tar bort kön,
  och vid profilbyte eller utloggning slutar musiken utan att röra den nya profilens kö. Reglerna ligger i
  `apps/apple/Shared/MusicQueueCore.swift` och provas med XCTest (nytt mål `CoreTests`, körs i `apple.yml` på macOS),
  `test/apple-music.test.js` och kontraktstestet (`PUT`, `GET` och `DELETE /api/me/queue` för iOS). Glappet mellan
  låtarna är inte uppmätt på en riktig iPhone.
- **Webbspelaren läcker inte längre minne.** Varje film som startades och stängdes i samma flik blev kvar i minnet:
  videoelementet, hls.js och spelarens objekt hölls kvar av lyssnare som lades på det bestående `#player`
  (`pointerdown`, `touchstart`, `mousemove`), på `document` (tangenterna) och på `window` (`resize`) vid varje start och
  aldrig togs bort. Efter tio starter låg tio lösa videoelement kvar, DOM-noderna hade växt från 700 till 7 600 och
  lyssnarna från 100 till 1 000 – på en TV eller en äldre telefon med en kväll av avsnitt märks det. Nu får varje
  uppspelning en `AbortController` som `closePlayer` avbryter, och vakterna för spolning och stillastående bild stängs
  där. Mätt i riktig Chrome (sex starter efter tvingad skräpsamling): 0 lösa videoelement, noder och lyssnare står
  stilla (förut +690 noder och +88 lyssnare per start). `test/web-player-leak.test.js` (direktuppspelning och
  omkodning med hls.js).
- **Omkodning till AV1 med processorn (SVT-AV1) håller BANDWIDTH.** SVT-AV1 följer inte taket lika strikt som x264
  och x265 i läget kvalitetsstyrt med tak, och segmenten blev större än strömmens BANDWIDTH. Testsamlingen var röd i CI
  (ffmpeg 7.1, SVT-AV1 2.x, AV1 720p med BANDWIDTH 2 392 kbit/s: 2 639 kbit/s efter spolning, ensamma 1 s-segment
  2 717–2 779). Nu får SVT-AV1 ett tak som är 0,85 × det BANDWIDTH räknas från (720p: 1 700 i stället för 2 000
  kbit/s). BANDWIDTH är oförändrat, så spelarna väljer samma steg som förut, och grafikkortens AV1-kodare, x264 och
  x265 påverkas inte. Inte provat mot SVT-AV1 2.x på utvecklingsmaskinen (ffmpeg 6.1 där väljer bort SVT-AV1).
  `test/hw-gop.test.js`.

- **Musikappar (Subsonic): låtradio, samma kö som webben och bokmärken.** *Instant mix* i Symfonium och andra appar
  (`getSimilarSongs`/`getSimilarSongs2`) ger nu samma låtradio som webben, från ljudanalysen (eller artist och genre när
  låtarna inte är analyserade än), och bara låtar som profilen får se. Kön i appen (`savePlayQueue`/`getPlayQueue`) är
  samma kö som i webben och Expo-appen: lyssna i telefonen, öppna webben och fortsätt där du var, eller tvärtom.
  Upprepningen följer med, och låtradion när appen sparar samma kö som den fick. OpenSubsonic-tillägget
  `indexBasedQueue` (`getPlayQueueByIndex`/`savePlayQueueByIndex`) pekar ut rätt plats även när samma låt ligger två
  gånger i kön. Bokmärken i låtar (`getBookmarks`/`createBookmark`/`deleteBookmark`) sparas per profil. Metoder som
  inte finns svarade HTTP 404 (med HEAD dessutom serverns eget JSON-fel), som appar kan tolka som att servern är fel
  inställd; nu svarar de som Subsonic: HTTP 200 med `status="failed"` och fel 0, i XML eller JSON som appen bad om.
  `test/subsonic.test.js`.
- **Webbspelaren frågar *Tittar du fortfarande?*** Med *Spela nästa avsnitt automatiskt* fortsatte avsnitten utan slut,
  även när alla somnat framför TV:n eller med iPaden – framsteget hamnade långt fram och skärmtiden räknades. Nu startar
  nästa avsnitt inte av sig självt när tre avsnitt i rad har startat automatiskt (eller efter två och en halv timme) utan
  att någon rört tangentbord, mus, pekskärm, mediatangenter eller fjärrkontrollen (*Spela på…*). I stället kommer kortet
  *Tittar du fortfarande?* med nästa avsnitt, *Fortsätt titta* (har fokus, så OK/Enter startar nästa) och *Stäng*.
  Eftertexterna hoppas inte över när frågan är på väg, så avsnittet spelas klart. Antalet väljs under *Mitt konto →
  Uppspelning* (2–6 avsnitt eller *Aldrig*, förval 3) och sparas på kontot. Servern skickar valet i samma svar som
  `autoNext` (`/api/items/:id/playback`: `autoNext.stillWatching` och `stillWatchingMinutes`), så att apparna kan
  använda det; apparna frågar inte än. `test/web-still-watching.test.js` (riktig Chrome: frågan i stället för fjärde
  avsnittet, tangent och mus nollställer räkningen, *Fortsätt titta* startar nästa, *Stäng*, *Aldrig* och valet i Mitt
  konto i 1280×800 och 390×844), `test/playprefs.test.js`.
- **Nästa avsnitt hoppar över avsnitt som profilen inte får se.** Hade ett avsnitt en egen högre åldersgräns än
  serien pekade *Nästa avsnitt* för en barnprofil ändå dit, och spelaren stannade med ett fel i stället för att gå
  vidare. Nu går nästa (och förra) avsnitt till närmaste avsnitt som profilen får se, i webben, Chromecast och apparna
  (de läser samma `nextId`). Seriesidans *Spela* föreslår inte längre ett osett specialavsnitt (säsong 0) före nästa
  vanliga avsnitt: den väljer samma avsnitt som *Fortsätt titta* på startsidan (efter det senast sedda), och
  specialavsnitt bara när serien inte har några vanliga säsonger. `test/next-episode-age.test.js`.
- **Blanda en serie.** Seriesidan har fått *🔀 Blanda* (och varje säsong *🔀 Blanda säsongen*). Avsnitten spelas i
  slumpad ordning: när ett avsnitt tar slut kommer nästa slumpade, inte nästa i ordning, och inget avsnitt kommer två
  gånger förrän alla spelats – sedan tar det slut. Bibliotekets och samlingarnas *Blanda* gör likadant när det blir en
  serie (utom med filtret osedda, som förut). Avsnitt som spelats i Blanda räknas som sedda men flyttar inte *Fortsätt
  titta* eller seriesidans *Fortsätt* – serien fortsätter där man var. Barnprofilens åldersgräns gäller för varje
  avsnitt, och familjefiltret som vanligt. Ordningen räknas fram på servern (`GET /api/items/:id/shuffle`, sedan
  `?shuffle=` på `/api/items/:id`), så Chromecast följer den redan och apparna kan använda samma sak.
  `test/serieshuffle.test.js`, `test/web-shuffle-show.test.js`.
- **Uppspelningens skäl på engelska för engelska profiler.** Varför en film kodas om eller remuxas (*formatet stöds
  inte direkt*, *nattläge*, *ljudet konverteras till AAC* …) var alltid på svenska – på titelsidan, i spelarens
  verktygstips, i *Statistik* och i *Spelas nu*. Nu översätter servern skälen till profilens språk när svaret byggs
  (`/api/items/:id/playback` och `/api/activity`, med samma språkval som felmeddelandena), också de med värden
  (*quality lowered to 720p*, *the video format h264 is not supported by the device*). Loggen, webhooks och det som
  sparas behåller svenskan. Apparna visar listan som den kommer, så även de får profilens eller telefonens språk.
  Skälen står samlade i `server/reasons.js`; `test/server-i18n.test.js` kräver en engelsk text för varje skäl och
  att `decide` inte lägger till fri text. Uppmätt i Chrome med engelsk profil: titelsidan för en MKV med AC-3 visar
  *Remux (the picture is copied without transcoding, the audio is converted to AAC)* (förut svensk text).
- **Pausad musik förblir pausad när man spolar.** Spolade man förbi den del av låten som ljudmotorn hunnit avkoda (snabbstart)
  tog ljudelementet över och började spela trots pausen; detsamma hände i en omkodad ström (låtar webbläsaren inte kan
  spela själv), som startas om på den nya platsen. Nu laddas låten på platsen men spelar först när man trycker Spela,
  och tiden och tidslinjen visar den nya platsen direkt – efter Föregående, tidslinjen, mediatangenterna och telefonens
  eller datorns mediekontroller. `test/web-musicpause.test.js` provar båda i Chrome.
- **Låsskärmens och systemets mediekontroller visar låtens längd och plats.** Webben satte aldrig mediesessionens
  tidslinje, så telefonens låsskärm och datorns mediekontroller saknade längd och förlopp. Nu sätts den vid låtbyte,
  spolning, spela/paus och ändrad hastighet (ljudböcker och poddar), och töms när spelaren stängs eller en film startar.
- **Musikfältet visar rätt tid när man spolar medan musiken är pausad.** Med glapplös uppspelning (ljudmotorn) visade
  fältet förra tiden efter Föregående, mediatangenterna eller telefonens/datorns mediekontroller (spola, föregående)
  tills man tryckte Spela: pausad vid 5 s och Föregående till början stod det kvar *0:04*. Nu visas den nya tiden,
  linjen och skärmläsarens värde direkt, som med ljudelementet. `test/web-musicpause.test.js` provar det i Chrome.
- **Första låten efter att sidan laddats följer inställningen för glapplöst och övertoning.** Inställningarna hämtades
  först när låten redan startat, så första låten spelades av ljudmotorn även med glapplöst och övertoning av. Nu hämtas
  de redan när musiken öppnas och sparas i webbläsaren per profil, så de gäller direkt nästa gång. Har svaret inte
  kommit när låten ska börja väntar spelaren högst 0,3 s på det, samtidigt som låten hämtas. Uppmätt i Chrome: låten
  startar efter 0,12–0,17 s (förut 0,25 s i motorn).
- **Omkodning med kvalitetsgräns: första segmentet håller sig under strömmens BANDWIDTH igen.** Sedan första
  segmentet med processorn blev 1 s (snabbare start) låg det över BANDWIDTH i mastern: x264 och x265 börjar med
  bufferten 90 % full och lade den på första sekunden. Testsamlingen var röd på main (HEVC utanför hemmet: 1 239 kbit/s
  mot BANDWIDTH 1 118, även AV1). Nu börjar processorns kodare (x264, x265, SVT-AV1) med bufferten halvfull
  (`-rc_init_occupancy`, en halv sekund av taket); snabbstarten är kvar. Uppmätt (x265, 480p, Dolby Vision-källa):
  första segmentet 1,06–1,11 → 0,88 × BANDWIDTH, högsta segmentet 1,09 → 0,94; brusig bild 360p vid 400 kbit/s:
  x264 1,77 → 0,66 och x265 1,26 → 1,10 × taket för första sekunden. Testsamlingen mäter nu bithastigheten som
  RFC 8216 definierar BANDWIDTH (över segment som tillsammans är minst halva TARGETDURATION), så att ett ensamt
  1 s-segment bara ger en varning. `test/transcode-codecs.test.js`, `test/conformance.test.js`.
- **Knappen *Nästa avsnitt* vid eftertexterna säger vilket avsnitt som kommer.** Kortet i slutet av ett avsnitt visade
  redan namn, nummer och bild, men knappen som kommer när eftertexterna börjar sa bara *Nästa avsnitt ⏭*. Nu står
  nästa avsnitts nummer och namn under (*S1 · A2 Fortsättningen*), även för skärmläsare. Uppgifterna finns redan i
  titelns svar, så inget extra anrop görs. `test/web-next-card.test.js` provar också kortet med automatiskt nästa
  avsnitt avstängt (namn och nummer, ingen nedräkning).
- **"Spela på…" visar enheter som ansluter medan menyn är öppen.** Listan hämtades en gång när menyn öppnades.
  Öppnades menyn på telefonen innan TV:n hunnit ansluta stod det *Inga andra enheter är anslutna* tills man stängde och
  öppnade menyn igen. Nu frågar menyn servern igen var 1,5:e sekund medan den är öppen (högst 5 minuter), TV:n dyker
  upp i listan och går att välja direkt, och fokus stannar på samma val. De första 5 sekunderna står *Letar efter
  enheter …* i stället för att ingen enhet finns. Uppmätt i Chrome: en nyss öppnad flik syns i listan 0,2–0,5 s efter
  att den öppnats (upp till 1,5 s till när webbläsaren är upptagen), efter en omstart av servern är listan tom i
  drygt 2 s, och en flik som tagits över (`replaced`) kom tillbaka inom 15 ms när den nya fliken stängdes.
  `test/web-remote-picker.test.js`.
- **Webben: Nedladdat stannar när skärmtiden är slut, även utan kontakt med servern.** Förut stoppade webbens egen
  spelare för sparade filer först när servern svarade, så en profil med skärmtid kunde titta vidare utan nät. Nu sparar
  webben den senaste skärmtiden från servern och räknar av det som spelats från Nedladdat (samma regler som apparna):
  när tiden är slut, eller utanför de tillåtna klockslagen, stannar spelaren och går inte att starta igen, med ett
  meddelande om varför. Är servern nåbar frågas den först, så extra tid från en vuxen gäller direkt. Profiler utan
  skärmtid påverkas inte. `test/offline-web.test.js`, `test/screentime-nedladdning.test.js`.
- **Bilder: affischer i full storlek sparas inte längre i ett dygn.** Hann servern inte skala ned en bild på 0,3 s
  (många nya affischer på en gång, eller en upptagen server) skickades originalet – med samma cache-tid som den
  nedskalade bilden. Webbläsaren och apparna visade då bilden i full storlek i upp till ett dygn (personbilder en
  vecka), fast den mindre bilden blev klar strax efter. Nu sparas ett sådant svar inte, och nästa visning får den mindre
  bilden. Gäller filmer, serier, samlingar, personer och musik. `test/images.test.js`.
- **Bilder: omslag i full storlek sparas inte heller i ett dygn i ljudböcker, e-böcker, poddar och musikappar.** Samma
  fel som ovan fanns kvar för ljudboks- och e-boksomslag, läsapparnas omslag (OPDS), poddbilder, omslag och artistbilder
  i musikappar (Subsonic, en vecka) och bilderna i API:t för andra system. Nu skickar alla bildvägar bilden på samma
  sätt (`sendSized` i `server/imgsize.js`), och ett test ser till att en ny bildväg inte kan glömma det.
  `test/image-cache.test.js`.
- **Safari: spolning bakåt till filmens första sekunder kodar inte om i onödan.** I en fil med öppen GOP som Safari
  remuxar startade en spolning utanför bufferten alltid om strömmen med omkodning – även till början av filmen, som går
  att spela utan. Nu gäller samma regel som i apparna (`tcRestart` i `web/js/player/hlsconfig.js`, som
  `SeekCore.gopRestart`). `test/open-gop-seek.test.js`.
- **Android-appen säger att den spelar med ExoPlayer (`exo=1`).** Servern ger samma beslut som förut (remux även vid
  Fortsätt titta i filer med öppen GOP), men behöver inte gissa spelaren. Testsamlingens profiler för iPhone-, Apple
  TV- och Android-appen skickar nu samma förmågor som apparna (`avp=1`, `exo=1`), och ett test jämför dem med appernas
  kod. `test/conformance.test.js`, `test/contracts/apps.json`.
- **Inspelningar: en inspelning som startar sent säger att början saknas.** Började inspelningen efter programmets
  start (alla tuners upptagna, eller servern avstängd eller omstartad när programmet började) stod inget i listan och
  notisen sa *Inspelning klar*. Nu står *Började X min för sent – resten är inspelad* i listan, notisen säger
  *Inspelningen började X min för sent … men början saknas*, och det som saknas räknas med i `missing` i webhooken.
  En start inom några sekunder, eller i marginalen före programmet, räknas som i tid. `test/dvr-avbrott.test.js`.
- **Inspelningar: fel och varningar på engelska för engelska profiler.** Listans fel (*Avbruten 3 min – resten är
  inspelad*, *Avbröts av omstart*, *Väntar på ledig tuner* …) och varningen om tunrar som inte räcker visades på
  svenska. Nu översätts de när listan skickas, även för inspelningar gjorda före uppdateringen. `test/dvr-sprak.test.js`.
- **Inspelningar: ingen dold kopia av hela inspelningen blir kvar.** Stoppades servern medan delarna av en avbruten
  inspelning lades ihop, och togs inspelningen sedan bort, låg en dold `.hel.ts` (lika stor som inspelningen) och en
  `.delar.txt` kvar i inspelningsmappen. Nu tas de bort vid start och när inspelningen tas bort. Skannern hoppar över
  dolda filer, så de syntes aldrig i biblioteket. `test/dvr-rester.test.js`, `test/dvr-avbrott.test.js`.
- **Skärmtid: barn med rätten att ladda ner kan inte längre titta utan gräns på en nedladdad fil.** *Ladda ner*
  (originalfilen, `/api/stream/:id/download`) räknades inte som skärmtid, så en barnprofil kunde hämta hela filen och se
  den i en annan spelare. Nu nekas profiler med skärmtid originalfilen, och knappen visas inte i webben. *Spara offline*
  i apparna och webbläsaren fungerar som förut. Webbens *Nedladdat* räknade inte heller tiden: nu räknas det som
  spelas där och lämnas in när servern svarar (`POST /api/screentime/offline`, som apparna redan gör), och spelaren
  stannar om tiden är slut. Skärmtidens inställningar och behörigheterna i administrationen säger vad som gäller.
  `test/screentime-nedladdning.test.js`, `test/offline-web.test.js`.
- **Webben: startsidan laddar mindre kod.** Biblioteken, hemvideorna, *Min lista*, samlingarna och listan med
  kortkommandon laddas nu först när de öppnas (`views/lib.js`, `ui/shortcuts.js`), i förväg när pekaren eller fokus
  når en länk dit som övriga vyer. Startens JavaScript är 141 080 byte i stället för 159 992 (gränsen i
  `test/web-perf.test.js` står kvar på 160 000), och en modul färre hämtas vid start. Startsidans tid i Chrome är
  oförändrad inom mätbruset. `test/web-perf.test.js`.
- **Webben: profilbytet väntar in spelarnas sista sparning.** Spelade en film eller ljudbok när profilen byttes i
  samma flik stoppades spelaren först efter bytet, och den sista positionen skickades då med den nya profilen och
  nekades. Nu stoppas film och ljud före bytet och deras sparning väntas in (högst 3 sekunder). Vanligtvis märktes det
  inte, eftersom *Byt profil* stänger spelarna redan när profilväljaren öppnas. `test/web-progress-profile.test.js`.
- **Webben: musikens tidslinje går att använda med tangentbord, skärmläsare och genom att dra.** Tidslinjen i
  musikfältet tog bara emot ett klick på en punkt. Nu är den ett reglage: den nås med Tab, skärmläsaren läser *1:23 av
  4:05*, ← och → spolar 5 sekunder (i en ljudbok eller podd lika långt som hoppknapparna), Home och End går till början
  och slutet, och den går att dra med fingret eller musen. TV-fjärrens pilar spolar på samma sätt, och ← i början
  går vidare till nästa knapp. `test/web-bars-touch.test.js`.
- **Webben: filmens volym går att ändra på pekskärm.** Volymreglaget visades bara när muspekaren låg över högtalaren,
  så på en surfplatta eller Android-telefon gick ljudet bara att stänga av helt. Nu öppnar ett tryck på högtalaren
  reglaget, och ett till tryck eller ett tryck utanför stänger det. Där sidan inte får ändra volymen (iPhone och iPad)
  visas bara ljud av/på. Med mus och tangentbord är allt som förut. `test/web-bars-touch.test.js`.
- **Webben: musikfältet tar mindre plats på telefonen när en film eller fjärrkontrollen syns.** Musikfältet är två
  rader på en telefon, och med filmens lilla fönster eller *Spela på…* ovanpå blev nästan halva skärmen fält. Nu fälls
  det ihop till en rad (titel, spela/pausa och stäng) och fälls ut med pilknappen. Filmens lilla fönster,
  Chromecast-fältet, Feedback-knappen och meddelandet flyttas nu också med när iPhone har tangentbordet uppe, så att
  de inte hamnar isär från fälten under dem (kontrollerat i Chrome; på iPhone inte provat). `test/web-bars-touch.test.js`.
- **Foton: *Den här dagen* glömmer inte skottdagen.** Bilder från 29 februari visades bara på skottår. Nu visas de den
  28 februari andra år (sista dagen i februari, så att de stannar i samma månad) och på sin egen dag på skottår.
- **Notiser: ntfy på egen server under en undersökväg.** Med en adress som `https://värd/ntfy/ämne` skickades notisen
  till `https://värd` med ämnet `ntfy/ämne` och kom aldrig fram. Nu går den till `https://värd/ntfy/` med ämnet `ämne`.
- **Webben: fälten längst ner ligger inte längre på varandra.** Med musik i kön och en film i litet fönster syntes
  bara musikfältet – filmen gick inte att pausa eller stänga. Fjärrkontrollen för *Spela på…* täckte musikfältets
  översta rad (titel, *Kö*, ✕), Chromecast-fältet låg ovanpå musikfältet och meddelanden kunde ligga över
  fjärrkontrollens knappar. Nu läggs flikraden, musikfältet, filmens lilla fönster, Chromecast-fältet och
  fjärrkontrollen på varandra efter sin verkliga höjd, med meddelanden och Feedback-knappen ovanför, både på telefon och
  dator. Sidans sista rad går att rulla fram ovanför fälten. `test/web-fbbox.test.js` (alla kombinationer, 390×844 och
  1280×800).
- **Webben: Feedback-knappen hamnar inte bakom musikfältet på telefonen.** Musikfältet är två rader på en telefon, och
  knappen låg till hälften bakom det. Nu mäts fälten längst ner (flikraden, musikfältet, filmens lilla fönster,
  fjärrkontrollen och Chromecast-fältet) och knappen läggs ovanför det översta. `test/web-fbbox.test.js`.
- **Filmen stannar inte när någon lyssnar på musik med samma profil.** Apparna hämtar en ny strömlänk för varje låt, och
  servern sparar högst 300 sådana per användare. Efter ungefär 300 låtar samma dygn (eller några album för offline)
  slutade därför en film som startat tidigare att gälla, på vilken enhet som helst, och strömmen svarade 401 mitt i
  filmen. Nu har ljud (musik, ljudböcker, poddar) ett eget tak, så musiken tar aldrig bort filmens länk. Taket som
  hindrar en app i en slinga från att fylla databasen finns kvar, och utloggning tar bort länkarna som förut.
  `test/medietoken-tak.test.js`.
- **Stopp på en enhet påverkar inte samma profil på en annan.** Tittade TV:n och telefonen på samma film med samma
  profil och telefonen stängde sin spelare, försvann TV:ns uppspelning ur *Pågår nu* (och webhooken *media.stop*
  skickades), och skärmtiden räknade inte TV:ns nästa stund om spelaren hade fullt i bufferten. Nu gäller stoppet bara
  den uppspelning som stängdes. Webbspelaren skiljs åt med uppspelningens id, apparna med enhetens adress (två enheter
  bakom samma adress går inte att skilja åt, som förut). `test/screentime-enhet.test.js`.
- **iPhone/iPad-appen: ladda ner ljudböcker och poddavsnitt och lyssna utan nät.** Förut gick bara filmer och avsnitt
  att ladda ner, så en ljudbok tystnade när nätet försvann. Nu finns *Ladda ner* på ljudbokens sida och i
  poddavsnittets meny (håll inne på raden), för konton som får ladda ner. En bok laddas ner med alla sina filer i
  bakgrunden, och det nedladdade ligger per profil som filmerna och syns under *Nedladdat* överst i *Lyssna* och i
  Inställningar, även när servern inte svarar. Positionen sparas i appen och skickas med tidpunkten när nätet är
  tillbaka; boken börjar där profilen var, även om den lyssnat vidare i webben. Skärmtiden räknas för ljud utan nät när
  profilens regel gäller ljud, stoppar när tiden är slut och lämnas in i efterhand med `audio: true`. Nedladdningarna
  tas bort vid utloggning, när kontot inte får ladda ner längre och när profilen inte får ha boken längre. Apple TV
  laddar inte ner (tvOS har ingen beständig lagring för appar). Samma regler som Android-appen.
  `test/apple-audio-offline.test.js` (12 fall) och två ändrade fall i `test/apple-offline.test.js`. Swift byggs inte
  här; inte provat på en enhet.
- **Spolning på iPhone, iPad, Apple TV och i Safari i filer med öppen GOP.** Spolade man i en film som spelades
  utan omkodning (remux) och som har öppen GOP, kom bilden först 12 s senare medan ljudet spelade – mätt med Apples
  spelare på macOS: spolning till 20 s direkt efter starten gav bild vid 28,0 s efter 12,5 s, och med kort buffert kom ingen bild
  alls på 150 s. Inom det som redan hämtats gick det bra (0,3 s). Nu startar Apple-appen, Expo-appen på iPhone och
  webbspelaren i Safari om strömmen vid målet när man spolar utanför det hämtade, och servern kodar om därifrån: bild
  vid 20,0 s efter 0,4–0,5 s (iPhone, Apple TV och Safari, båda sorterna av öppen GOP). Servern skickar `gop: 'tc'`
  i `/playback` även till Apples spelare (`nhls=1`, `avp=1`). Filer med stängd GOP och spolning inom bufferten spolas
  som förut. `test/apple-seek.test.js`, `test/expo-seek.test.js`, `test/open-gop-seek.test.js` och sju nya fall i
  macOS-jobbet (`test/media/apple-check.mjs`).
- **Expo-appen på Android omkodas inte i onödan vid Fortsätt titta.** Appen skickar `nhls=1` (för startpositionen i
  spellistan) och räknades därför som Apples spelare, så filer med öppen GOP kodades om från positionen. Android-
  spelaren (ExoPlayer) börjar avkoda på nyckelbilden ändå – TS-remuxen märker den som startpunkt (random access
  indicator), och ExoPlayer läser den märkningen. Appen skickar nu `exo=1` på Android och `avp=1` på iPhone, och
  servern omkodar bara för Apples spelare. Äldre Expo-appar utan `exo=1` får omkodning som förut. ExoPlayer är inte
  provad med en sådan fil på en riktig telefon – slutsatsen bygger på Media3:s källkod (1.9.1, `H264Reader`).
- **Webben: betyg, "sedd", Min lista, bokmärken och musikkön hamnar inte längre på fel profil efter ett profilbyte i
  en annan flik.** Framstegen fick det skyddet tidigare i dag, men ett klick i en flik från före bytet – stjärnor,
  *Markera som sedd*, *+ Min lista*, ett bokmärke i ljudboken eller e-boken – sparades fortfarande hos den nya profilen,
  låtarna räknades som spelade av den, och fliken som spelade musik skrev över eller tog bort den nya profilens kö. Nu
  skickar webben vilken profil fliken visar (rubriken `X-Profile`) med alla ändringar, servern svarar 409 och ändrar
  inget när det inte är den inloggade profilen, och fliken laddas om som den nya profilen med beskedet *Profilen
  byttes i en annan flik*. Musikkön svarar nu med samma kod som framstegen, så fliken med musiken stannar och laddas om
  i stället för att fortsätta spela. Byter man profil i samma flik händer ingen omladdning. Apparna skickar ingen
  rubrik och fungerar som förut. `test/web-write-profile.test.js` (10 fall, 7 röda före).
- **Säkerhet: fjärråtkomst av stoppar inte längre filmen hemma.** Stängde administratören av *Får titta utanför
  hemmet* togs hushållets alla strömlänkar och bildlänkar bort, även de som användes hemma: en Chromecast eller app i
  vardagsrummet tappade strömmen vid nästa segment och apparnas omslag blev tomma. Nu fortsätter allt hemma, medan
  samma länkar utifrån nekas och strömmar utifrån stängs som förut. Lösenordet för läsappar (OPDS) slutar nu gälla
  vid nytt lösenord, tvåstegsverifiering, *Logga ut alla andra enheter* och administratörens *logga ut överallt*, som
  musikappernas – *Mitt konto* visar då att det behöver skapas igen. Kalenderlänken gäller kvar (den visar bara
  kalendern). Barnprofiler ser inte längre andra sändningar av ett program på kanaler som är dolda för dem.
  `test/security-review7.test.js` (6 fall).
- **Inspelningar: ett avbrott stoppar inte inspelningen.** Bröts strömmen mitt i ett program (glapp hos
  IPTV-leverantören, tunern tappar signalen) slutade inspelningen efter fem sekunder, resten av programmet spelades inte
  in och notisen sa ändå *Inspelning klar*. Startades servern om (t.ex. vid en uppdatering) sparades det som hunnit
  spelas in, men inspelningen startade inte igen fast programmet pågick. Nu försöker servern igen så länge programmet
  pågår (efter 2, 5, 10, 20 och sedan var 30:e sekund) och fortsätter efter en omstart. Delarna läggs ihop till en fil
  som går att titta på, och notisen och inspelningslistan säger ärligt *Inspelningen blev avbruten X min* när något
  saknas. En källa som slutar skicka data utan att stänga anslutningen ger nu också ett nytt försök efter 15 s i stället
  för att inspelningen står still. `test/dvr-avbrott.test.js`.
- **Android-appen: ladda ner ljudböcker och poddavsnitt och lyssna utan nät, även i bilen.** Förut gick bara filmer
  och avsnitt att ladda ner, så en ljudbok i bilen tystnade när täckningen försvann. Nu finns *Ladda ner* under
  korten i *Fortsätt lyssna* och bredvid sovtimern i bilens mediaspelare och Android Auto. En bok laddas ner med alla
  sina filer, och det nedladdade ligger per profil som filmerna (tas bort vid utloggning, när kontot inte får ladda
  ner längre och när profilen inte får ha boken längre). Ljudspelaren spelar filerna utan nät, och mappen *Nedladdat*
  syns i bilen även när servern inte svarar. Positionen sparas i appen och skickas med tidpunkten när nätet är
  tillbaka. Skärmtiden räknas för ljud utan nät när profilens regel gäller ljud, stoppar när tiden är slut och
  lämnas in i efterhand med `audio: true` (`POST /api/screentime/offline`). Med nät pausar ljudspelaren nu också när
  servern säger stopp. Spelarna läser filer med Media3:s `DefaultDataSource`; den rena http-källan kunde inte öppna en
  nedladdad fil, så nedladdade filmer borde inte heller ha gått att spela (inte provat på en enhet). JVM-test:
  `AudioDownloadCoreTest.kt` (7 fall) och ett nytt fall i `OfflineCoreTest.kt`. Inte byggt eller provat på en enhet
  här (ingen Android SDK).
- **Skärmtiden går inte längre att komma runt genom att hämta filmen i förväg.** Ett eget program kunde hämta en hel
  film som HLS, eller en musikvideo, på några sekunder och se den ur en egen kopia: skärmtiden räknade bara de
  sekunderna (uppmätt: 100 s film på 0,2 s räknades som 0 s, en musikvideo på 10 minuter kom på 0,7 s). Rapporter om
  att filmen står still strax före varje segment fick också klockan att börja om. Nu får en profil med skärmtid
  video i takt: först två minuter direkt, och sedan fyra sekunder video för varje sekund som räknas som skärmtid – det
  gäller originalfilen, HLS, färdiga inspelningar och musikvideor, och alla titlar och förfrågningar delar på samma
  takt. Väntan på takten räknas som tittande. En kopia kostar därför minst en fjärdedel av filmens längd i skärmtid,
  hur programmet än gör. Vanlig uppspelning märker inget och räknas som förut (uppmätt: en spelare i realtid fick
  vänta högst 60 ms på ett segment och 24 av 24 sekunder räknades). `test/screentime-takt.test.js`.
- **Live-TV och IPTV slutar direkt när enheten loggas ut.** Svaren stängdes redan, men live-TV:ns, catch-upens och
  IPTV-filmernas omkodning gick vidare i upp till en minut och höll en anslutning hos källan. Nu stoppas de direkt när
  ingen inloggning som tittar på dem finns kvar; en kanal som en annan enhet också tittar på går vidare.
- **Webben: skärmtidens förklaring stämmer.** Texten i föräldrarnas skärmtidsdialog nämner nu musikvideor, att ljud
  räknas när regeln gäller ljud – musik från att låten börjar tills den tar slut, även om den pausas – och att tid
  utan nät i apparna räknas när appen får kontakt igen. Förut stod det att tid utan nät inte räknas.
- **Webben: framsteg hamnar inte längre på fel profil efter ett profilbyte i en annan flik.** Bytte någon profil i
  en annan flik fick hela webbläsaren den nya profilens inloggning, och filmen, avsnittet, ljudboken, podden eller
  e-boken som var öppen i den första fliken sparade sedan sin position hos den nya profilen – barnets film kunde bli
  "påbörjad" hos en vuxen och den vuxnas position skrivas över. Var man utloggad spelade filmen vidare utan att något
  sparades. Nu skickar webben vilken profil som spelar (`uid`) med framstegen, servern svarar 409 och sparar inget när
  det inte är den inloggade profilen, och fliken laddas om som den nya profilen med beskedet *Profilen byttes i en
  annan flik*. Utloggad: spelaren stoppas och inloggningen visas med ett besked. Gäller även IPTV-filmer, knapparna
  *Markera som läst/lyssnad* och positioner som sparats utan nät. Apparna skickar inget `uid` och fungerar som förut.
  `test/web-progress-profile.test.js` (7 fall, 5 röda före).
- **Säkerhet: en enhet du loggar ut slutar strömma direkt.** Tog du bort en enhet under *Mitt konto*, loggade ut
  eller bytte profil fanns enhetens strömlänkar (mediatoken, 24 timmar) och bildlänkar (7 dagar) kvar, så enheten kunde
  fortsätta titta. Strömmar som redan var igång fortsatte också efter *Logga ut alla andra enheter*, nytt lösenord,
  tvåstegsverifiering och när administratören tog bort kontot, och engångskoden till hemadressen gick att lösa in i
  två minuter efter att webbsessionen som begärde den loggats ut. Nu minns varje media- och bildtoken vilken inloggning
  som begärde den (`sessions.parent`), och allt som avslutar en inloggning tar bort dess token och koder, stänger dess
  pågående förfrågningar och stoppar omkodningar som bara den hämtade från (`endSessions` i `server/auth.js`). Andra
  enheter i samma konto påverkas inte, och *Logga ut alla andra enheter* låter numera den egna enhetens Chromecast
  fortsätta. Stänger administratören av fjärråtkomst stoppas pågående strömmar utifrån, och sänks en profils
  åldersgräns eller tas ett bibliotek bort stoppas strömmar som inte längre är tillåtna (förut nekades bara nya
  förfrågningar). Administratörens och föräldrarnas *Stoppa* och slut på skärmtiden stänger nu även originalfilen som
  redan skickas. Token som skapats före uppdateringen saknar koppling och gäller som förut tills de går ut.
  `test/security-review6.test.js` (12 fall).
- **Windows-appen: spelarraden kommer fram när du rör musen.** Sedan 1.4.3 syntes raderna i den inbyggda spelaren
  bara vid paus. Felet: appen kontrollerar att fönstret under muspekaren är appens eget, och det osynliga lagret som
  tar emot musen över bilden räknades som ett annat programs fönster – så ingen rörelse över filmen räknades, och
  muspekaren göms inte heller. Nu känns appens egna lager igen (rättat i `WindowAt.BelongsTo`, regeln testad i
  `MusenTest`). Appen läser också var musen är fem gånger i sekunden, som reserv om lagret inte får rörelserna, och
  lagret och raderna skalas inte längre om fel när fönstret flyttas till en skärm med annan skalning. Loggen säger
  en gång per film om musen räknades, eller vilket fönster som låg i vägen. README för Windows-appen säger vad du kan
  prova om raderna ändå inte syns. Inte provat på en riktig Windows-dator.
- **Appen för iPhone, iPad och Apple TV hoppar över intro, sammanfattning och eftertexter av sig själv.** Valet fanns
  i kontot, men appen visade bara knappen, så någon fick trycka i varje avsnitt. Nu visas *Hoppar över intro… 3* med
  *Avbryt*, som i webben och de andra apparna, och nedräkningen väntar när filmen är pausad. Varje del hoppas över en
  gång: spolar du tillbaka in i introt får du bara knappen. På Apple TV nås *Avbryt* med fjärrkontrollen.
- **Kortet *Nästa avsnitt* i appen för iPhone, iPad och Apple TV visar vad som kommer:** bild, *S1 · A2* och namnet,
  som i webben. Med en äldre server eller en nedladdad titel utan nät visas bara rubriken som förut.
- **Android- och Expo-appen visar vilket avsnitt som kommer.** Kortet *Nästa avsnitt* i slutet av ett
  avsnitt visar nu avsnittets bild, *S1 · A2* och namnet, som webben, så att man ser direkt om det är det man vill
  se. På Google TV står fokus på *Spela nu* som förut, och i bilen visas inget kort. En äldre server eller en nedladdad
  titel utan nät ger kortet som förut. Android-appen är inte provad på en riktig enhet.
- **Webben: filmen stängs inte längre av ett enstaka "inte inloggad" i bakgrunden.** Fick ett anrop i bakgrunden
  svaret att man inte var inloggad (till exempel ett anrop som var på väg när en annan flik bytte profil) stängdes
  filmen direkt och inloggningen visades, fast inloggningen fortfarande gällde. Nu frågar webben servern först: gäller
  inloggningen spelar filmen vidare och bara det anropet misslyckas. Är man utloggad på riktigt (*Logga ut alla andra
  enheter*, ett nytt lösenord, en administratör som loggat ut kontot) stoppas filmen som förut, och nu står det
  *Du har loggats ut – logga in igen för att fortsätta.* i stället för att inloggningen bara dyker upp. Hör kakan till
  en annan profil laddas sidan om som den profilen. Skärmtid som tar slut och en förälder som stoppar fungerar som förut.
- **Webben: Bakåt efter en stängd film fungerar på första trycket.** Stängdes spelaren samtidigt som sidan byttes
  (skärmtiden slut, en länk medan filmen var öppen) blev spelarens historikpost kvar, och Bakåt behövde tryckas två
  gånger. Började en navigering precis när spelaren stängdes kunde man dessutom hamna tillbaka på sidan man just
  lämnat. Nu hoppas den gamla posten över, och man hamnar på sidan man var på väg till. Framåt efter att Bakåt gjort
  filmen till ett litet fönster ger helskärm igen.
- **Windows-appen: spelarraden kommer fram när du rör musen, även när den inte gjorde det förut.** Raderna vaknade
  bara av rörelser som nådde ett osynligt lager över bilden; täcktes det eller hamnade det fel syntes raderna bara vid
  paus. Nu läser appen också var musen är fem gånger i sekunden, med samma regel som förut (inom spelaren, över appen
  och mer än några bildpunkter). Inte provad på en riktig Windows-dator.
- **Skärmtiden räknar musik, färdiga inspelningar i apparna och musikvideor.** Dialogen för skärmtid lovar att
  gränsen *Gäller även ljud (musik, ljudböcker och poddar)*, men lyssnad musik räknades aldrig – låtarna nekades bara
  när tiden redan var slut. Nu räknar servern varje hämtad låt som spelad tills den tar slut, för profiler där
  skärmtiden gäller ljud, i webben och i alla appar utan att apparna behöver ändras. Nästa låt som hämtas i förväg
  räknas från förra låtens slut. Hoppar man över en låt räknas som mest en och en halv minut för mycket, och pausar man
  mitt i en låt räknas resten av låten. Färdiga inspelningar räknas nu på servern medan de skickas (förut bara när
  webben rapporterade, inte i iPhone- och Android-appen), och skickas i takt för profiler med skärmtid, som filmer. Två
  musikvideor efter varandra räknas inte längre ihop, så tiden mellan dem räknas inte.
- **Webbspelaren: *Laddar…* blinkar inte efter en snabb spolning.** Efter en spolning eller ett kvalitetsbyte som går
  fort stod *· Laddar…* efter tiden en bråkdel av en sekund innan filmen spelade igen. Nu kommer texten först när
  väntan dröjer mer än 1,5 s, som *Förbereder…* och skärmläsarens *Laddar…*.
- **Fortsätt titta på iPhone, iPad, Apple TV och i Safari: bilden kommer direkt i filer med öppen GOP.** I sådana
  H.264-filer spelade ljudet från rätt ställe men bilden var svart i 10–12 sekunder: Apples
  spelare kan inte börja visa bild på en nyckelbild som inte är en IDR-bild, och det spelade ingen roll om appen
  spolade själv, med vilken noggrannhet, eller om servern tog bort bilderna före nyckelbilden. Uppmätt med Apples
  spelare på macOS, Fortsätt titta från 14 s: bilden kom vid 26,0 s efter 12,9 s (iPhone-appen), 26,1 s (Apple TV-appen)
  och 24,9 s för en fil där webbspelarens rättning räcker. Nu kodar servern om Fortsätt titta i sådana filer för Apples
  spelare, som den redan gjorde för webbspelaren i Chrome och Firefox: bild vid 14,0 s efter 0,7–0,9 s. Från början spelas
  filen som förut utan omkodning. Apple TV-appen säger till servern att den använder Apples spelare (`avp=1`) och
  behöver uppdateras; iPhone-appen och Safari fungerar redan med den nya servern.
- **Appen för iPhone, iPad och Apple TV börjar exakt där du slutade.** Appen spolade själv efter att spellistan redan
  börjat på rätt ställe, och spolningen hamnade på nyckelbilden före – 2 s för tidigt i testfilen, i en film så mycket som
  avståndet mellan nyckelbilderna (ofta 2–10 s). Nu spolar appen bara när spellistan inte själv börjar vid
  positionen (`SeekCore.needsSeek`). Uppmätt: start vid 14,0 s i stället för 12,0 s.
- **Testsamlingen på macOS provar Fortsätt titta med Apples spelare.** Nya fall i macOS-jobbet: AVPlayer frågar servern
  som iPhone-appen, Apple TV-appen och Safari gör (`start=`, `xs` och `EXT-X-START`), för remux och omkodning och med
  omstart vid spolning. En mellanhand framför servern loggar vilka segment spelaren hämtar, och fallet kräver att
  bilden kommer inom 2 s från positionen och att spelaren inte hämtar segment 0 först. Workflowet kan köra bara de
  fallen på vilken gren som helst (`lage=startposition`). Varje fall skriver också hur spelaren gick från start till
  första bild (läge, tid och buffert).

## 1.5.1 – 2026-11-28
- **En stängd film på en enhet stoppar inte längre samma film på en annan.** Två i familjen med samma profil som såg
  samma film på varsin enhet (till exempel TV:n och en dator) kunde få TV:ns film stoppad när datorn stängde sin, om
  datorn spelade filen direkt utan omkodning. Nu har även direktuppspelningen en egen märkning, så att bara den egna
  uppspelningen stoppas – också när fliken stängs. Windows-appens inbyggda spelare gör likadant. Apparna för telefon
  och TV stoppar som förut, men en film som en annan enhet hämtar just nu får fortsätta.
- **Appen för iPhone, iPad och Apple TV mäter uppkopplingen utanför hemmet.** Förut visste servern inte hur snabbt
  nätet var när appen användes via BraXhn Relay eller mobilnätet: en film som behövde kodas om började på högsta
  kvaliteten och kunde hacka de första minuterna. Nu mäter appen i bakgrunden när den öppnas (4 MB, högst en
  sekund, som webben) och under uppspelningen, och servern börjar på en kvalitet som ryms och går upp när nätet
  klarar det. Starten väntar aldrig på mätningen; en mätning gäller i 10 minuter och bara på samma nät. Hemma mäts
  ingenting. Inte provat på riktig enhet eller på ett riktigt mobilnät.
- **Android- och Expo-appen startar på rätt kvalitet utanför hemmet.** Förut visste servern inte hur snabb
  uppkopplingen var när appen användes på mobilnätet eller via reläet: en omkodning började på taket (1080p) och en fil
  upp till ungefär 10 Mbit/s packades bara om, utan lägre steg att växla till – filmen kunde hacka de första minuterna.
  Nu mäter apparna uppkopplingen som webben (4 MB i högst en sekund, i bakgrunden när appen öppnas, sparad i
  10 minuter; Android-appen håller den färsk med spelarens egen mätning) och skickar den till servern, som börjar på
  steget som ryms och kodar om en fil som inte ryms i nätet. Hemma mäts inget. Provat mot en lokal server bakom en
  anslutning strypt till 5 Mbit/s: mätt 5000 kbit/s på 1,2 s, och en fil på 8 Mbit/s som förut direktspelades startar
  som omkodning med 480p först. Inte provat på riktig enhet eller via reläet; appen för iPhone, iPad och Apple TV gör
  fortfarande som förut.
- **Android-appen följer *Spela nästa avsnitt automatiskt*.** Förut startade nästa avsnitt alltid direkt när ett
  avsnitt tog slut, även om en förälder stängt av valet. Nu visas kortet *Nästa avsnitt om 8 s* med *Spela nu* och
  *Avbryt* (sekunderna följer kontots val, 0 = direkt), och när valet är av kortet *Nästa avsnitt* utan nedräkning,
  med *Spela nu* och *Stäng*, som på webben. På Google TV står fokus på *Spela nu*. I bilen visas inget kort: nästa
  avsnitt startar direkt när valet är på, och spelaren stängs när det är av. Valen att hoppa över
  sammanfattning, intro och eftertexter av sig självt gäller också, med *Hoppar över intro… 3* och *Avbryt*. Nästa
  avsnitt förbereds på servern redan när eftertexterna börjar, så att det startar snabbare. Inte provat på riktig
  enhet; appen för iPhone, iPad och Apple TV gör fortfarande som förut.
- **Appen för iPhone, iPad och Apple TV följer *Spela nästa avsnitt automatiskt*.** Förut startade nästa avsnitt
  alltid direkt när ett avsnitt tog slut, även när en förälder stängt av valet för att barnet inte ska fastna i en
  serie. Nu visas kortet *Nästa avsnitt om … s* med *Spela nu* och *Avbryt* efter kontots nedräkning, som i webben och
  Expo-appen; på Apple TV står fokus på *Spela nu* och fjärrkontrollens Menu avbryter. Med 0 s startar nästa avsnitt
  direkt. Är valet av visas kortet *Nästa avsnitt* utan nedräkning, med *Spela nu* och *Stäng*, och det gör det också
  för en nedladdad titel där appen inte vet vad kontot valt. Nästa avsnitt förbereds på servern redan när eftertexterna börjar, så att
  det startar fortare. Inte byggt eller provat på enhet här (byggs i GitHub Actions).
- **Appen för iPhone, iPad och Apple TV visar hur mycket skärmtid som är kvar.** För en profil med skärmtid och en
  gräns i dag visar spelaren *12 min kvar idag* (på Apple TV när filmen är pausad), och de sista fem minuterna syns
  *Skärmtiden tar slut om 4 min*, som i webben och de andra apparna. VoiceOver läser upp varningen när minuten ändras.
  Tiden följer serverns räkning medan filmen spelar och appens egen räkning utan nät; en paus räknas inte. Förut
  stoppades barnet utan förvarning. Inte byggt eller provat på enhet här.
- **Ljudboken eller poddavsnittet står kvar i minispelaren efter omladdning.** Förut försvann minispelaren när sidan
  laddades om eller telefonen rensade fliken, och man fick leta upp boken igen. Nu står boken eller avsnittet kvar
  pausat på platsen där du slutade – även i en ny flik och på en annan enhet, och bara för profilen som lyssnade, som
  musikkön. Inget räknas (skärmtid, lyssnad tid) och inget laddas förrän du trycker Spela; hopp bakåt och framåt flyttar
  bara platsen. ✕ tar bort den. Expo-appen gör nu likadant (se nedan).
- **Expo-appen minns ljudboken och poddavsnittet.** Förut tog appen bort kön på servern när en bok eller ett avsnitt
  startade, så efter en bok i telefonen syntes den varken i appen efter omstart eller i webbens minispelare. Nu sparas
  boken eller avsnittet i kön när det startar, och när appen startar igen står det pausat i minispelaren på platsen där
  du slutade – per profil, och samma sak i webbappen. Inget räknas (skärmtid, lyssnad tid) och ingen fil laddas förrän
  du trycker Spela; hopp flyttar bara platsen. En nedladdad bok spelas från telefonen. ✕ tar bort den ur kön (som i
  webben). Provat i appens webbläge; inte på en riktig telefon.
- **Kortet i slutet av ett avsnitt visar vilket avsnitt som kommer.** Webbspelaren sa bara *Nästa avsnitt om N s*.
  Nu står nästa avsnitts namn, nummer (*S1 · A2*) och bild på kortet, så att man ser om nästa avsnitt börjar en ny
  säsong och kan välja att stanna. Med fjärrkontroll eller tangentbord har *Spela nu* fokus och pilarna går till
  *Avbryt*; på en telefon går kortet över hela bredden.
- **Skärmtiden räknar inte längre tiden mellan två filmer.** Stängde barnet spelaren och startade nästa film eller
  nästa avsnitt inom 45 sekunder räknades tiden emellan som tittande: i Chrome gav 10 s av en film, 20 s utan film och
  10 s av nästa 41 s skärmtid för 21 s bild – samma film igen likaså. Nu räknas tiden per film, och den första stunden
  av en ny uppspelning räknas från starten. Att stänga spelaren hela tiden medan filmen hämtas ger ingen gratis tid:
  så länge data skickas räknas tiden. En paus räknades inte förut heller (3 s och 70 s paus gav 40 respektive 30 s för
  40 och 30 s bild, före och efter rättningen), och efter en lång paus räknas nu även de första sekunderna när spelaren
  fortsatt hämta data en stund in i pausen.
- **Tiden blinkar inte bort när webbspelaren laddar efter en spolning.** Har filmen redan spelat står tiden kvar
  med *Laddar…* efter sig, i stället för att bytas mot *Startar omkodning…*.
- **Android-appen väljer talet efter profilens språk.** Titelsidan valde filens förvalda ljudspår och bad servern om
  just det, så profilens språkval gällde inte: ett barn kunde få engelskt tal fast profilen vill ha svenskt. Nu väljer
  titelsidan samma spår som webben (profilens språk, aldrig kommentar eller syntolkning), och väljer du inget eget får
  servern välja – både när strömmen förbereds på Google TV och när filmen startar, så att den förberedda strömmen
  används. Ett eget val på titelsidan gäller som förut. Inte provat på riktig enhet.
- **Android-appen lämnar in skärmtid som spelats utan nät.** När nätet kommer tillbaka skickar appen tiden från
  nedladdade filmer som spelats utan nät till servern, som räknar den på dagen den spelades. Förut försvann tiden när
  serverns räkning tog över, och barnet fick dagens tid en gång till. Appen sparar en post per uppspelning, så att
  inget räknas två gånger om den skickas igen, och tid som sparats av en äldre version av appen följer med. Ljudböcker
  och poddar räknas fortfarande inte utan nät. Inte provat på riktig enhet; Expo-appen och appen för iPhone och iPad
  lämnar inte in tiden än.
- **Expo-appen lämnar in skärmtid som spelats utan nät.** Förut räknade appen tiden själv men glömde den så fort
  servern svarade igen, så ett barn som tittat på nedladdade filmer på resan fick dagens tid en gång till. Nu sparar
  appen en post per uppspelning och skickar dem när nätet kommer tillbaka, tillsammans med positionerna; servern räknar
  tiden på dagen den spelades och bara en gång. Tid som sparats av en äldre version av appen (en summa per dag) skickas
  också. *Ta bort allt* i Nedladdat tar inte längre bort tid som inte lämnats in. Inte provat på riktig telefon.
- **Expo-appen hoppar över sammanfattning och eftertexter och räknar ner till nästa avsnitt.** Spelaren hade bara
  *Hoppa över intro* och bytte avsnitt först när filmen tagit slut. Nu finns också *Hoppa över sammanfattning* och
  *Nästa avsnitt* när eftertexterna börjar, med kontots val för att hoppa över automatiskt (tre sekunders nedräkning
  med *Avbryt*), och när avsnittet är slut kortet *Nästa avsnitt om … s* efter kontots val – som i webben. Nästa avsnitt
  förbereds på servern redan när eftertexterna börjar. Provat i webbläget i Chrome; inte på riktig telefon.
- **Spolning i en omkodad film i Safari på iPhone och iPad går fortare.** Safaris egen spelare väntade förut på en
  hel bit på 6 sekunder av filmen där du spolade till, vilket tog 3–4,5 s. Nu startar webbspelaren om strömmen vid
  målet, som den redan gör i Chrome och som apparna gör: servern börjar då med korta bitar just där och Safari börjar
  spela vid målet. Tidslinjen står kvar på målet medan det sker. Spolar du inom det som redan är laddat, eller har
  servern redan målet klart, spolar Safari som förut. Provat med en låtsad spelare och i Chrome med Safaris väg
  (där kom bilden efter ungefär 0,6 s), men inte i en riktig Safari, iPhone eller iPad.
- **Utanför hemmet utan uppmätt uppkoppling börjar filmen på rätt steg.** Hann webbspelaren inte mäta uppkopplingen
  förberedde servern den högsta kvaliteten (1080p), medan spelaren började på 720p – förberedelsen gick till spillo.
  Nu utgår båda från samma gissning (6 Mbit/s): servern förbereder och listar det steget först, och webben, Safari
  och appen för iPhone och iPad börjar där. Spelaren byter upp när den själv mätt att nätet räcker.
- **Android- och Expo-appen visar hur mycket skärmtid som är kvar.** För en profil med skärmtid och en gräns i dag
  visar spelaren *12 min kvar idag*, och de sista fem minuterna syns *Skärmtiden tar slut om 4 min*, som i webben.
  Förut stoppades filmen i apparna utan förvarning. Tiden följer serverns räkning var tionde sekund medan filmen
  spelar och appens egen räkning utan nät; en paus räknas inte, så tiden står still. I Expo-appen syns tiden kvar när
  filmen är pausad och varningen hela tiden. I bilen visas bara tiden kvar (gul de sista minuterna), ingen extra rad
  att läsa. Android-appen läser serverns nya fält `left` (en äldre server ger dagens tid kvar). Inte provat på
  telefon, Google TV eller i bilen.
- **Korta avsnitt räknas inte längre som sedda för tidigt.** Förut blev en titel sedd när mindre än 2 minuter var
  kvar, så ett avsnitt på 5 minuter blev sett efter 3:01 och ett på 3 minuter efter 1:01 – det försvann ur *Fortsätt
  titta* och började om från början. Nu räknas en titel som sedd när eftertexterna har börjat (om de har hittats eller
  lagts in), annars när högst 8 % av längden är kvar: 14 s för 3 minuter, 24 s för 5 minuter, 1:46 för 22 minuter och
  9,6 min för en film på 2 timmar (samma som förut för titlar över 25 minuter). Med eftertexterna markerade räknas en
  lång film som sedd även när eftertexterna är längre än så. Samma regel i Android- och Expo-appen för nedladdade
  titlar och för filmer från IPTV.
- **Filmer som kodas om startar fortare utanför hemmet.** Med automatisk kvalitet utanför hemmet (via reläet eller
  hemadressen) började servern koda filmen först när spelaren hade valt kvalitetssteg och bett om den första biten –
  flera rundresor efter att du tryckt på Spela. Nu börjar den redan när uppspelningen begärs, på steget som spelaren
  troligast börjar med (det som passar din uppmätta uppkoppling). I testet med 120 ms fördröjning per rundresa kom
  första biten av filmen 0,35–0,4 s fortare (till exempel 0,4 s i stället för 0,75 s). Väljer spelaren ett annat
  steg stoppas det förberedda direkt, så att servern inte kodar två gånger. Inte provat på riktigt mobilnät eller i
  apparna på enhet.
- **Nästa avsnitt startar fortare i webbspelaren.** När eftertexterna börjar (knappen *Nästa avsnitt*), när kortet
  *Nästa avsnitt om …* visas och när pekaren hamnar på knappen för nästa avsnitt förbereder servern redan nästa
  avsnitt, så att första bilden kommer nästan direkt efter bytet. Förut började förberedelsen först vid bytet. Ett
  avsnitt som måste kodas om förbereds bara när det egna avsnittet snart är slut och servern har plats för en
  omkodning till – förberedelsen stoppar aldrig någon annans ström. Mätt i Chrome (median av tre, från klicket till
  första bilden): remux 175–285 ms → 94–144 ms, omkodning 624–1122 ms → 298–360 ms.
- **Skärmtiden gäller även nedladdade filmer utan nät i appen för iPhone och iPad.** Förut räknades ingen tid när
  appen spelade en nedladdning utan nät, så en barnprofil kunde titta utan gräns i flygplansläge. Nu sparar appen den
  senaste skärmtiden från servern för profilen, räknar själv tiden som spelas utan nät och stoppar filmen med samma
  besked som servern ger när dagens tid är slut eller klockslaget har passerat – även innan filmen startar. Samma
  regler som Android- och Expo-appen. När nätet kommer tillbaka skickas positionerna som förut, och serverns skärmtid
  gäller igen. Inte provat på riktig iPhone eller iPad.
- **Spolning i en omkodad film i appen för iPhone, iPad och Apple TV startar om mer sällan i onödan.** Appen frågar
  nu servern vad som redan är klart medan filmen spelar, som Expo-appen, i stället för att bara gissa ur det som är
  laddat. På iPhone och iPad väntar omstarten bara 0,3 s efter att du slutat dra i reglaget (förut 0,6 s, som för
  Apple TV:s fjärrkontroll). Svarar servern inte gissar appen som förut. Inte provat på riktig enhet.
- **Android- och Expo-appen startar filmer fortare.** Apparna frågade först efter titelns uppgifter och först sedan
  servern hur filmen ska spelas (Android-appen dessutom efter bio-läget däremellan) – två eller tre rundresor i följd,
  som märks via reläet eller mobilnätet. Nu går frågorna samtidigt, som i webben: mot en lokal server med 60 ms
  fördröjning per anrop kom svaret ungefär 130 ms tidigare i Android-appen och 50–90 ms tidigare i Expo-appen. På
  Google TV förbereder servern dessutom filmen när fokus har stått en stund på *Spela*, *Fortsätt*, *Börja om* eller
  ett avsnitt (inte när du bara rör dig förbi med fjärrkontrollen): första biten av en omkodad film var då klar cirka
  0,3 s efter OK i stället för 0,6–1,1 s. Kvalitet, ljudspår och undertext blir desamma som förut – servern använder
  den förberedda strömmen bara när allt stämmer. Android-appen läser inte längre `/api/me/cinema` (servern avgör
  bio-läget själv). Expo-appen provad i webbläget i Chrome; Android-appen är inte provad på riktig TV eller telefon.
- **Appen för iPhone och iPad lämnar in skärmtiden från tid utan nät.** Förut räknade appen tiden när en nedladdad
  film spelades utan nät, men när nätet kom tillbaka tog serverns räkning över och tiden försvann – barnet fick dagens
  tid en gång till efter flygresan. Nu sparar appen en post per uppspelning och skickar dem till servern när nätet
  kommer tillbaka eller appen öppnas igen (`POST /api/screentime/offline`). Tiden räknas på dagen den spelades och
  bara en gång, även om appen skickar samma post flera gånger. Inte byggt här och inte provat på riktig iPhone eller
  iPad.
- **Appen för iPhone, iPad och Apple TV startar filmer fortare.** Appen frågade först efter titelns uppgifter, sedan
  efter bio-läget och först därefter servern hur filmen ska spelas – tre rundresor i följd, som märks via reläet eller
  mobilnätet. Nu går frågorna samtidigt, som i webben och Android-appen, och bio-läget avgör servern själv. På Apple TV
  förbereder servern dessutom filmen när fokus har stått en stund på *Spela*, *Fortsätt*, *Börja om*, nästa avsnitt
  eller ett avsnitt (inte när du bara rör dig förbi med fjärrkontrollen), och på iPhone och iPad när titelsidan
  öppnas. Ljudspåret följer nu profilens språk även i den här appen (förut valdes filens förvalda spår, så ett barn
  kunde få engelskt tal fast profilen vill ha svenskt). Kvalitet, ljudspår och undertext blir desamma som förut –
  servern använder den förberedda strömmen bara när allt stämmer. Inte provat på riktig Apple TV, iPhone eller iPad.
- **Skärmtid som spelats utan nät kan räknas på servern.** Tittade ett barn på nedladdade filmer på en flygresa
  räknade appen tiden själv, men när nätet kom tillbaka tog serverns räkning över och tiden från resan försvann – barnet
  fick dagens tid en gång till. Nu tar servern emot tiden i efterhand (`POST /api/screentime/offline`) och räknar den på
  dagen den spelades, en gång även om appen skickar den flera gånger, och aldrig mer än vad som kan ha hunnit spelas.
  Det gäller bara profiler med skärmtid, och tiden kan bara öka. Android-, Expo- och iOS-appen använder det (se ovan).
- **Omkodningen stoppas när du stänger fliken eller TV-webbläsaren mitt i en film.** Förut sparades bara var du
  var, och servern fortsatte koda filmen i upp till en minut – det tog kraft från andra som tittade och gjorde att
  nästa film inte kunde förberedas. Nu stoppar webbspelaren sin egen ström när sidan stängs, laddas om eller byts mot
  en annan sida. Läggs sidan bara undan (du går tillbaka med Bakåt i webbläsaren) fortsätter filmen där den var. En
  film som spelas på Chromecast eller via AirPlay stoppas inte, och Windows-appens inbyggda spelare påverkas inte.
  Provat i Chrome; i webbläsare som inte kan låta stoppet gå förbi appens service worker (Safari, Firefox, äldre
  TV-webbläsare) kan stoppet tappas vid omladdning, och då städar servern efter en minut som förut.
- **En poddposition som skickas i efterhand skriver inte längre över en nyare.** Lyssnade du på ett poddavsnitt utan
  nät i Android-appen och fortsatte sedan på en annan enhet, kunde telefonen skicka sin äldre position när den fick nät
  igen och flytta tillbaka dig. Nu tar servern emot `at` (när positionen sparades) även för poddar, som för filmer och
  ljudböcker: den senaste positionen vinner. Appar som inte skickar `at` fungerar som förut.
- **Android-appen tar inte längre en ny bildtoken vid varje start.** Den sparas per server och profil och förnyas bara
  när den snart går ut eller när servern svarar att den inte gäller längre. Förut kunde många starter knuffa ut andra
  enheters bildtoken (servern sparar högst 50 per användare), så att deras bilder slutade visas. Inloggning och
  profilbyte använder profilens sparade bildtoken om den finns. Inte provat på riktig telefon, TV eller bil.
- **Nedladdningar i Android-appen gäller profilen även medan de pågår.** Förut såg en annan profil på samma enhet
  förloppsraden för en nedladdning som pågick och kunde inte ladda ner samma titel samtidigt.
- **Tidslinjen hoppar inte till 0:00 när du spolar i webbspelaren.** När spelaren startar om en omkodad film vid
  spolningen (eller när du byter kvalitet, ljudspår eller nattläge och strömmen laddas om) stod tidslinjen och tiden på
  0:00 med "Förbereder…" i ungefär en sekund. Nu står tidslinjen, tiden och spolningsbilden kvar där du spolade till
  tills filmen spelar igen, och "Förbereder…" syns bara om det tar mer än 1,5 s (då efter tiden). Samma position gäller
  under omstarten för Casta, fjärrstyrningen och det lilla fönstret. Provat i Chrome; inte i Safari, AirPlay eller på
  en riktig Chromecast.
- **Nedladdningar i appen för iPhone och iPad gäller en profil.** Förut hade appen en gemensam lista för alla profiler
  och servrar, och utloggning rörde den inte – en barnprofil kunde spela en vuxens nedladdade filmer utan nät, där
  åldersgränsen inte gäller. Nu har varje profil sin egen lista och mapp, som i Android- och Expo-appen, och efter
  profilbyte eller utloggning visas bara den nya profilens. Det som laddats ner före uppdateringen flyttas till
  profilen som var inloggad (går det inte att veta får huvudkontot det). *Logga ut* frågar först och tar då bort allt
  som laddats ner från servern. När servern svarar tas titlar bort som profilen inte får se längre, och allt om
  profilen inte får ladda ner. Positioner som inte kommer fram (utan nät) sparas och skickas när nätet är tillbaka,
  och servern behåller ett senare framsteg från en annan enhet. Inte byggt i Xcode eller provat på riktig iPad än.
- **Expo-appen vet vad servern redan har kodat när du spolar.** Förut gissade appen ur det som var laddat i telefonen,
  så en spolning dit servern redan hade kodat kunde starta om strömmen i onödan (och en spolning bakåt dit servern
  hade städat bort stycken kunde vänta på ett helt sexsekundersstycke). Nu frågar appen servern var fjärde sekund
  medan filmen spelar och följer samma regel som webbspelaren; svarar servern inte gissar den som förut. Det nya
  anropet (`/api/stream/:id/hls/ready`) startar aldrig någon omkodning och kräver samma behörighet som strömmen.
  `prev` och `replaced=1` för omstart vid spolning står nu också i `docs/api.md`. Inte provat på riktig telefon.
- **Spolning i en omkodad film går fortare även i appen för iPhone, iPad och Apple TV.** Spolar du långt fram eller bak
  i en film som servern kodar om startar appen nu om strömmen där du spolade till, med korta stycken i början, som
  webben, Expo- och Android-appen – i stället för att vänta tills servern kodat ett helt sexsekundersstycke. Den gamla
  omkodningen stoppas direkt. Ljudspår, undertext, hastighet och paus behålls. Spolning inom det som redan är laddat,
  eller dit servern troligen redan kodat, går som förut, och remux, direktuppspelning och nedladdade filmer påverkas
  inte. På Apple TV samlas fjärrkontrollens steg (klick åt höger eller vänster): fem klick i rad blir en omstart vid
  det sista målet. Apple TV:s spelare börjar nu också direkt vid rätt ställe i spellistan vid *Fortsätt titta* och
  efter en spolning, som iPhone redan gjorde. Byggd i GitHub Actions men inte provad på riktig iPhone eller Apple TV.
- **Rapportera felet i live-TV-spelaren i appen för iPhone, iPad och Apple TV.** Går en kanal eller inspelning inte att
  spela finns knappen under *Stäng*, med *Live-TV* förvalt, som i filmspelaren.
- **Bilder som slutat visas i appen för iPhone, iPad och Apple TV kommer tillbaka direkt.** Svarar servern att
  bildtoken inte gäller längre (den kan knuffas ut av andra appar) hämtar appen nu en ny även från titelsidans
  bakgrund, musikens omslag, ljudböckernas och poddarnas bilder, kanallogorna och *Kommer snart* – förut bara från
  affischkorten.
- **Jämförelsen med Plex, Jellyfin, Emby, Infuse, Plexamp och Audiobookshelf är skriven om efter läget i 1.5.0**
  (`docs/jamforelse.md`): fjärråtkomst via eget relä och apparna finns nu, och det som saknas mest är appar i
  butikerna, prov på riktiga enheter och nedladdning och musik i alla appar. Backloggen (`docs/backlog.md`) är
  genomgången och har nya punkter för snabbare byte till nästa avsnitt och snabbare start i apparna.

## 1.5.0 – 2026-11-27
- **Feedback och felrapporter i appen för iPhone, iPad och Apple TV.** Under *Inställningar* finns nu *Skicka
  feedback* och *Mina ärenden*, som i webben och de andra apparna: välj *Förslag eller synpunkt* eller *Något fungerar
  inte*, vad det gäller (förvalt efter skärmen du var på) och skriv vad som hände. Med teknisk information följer
  appens version, enhet, skärmstorlek och senaste uppspelningen med, och *Visa vad som skickas med* visar exakt vad.
  *Mina ärenden* visar status och teamets svar, och där kan du svara när teamet ber om mer information. Går en film
  inte att spela finns *Rapportera felet* i spelaren. På Apple TV skriver du med tvOS tangentbord. En administratör
  läser ärendet innan det går vidare. Inte provat på riktig iPhone eller Apple TV.
- **Appen för iPhone, iPad och Apple TV tar inte längre en ny bildtoken vid varje start.** Servern sparar högst 50
  bildtoken per användare, så en app som startades ofta kunde knuffa ut de andra apparnas – och deras bilder slutade
  visas. Nu sparas token säkert i nyckelringen per server och profil och förnyas bara när mindre än ett dygn är kvar,
  eller när servern säger att den inte gäller längre.
- **Spolning i en omkodad film går fortare även i Expo- och Android-appen.** Spolar du långt fram eller bak i en film
  som servern kodar om startar appen nu om strömmen där du spolade till, med korta stycken i början, som webbspelaren –
  i stället för att vänta tills servern kodat ett helt sexsekundersstycke. Den gamla omkodningen stoppas direkt.
  Ljudspår, undertext och paus behålls. Spolning inom det som redan är laddat, eller dit servern redan har kodat, går
  som förut, och remux och direktuppspelning påverkas inte. På Google TV samlas fjärrkontrollens snabbspolning: fem
  tryck i rad blir en omstart vid det sista målet. Expo-appen börjar nu också *Fortsätt titta* direkt på rätt ställe på
  Android, utan att först hämta början av filmen. Uppmätt mot servern som telefonens spelare gör (1080p, 4 kärnor):
  2,1–2,4 s → 0,7–0,8 s tills stycket med målet har kommit; avkodningen i telefonen kommer till. I Expo-appens webbläge
  spolar den som förut (Chromes egen spelare hämtar början först, och då blev det långsammare). Inte provat på riktig
  telefon, TV eller bil.
- **Expo-appen på engelska.** Appen följer telefonens språk – svenska om telefonen är på svenska, annars engelska, som
  Android-appen – och under *Konto → Språk* kan du välja *Telefonens språk*, *Svenska* eller *English*. Alla texter
  (380) är översatta; de som också finns i webben (156) har exakt samma engelska. Plural (*1 episode / 3 episodes*),
  datum och tal följer språket. Appen skickar `Accept-Language`, så serverns felmeddelanden och hyllnamn kommer på samma
  språk, och de smarta listornas namn översätts som i webben. Ett nytt test hittar svensk text utanför översättningen
  så att den inte smyger tillbaka. Provat i webbläget med webbläsaren på engelska, inte i Expo Go på en riktig telefon.
- **Spolning i en omkodad film visar bilden på ungefär en sekund.** Spolade du långt fram eller bak i en film som
  servern kodar om fick du vänta tills ett helt sexsekundersstycke var kodat – 3–4,5 s på en 1080p-film. Nu startar
  spelaren om strömmen där du spolade till, med korta stycken i början, precis som vid *Fortsätt titta*. Uppmätt i
  Chrome på en 1080p-film (4 kärnor): 2,7–4,6 s → 0,9–1,1 s till bild. Spolning inom det som redan är laddat, eller dit
  servern redan har kodat, går som förut. Den gamla omkodningen stoppas direkt, så den tar inte processorn från den nya.
  Med grafikkort är första stycket 2 s (inte provat med riktigt grafikkort). Gäller webbspelaren; Safari på iPhone och
  iPhone-/Apple TV-appen spolar som förut (Expo- och Android-appen: se ovan).
- **Uppspelningen startar en aning tidigare i webben.** Spelaren ber servern starta filmen samtidigt som den hämtar
  titelns uppgifter, i stället för efteråt (förut 40–150 ms efter klicket).
- **Feedback och felrapporter i Expo- och Android-appen.** Samma som knappen *Feedback* i webben: välj *Förslag eller
  synpunkt* eller *Något fungerar inte*, vad det gäller (förvalt efter skärmen du var på) och skriv vad som hände. Med
  krysset för teknisk information följer appens version, enhet, skärmstorlek och senaste uppspelningen med, och *Visa
  vad som skickas med* visar exakt vad – aldrig inloggning eller adresser. *Mina ärenden* visar status och teamets svar,
  och där kan du svara när teamet ber om mer information. En administratör läser ärendet innan det går vidare, precis
  som i webben. I Expo-appen ligger det under *Konto*, i Android-appen under *Inställningar* (även med fjärrkontrollen på
  Google TV). I bilen visas bara *Mina ärenden*, att läsa. Går en film inte att spela finns *Rapportera felet* i
  spelaren (inte i bilen). Servern sparar appens namn, version och plattform som en egen rad i den tekniska
  informationen (*Skickat från appen*). Inte provat på riktig telefon, TV eller bil.
- **Omkodade filmer kommer igång fortare, från början och vid Fortsätt titta.** När servern kodar om med processorn är
  det första segmentet där uppspelningen börjar nu 1 s i stället för 2 s, så spelaren får första bilden när hälften så
  mycket är kodat. Uppmätt i Chrome på en 1080p-film (4 kärnor, ingen annan last): H.264 i 10 bitar 1,9–2,0 s → 0,8–0,9 s
  till första bild från början och 1,4–1,6 s → 0,9 s mitt i, HEVC 1,0–1,1 s → 0,7–0,9 s från början och 1,1 s → 1,0 s
  mitt i. Servern levererar första segmentet 0,2–0,6 s fortare (0,67–1,3 s → 0,45–0,7 s i olika omgångar). Bilden och bithastigheten
  efter de första 4 sekunderna är exakt desamma som förut. Med grafikkort (NVENC/QSV/VA-API) är första segmentet
  fortfarande 2 s (inte provat med riktigt grafikkort). Segmentet skickas också direkt när det blivit klart, inte upp
  till 50 ms senare.
- **En stoppad omkodning kunde starta igen av sig själv.** Stängdes spelaren medan den väntade på ett segment startade
  servern om ffmpeg för den väntande begäran, och omkodningen fortsatte i upp till en minut – och tog processorn från
  nästa film som startades. Nu avbryts den väntande begäran i stället.
- **Undertexterna följer med i filmer som laddats ner för offline.** Filen som apparna laddar ner har nu filmens
  textundertexter inbyggda (även undertextfiler bredvid filmen, som `.sv.srt`, och nedladdade undertexter), med språk
  och namn. Telefonens egen spelare kan då visa dem i helskärm, i bild-i-bild och på AirPlay/Chromecast – förut syntes
  de bara när appen ritade dem själv. Undertexten som är förvald följer kontots val under *Uppspelning*, och med
  familjefiltret på är svordomarna bytta mot `***` precis som vid vanlig uppspelning (en maskerad och en omaskad fil
  blandas aldrig ihop). Bildundertexter (PGS/VobSub) kan inte göras om till text och följer inte med. Redan nedladdade
  filmer i telefonen ändras inte; servern bygger filen på nytt nästa gång den laddas ner (bilden kodas inte om när den
  förra filen finns kvar). Inte provat på en riktig iPhone eller Android-telefon.
- **Android-appen visade en vuxens nedladdade filmer för barnprofilen, och de låg kvar efter utloggning.** Nedladdningarna
  hade en gemensam lista för alla profiler. Nu gäller de en server och profil, som i Expo-appen: *Logga ut* frågar och
  tar sedan bort det som laddats ner från servern, allt tas bort när kontot inte får ladda ner längre, och en titel som
  profilen inte får se längre eller som inte finns kvar tas bort när servern svarar igen (*Nedladdat för offline* säger
  vad). Det som laddats ner med en äldre version flyttas till profilen som var inloggad, eller till huvudkontot när det
  inte går att veta – inga filer tas bort vid uppdateringen.
- **Android-appen glömde var du var i en ljudbok eller ett poddavsnitt när positionen inte kom fram** (tunnel, dålig
  täckning i bilen). Nu läggs den i samma kö som filmerna och skickas med tidpunkten när nätet är tillbaka (poddarnas
  framsteg tar inte emot tidpunkten på servern än). Spelaren startar inte heller ett nytt framstegsanrop medan förra
  väntar på svar. Inte provat på riktig telefon, TV eller bil.
- **Android-appen glömde var du var när en nedladdad film spelades utan nät, och skärmtiden gällde inte där.**
  Positionen skickades bara till servern; svarade den inte försvann den, och utan svar på titelns uppgifter skickades
  ingenting alls. *Spela* under Nedladdat för offline började dessutom alltid från början. Nu sparas positionen i appen
  (per server och profil) och skickas med tidpunkten när nätet är tillbaka, när appen öppnas och efter nästa lyckade
  anrop – en senare position från en annan enhet vinner, och inget räknas två gånger om svaret tappades. Nedladdade
  titlar börjar där du slutade. Utan nät följer skärmtiden senaste kända regler (tid kvar i dag och klockslagen) och
  räknar tiden i appen; spelaren stoppar med samma besked som servern. Vad som inte går att upprätthålla utan nät står
  i `apps/automotive/README.md`. Logiken i `OfflineCore.kt` med JVM-tester (sommartid, ny dag, fönster över midnatt),
  som nu körs i Android-bygget. Inte provat på riktig telefon, TV eller bil.
- **Hemma via den publika adressen i iPhone-, iPad- och Apple TV-appen.** Är appen sparad med reläets adress eller en
  domän och står hemma, går den direkt till serverns adress på hemnätet – anrop, filmer, musik och bilder – med hemmets
  kvalitet och utan omväg via reläet. Adressen används bara när den svarat rätt på serverns prov (som bara besvaras på
  hemnätet), provas när servern öppnas, när appen kommer tillbaka och när nätet byts, och slutar gälla så fort nätet
  ändras. Utanför hemmet används den sparade adressen igen och filmen fortsätter där den var. *Inställningar* visar
  *Hemma: direkt via …*. Nedladdningar går alltid via den sparade adressen. Inte provat på en riktig iPhone eller Apple TV.

## 1.4.4 – 2026-11-26
- **Prova hårdvaruomkodningen under Administration.** *Administration → Hårdvaruomkodning → Prova omkodningen* kodar
  en genererad testbild i några sekunder per format – H.264, HEVC och 10-bitars HEVC, i 1080p och 4K – med det
  grafikkort som `HWACCEL` pekar på och med processorn som jämförelse. Varje rad säger *Grafikkortet används*,
  *Processorn används* eller *Fungerar inte*, med bildrutor per sekund och gånger realtid. När det inte går står det
  vad man ska göra (t.ex. *Grafikkortet syns inte i containern – lägg till --runtime=nvidia och
  NVIDIA_VISIBLE_DEVICES=all*, */dev/dri saknas*, fel grupp på /dev/dri, för gammal drivrutin, format som hårdvaran
  inte klarar), och ffmpegs felrad finns i en utfällbar ruta. Provet körs med lägsta prioritet och vägrar starta när
  två eller fler strömmar omkodas. Senaste resultatet visas med datum och följer med i diagnostikpaketet.
- **Nedladdning i Expo-appen** (backloggens punkt 4). Ladda ner filmer, avsnitt, en hel säsong och ljudböcker till
  telefonen och titta eller lyssna utan nät. Välj kvalitet (480p räcker på telefonen) och se förlopp, pausa, fortsätt
  och avbryt. Hemma hämtas filen direkt från servern. *Nedladdat* under Konto fungerar helt utan nät och öppnas direkt
  när servern inte svarar. Undertexter följer med. Var du är sparas i telefonen utan nät och skickas när nätet är
  tillbaka. Servern bestämmer vad en profil får ladda ner; skärmtiden följs utan nät så gott det går (se
  `apps/expo/README.md`). Nedladdningarna gäller en profil och tas bort när du loggar ut. Inte provat på en riktig
  telefon.

## 1.4.3 – 2026-11-26
- **Spelarraden i Windows-appens inbyggda spelare visades så fort musen rördes – var som helst på skärmen.** Appen
  läste muspekarens läge fem gånger i sekunden och räknade varje ändring, även utanför fönstret och när ett annat
  program var aktivt. Nu räknas bara rörelser inom spelaren, över appens fönster och längre än några bildpunkter
  (`Logik/Spelarrad.cs` `MouseWakes`, testad).
- **Ny spelarrad i Windows-appen, mer lik Plex.** Inga massiva balkar utan mjuka tonade gradienter över bilden
  (genomskinliga fönster ovanpå mpv). Överst tillbakapil, titel med säsong och avsnitt och inställningar; nederst en
  tidslinje över hela bredden som blir tjockare med musen över, med tydlig punkt, tid och kapitel vid pekaren och
  förhandsbilder från servern, förfluten tid och tid kvar eller *slutar 22:41* (klick växlar), stora knappar i mitten
  (−10 s, spela/paus, +30 s, nästa avsnitt) och ljud och undertexter i en gemensam panel, volym som fälls ut och
  helskärm till höger. Paus visar en stor ikon som tonar bort och raderna ligger kvar. *Hoppa över intro* och *Hoppa
  över sammanfattning* nere till höger, och när eftertexterna börjar ett kort med nästa avsnitt, *Spela nu* och
  *Avbryt*, som räknar ner när kontot har *spela nästa avsnitt automatiskt* på. Muspekaren göms även i fönster.
  Allt skalas med skärmens DPI och på en stor tv. Nya tangenter: Enter (hoppa över / spela nu), C (ljud och
  undertexter), menytangenten eller Skift+F10 (menyn).
- **Sök efter uppdatering i Windows-appen** (ärende #5). *Sök efter uppdatering …* i appens meny och i *Om BraXhn TV*
  visar din version och den senaste, eller *Du har den senaste versionen*; går GitHub inte att nå finns *Försök igen*.
  *Hämta och installera* laddar ner installationsfilen med förlopp och *Avbryt*, kontrollerar storleken mot GitHubs
  uppgift, att det är ett Windows-program och kontrollsumman (flödet lägger nu `BraXhnTV-Setup-<version>.exe.sha256`
  i utgåvan), installerar utan frågor och startar om appen (installationsfilen startar appen igen med `/STARTAPP`).
  Spelas en film frågar appen först och sparar positionen. Den dagliga kollen använder samma kod. Bara stabila
  utgåvor med taggen `v1.2.3` erbjuds, och filen väljs efter utgåvans version – förut togs den första
  `BraXhnTV-Setup-*.exe` i listan, även en gammal som låg kvar.

## 1.4.2 – 2026-11-26
- **Den inbyggda spelaren följer med Windows-appen.** mpv (libmpv 0.42.0) byggs nu av oss själva som LGPL i GitHub Actions och
  läggs i installationsfilen – inget att hämta eller lägga dit för hand. Källkoden och licenserna finns i förhandsutgåvan
  `libmpv-0.42.0-20261126`.
- **Spolning långt fram i en omkodad film kunde fastna utan bild.** hls.js avbryter segmentet den väntar på när man
  spolar förbi det, och servern startar om omkodningen vid målet. Blev det gamla segmentet klart i samma ögonblick
  skickades det ändå, och servern räknade försprånget från det gamla stället och pausade den nya omkodningen – ingen
  väckte den, och filmen stod still tills spelaren gav upp efter en minut. Ovanligt på en långsam maskin, vanligare ju
  snabbare omkodningen går (uppspelningsvakten stoppade 1.4.2 i GitHub Actions på det). Nu skickas inget till en
  avbruten begäran, och omkodningen går alltid medan någon väntar på ett segment.

- **Kontrollrad i Windows-appens inbyggda spelare.** I mpv syntes inga reglage och musen gjorde ingenting – bara
  tangentbordet fungerade (ärende #4). Nu har spelaren en egen rad i webbspelarens stil: tidslinje som går att klicka
  och dra i med tiden vid muspekaren, −10 s, spela/paus, +10 s, nästa avsnitt, stopp, sovtimer, ljudspår, undertexter
  (storlek och tid), hastighet, volym och helskärm. Raderna tonas bort efter 3 sekunder (och muspekaren i helskärm).
  Klick på bilden pausar, dubbelklick ger helskärm, hjulet ändrar volymen och högerklick ger en meny – bland annat
  *Spela den här filmen i webbspelaren*. Tangenter: mellanslag/K, ←/→, J/L, ↑/↓, F/F11, Esc, Q, M, N, S, A, I och
  medietangenterna.
- **Windows-appens inbyggda spelare utanför hemmet** (ärende #4). Via den publika adressen – även hemifrån – kodade
  servern om filmer vars bithastighet låg över kvalitetstakets (1080p ≈ 10 Mbit/s) eller som inte rymdes i 75 % av den
  uppmätta uppkopplingen, och då spelade webbspelaren i stället för mpv. mpv buffrar själv (`buf=1`): nu räcker det att
  uppkopplingen rymmer filen med 10 % marginal, och utan mätning antas den räcka. Upplösningstaket gäller som förut,
  och webbspelaren och de andra apparna påverkas inte.
- **Windows-appen säger varför webbspelaren används** – en gång nere i fönstret och i *Om den inbyggda spelaren*:
  omkodning (med serverns skäl och uppmätt hastighet), familjefilter, trailers, avstängd eller mpv som inte kunde laddas.
- **Windows-appens meny vid högerklick.** Webbläsarens meny (Bakåt, Spara som, Skriv ut, Granska …) visas inte längre;
  högerklick i fönstret ger appens meny med *Ladda om*, serverval, den inbyggda spelarens val och *Om*. Textfält
  behåller klipp ut/kopiera/klistra in, och webbappens egna högerklick fungerar som förut. Utvecklarverktygen är av
  (för felsökning: `"DevTools": true` i `installningar.json` eller `BRAXHN_DEVTOOLS=1`).
- **Windows-appen hämtar den inbyggda spelaren själv** (ärende #4). I stället för att ladda ner och packa upp
  `libmpv-2.dll` för hand: första gången en film hade kunnat spelas i mpv frågar appen *Hämta den inbyggda spelaren
  (mpv, ca 30 MB)?*, och *Hämta/Uppdatera den inbyggda spelaren* finns i fönstermenyn – aldrig utan klick. Appen tar
  BraXhn TV:s egen LGPL-byggnad (adress och SHA-256 i `apps/windows/libmpv.json`) och annars mpv-projektets
  Windows-bygge från SourceForge (varianten x86_64, inte -v3 som kräver AVX2), kontrollerar och packar upp den och
  använder den direkt utan omstart. Följer mpv med installationen erbjuds ingen hämtning. Förut sparade appen ett
  misslyckat försök att ladda mpv till nästa start, så en fil som lades dit medan appen var öppen användes inte.
- **Windows-appen säger till när servern är för gammal för den inbyggda spelaren.** Det är webbappen från servern som
  lämnar över filmer till mpv, och det gör den först från 1.4.1 – med en äldre server spelade webbspelaren allt utan
  förklaring. Appen läser serverns version och säger det en gång nere i fönstret och i *Om den inbyggda spelaren*,
  som nu också visar varje plats som provades, om filen gick att ladda (fel arkitektur, Windows felmeddelande),
  mpv:s version, om filen kräver AVX2 (varianten x86_64-v3 – provas i en egen process när processorn saknar AVX2, så
  att appen inte kraschar) och när mpv används utanför hemmet. Har servern bytt version laddar appen om sidan en gång. *Kopiera felsökningsinformation*
  tar med slutet av den nya loggen `%LOCALAPPDATA%\BraXhnTV\logg.txt` (högst 256 kB).

- **Android-appen går direkt till servern hemma** (telefon, Google TV och bil), som Expo-appen sedan 1.4.1. Är appen
  sparad med den publika adressen (reläet eller en domän) provar den serverns hemadress i bakgrunden när servern öppnas,
  när appen kommer tillbaka och när nätet byts. Svarar den rätt går anrop, strömmar och bilder direkt dit, med hemmets
  kvalitet, och *Inställningar* visar *Hemma: direkt via …*. Utanför hemmet, eller när hemadressen slutar svara, används
  den sparade adressen igen och anropet görs om. Inloggningen skickas aldrig till en hemadress som inte bevisat att den är
  just den här servern, http provas bara mot adresser i hemnätet, och byts nätet slutar appen använda hemadressen direkt.
  Nedladdningar, *Fortsätt titta* på Google TV och bilens mediaspelare använder alltid den sparade adressen.
- **Windows-appen: mpv kan följa med i installationsfilen.** Vi bygger libmpv själva som LGPL i ett eget flöde
  (*Actions → libmpv → Run workflow*): mpv med `-Dgpl=false`, FFmpeg utan `--enable-gpl` och `--enable-nonfree` och
  bara LGPL-förenliga bibliotek (libplacebo, libass, FreeType, HarfBuzz, FriBidi, dav1d, Little CMS, Lua, shaderc och
  SPIRV-Cross för Direct3D 11), med hårdvaruavkodning (D3D11VA/DXVA2). Flödet faller om något GPL kommit med, och
  lägger `libmpv-2.dll`, licenstexterna, en lista med exakta källversioner och hela källkoden i en egen förhandsutgåva
  (`libmpv-<version>-<datum>`) som inte blir *Latest* och inte syns i uppdateringskollen. Windows-flödet hämtar filen
  därifrån (tagg och SHA-256 i `apps/windows/libmpv.json`, i stället för repo-variablerna `LIBMPV_URL`/`LIBMPV_SHA256`)
  och installationsfilen har en licenssida. Windows-flödet hoppar nu över libmpv-utgåvorna. Se `apps/windows/README.md`.

## 1.4.1 – 2026-11-26
- **Hemma men via den publika adressen: direkt till servern.** Den som sparat den publika adressen (reläet eller en
  domän) gick hemma ändå ut på internet och tillbaka och räknades som utanför hemmet – lägre startkvalitet, takt på
  ljudböcker och långsamma boksidor via reläet (ärende #2). Nu talar servern om sin adress på hemnätet för inloggade.
  **Expo-appen** provar den (högst 0,8 s) och går direkt dit när den svarar rätt – strömmar, bilder och anrop, med
  hemmets kvalitet – och tillbaka till den sparade adressen utanför hemmet. **Webben** kan inte prova en hemadress från
  en https-sida, så *Mitt konto → Snabbare hemma* har knappen *Öppna hemadressen*, som byter till hemadressen och
  loggar in med en engångskod. Servern lär sig adressen när en administratör öppnar den på IP-adressen hemma, eller
  så anges den under *Administration → Hemadressen* (`LOCAL_URL`). Ingen räknas som hemma av det här: apparna använder
  hemadressen bara efter ett prov som servern bara besvarar på hemnätet, så en annan maskin med samma adress på ett
  annat nät får aldrig inloggningen. iOS/tvOS- och Android-appen gör det inte än.
- **Windows-app.** BraXhn TV i ett eget fönster på Windows 10 och 11, med Edge-motorn WebView2: samma utseende och
  funktioner som webbappen, hårdvaruavkodning och HEVC direkt när datorn klarar det. Flera servrar (en öppnas direkt,
  flera ger ett val vid start, *Byt server* i fönstermenyn), inloggningen sparas per server, fönstret minns sin
  storlek, F11 och dubbelklick på videon ger helskärm, mörk titelrad, medietangenter och Windows medieruta, datorn
  somnar inte medan video spelas, nedladdningar frågar var filen ska sparas och appen frågar om nya versioner (högst
  en gång per dygn, inget installeras utan klick). Installationsfilen byggs av GitHub Actions (*Actions →
  Windows-app → Run workflow*) och läggs i varje utgåva. Den är inte kodsignerad: Windows varnar första gången
  (*Mer info* → *Kör ändå*). Inte provad på en riktig Windows-dator än. Se `apps/windows/README.md`.
- **Windows-appen kan spela i mpv.** Som Jellyfin Media Player: filmer och avsnitt som servern kan skicka orörda
  spelas i mpv i appens fönster (4K HDR, Dolby Vision, DTS och TrueHD, bildundertexter) med mpv:s reglage, *Tillbaka*
  och *Nästa avsnitt*. Webbappen sköter fortfarande *Fortsätt titta*, historik, skärmtid och nästa avsnitt. Familjefilter,
  för låg bandbredd utanför hemmet, vald lägre kvalitet, trailers och *Titta tillsammans* spelas i webbspelaren, och
  går något fel i mpv tar webbspelaren över där filmen var. Val i fönstermenyn: *Använd den inbyggda spelaren* (på),
  ljud orört till förstärkaren och byte av skärmens uppdateringsfrekvens. mpv följer inte med i installationsfilen än
  (licensen, se `apps/windows/README.md`) – lägg `libmpv-2.dll` i `%LOCALAPPDATA%\BraXhnTV\mpv`.
- **Sidorna laddar fort via reläet även när något spelas.** Reläets tunnel är en enda anslutning, och allt
  hemservern skickat låg i en och samma kö: med en film, en ljudbok eller hastighetsprovet i gång låg upp till 4 MB
  före varje sida, omslag och knapp – 2–6 sekunder på 10 Mbit/s uppladdning. Nu håller hemservern själv kön i
  tunneln kort (ungefär 0,2 s): små svar skickas direkt och stora strömmar skickas i den takt uppkopplingen hinner.
  Mätt via reläet med 10 Mbit/s uppladdning: en sida som öppnas medan en film spelar tar 0,3 s i stället för 3,0 s,
  och sidor de första sekunderna efter start (då webben mäter hastigheten) högst 0,3 s i stället för 3,5–4,0 s.
  Filmens takt och hastighetsmätningen är desamma (10, 50 och 100 Mbit/s). **Reläet behöver inte byggas om** – det räcker att uppdatera
  BraXhn TV hemma (kön använder vanliga HTTP/2-PING som alla relän svarar på).
- **Uppspelningsvakt före varje stabil utgåva.** `npm run vakt` spelar sex testfiler (stängd och öppen GOP, HEVC, en
  fil som måste kodas om, två ljudspråk och undertexter) i riktig Google Chrome och provar start, *Fortsätt titta*,
  paus, spolning inom och utanför bufferten, byte av kvalitet, ljudspår och undertext. Fastnar något, står bilden
  still eller kommer avkodningsfel stoppas utgåvan till `:latest`; långsamma starter och tappade bildrutor visas som
  varningar med siffror. Tiderna sparas som JSON och kan jämföras mellan utgåvor (`--jamfor=`).
- **Spolning några sekunder framåt eller bakåt hackar inte längre i Chrome.** I filer med öppen GOP (vanligt i riktiga
  filer) gav en spolning till en del som redan var hämtad ett avkodningsfel: bilden hackade en kort stund, och i
  vissa filer bytte spelaren till omkodning efter felet. Nu förbereder spelaren spolningen innan den sker – den delen
  hämtas om (någon tiondels sekund), och filer som ändå måste kodas om byter direkt, utan fel först.

## 1.4.0 – 2026-11-25
- **Serier som matchats fel rättar sig själva.** En serie som en gång fått fel träff hos TMDB (till exempel *The Big
  Bang Theory* som ett koreanskt BIGBANG-program, eller *Top Gear* som serien från 1978 eller den amerikanska) behöll
  den för alltid: vid nästa matchning användes den felaktiga seriens namn och år som ledtrådar, så den hittade sig
  själv igen. Nu används bara mappens och filernas namn och år, och efter uppdateringen prövas alla automatiskt
  matchade serier en gång till. Träffen byts bara mot en klart bättre; är det oklart (*Top Gear* med bara säsong 1–2
  finns både i Storbritannien och USA) visas serien under *Administration → Osäkra matchningar* med förslag. Serier
  som valts med *Fel titel?* eller godkänts rörs aldrig – inte heller om valet gjordes medan en skanning pågick, vilket
  tidigare kunde skriva över det.
- **"Fel titel?" söker på mappens namn.** Sökrutan fylls nu i med mappens eller filens titel och år (utan "(UK)"
  och liknande) i stället för titelns nuvarande, kanske felaktiga, namn – så rätt serie syns direkt i listan.
- **Ihopskrivna seriernamn hittas.** En mapp som heter *bigbang theory* matchas nu till *The Big Bang Theory*
  (tidigare ingen träff).
- **Sidorna laddar fort även när en ljudbok startar utanför hemmet.** När man började lyssna på en bok, eller bytte
  till en annan, hämtade webbläsaren flera megabyte ljud i full fart, och utanför hemmet (särskilt via reläet) fick
  sidor, omslag och knappar vänta bakom ljudet i 2–6 sekunder. Nu skickas ljudböcker och nedladdade poddavsnitt
  till webbläsaren utanför hemmet i några gånger den takt de spelas i, efter en snabb start. Mätt via reläet med
  10 Mbit/s uppladdning: en boksida som öppnas direkt efter bytet tar 0,1–1,7 s i stället för 1,8–3,4 s, och
  den nya boken börjar spela fortare (2,1 s i stället för 3,6 s, en lång M4B 8 s i stället för 15 s). Hemma,
  nedladdning för offline och apparna påverkas inte.
- **Ljudböcker matchas igen.** Google Books svarar numera "för många anrop" på alla sökningar utan egen nyckel, och
  då stannade hela matchningen vid första boken: inga böcker fick beskrivning, omslag eller serie, och *Administration*
  visade bara *Senaste fel: … för många anrop*. Nu hoppas en källa som inte svarar över, och Audible och Open Library
  frågas för varje bok som förut. En bok som inte hittades någon annanstans markeras inte som "ingen träff" utan
  försöks igen senare. Omslag från Open Library sparas också nu (de ligger hos Internet Archive, och den
  vidarebefordran stoppades tidigare).
- **Sovtimer i videospelaren.** Månen i spelarens kontrollrad ger samma val som i musikspelaren: 15, 30, 45 eller 60
  minuter, eller *När avsnittet tar slut* (*När filmen tar slut*). De sista tio sekunderna tonas ljudet ner och bilden
  mörknar, sedan pausas filmen och positionen sparas, så att *Fortsätt titta* börjar där. Knappen visar minuterna kvar
  och den sista minuten syns en nedräkning även när kontrollerna är dolda. Timern följer med till nästa avsnitt, och
  *När avsnittet tar slut* stoppar i stället för att nästa avsnitt startar. Fungerar med fjärrkontroll.
- **Skärmtiden syns i spelaren.** Profiler med skärmtid ser tiden kvar i spelarens överkant (*12 min kvar idag*), och
  de sista fem minuterna en varning mitt i bilden (*Skärmtiden tar slut om 4 min*) som syns även när kontrollerna är
  dolda. Profiler utan skärmtid ser ingenting nytt.
- **Paus räknas inte längre som skärmtid.** Två fel, båda uppmätta i Chrome:
  - Vid direktuppspelning räknade servern tiden fram till sitt eget livstecken (var 20:e sekund) så fort strömmen
    skickat något sedan förra, så en paus kunde kosta upp till 20 sekunder (6 s uppspelning och 60 s paus gav 20 s).
    Nu räknas tiden fram till när data senast skickades.
  - En paus kortare än 45 sekunder räknades helt när filmen startade igen (20 s uppspelning, 30 s paus och 20 s till
    gav 63 s). Webbspelaren rapporterar nu också när filmen startar igen, och servern börjar räkna om från där när
    positionen stått still och ingen data skickats under pausen.
- **Pilarna fungerar i dialoger som öppnas från spelaren** (sovtimern, *Ögonblick*, *Det här har hänt*). Förut gjorde
  pilarna ingenting där, så fjärrkontrollen kunde inte välja något.
- **Musik i M4A börjar direkt, också på mobilnät.** Många M4A-filer (från ffmpeg och en del rippare) har sitt index
  (`moov`) sist, efter ljudet, och ofta ett omslag på några hundra kB i taggarna. Spelaren kunde inte börja förrän allt
  det hämtats – i Chrome på 1 Mbit/s hela filen, 18 s för en låt på en minut. Servern skickar nu indexet först och
  utan omslaget (som har en egen adress), med samma ljud bit för bit och utan att ändra filen: ljud efter
  0,3 s på 20 Mbit/s och under 1 s på 1 Mbit/s. Inget sparas på disken; servern håller högst 48 MB index i minnet.
  Subsonic `download` och `format=raw` skickar originalfilen som förut.
- **FLAC i hög upplösning hackar inte längre utanför hemmet.** Webben begär en lägre bithastighet när uppkopplingen
  inte räcker: utifrån uppmätt hastighet (samma prov som videon), och sänker ett steg till om musiken skulle stanna –
  låten fortsätter då på samma ställe. Servern kodar om till Opus (eller AAC/MP3 i webbläsare utan Opus), och
  glapplösa album går ihop som förut. Ny inställning under *Mitt konto → Lyssning*: *Musikkvalitet
  utanför hemmet* (Auto, Original, 320, 192 eller 128 kbit/s). Hemma spelas alltid originalet. FLAC 96 kHz på
  1 Mbit/s: förut 31 s tystnad under de första 40 s, nu ingen.
- **Familjefiltret tystar lite tidigare** (0,08 s före ordet i stället för 0,03 s), så att en långsam TV eller telefon inte
  hinner släppa igenom början av ett ord innan ljudet stängs av.
- **Servern svarar på engelska till den som valt engelska.** Felmeddelandena (inloggning, tvåstegsverifiering,
  skärmtid, åldersgräns, uppspelning, nedladdning), skärmtidens besked, startsidans hyllnamn, *Den här dagen*, avsnitt
  utan namn (*Episode 2* i stället för *Avsnitt 2*), undertextspårens och versionernas namn, krockarna i Live-TV och
  notiserna följer profilens språk. Utan inloggning, och för profiler utan eget val, gäller appens eller webbläsarens
  språk (`Accept-Language`); annars svenska som förut. Notislarmen följer huvudadministratörens språk, notiser om nya
  avsnitt och påminnelser mottagarens. Sidan *Servern svarar inte* visas på engelska när webben är på engelska.
  Texterna kommer från webbens engelska katalog, så webben och servern säger samma sak. Felkoder och fält som apparna
  läser är oförändrade, och inget i databasen skrivs om. Serverns logg och en del tekniska fel i administrationen är
  kvar på svenska.
- **Feedback: notis, öppna igen och gallring.**
  - Administratören får en notis när ett ärende eller ett svar på teamets fråga väntar på granskning (*Feedback att
    granska* under *Notiser*, på från början). Notisen säger bara hur mycket som väntar och länkar till
    *Administration → Support* – aldrig ärendets text eller vem som skrev. Högst en notis i timmen; det som kommer
    under tiden samlas i nästa.
  - Ett åtgärdat eller avslaget ärende kan öppnas igen under *Administration → Support*, till exempel när felet kom
    tillbaka. Administratören väljer om det går direkt till teamet igen eller tillbaka till granskning (då ser
    teamet inget förrän det godkänts). Den som skickade ärendet ser den nya statusen under *Mina ärenden*.
  - Åtgärdade och avslagna ärenden tas bort 180 dagar efter den senaste ändringen (*Administration → Integritet*
    eller `SUPPORT_DAYS`, 30–3650). Öppna ärenden och sådana som väntar på granskning rörs aldrig.
- **API-nycklar kan ändras.** Under *Administration → API-nycklar* kan administratören byta namn, behörigheter och
  *Bara från hemnätet* på en befintlig nyckel (*Ändra*, `PUT /api/apikeys/:id`) i stället för att skapa en ny. Själva
  nyckeln är densamma och visas aldrig igen, så det som använder den fortsätter fungera.
- **Expo-appen: musik, ljudböcker och poddar.** Ny flik *Musik* med musikbiblioteken (översikt, album, artister,
  spellistor och smarta listor, sökning), ljudböckerna och poddarna. Album- och artistsidan har *Spela*, *Blanda* och
  *Låtradio*, och varje låt kan spelas härnäst eller läggas sist i kön. Minispelaren ligger ovanför flikraden och öppnar
  helskärmsspelaren med tidslinje, kö, upprepa och blanda – för böcker och poddar i stället 15 s bakåt, 30 s framåt,
  hastighet och kapitel. Kön sparas på servern för profilen och delas med webbappen: efter omstart visas den pausad där
  man var. Ljudböcker och poddavsnitt fortsätter där man slutade, och skärmtiden gäller. Nästa låt laddas i förväg.
  Ljudet spelas med `expo-audio` och visas på låsskärmen; bakgrundsljud och låsskärmen är inte provade på en riktig
  telefon, och nästa/föregående låt på låsskärmen saknas än.
- **Expo-appen: profilbyte.** Har kontot flera profiler visar appen *Vem tittar?* efter inloggningen, med en ruta per
  profil som i webbappen. Profiler med PIN frågar efter den, och från en barnprofil till en profil med högre
  åldersgräns krävs huvudkontots lösenord. Under *Konto* finns *Byt profil*. Barnprofiler ser bara det de får se,
  eftersom appen använder profilens egen inloggning; nästa start öppnar samma profil.
- **Expo-appen tar inte längre en ny bildtoken vid varje start.** Den sparas per server och profil i telefonens säkra
  lagring och förnyas först när det är mindre än ett dygn kvar, eller när servern svarar att den inte gäller. Förut
  skapade varje start en ny, vilket kunde knuffa ut de andra apparnas token ur serverns tak på 50.
- **Android-appen på engelska.** Appen för telefon, Google TV och bilen följer nu enhetens språk: svenska på en svensk
  enhet, engelska på alla andra. Alla texter ligger i `strings.xml` (engelska som standard, svenska i `values-sv`) med
  samma ordval som webben – även notisen för nedladdning, bilens mediaspelare och Android Auto, sovtimern,
  felmeddelandena och beskrivningarna för skärmläsare. Antal skrivs rätt (*1 avsnitt / 2 avsnitt*, *1 episode / 2
  episodes*), och datum och decimaler följer språket. Startsidans hyllor heter som i appen även när servern skickar
  svenska namn. Serverns egna felmeddelanden är fortfarande på svenska. `test/android-i18n.test.js` hindrar att svensk
  text smyger tillbaka i Kotlin-koden.
- **Säkerhet: femte granskningen av servern** (det som blev kvar efter den fjärde; varje punkt har ett test i
  `test/security-review5.test.js`, reläets i `test/relay.test.js`):
  - **Skärmtiden gick att kringgå genom att hämta hela originalfilen snabbt** och titta ur en egen kopia. För profiler
    med skärmtid skickas originalfilen nu i högst fyra gånger filens bithastighet, efter en snabb start på två minuters
    video. En spelare märker inget, men en kopia kostar minst en fjärdedel av filmens längd i skärmtid. Många
    parallella anrop delar på samma takt. Profiler utan skärmtid och nedladdning för offline påverkas inte.
  - **Bibliotekslistan visade serverns mappar för alla**, även barnprofiler. Nu ser bara administratörer dem. Ingen app
    läser fälten.
  - **Bildtoken för apparna hade inget tak** – varje anrop sparade en ny rad. Nu sparas högst 50 per användare och de
    äldsta tas bort. Apparna förnyar en gång per dygn och märker inget.
  - **Reläets spärr mot fel admintoken bromsade inte gissning:** rätt token släpptes igenom även när spärren slagit
    till. Nu kontrolleras spärren först.
  - **Datum i UTC i stället för svensk tid:** strax efter midnatt fick inspelningens metadata och exporterade filer
    (Min historik, statistiken, ordlistan, Mina uppgifter) gårdagens datum. Nu gäller serverns lokala tid (`TZ`).
  - Kontospärrens nyckel (kontonamnet) är kortad till 64 tecken och antalet nycklar har ett tak.
  - **Medietoken hade inget tak:** varje uppspelningsanrop i apparna och Chromecast sparade en ny rad som gällde ett
    dygn. Nu sparas högst 300 per användare och de äldsta tas bort. Flera flikar, appar och Chromecast samtidigt
    fungerar som förut.
  - **Biblioteken skickas med en vitlista:** andra än administratörer får bara namn, typ, antal och om det är
    hemvideor – inga sökvägar eller inställningar. Titellistan för ett bibliotek visade förut serverns mappar även för
    barnprofiler.
  - **Inbjudans giltighetsdag i händelseloggen och diagnostikfilens namn** var i UTC strax efter midnatt. Nu gäller
    serverns lokala tid. Fotots dag i *Minnen* var redan rätt (bildens egen klocka).
- **Spelaren: Original i kvalitetsmenyn ger originalfilen igen** efter att spelaren bytt till omkodning (spolning i en
  fil som inte kan börja mitt i). Förut kodades allt om resten av tiden spelaren var öppen.
- **Kvalitetsmenyerna på engelska** visar *1.5 Mbit/s* med punkt (spelaren, Uppspelning under Mitt konto och
  Administration).
- **Musik: tiden och Föregående blev fel efter en omkodad låt som spolats** när nästa låt spelades glapplöst (tiden
  visade förra låtens position). Rättat.
- **Musik: kön och platsen finns kvar när sidan laddas om.** Laddar man om sidan, stänger fliken eller öppnar appen
  igen visar minispelaren samma låt, samma kö (i samma blandade ordning, med upprepning och låtradio) och samma
  position, pausad. Ett tryck på *Spela* fortsätter där man var. Kön sparas på servern för varje profil, så den följer
  också med till nästa dator eller telefon.
  - Den flik eller enhet man senast använde vinner. En flik som bara visar kön skriver inget, så två flikar skriver inte
    över varandra.
  - En annan profils kö visas aldrig: vid byte av profil och utloggning sparas platsen och spelaren stängs. Låtar som
    tagits bort ur biblioteket, eller som en barnprofil inte får se, hoppas över utan meddelande.
  - Stänger man spelaren med ✕, eller börjar lyssna på en ljudbok eller podd, tas musikkön bort. Ljudböcker och poddar
    fortsätter som förut från positionen på servern.
  - Kön följer med i *Ladda ner mina uppgifter* och tas bort när kontot eller profilen raderas.
- **Musik: två fel i spelaren rättade.**
  - *Föregående* direkt efter *Nästa*, medan nästa låt ännu laddades, spolade förra låten till början i stället för
    att gå tillbaka (spelaren läste förra låtens position).
  - Spolade man precis när nästa låt just hade börjat (inom en kvarts sekund) kunde två låtar spela samtidigt.
- **Musikfältet har appens ikoner i stället för emoji** (upprepa, låtradio, sovtimer, låttext, Chromecast, stäng,
  föregående och nästa – och hoppen bakåt/framåt med antal sekunder för ljudböcker och poddar). Alla knappar har ett
  namn för skärmläsare (*Låttext* saknade det), och på en telefon ryms hela raden: på 390 px bredd klipptes låtradion
  förut av.
- **Filer med öppen GOP startar direkt i rätt läge i webben:** servern provar nu själv, en gång per fil efter
  nyckelbildsindexeringen, om filen går att börja spela mitt i (`server/opengop.js`). Förut kom ett avkodningsfel och
  1–2 s väntan vid första spolningen eller *Fortsätt titta*, vid varje nytt besök. Går filen inte att börja mitt i
  gäller nu för webbspelaren i Chrome, Edge och Firefox:
  - Från början kopieras bilden som förut (snabbast start).
  - *Fortsätt titta* mitt i filen startar omkodat direkt.
  - En spolning utanför det som redan är hämtat byter till omkodning direkt, utan att vänta på felet. Inom det hämtade
    fortsätter kopian.
  Filer där det räcker att ta bort bilderna före nyckelbilden (`ra=`) kopieras som förut. Apparna, Safari och
  Chromecast påverkas inte.
  - Proven körs i en egen kö med lägsta prioritet: två korta ffmpeg-körningar för en vanlig fil (stängd GOP), upp till
    åtta för en fil med öppen GOP. Skanningen och den som trycker på Spela väntar inte på dem.
  - Missar proven en fil och spelaren ändå måste byta till omkodning, säger den till servern var. Servern provar
    själv samma ställe och minns filen om felet går att återskapa.
- **Kvalitetsmenyn i spelaren erbjuder inget över källans upplösning:** en film i 180p visar bara *Auto* och
  *Original*, inte 1080p och 720p. Bredbild räknas efter bredden (1920×800 är en 1080p-film).
- **Ljudspår och undertexter heter som språket överallt:** *Svenska · opus · 2ch* i stället för *swe · opus · 2ch* på
  titelsidan och i spelarens ljudmeny, och Chromecast och fjärrstyrningen (*Spela på…*) visar *Svenska (fil)* i stället
  för *sv (fil)*.

## 1.3.0 – 2026-11-24
- **Backlogg:** teamets arbetslista finns i `docs/backlog.md` – vad som pågår, vad som står näst på tur och vad som
  väntar på ägaren.
- **Säkerhet och stabilitet: fjärde granskningen av servern.** Alla adresser provades som en användare med begränsade
  bibliotek, som en barnprofil, utan inloggning och med trasiga värden. Rättat (varje punkt har ett test i
  `test/security-review4.test.js`):
  - **Skärmtiden räknas på servern även när klienten inte rapporterar.** Tiden räknades bara när spelaren skickade
    framsteg. Den som öppnade strömmens adress i en annan spelare, eller stoppade rapporterna, kunde titta utan att
    tiden gick. Nu är varje hämtat segment ett livstecken, som för live-TV, och när originalfilen läses i ett långt
    svar räknas tiden var 20:e sekund så länge data skickas. Svaret bryts när tiden är slut. Paus räknas inte, och
    nedladdning för offline räknas som förut inte som tittande.
  - **Skanningens status visade namnen på alla bibliotek.** `GET /api/scan` lämnade ut listan över skannade bibliotek
    även till användare och barnprofiler som inte får se dem. De får nu bara veta om skanningen pågår och hur långt
    den kommit.
  - **Internt fel vid sortering med `constructor` eller `__proto__`.** `?sort=constructor` i Min historik, i
    statistiken och i diskrådgivaren, och ett sådant språk i familjefiltrets provruta, gav svaret 500 och ett
    stackspår i loggen. Nu gäller standardvalet.
- **Feedback och felrapporter i appen:** en liten knapp *Feedback* nere till höger öppnar en dialog där alla
  inloggade kan lämna ett förslag eller rapportera ett fel. Allt sker i appen – inget på GitHub.
  - Man väljer typ (*Förslag eller synpunkt* / *Något fungerar inte*) och vad det gäller, och skriver vad som hände.
    Teknisk information (appversion, sida, webbläsare, skärmstorlek, titeln man står på, senaste uppspelningen och
    de senaste felen på sidan) följer med om krysset är i. *Visa vad som skickas med* visar exakt vad det är.
    IP-adresser, token och nycklar tas aldrig med.
  - **Inget lämnar servern förrän administratören har godkänt det.** Andra än administratören får svaret *Ärendet är
    mottaget och väntar på granskning.* Under *Administration → Support* läser administratören ärendet, kan ändra
    texten och välja bort den tekniska informationen, och godkänner, avslår eller tar bort. Administratörens egna
    ärenden är godkända direkt. En siffra på knappen och vid *Administration* visar hur många som väntar.
  - **Mina ärenden** (kontomenyn) visar de egna ärendena, deras status och teamets svar. Ber teamet om mer
    information svarar man där. Svaret från en vanlig användare granskas också av administratören först.
  - **Teamet hämtar själv** godkända ärenden med en API-nyckel som har den nya behörigheten *Support*
    (`GET /api/v1/support`) och sätter status och svar (`POST /api/v1/support/:id`). Det är det enda en API-nyckel
    kan skriva. Teamet ser aldrig namn på användare, bara om ärendet kommer från en administratör eller en användare.
  - Ärendena följer med i *Ladda ner mina uppgifter* och tas bort när kontot raderas.
- **Fjärrkontroll och TV-skärm (webbappen):**
  - Spelarens inställningar (⚙) går att nå med pilarna. Förut gjorde ↑ från kugghjulet ingenting, så kvalitet och
    undertexter gick inte att välja med fjärrkontroll: navigeringen valde ett fält i den fällda delen *Undertextens
    utseende*, som inte kan få fokus.
  - Kryssrutorna i panelen (Nattläge, Tydligare dialog, Språkinlärning) hoppas inte längre över, pilarna flyttar
    fokus från dem, och raden man står på är inramad. Bakåt/Escape stänger panelen även från en rullista.
  - Stjärnorna *Mitt betyg* fångar inte fokus: ↑ och ↓ går vidare i stället för att ändra betyget (varje tryck
    sparade ett betyg). ← och → ändrar betyget som förut.
  - ↑ och ↓ från innehållet hamnar aldrig i sidomenyn (den nås med ←). Förut kunde ↑ från ett kort eller från
    *Spela* välja en länk i sidomenyn som råkade ligga närmast.
  - Spelarens knappar, tidslinje och inställningar är större i TV-läge (32 px-ikoner i stället för 22).
- **Undertexter heter som språket:** *Svenska (fil)* och *Engelska · tvingad (fil)* i stället för *sv (fil)* och
  *en.forced (fil)* – på titelsidan, i spelarens listor och i Ögonblick. På engelska: *Swedish (file)*.
- **Telefon:** spelarens översta rad ryms på en rad (*Titta tillsammans* visas som ikon och titeln kortas av).
- **Skivor, böcker och poddar har inte längre en ram runt kortet:** stilen för Ögonblick-korten gällde av misstag
  alla kort med omslag (album, artister, ljudböcker, e-böcker, poddar, stationer och smarta listor). Av samma skäl
  låg affischen ovanför texten i träfflistan under *Fel titel?* och *Önskningar*; nu ligger den bredvid igen.
- **Musik:** en smart lista med en låt visar *1 låt*, inte *1 låtar*, och knappen *+ Ny smart spellista* har texten
  mitt i knappen på telefon och samma textfärg som andra knappar.
- **Startsidan:** åldersgränsen i den utvalda titeln visas som på titelsidan (*13+*), inte som *US:PG-13*.
- **Engelska:** *free of 270 GB* under Inspelningar (ordet *av* var oöversatt).
- **Testerna granskar sökresultaten:** tillgänglighets-, språk- och kvalitetstesterna öppnade `#/search?q=…`, som
  är den tomma söksidan. Nu öppnas både den och `#/search/<ord>`.
- **Spolning och Fortsätt titta fastnar inte längre på filer med öppen GOP (webben):** i webbläsare som avkodar
  H.264 i mjukvara (Chrome utan grafikkortsavkodning) gav sådana filer avkodningsfel när uppspelningen började mitt
  i filen: *Fortsätt titta* visade ingen bild, och en spolning kunde få filmen att börja om från början.
  - Segmentet som uppspelningen börjar i skickas utan de bilder som hör till GOP:en före (`ra=` i segmentets
    adress, `server/tslead.js`). De ligger före startpunkten och visas ändå inte. Bilden kopieras som förut.
  - Efter ett avkodningsfel fortsätter spelaren där filmen var, i stället för på strömmens startposition, och den
    märker felet även när bufferten är full. En pausad film står kvar pausad.
  - Går filen ändå inte att avkoda från den punkten kodas bilden om, från samma ställe och resten av uppspelningen.
    Samma titel startas då omkodad direkt nästa gång under besöket.
- **Musikspelaren på webben – minne, hopp i kön och dåligt nät** (mätt i Chrome med ett testbibliotek i FLAC, MP3 och
  AAC, 44,1/48/96 kHz):
  - **Minnet växte för varje låt.** Vid en glapplös övergång låg den spelade låtens avkodade ljud kvar i minnet tills
    någon spolade eller bytte låt (ungefär 20 MB per minut musik). Ett album som fick spela klart kunde ta flera
    gigabyte. Nu släpps låten när den spelat färdigt.
  - **Överhoppade låtar hämtades färdigt.** Tjugo snabba tryck på Nästa i ett FLAC-album hämtade och avkodade 457 MB
    i bakgrunden. Nu avbryts hämtningen när låten inte längre ska spelas (59 MB i samma prov).
  - **Dubbel hämtning på långsamt nät.** När låten inte hann avkodas i tid började ljudelementet hämta samma låt medan
    den första hämtningen fortsatte. På 1 Mbit/s gav det hack i ljudet. Nu avbryts den första. Utanför hemmet
    hämtades första låten alltid två gånger – inte längre.
  - **Nätavbrott vid ett låtbyte stoppade musiken för gott** ("Kunde inte spela låten"). Nu väntar spelaren, säger
    "Inget nät – musiken fortsätter när det är tillbaka" och fortsätter av sig själv från samma ställe.
  - **Snabbstarten fungerar även när hela låten inte hinner fram direkt.** Början av låten växer medan resten hämtas
    (spelaren byter till den längre biten på samma sampel), så det räcker att nätet är snabbare än låten spelas.
    Förut väntade spelaren 1,5 s och började sedan om i ljudelementet. FLAC på 20 Mbit/s: 1,6 s → 0,25–0,7 s till
    ljud. MP3 320 på 1 Mbit/s: 2,9–3,3 s → 2,0–2,4 s, utan hack, och nästa låt börjar glapplöst (förut 3,5 s tystnad).
  - **Skarven i album med annan samplingsfrekvens än ljudkortets.** Ljudet får nu den första låtens samplingsfrekvens
    (44,1 eller 48 kHz), så spåren räknas inte om var för sig. 48 kHz-album på en enhet i 44,1 kHz tappade ett sampel
    i varje skarv; nu är skarven exakt. Gäller tills sidan laddas om.

## 1.2.2 – 2026-11-22
- **Utanför hemmet börjar uppspelningen inte längre på onödigt låg kvalitet:**
  - Hastighetsprovet mätte fel. Det hämtade 256 kB och räknade med svarstiden och uppkopplingens uppstart, så en
    snabb uppkoppling såg ut som några få Mbit/s. Nu hämtas upp till 4 MB under högst en sekund, och takten räknas
    på det som kom efter den första tredjedelen.
  - Det uppmätta värdet var ett tak: hamnade mätningen på 480p fanns inga högre steg att växla upp till. Nu väljer
    mätningen bara var uppspelningen börjar. Alla steg upp till din högsta tillåtna kvalitet finns kvar, och
    spelaren går upp så fort uppkopplingen visar att den klarar det.
  - Spelarens egen mätning under uppspelningen sparas och används vid nästa start, i stället för ett nytt prov.
  - En fil som skulle skickas som den är men inte ryms i uppkopplingen kodas om, med stegen kvar.

## 1.2.1 – 2026-11-22
- **Hack och frysningar i Chrome är rättade:** Chrome har fått en egen inbyggd HLS-spelare och svarar numera ja på
  frågan om den kan spela HLS. Webbappen lät därför Chromes spelare ta över i stället för sin egen (hls.js). Den
  inbyggda spelaren klarar inte remux av filer med öppen GOP, som är vanligt i riktiga filer: bufferten tömdes och
  bilden frös medan tiden gick vidare.
  - Webbappen använder nu den inbyggda spelaren bara i Safari. Chrome, Edge och andra får hls.js som förut.
  - Uppmätt i riktig Chrome med fem testavsnitt: före rättningen visades en tredjedel av bildrutorna i fyra av dem.
    Efter visas alla, med högst en tappad bildruta per avsnitt.
- **Remux-segment går att avkoda var för sig:** segmenten får videons inställningsdata (SPS/PPS) framför varje
  nyckelbild. Förut saknades den i filer med öppen GOP, där segmenten börjar på en I-bild som inte är IDR.
- **App för Expo Go** (`apps/expo`): prova BraXhn TV som app på iPhone eller Android utan Mac, Xcode eller
  utvecklarkonto. Den ser ut som webbappen på en telefon.
  - Servrar läggs till med *Lägg till server*. En ensam server öppnas direkt, och med flera väljer man vid start.
  - Inloggning (även tvåstegsverifiering), startsida med *Fortsätt titta*, bibliotek, sök, Min lista, titelsida med
    säsonger och avsnitt, och spelare med telefonens egen spelare.
  - Skickar startpositionen till servern och förvärmer strömmen när fingret landar på Spela.
  - Musik, ljudböcker, poddar, live-TV, nedladdning och profilbyte finns inte än. MKV och liknande packas om av
    servern, som för webbappen.
- **Fortsätt titta på iPhone och iPad (webben):** Safaris egen HLS-spelare hämtade alltid filmens första segment och
  spolade sedan till rätt ställe. Servern fick därför aldrig veta var uppspelningen skulle börja, och varken
  förstarten eller de korta segmenten från 1.2.0 användes där. Nu skickar webben startpositionen även på iPhone, och
  spellistan talar om för spelaren var den ska börja (`EXT-X-START`). Inte provat på en riktig iPhone än.

## 1.2.0 – 2026-11-12
- **Musiken börjar direkt:** när man klickade på en låt hämtade och avkodade webbspelaren hela filen innan något
  hördes, eller gav upp efter 1,5 s och strömmade i stället. Nu börjar låten spela på de första tio sekunderna medan
  resten hämtas.
  - När hela låten är avkodad byter spelaren till den på exakt samma sampel, så den glapplösa uppspelningen och
    övertoningen fungerar som förut.
  - Uppmätt i webbläsaren på testmaskinen, en fyra minuter lång låt: FLAC 0,54 → 0,14 s, MP3 0,65 → 0,14 s från klick
    till ljud.
  - Är nätet för långsamt för att resten ska hinna fram väntar spelaren som förut, och utanför hemmet börjar
    strömningen direkt i stället för efter 1,5 s.
- **Snabbare start mitt i filmen eller avsnittet (Fortsätt titta):** första bilden kan visas när ett segment är klart,
  och hur fort det går beror på hur långt segmentet är. Från början var segmenten redan korta vid omkodning, men mitt
  i filen var första segmentet 6 s (omkodning) eller 6–8 s (remux).
  - Nu läggs korta segment (2 s vid omkodning, en nyckelbildsperiod vid remux) precis där uppspelningen börjar.
  - Remux från början får också korta första segment. När ljudet konverteras till AAC tog ett 8 s-segment 0,35 s.
  - Uppmätt på testmaskinen, tid till första segment: omkodning 720p mitt i filen 1,05 → 0,6 s, 1080p 1,2 → 0,7 s,
    remux 0,35 → 0,23–0,28 s. Vinsten är störst där omkodningen är långsam (4K, tonmappning).
  - Android-appen skickar nu startpositionen till servern, så att strömmen förbereds på rätt ställe.
- **Strömmen förbereds redan innan klicket:** när pekaren eller fokus hamnar på en Spela-knapp (kortens ▶,
  titelsidans *Spela*, *Fortsätt* och avsnittslistan) startar servern strömmen direkt. Vid klicket är första
  segmentet redan klart.
  - Uppmätt i webbläsaren med pekaren på knappen 0,4 s före klicket: första segmentet 0,09–0,13 s efter klicket, mot
    0,31–0,36 s utan förvärmning (remux). På TV, där fokus står på *Spela* när titelsidan öppnas, hinner även en
    omkodning bli klar.
  - Förvärmningen räknas inte som uppspelning: ingen historik, inget "spelas nu" och ingen scrobbling.
  - Den pausas efter två segment och tas bort efter 20 s om ingen spelar. Högst en i taget per profil, och ingen
    omkodning förvärms medan någon annan tittar på en omkodad ström.
- **API-nycklar för andra system:**
  - Under *Administration → API-nycklar* delar du ut en nyckel som bara kan läsa. Behörigheterna är *Nu spelas*
    (`/api/v1/now-playing`: film, serier, musik, ljudböcker och poddar, med vem, enhet och hur långt) och/eller
    biblioteket (`/api/v1/library`: antal och nyligen tillagt). Affischer och omslag hämtas via
    `/api/v1/image/:ref`.
  - Nyckeln visas en gång och sparas bara som hash. Den skickas i rubriken `X-Api-Key` och gäller som standard bara
    från hemnätet.
  - Nyckeln gäller ingen annanstans, och `/api/v1/*` tar inte emot vanlig inloggning.
  - Senast använd och varifrån syns i listan, och att nycklar skapas och tas bort loggas.
- README: dubbletterna i *Appar och andra klienter* är borttagna.

## 1.1.0 – 2026-11-06
- **Fortsätt titta startar direkt även när diskarna sover:** snabbstarten kopierade redan platsen där man slutade,
  men när strömmen remuxas eller omkodas läste ffmpeg ändå originalfilen och väntade 5–15 s på att arraydisken
  skulle vakna. Nu läser ffmpeg filens början, index och platsen ur cachen via en intern adress på loopback som går
  att söka i (HTTP med Range, bara 127.0.0.1 och en slumpad nyckel). Det som inte är cachat läses från disken, som
  väcks parallellt. Det gäller Matroska, MP4 och MPEG-TS. Träffgraden räknar nu även fortsättningar.
- **Integritet och personuppgifter (GDPR):**
  - **Sidan *Integritet*** (under *Mitt konto*): vad servern sparar och hur länge, vilka externa tjänster som är på,
    vem som ansvarar och användarens rättigheter.
  - **Ladda ner mina uppgifter:** en JSON-fil med allt om kontot och dess profiler, utan lösenord, PIN-koder och
    nycklar.
  - **Radera mitt konto:** för vanliga konton, med lösenordet som bekräftelse.
  - **Radering lämnar inga spår:** när ett konto tas bort, på något av sätten, försvinner också dess tittarhistorik.
    Namnet, IP-adressen och kopplingen tas bort ur säkerhetsloggen, önskemål och inbjudningar.
  - **Gallring:** säkerhetsloggen sparas 180 dagar (inställbart 30–3650, `AUDIT_DAYS`), och IP-adresser i
    historiken tas bort efter 90 dagar.
  - **Administration → Integritet (GDPR):** kontaktuppgift för frågor (`PRIVACY_CONTACT`) och loggens lagringstid.
  - **TMDB-bilder via servern:** affischer i sökningar (Önskningar, Streaming, *Fel titel?*), tjänsternas
    logotyper på titelsidan och bildvalet i *Redigera* hämtas via `/api/tmdbimg`. Webbläsaren kontaktar aldrig TMDB,
    och CSP tillåter bara bilder från servern.
  - **Integritetsmanifest för Apple-apparna** (`PrivacyInfo.xcprivacy`): ingen spårning och ingen insamling.
    Det krävs av App Store.
  - **[PRIVACY.md](PRIVACY.md):** integritetspolicy för projektet och apparna, på svenska och engelska. Den kan
    användas som adress till integritetspolicyn i App Store och Google Play.
  - **Övrigt:** reläets Docker-logg roteras, och TMDB-attributionen finns i README och på sidan Integritet.

## 1.0.1 – 2026-11-05
- **Rätta matchning utanför hemmet utan tvåstegsverifiering:** en administratör kan nu använda *Uppdatera metadata*, *Fel titel?* och *Redigera* utanför hemmet utan tvåstegsverifiering. Den nya inställningen *Kräv tvåstegsverifiering för att rätta matchning utanför hemmet* (Administration, standard av, `CURATE_REQUIRE_2FA`) slår på kravet igen. Övrig administration kräver fortfarande hemnätet. Är rättning spärrad visar knappen en förklaring i stället för att försvinna (`user.curateBlocked` i `/api/status`).

- **iPhone-, iPad- och Apple TV-appen i fas med servern 1.0** (appen hade stått still sedan oktober):
  - **Långsam start med grafikkort:** omkodning med NVENC/VAAPI kan ta ~10 s till första segmentet. Spelaren säger efter 4 s att servern förbereder strömmen, och ger AVPlayer upp under starten provas *samma* ström-URL igen (samma session och ffmpeg på servern) i stället för en svart skärm – ingen ny `/playback`. `/playback` får `start=` vid fortsättning, så att servern förstartar omkodningen där filmen börjar och inte från början. Ett fel under uppspelningen ger *Försök igen*.
  - **Föräldraöversiktens Stoppa och skärmtiden:** appen läser `stop` i svaret på framstegsanropet (filmer, avsnitt, ljudböcker och poddar), stoppar och visar *En vuxen stoppade uppspelningen* (barnprofil), *Uppspelningen stoppades av administratören* eller skärmtidens förklaring från servern – förut spelade appen vidare.
  - **Barnprofiler:** poddarna döljs (fliken och *Fortsätt lyssna*) i stället för en tom vy; barnprofilen läses ur `user.kid` i `/api/status`.
  - **2-minutersgränsen:** appen sparar ingen egen position – *Fortsätt från* och nästa avsnitt kommer från serverns `position` (0 under två minuter).
  - **Felmeddelanden:** serverns `error` visas för alla felkoder (429 vid gissningsspärren, 503/507 när databasen inte kan skrivas, 403 för rättigheter och skärmtid), och utan förklaring finns egna texter för 429, 502–504 (t.ex. hemservern nere bakom BraXhn Relay) och 507. Nätverksfel (ingen anslutning, fel adress, tidsgräns, certifikat) förklaras, ett svar med oväntad form ger ett begripligt fel i stället för avkodningens, och avbrutna anrop visas inte som fel. Live-TV och inspelningar som inte går att starta ger en felruta i stället för en svart skärm. Inga tvingade avrundningar av `Double` som kan krascha (`formatTime`).
  - **BraXhn Relay och https:** en adress utan `http://`/`https://` provas med https först när den ser ut som en domän (reläet, egen domän) och med http och port 8420 först för IP-adresser och namn i hemnätet. Inställningar visar *Utanför hemmet* när servern ser anslutningen så. Strömmar, bilder och AirPlay byggs av serveradressen och fungerar likadant via reläet.
  - **Engelska:** appen följer enhetens språk – svenska eller engelska (`Shared/Resources/en.lproj`), andra språk får engelska. Datum i guiden och *Kommer snart* följer språket.
  - **Rättigheter:** *Ladda ner för offline* visas inte för konton utan nedladdningsrätt (`user.canDownload`).
  - **Apple TV:** felrutorna i spelaren och live-TV tar bort spelarvyn så att *Stäng*/*Försök igen* får fokus med Siri Remote, och poddavsnitten i listan får kortstil (syns när de har fokus).
  - **Stöd projektet** (bara egna byggen med Swift-flaggan `DONATION_LINK`, av som standard – Apples regel 3.2.1(vi)): en diskret rad under Inställningar med serverns `donateUrl`, bara https till PayPal och aldrig för barnprofiler.
  - Kontraktet (`test/contracts/apps.json`) har de nya valfria fälten (`user.kid`, `user.canDownload`, `remote`, `donateUrl`) och svaret på framstegsanropen (`ProgressReply.ios`).
- **Android-appen (bil och Google TV) i fas med 1.0.0, appversion 0.7.0:**
  - **Omkodning med grafikkort startade om i en slinga:** spelaren gav upp efter Media3:s standardtidsgräns (8 s) medan servern fortfarande gjorde första segmentet (~10 s med NVENC) och startade då om omkodningen. Nu 60 s för anslutning och läsning som i webbspelaren – även för live-TV, inspelningar, IPTV och musik. En ny start av samma titel (byte av ljudspår, nattläge, undertext som bränns in) väntar tills stoppet av den förra nått servern, så att stoppet inte kan döda den nya strömmen.
  - **Föräldraöversiktens Stoppa:** spelaren läser `stop` i svaret på framstegsanropet, stoppar och visar *En vuxen stoppade uppspelningen* (barnprofil), *Uppspelningen stoppades av administratören* eller skärmtidens förklaring från servern, med fokus på *Stäng* för fjärrkontrollen.
  - **Barnprofiler:** fliken *Poddar* visas inte i bilens mediaspelare och Android Auto, och poddar söks eller spelas inte med rösten (servern stänger poddar för barn). Nedladdningsknapparna döljs för konton utan nedladdningsrätt (`user.canDownload`).
  - **2-minutersgränsen:** kontrollerat – appen sparar ingen egen position, så det som setts under 2 minuter börjar om från början även för nedladdade titlar och i *Fortsätt titta*.
  - **Begripliga fel:** serverns förklaring visas även när den kommer från spelaren (t.ex. kvalitetstak, för många samtidiga strömmar, 507 full disk, 503), och nätverksfel får svenska texter (servern hittades inte, kunde inte ansluta, certifikatet godkänns inte, reläet når inte hemservern) i stället för Javas engelska.
  - **Fjärråtkomst via BraXhn Relay och https:** en adress utan `http://` som ser ut som ett domännamn (t.ex. `tv.example.com`) blir `https://` – IP-adresser, datornamn och `*.local` blir som förut `http://…:8420`. Certifikat som användaren själv installerat på enheten godkänns (för ett eget/självsignerat certifikat); kontrollen stängs aldrig av. Inloggning med kod fortsätter fråga när reläet eller nätet tillfälligt inte svarar.
  - **Fjärrkontrollen:** titelsidan öppnas med fokus på *Spela*/*Fortsätt*, fel på startsidan, i biblioteket och på titelsidan har *Försök igen* med fokus (förut en tom sida), och *Spela in* i TV-guiden bekräftar eller visar felet.
  - **Stöd projektet:** en diskret rad längst ner i Inställningar som öppnar donationslänken i webbläsaren – bara när servern skickar `donateUrl` (https till paypal.com/paypal.me), aldrig för barnprofiler, inga popups eller påminnelser.
  - **Ingen långsam avkodarlista på huvudtråden** före uppspelning, och en låt med trasigt id i bilens kö kraschar inte tjänsten.
- **Stöd projektet:** en diskret, helt frivillig länk för att donera via PayPal (för kostnader och en riktig iOS-app)
  längst ner i *Mitt konto* och i versionsrutan under *Administration*. Visas aldrig för barnprofiler, kan döljas för
  hela servern med inställningen *Visa länken Stöd projektet* (standard på), och servern kontaktar aldrig PayPal.
  Länken finns på ett enda ställe (`server/project.js`) och i `.github/FUNDING.yml`. Även i README.

## 1.0.0 – 2026-11-04

Första stabila utgåvan – redo för Unraids Community Applications. Höjdpunkter sedan 0.9.3 (alla detaljer nedan):

- **Familjen:** Föräldraöversikt (vad barnen tittar på, skärmtid, Stoppa), Kvällsvalet, "Det här har hänt", Ögonblick, familjefilter och språkinlärning.
- **TV och fjärrkontroll:** hela webbappen styrs med pilar, OK och Bakåt; TV-läge för soffavstånd.
- **Fjärråtkomst utan portöppning** via BraXhn Relay (reläet i `relay/`, byggs på reläservern).
- **Import från Plex** med alla profiler och löpande synk.
- **Jämnare strömning** (bakgrundsjobb väntar medan någon tittar, Statistik i spelaren, nyckelbilder för grafikkortet) och **snabbare med stora bibliotek**.
- **Bättre matchning** av svenska barnprogram och serier, osäkra matchningar att godkänna och rätta även utanför hemmet.
- **Robust i okända miljöer:** nödsida vid skadad databas, full disk och behörighetsfel; startsidan läker sig själv; säkerhetskopia före varje uppgradering och skydd mot nedgradering.
- **Säkerhet:** tre granskningar, bl.a. barnprofilernas åldersgränser överallt och gissningsspärrar.
- **För alla:** engelsk README och webb, diagnostikpaket för supporten, Unraid-mallar med PUID/PGID/UMASK, ingen telemetri.

- **Redo för Unraids Community Applications och tryggare uppgraderingar.**
  - **Mallarna** (`braxhn-tv.xml`, `braxhn-tv-nvidia.xml`) följer Community Applications format: engelsk beskrivning med en svensk rad, kategorierna *MediaServer:Video* och *MediaServer:Music*, ikon som 512×512 PNG i repot (`unraid/braxhn-tv.png`), länk till paketet (`Registry`), taggarna `latest`/`beta`/`edge` att välja mellan, `UMASK` och `UPDATE_CHECK` bland de avancerade inställningarna och pluginen *Nvidia-Driver* som krav för NVIDIA-mallen. Hur ägaren skickar in mallen och skapar supporttråden står i README.
  - **PUID/PGID/UMASK enligt Unraid:** servern körs som `nobody:users` (99:100) med `UMASK` 002, så att inspelningar och andra nya filer får rätt ägare och kan skrivas av gruppen. Ogiltiga värden ersätts med standard och loggas; `PUID=0` (root) fungerar men varnar; startad med `--user` används inte PUID/PGID och loggen säger vad som saknas. Går `/config` inte att skriva i startar servern inte och loggen visar exakt vilket `chown`-kommando som rättar det (förut: ett obegripligt `EACCES` från databasen).
  - **Startloggen** börjar med version, Node, arkitektur, kärnor och minne, vilken användare och umask servern kör med, ffmpeg-versionen, hårdvaruaccelerationen (HWACCEL mot de grafikenheter som faktiskt syns, med råd om `/dev/dri` eller `--runtime=nvidia` saknas – eller om ett grafikkort inte används) och sökvägarna med behörighetsproblem.
  - **Avstängning:** `tini -g` skickar SIGTERM till hela processgruppen (även ffmpeg), servern loggar `[stopp]`, skriver klart inspelningar, stoppar omkodningar, skriver in WAL i databasen och stänger den – och avslutar senast efter 8 s, före Unraids 10 s. Röktestet i bygget kontrollerar att imagen kör som 99:100 och avslutas med 0 på `docker stop`.
  - **Imagen:** OCI-etiketter (titel, beskrivning, källa, version, revision, licens, adress) och Unraids ikon/WebUI-etiketter, HEALTHCHECK med längre startperiod (en stor databas kan migreras vid första starten), och npm/yarn/corepack tas bort ur imagen (behövs inte, mindre att uppdatera).
  - **Nedgraderingsskydd:** en äldre image mot en databas som en nyare version redan uppgraderat startar inte längre (förut: en varning, och sedan kunde den äldre koden skriva i ett schema den inte kände till). Loggen säger vad man gör: byt tillbaka till den nyare imagen, eller kopiera `backups/före-uppgradering-<version>-….db` till `/config/restore.db` och starta om. `ALLOW_DOWNGRADE=1` startar ändå. Antalet säkerhetskopior före uppgradering går att ändra med `DB_UPGRADE_BACKUPS` (standard 3).
  - **"Ny version finns" kommer från GitHub-releasen** (`api.github.com/…/releases/latest`), inte från `main` – förut kunde servern meddela en version som bara fanns som `:edge` och inte gick att uppdatera till. Högst en fråga per dygn, även över omstarter (förut två per dygn och en efter varje omstart), utan version eller id i anropet; releasens text och en länk visas under *Administration*. Avstängt med `UPDATE_CHECK=0` eller under Administration. Testservrar frågar aldrig riktiga GitHub.
  - **Utgåvor:** bygget av en stabil utgåva stoppas om `CHANGELOG.md` saknar avsnittet `## <version>` (det blir releasens text), och imagen får versionen och commit som etiketter. Arbetsgången står i README under *Ge ut en ny version*.
- **Robusthet i okända miljöer** (olika diskar, nät och hårdvara hos tusentals Unraid-servrar; `test/robustness-env.test.js`, README *Felsökning: vanliga problem*):
  - **Skadad databas vid start** gav ett stackspår i en omstartsslinga. Nu visas en nödsida på serverns port (svenska/engelska efter webbläsaren) som förklarar felet, listar säkerhetskopiorna i `/config/backups` och kan återställa en av dem eller lägga den skadade databasen åt sidan – med en engångskod ur containerns logg. Samma sida (utan åtgärder) för full disk, skrivskyddad `/config`, fel ägare (PUID/PGID), I/O-fel och låst databas; de försöker starta igen efter fem minuter. Programfel kraschar som förut.
  - **Full disk för databasen** (SQLITE_FULL), skrivskyddad `/config`, I/O-fel och låst databas: läsning fortsätter, ändringar ger 507/503 med en förklaring i stället för *Internt fel*, inloggningen loggar inte ut någon (förnyelsen väntar), skanningen avbryts med en rad i stället för en per fil, och läget syns i säkerhetskontrollen tills första lyckade skrivning. `busy_timeout` 3 s, WAL-filen kortas efter en kontrollpunkt (över 256 MB, och `journal_size_limit`).
  - **Ofångade fel från miljön** (klient som kopplar ner, nätverksresurs som försvinner, full disk) avslutar inte längre servern – de loggas. Programfel avslutar som förut (Docker startar om). Upptagen port ger en begriplig rad.
  - **TMDB som inte går att nå** (DNS, brandvägg, bara IPv6): efter tre nätverksfel i rad görs inga anrop på 10 min, skanningen går vidare direkt och **titlarna märks inte längre som "hittades inte"** (förut fick hela biblioteket vänta en vecka på ett nytt försök). Syns i säkerhetskontrollen.
  - **Skanning:** symboliska länkar följs (förut syntes länkade filer och mappar inte alls) utan slingor och dubbletter; en trasig länk tar inte bort titeln. Behörighetsfel, tappade nätverksresurser, trasiga länkar och filnamn med ogiltig UTF-8 ger en sammanslagen varning med orsak och åtgärd (inte tusen rader). Mappdjupet har ett tak (40). Filer som försvinner mellan listningen och läsningen behålls.
  - **Hårdvara:** `HWACCEL=auto` (NVIDIA-enhet → nvenc, `/dev/dri` → vaapi, annars processorn) och vanliga felskrivningar (`nvidia`, `intel`, `amd`, `off`). Åtgärd för QSV utan Intel-grafik. Standardtaket för omkodningar med processorn räknas efter kärnor och minne (en Raspberry Pi med 2 GB fick fyra samtidiga). Containerns minnesgräns (cgroup v1/v2) läses: nära gränsen töms cacherna, och en heapgräns större än containerns ger ett förslag på `NODE_OPTIONS`.
  - **Installationsguiden utan mediamapp:** *Mappen /media finns inte i containern* med exakt vad som ska läggas till i Unraid-mallen, och *får inte läsa* med PUID/PGID – i stället för ett tomt förslag. `MEDIA_ROOT` som själv är en symbolisk länk fungerar.
  - Omvänd proxy på en undersökväg (`example.com/braxhn/`) stöds inte – dokumenterat, med en egen (under)domän som lösning.
- **För en internationell publik.**
  - **README.en.md** – fullständig engelsk README för Unraid-användare: installation via Community Applications och manuellt (mall, `docker run`, compose), första start, uppdatering, bibliotek och namngivning, hårdvaruomkodning, fjärråtkomst, appar, säkerhet, integritet, säkerhetskopior, felsökning, FAQ och alla miljövariabler. Länk överst i båda riktningarna. `test/readme.test.js` kontrollerar att miljövariablerna i README.md och README.en.md är desamma och att koden läser dem.
  - **Integritet** i båda README: ingen telemetri, och vilka externa tjänster som anropas och när.
  - **GitHub:** mallar för buggrapport (ber om diagnostikpaketet, version, Unraid-version, hårdvara och klient) och funktionsönskemål på engelska med svensk rad, `SECURITY.md` (privat rapportering via GitHub Security Advisories, svar inom 7 dagar) och `CONTRIBUTING.md` (inga npm-beroenden, svenska i koden, testerna).
- **Webbens engelska.**
  - **Språket väljs efter webbläsaren vid första besöket:** alla språk utom de nordiska ger nu engelska på inloggningssidan och när första kontot skapas (förut svenska för t.ex. tyska och franska), och språket sparas på profilen vid första inloggningen som förut. Nytt språkval längst ner på inloggningssidan. När webben är på engelska väljer guidens första steg engelska som *Språk för metadata* (om inget språk valts) – annars fick en ny engelsk installation svenska titlar.
  - **Datum, tid och tal** följer webbläsarens engelska variant (`en-US` ger 12-timmarsklocka och månad först, `en-AU`, `en-IE` … sina format), annars `en-GB`.
  - **Termer som i Plex/Netflix:** *Watchlist* (förut *My list*), *Who's watching?*; svensk ordföljd rättad (*No songs found …*, *Earliest start*/*Latest start*), *film* → *movie*.
  - **Oöversatt text som slank igenom:** spelarens tidslinje för skärmläsare (*12:00 av 1:30:00*), fotots position (*V/Ö*, *m ö.h.*, *Exponering*, *Position*), antal nya poddavsnitt, *hittad* i hälsokontrollen, exempeladressen i IPTV, och 144 felmeddelanden från servern som visas i toasts och dialoger (t.ex. *Du kan inte ta bort dig själv*, *Samlingen är full*). `test/web-i18n.test.js` letar nu svensk text utanför `t()` i hela `web/js` (strängar, HTML-text och upplästa attribut) och kräver en engelsk rad för varje fast felmeddelande från servern (`fail()`/`{ error }`).
- **Diagnostikpaket för supporten:** *Administration → Hälsokontroll → Skapa diagnostikpaket* visar innehållet och laddar ner ett `.tar.gz` (byggt med `node:zlib`, inga beroenden) med version, miljö (utan hemligheter), hårdvaruacceleration, de senaste 2 000 loggraderna, databasens storlek och migreringsversion, inställningar och bibliotekens typ, antal och storlek. Token, nycklar, lösenord, kakor, e-post och IP-adresser maskeras; fil- och mappnamn tas bara med om man väljer det. Nedladdningen är exakt det som visades (sparas 15 min). Nya `server/supportpack.js` (maskering, tar) och `server/diagnostics.js`, routes `POST /api/admin/health/diagnostics` och `GET /api/admin/health/diagnostics/:id`, `test/diagnostics.test.js`. *Ladda ner diagnostik* under Serverlogg maskerar nu också e-post och IP-adresser.
- **Föräldraöversikt** (`#/family`). Huvudkontot ser – även på telefonen utanför hemmet – vad barnprofilerna tittar på just nu och kan stoppa det, dagens skärmtid med *+15/+30/−15 min*, och för 7 eller 30 dagar tid per dag (film/serier och ljudböcker), mest sett, kvällstittande efter kl. 21, tittande utanför hemmet och senaste uppspelningarna med klockslag och enhet. Förut syntes barnens tittande bara i administratörens tittarstatistik, och bara hemifrån. Bara barnprofiler i det egna hushållet visas. Nytt API `/api/parents*` och fältet `kidProfiles` i `/api/status`. Ett barn vars film stoppas ser nu *En vuxen stoppade uppspelningen* i stället för *…av administratören*. Jämförelsen med Plex, Jellyfin och Emby som ledde till valet finns i `docs/jamforelse.md`.
- **Finare webb – granskad vy för vy** i telefon, dator och TV-läge, på svenska och engelska:
  - **Sidan hoppar inte längre vid start.** Sidomenyn gled in från vänster varje gång appen startade (övergången på `main` gällde även när menyraden visades första gången) och sköt hela sidan 64 px – uppmätt layoutförskjutning 0,03–0,36 per sida, nu under 0,002. Menyn glider bara när man fäller ut den med ☰.
  - **Text i linje:** `.small` gav all liten text (≈ 450 ställen: förklaringar i paneler, säkerhetskontrollen, artisten i mini-spelaren, "Mitt betyg", stegräknaren i guiden) knappens inre luft, så den låg 10 px till höger om rubriken ovanför. Nu får bara knappar den.
  - **Kortens titlar på två rader** i stället för klippta efter första ordet ("Lejonkungen 2 – Simbas skatt", långa sammansatta ord bryts).
  - **TV-läget för soffavstånd:** på en stor skärm (1080p) är text 25 % större och affischerna 175 px breda (förut lika små som på datorn).
  - **Svenska decimaler:** betyg (★ 7,4), filstorlekar och spelarens Statistik (0,3 Mbit/s, 9,7 s) visades med punkt. Avsnitt på korten heter "S1 · E3" på engelska (förut "A3").
  - **Begripliga fel:** en titel som inte finns (gammal länk) ger *Hittades inte* med *Till startsidan* i stället för "Något gick fel – Finns inte – Försök igen", och ett serverfel utan förklaring ger en mening i stället för "Fel 502". Felsidan har en sidrubrik för skärmläsare.
  - **Ljudspelaren** har samma ikoner som videospelaren (⏸ ritades som en fyrkant i vissa typsnitt) och volymreglaget i accentfärgen (var blått). Länkar som knappar (*Ladda ner*, *Administration*) ser ut som knapparna bredvid. Profilernas bokstäver har tillräcklig kontrast (vit på ljusgrönt var 2,6:1). Ett tomt bibliotek säger administratören vad som brukar vara fel och länkar till Administration. Skelettet i biblioteket har samma hörn och samma läge som korten. Tidslinjen i spelaren tar emot fingret i 32 px höjd på pekskärm.
  - Nytt test `test/web-quality.test.js`: kontrast för färgerna i `style.css`, ingen vågrät rullning och bilder med mått i tre lägen, begränsad layoutförskjutning på startsidan och i biblioteket, tvåradiga korttitlar, 404-läget på båda språken och TV-lägets storlek.
- **Säkerhet: tredje granskningen (barnprofiler och hemnätet).** Gick igenom servern som en angripare på internet och som en nyfiken familjemedlem med barnprofil. Rättat (varje punkt har ett test i `test/security-review3.test.js` som föll före rättningen):
  - **Hög – inspelningar förbi kanalens åldersgräns.** Med *Tillåt okänd åldersgräns* påslaget kunde en barnprofil lista, spela och själv boka inspelningar från en vuxenmärkt IPTV-kanal (eller en grupp/kanal med 18 år) som den inte fick se live – inspelningarna kontrollerades bara mot inställningen, inte mot kanalen. Nu gäller kanalens gräns (`channelAllowed`) för listan, konflikterna, bokning från guiden, manuell bokning, flytt, uppspelning och titta-medan-den-spelas-in; en inspelning vars kanal tagits bort visas inte för barnprofiler.
  - **Medel – sökningen visade vuxenkanaler för barn.** Den universella sökningen (`/api/search/all`) gav barnprofiler alla kanalnamn och program (t.ex. vuxenkanalers) när okänd åldersgräns var tillåten. Nu samma filter som kanallistan och guiden – barnkanaler syns nu också i sökningen när barnprofilen har sådana. Kanallogotyper för kanaler över gränsen ger 404.
  - **Medel – poddar för barnprofiler.** Menyn och sökningen döljer poddar för barn, men listan, avsnitten och strömmarna gick att nå direkt (poddar har ingen åldersgräns). Nu tom lista och 404.
  - **Medel – PIN-gissning hemma.** Kontospärren gäller bara utifrån, så på hemnätet hindrade bara IP-spärren (10 försök per 10 min) en familjemedlem från att prova alla fyrsiffriga PIN-koder. Nu spärras bytet till en profil efter 5 fel i 5 min (sedan längre, upp till 24 h) oavsett nät; ett försök utan PIN räknas inte.
  - **Medel – IP-spärren gick att kringgå från hemnätet.** Alla enheter i hemnätet räknas som omvänd proxy, så en enhet kunde skriva en ny påhittad hemadress i `X-Forwarded-For` för varje inloggningsförsök – och från hemnätet gäller ingen kontospärr. En hemadress som bara står i `X-Forwarded-For` räknas nu på den direkta avsändaren (`rateIp` i `util.js`); en riktig proxy lägger till klientens publika adress sist och påverkas inte.
  - **Medel – DLNA och DNS-rebinding.** En webbplats som någon i hemmet besöker kunde peka sitt eget namn på serverns adress och läsa DLNA-biblioteket via webbläsaren (förfrågan kommer då från hemnätet). DLNA svarar nu bara när `Host` är en IP-adress, `localhost` eller datorns namn – DLNA-klienterna använder SSDP-svarets IP-adress.
  - **Låg – `/reset` från en annan webbplats** raderade Nedladdat och enhetens inställningar (`Clear-Site-Data: "storage"`). En länk eller omdirigering från en annan webbplats ger nu bara den mjuka rensningen.
  - Kontrollerat utan fynd: routerns alternativ och token-scope, CSRF, CORS för `/api/stream/`, sessioner, scrypt, 2FA/passkeys/OIDC/LDAP, SSRF-skydden (webhooks, poddar, IPTV), sökvägar (bilder, undertexter, statiska filer, inspelningar, ögonblick, sammanfattningar), dynamisk SQL (sortering via fasta tabeller), ffmpeg-argument, loggmaskning och de nya vyerna (escapning). Kvar (låg, se docs/arkitektur.md): Cast-SDK:t tillåts från hela `www.gstatic.com` i CSP, bibliotekens och inspelningarnas sökvägar syns för inloggade, och en mediatoken för titel N gäller även bilder med samma id i andra slag (foton, e-böcker).
- **Fjärråtkomst via BraXhn Relay – utan portöppning, VPN eller omvänd proxy (som Plex fjärråtkomst).** En ny, separat tjänst i `relay/` (ingen färdig image – byggs med egen Dockerfile på reläservern), som ägaren kör på en server som nås från internet (t.ex. en VPS) – med Caddy för automatiskt HTTPS-certifikat (`relay/docker-compose.yml`, `relay/Caddyfile`) eller bakom en egen omvänd proxy. BraXhn TV ansluter själv **ut** till reläet och håller en tunnel öppen; webben, apparna, Chromecast och musik-/läsappar använder reläets adress utan några ändringar.
  - **Tunneln:** engångsutmaning och HMAC-bevis åt båda hållen, sedan HTTP/2 över samma anslutning med en ström per förfrågan (multiplexing och flödeskontroll, 4 MB per ström för långa avstånd). Video med Range/206, HLS-segment, SSE (*Spela på…*, watch party, Kvällsvalet) och uppladdningar strömmas igenom utan att något buffras i minnet (600 MB med långsam klient: ~40 MB). Hjärtslag var 15:e sekund och återanslutning med växande paus när reläet eller nätet försvinner.
  - **Parning** under *Administration → Fjärråtkomst via relä* (hemnätet): reläets adress och en engångskod (16 tecken, 15 minuter, en gång) från reläets logg eller dess enkla adminsida (`/_relay/admin`, `RELAY_ADMIN_TOKEN`). Nyckelutbyte med X25519 bekräftat med koden – varken koden eller hemligheten skickas över nätet. Status (ansluten/frånkopplad, senaste fel, trafik), *Anslut nu* och *Koppla bort* (reläet glömmer då servern).
  - **Säkerhet:** allt som kommer via reläet räknas som **utanför hemmet** – aldrig betrott nät, även om tunneln kommer från localhost och vad klienten än skickar för `X-Forwarded-For`. Administration nekas, curate kräver tvåstegsverifiering, konton utan fjärråtkomst nekas. Inloggningsspärren gäller per klient-IP som reläet skickar i tunnelns egna rubriker. Reläet är ingen öppen proxy (bara parade, anslutna servrar; inga absoluta adresser, `CONNECT` eller WebSocket), har gränser för rubriker, uppladdning, förfrågningar per IP och väntan på svar men inte för hur länge en film pågår, och loggar aldrig token eller kakor.
  - Ny route `/api/relay*` (admin), se `docs/api.md`. README: *Fjärråtkomst via BraXhn Relay* (uppsättning steg för steg, Nginx-exempel, säkerhet, bandbredd, reläets miljövariabler).
- **Tester som inte faller av slumpen eller miljön.** Bygget av Docker-imagen kör hela testsviten före publicering och föll tre gånger på en dag – varje gång utan någon ny Docker-image. Sviten har nu körts som vanlig användare (`nobody`, utan skrivrätt till `/config` och utan `CONFIG_DIR`) och:
  - `db.js` och `logs.js` vägrar `/config` under `node --test` när `CONFIG_DIR` saknas, och `test/hygiene.test.js` kontrollerar att ingen testfil laddar databasen med en statisk import, att inga portar slumpas och att ingen top-level `await` kommer efter första `test()`.
  - **Portar:** testservrarna fick "20000 + slump" – kunde krocka med en server från förra testfilen och låg för ögonblick (32000–32899) och sammanfattningar (33000–33899) i Linux intervall för utgående anslutningar (från 32768). Nu `test/helpers/port.js`: kontrollerat lediga (både PORT och HTTPS-porten), under 32700, aldrig samma två gånger.
  - **Top-level `await` mitt i en testfil** (sso, och portvalet i search/ops/plex-sync) lät `node:test` köra `after()` innan de sista testerna: i `search.test.js` stoppades servern aldrig och testfilen hängde. Uppsättningen ligger nu före första testet.
  - **Ögonblickens webbtest** föll under hög belastning (väntade 30 s på flödets miniatyr). Orsak: *Stoppa* i spelaren tar bort spelarens historikpost med `history.back()`, som är asynkron – kom testets `goto('#/moments')` innan den var klar gick webbläsaren tillbaka till titelsidan och flödet visades aldrig. Testet väntar nu tills spelaren är stängd och historiken klar, väntan på klippen räknas i tid (150 s) i stället för i varv (klippen görs med lägsta prioritet och tar längre tid på en belastad dator), och miniatyren kontrolleras först via API:t. Servern gör om en misslyckad miniatyr från klippets första bild.
  - Skräptestet för EXIF-läsaren använder ett fast frö (ett fel går att återskapa).
- **Snabbare med stora bibliotek, del 2** – uppmätt med 5 000 filmer, 3 000 serier (60 000 avsnitt) och 50 000 låtar (median, före → efter):
  - **Listor med sidindelning** (webbens bibliotek, startsidans hyllor): en sida väljs först på id och bara sidans titlar läses i sin helhet – SQLite räknade annars ut alla kolumner, även seriernas avsnittsräkning, för varje titel innan den sorterade. Serier i titelordning 28 → 1,5 ms per sida, *Senast sett* 55–64 → 24–37 ms.
  - **Indexet på filmversioner** valdes för alla listor när biblioteket hade några hundra versioner (statistiken räknade `version_of IS NULL` som selektivt) – nu ett delindex med bara versionerna. Hela filmbiblioteket utan sidindelning (apparna) 80–86 → 52–78 ms i frågan.
  - **Musiksökningen** 57–84 → 21–49 ms: artistens nyckel slås upp en gång i stället för en gång per låt, album och låtar rankas på id och nycklar och de fullständiga raderna hämtas bara för de bästa träffarna. Söknycklarnas kontroll före varje sökning läste hela tabellerna när statistiken togs innan nycklarna fanns (37 → 0,1 ms).
  - Oförändrat: hela biblioteket (1,7 MB JSON) och albumlistan (0,7 MB) skickas redan komprimerade med brotli/gzip (116 resp. 65 kB). ETag/304 och sidindelning hjälper inte apparna, som hämtar hela listan utan villkor.
- **Rättat: DLNA visade avsnittsversioner som egna avsnitt** (samma avsnitt i två mappar eller i 4K) och kunde visa en säsong med bara versioner. Nu visas bara huvudraden, som i webben och apparna.
- **Webbappen kan inte längre fastna på laddningen.** I går fastnade appen för evigt i Safari på iPhone efter en automatisk uppdatering (en sida ur service workerns cache där startskriptet låg före import map) – bara en privat flik eller att radera webbplatsdatan hjälpte, även efter omstart av containern. Nu:
  - **Vakthund i startskriptet:** har appen inte startat inom 10 s (20 s på långsamt nät), eller har en modul inte gått att hämta eller starten kastat fel, och servern svarar, så avregistreras service workern, appens cache töms (aldrig *Nedladdat*) och sidan laddas om **en** gång. Går det fel igen visas en enkel felsida (svenska/engelska) med *Rensa och ladda om*. Svarar servern inte rörs ingenting.
  - **Service workern** hämtar startsidan från servern först (cachen bara om servern inte svarar inom 3 s eller ger serverfel) och sparar bara sidor och filer från sitt eget bygge – gamla och nya moduler blandas aldrig. Hemskärmsappen i iOS frågar efter en ny version när den kommer fram ur bakgrunden.
  - **Nödväg `/reset`** (även `/?reset=1`): rensar webbläsarens cache och lagring för sidan med `Clear-Site-Data` och går tillbaka till start – inloggningen behålls (se README, *Felsökning*).
  - Startskriptet lägger inte in sin förladdning om import map inte redan står före det (det som orsakade felet).
- **Fjärrkontroll i hela webbappen (rumslig navigering).** När jag testade med en TV märkte jag att webben i TV-läge bara gick att styra med pilarna mellan korten – resten krävde Tab, som TV-webbläsare sällan har. Nu väljer pilarna det närmaste i pilens riktning överallt (`web/js/ui/spatial.js`, laddas vid behov): menyraden, sidomenyn, knappar, fält, dialoger, spelaren och mini-spelaren. Hyllorna rullar i sidled och stannar vid slutet, ner och upp igen kommer tillbaka till samma kort, fokus hamnar aldrig utanför skärmen och varje tryck mäter bara elementen nära fokus (även med tusentals kort). Påslaget i TV-läge (TV-webbläsare eller `?tv=1`) och annars från första piltrycket utan fokus; komponenter med egna piltangenter (menyer, flikar, TV-guiden, stjärnor) behåller dem. I textfält flyttar ← → markören och ↑ ↓ lämnar fältet.
  - **Bakåt:** Escape, Backspace utanför fält och TV-plattformarnas Bakåt-knapp (`GoBack`, Samsung 10009, LG 461) stänger dialog/meny, gör spelaren till litet fönster och går sedan till förra sidan – med fokus på kortet man kom ifrån. Från en djuplänk går Bakåt till startsidan.
  - **Första fokus:** första hyllans första kort, på titelsidan, albumet och artisten *Spela*.
  - **Spelaren:** pilarna flyttar mellan knapparna när kontrollerna syns (även upp till tidslinjen och *Hoppa över*) och spolar/ändrar volymen när de är dolda; efter spolning står fokus på tidslinjen. **Mediaknapparna** (spela/paus, spola, nästa/föregående, stopp – även TV:ns keyCode) styr videospelaren, även i litet fönster, och ljudspelaren. Spelaren öppnas med fokus på Spela/pausa (förut ibland *Tillbaka*).
  - **Fokusmarkering i TV-läge** som syns på tre meters avstånd: tjockare ram, glöd och lite större kort. Reglaget för kortstorlek döljs i TV-läge (det fångade ← → i menyraden).
- **Rättat: det som timskanningen gjorde om varje gång.**
  - **Trasig fil lästes och loggades varje timme** (`ffprobe misslyckades … moov atom not found`). Misslyckad läsning sparas nu per fil med storlek och ändringstid (ny tabell `probe_fail`) och görs om först när filen ändras – trasiga och tomma filer direkt, tillfälliga fel (t.ex. en disk som vaknar) efter tre försök. Loggen får en rad per fil och fel, utan ffprobes kommandorad. Filerna visas under *Hälsokontroll → Filer som inte gick att läsa*. Titeln tas inte bort och skannerns skydd mot borttagning är oförändrat.
  - **429 från OpenSubtitles och Google Books varje timme** (`API rate limit exceeded`, `för många anrop just nu (429)`). Varje tjänst pausas nu när den svarar 429 – 15 min, sedan dubbelt så länge för varje 429 i rad, högst ett dygn och minst så länge som `Retry-After` säger – med en loggrad när pausen börjar och en när tjänsten svarar igen. OpenSubtitles korta gräns per sekund väntas ut och anropet görs om. Titeln som stoppades försöks igen först efter pausen (ljudböcker: 1 h, 4 h, 16 h … – nya kolumner `book_meta.rl_tries`/`next_try`), så samma bok står inte först i kön och får samma 429 varje timme.
  - **"N serier delades upp eller slogs ihop efter årtal" vid varje skanning.** En serie som fick ett nytt mappnamn med årtal (*Alfons Åberg* → *Alfons Åberg (2013)*) tappade det gamla namnet, så avsnitten i mappen utan årtal flyttades till en ny serie vid nästa skanning och slogs sedan ihop igen. Det gamla namnet sparas nu som alias. En andra skanning av ett oförändrat bibliotek ändrar ingenting.
  - Omgrupperingen av serier tolkar avsnittens filnamn en gång och i omgångar – ett stort seriebibliotek låste annars servern en stund vid varje skanning (mätt: 0,3 s för 3 000 avsnitt, nu under 0,06 s i taget). Kapitel läses inte från filer som inte gick att läsa.
- **Omkodning med grafikkortet (NVENC, Quick Sync, VA-API): nyckelbild varannan sekund.** Grafikkortens kodare har egna GOP-längder (h264_nvenc: 250 bilder ≈ 10 s) och segment delas bara på nyckelbilder – tog drivrutinen inte emot de tvingade nyckelbilderna blev det ~10 s väntan på varje segment. Nu får kodaren GOP = 2 s av filmens bildfrekvens (som delar alla segmentgränser) och inga scenbyten, utöver de tvingade nyckelbilderna. Bildfrekvensen sparas vid skanningen (`fps` i strömlistan; äldre filer räknas som 25 bilder/s tills de skannas om). Servern loggar också när grafikkortet tar mer än 4 s till första bilden (vid start och i omkodningen – på NVIDIA oftast att *persistence mode* är av: `nvidia-smi -pm 1` på värden) och när en spelare startar om omkodningen innan första segmentet hunnit levereras.
- **Rättat (buggjakt i de senaste funktionerna):**
  - Filbevakningen missade nya filer i en mapp som tagits bort och skapats igen med samma namn (t.ex. när Radarr/Sonarr laddar ner på nytt), och en omdöpt mapp gav händelser med det gamla namnet. Bevakningen följer nu sökvägen.
  - Serier som bara *osäkert* matchats till samma TMDB-id slogs ihop vid skanningen – det går inte att ångra (avsnitten blir versioner av varandra). Nu slås bara säkra eller godkända matchningar ihop; osäkra väntar på *Godkänn* under *Osäkra matchningar*.
  - Avsnitt som finns i två mappar av en ihopslagen serie: *Nästa avsnitt*/*Föregående* kunde peka på samma avsnitt en gång till (versionen), offlinesynken laddade ner versionen av ett redan sett avsnitt och *Ikväll* kunde föreslå den. Intro- och eftertextdetekteringen jämförde avsnittet med sin egen kopia – början blev "intro" och slutet "eftertexter" (*Hoppa över intro* hoppade över en stor del av avsnittet).
  - *Det här har hänt*: dialogen väntade för evigt om servern startats om (eller urvalet ändrats) medan sammanfattningen gjordes – den ber nu om den igen.
  - Orsaken vid hack i loggen kunde sluta med tomma parenteser (`nätet hann inte med ()`); nu står segmentets hämtningstid där.
- **Rättat efter en genomgång som ny hemanvändare** (från tom server till daglig användning, telefon, dator och TV):
  - **Installationsguiden:** *Nästa* på bibliotekssteget utan att ha lagt till något gick vidare som om allt var klart – servern stod sedan tom. Nu frågar guiden och kan lägga till alla förslag på en gång (eller fortsätta utan). Antal står i singular ("1 titel", "1 ljudbok", "1 konto, 1 profil (varav 1 barnprofil)" – förut "1 titlar" och "(varav barnprofiler)"), och barnprofilens PIN-fält säger vad PIN:en gör: den krävs för att byta *till* profilen (texten sa *från*).
  - **Barnprofil utan TMDB-nyckel:** startsidan sa "Inget innehåll hittades – Kontrollera sökvägarna" fast sökvägarna var rätt. Nu förklaras att barnprofiler bara ser titlar med känd åldersgräns och var en vuxen slår på titlar utan åldersgräns.
  - **Profilbyte:** fel lösenord när man byter från en barnprofil till en vuxen gav samma dialog igen utan förklaring – nu står det *Fel lösenord – försök igen*.
  - **Ljudspelaren på telefonen:** titeln trycktes ihop till en bokstav av knappraden och ✕ (stäng), *Kö* och ljudbokens hastighet gick inte att nå. Nu står titeln och ✕/Kö/hastighet överst och knapparna under (raden går att svepa i sidled).
  - **Varm start:** när sidan kom ur webbläsarens cache tappade Chrome ibland import map-reglerna (varningar i konsolen) och hämtade appens moduler en gång till utan innehållshash. Import map ligger nu före startskriptet.
  - **Webbspelaren och inspelningarna:** hls.js försökte starta en worker som CSP:n stoppar (fel i konsolen vid varje film) – stängs nu av som i övriga spelare.
  - **Engelska:** videospelarens namn för skärmläsare ("Videospelare: …") och bildtypsgruppen i *Redigera* var kvar på svenska; musikens översikt säger "1 artist · 1 album · 1 song".
  - **Säkerhetskontrollen** räknade barnprofiler som användare utan tvåstegsverifiering (profiler loggar aldrig in med eget lösenord).
- **Snabbare med stora bibliotek** – uppmätt med 5 000 filmer, 1 000 serier (60 000 avsnitt), 50 000 låtar och 10 profiler (median per anrop, före → efter):
  - **Sökningen** läser ett eget delindex i stället för hela titlarna: `/api/search` 45 → 11 ms (två ord 127 → 38 ms, stavfel i förurvalet 52 → 8 ms), universella sökningen 186 → 136 ms.
  - **Startsidan** 50 → 35 ms (webben) och 39 → 34 ms (apparna): TMDB-samlingarna räknas via sina filmer i stället för att gå igenom alla filmer (`/api/collections` 14 → 4,5 ms).
  - **Titelsidan** 27 → 13 ms (liknande titlar via ett index på betyg), sortering på betyg med genrefilter 30 → 14 ms, **artistsidan** 13 → 2,3 ms (populära låtar utan att gå igenom alla låtar), albumlistan 82 → 72 ms (antal spår och speltid ur ett index).
  - **Skanningen varje timme** (oförändrat bibliotek): 25,6 → 17,4 s processortid, och servern står inte still lika länge – längsta svarstiden för ett API-anrop under skanningen 3,3 → 1,0 s. Fil-egenskaperna för filtren (ljud-/undertextspråk) kontrolleras efter skanningen utan att varje rad i databasen skrivs om två gånger (6,1 → 0,5 s efteråt), avsnittens filnamn tolkas en gång i omgångar med paus, och bildlåsen och musikvideornas låtindex hämtas bara när det finns något att göra.
  - **Bakgrundsjobben** hittar nästa omgång via delindex: platshållarfärgerna 37 → 0,1 ms per omgång (tusentals omgångar efter första skanningen av ett stort bibliotek), fil-egenskaperna 36 → 0,2 ms (8,0 → 3,4 s för 65 000 filer). Filtren med ljud-/undertextspråk räknade dessutom väntande filer med en genomsökning av alla titlar vid varje fråga (21 ms → 0).
  - Nya index skapas vid start (databasversion 8, ett oanvänt index tas bort). Regressionstest: `test/large-library-perf.test.js` kontrollerar att frågorna använder sina index, med och utan statistik.
- **"Det här har hänt" – sammanfattning innan du fortsätter en serie** (som Netflix *Tidigare i …*, men ur dina egna filer): knappen *⟲ Det här har hänt* på seriesidan, och spelaren erbjuder sammanfattningen när du startar första avsnittet i en ny säsong efter mer än två veckors uppehåll (*Se sammanfattningen* eller *Hoppa över*). Servern klipper ihop 6–12 scener på 5–12 s ur förra säsongen (mitt i en säsong: de senaste avsnitten) – repliker med namn och nyckelord ur avsnittens handling, säsongens sista avsnitt tyngst – och undviker intro, eftertexter, svart bild och tystnad. Bara avsnitt du redan sett kommer med. Titelskylt *Tidigare i &lt;serie&gt;* och korta övertoningar; bilden kopieras utan omkodning när det går. Sparas per serie och sett-läge (`RECAP_MAX_MB`, `RECAP_KEEP_DAYS`, `RECAP_OFFER_DAYS`, `RECAP_JOBS`). Åldersgräns, bibliotek och familjefiltret gäller.
- **Import från Plex med alla profiler och löpande synk.** Förhandsvisningen listar varje Plex-profil – ägaren, hemanvändare (växling via plex.tv, PIN för skyddade profiler) och delade vänner – med antal sedda och påbörjade. Välj per profil att koppla till en profil här (förslag på samma namn), skapa en ny profil under huvudkontot (begränsade Plex-profiler blir barnprofiler med 7/11/15 år) eller hoppa över; kopplingen sparas. Ny källa: **Plex databasfil** (`com.plexapp.plugins.library.db`, alla konton, offline, även titlar som tagits bort ur Plex) som kopieras och läses skrivskyddat och tål skillnader i Plex schema. Valfri **löpande synk** från Plex var N:e timme (av som standard, envägs, bara ändringar sedan förra synken). Nya endpoints `GET/PUT /api/import/sync`, `POST /api/import/sync/run`; `/api/import/preview` tar `mode`, `dbPath`, `pins` och ger `profiles`; `/api/import/run` tar `profiles` och `sync`. Ny tabell `import_links`.
- **Rättat: importen från Plex blev delvis fel.** Plex kan ge färre titlar per sida än begärt – importen slutade då efter första sidan och resten av biblioteket kom aldrig med. Bara den första filen per film lästes (flera versioner i Plex missades). Plex numrering av avsnitt (som kan följa TMDB) gick före filens (som biblioteket följer) – nu matchas exakt filsökväg först och sedan filens säsong/avsnitt, så TVDB- och TMDB-ordning blandas inte ihop. Sökvägar i NFD (macOS/SMB) matchade inte. Titlar matchas nu även på originaltitel, IMDb-id ur NFO, mappnamnet tolkat som skanningen gör och med *II* = *2*, *&* = *and*, *ø* = *o*. En sedd titel i Plex skrev över det du påbörjat här senare – det görs nu bara med *Skriv över*. Flera Plex-poster för samma titel (dubbelavsnitt i en fil, samma film i två bibliotek) slås ihop till en rad.
- **Rättat: strömningen hackade ibland trots snabb anslutning.** Orsaken var oftast inte nätet utan att servern själv stod still: bakgrundsjobben (skanning, nyckelbilder, miniatyrer, förhandsbilder, repliksökning, hälsokontroll, filbevakningen) blockerade serverns händelseslinga i upp till 0,56 s åt gången – och då kan inget segment skickas. Mätt med 1080p, 4K, HEVC 10-bit HDR, MKV med DTS/TrueHD och flätad DVD i lägena direkt, remux (TS och fMP4) och omkodning medan ett bibliotek med 1 500 filmer och ett musikbibliotek skannades och analyserades: serverns svarstid (p99 per sekund, median) sjönk från 96–144 ms till 15–20 ms, och 4K → 1080p-omkodningen gick från 4 hack (7,9 s) till inga. Det som ändrats:
  - **Alla bakgrundsjobb väntar medan någon tittar** (förut bara några, och bara under omkodning): analysen, startcachens kopiering, repliksökningen, hälsokontrollen, ljudanalysen, glapplöst, fotominiatyrerna och diskrådgivaren. Skanningen tar en kort paus mellan filerna så att nya titlar ändå kommer in. Alla ffmpeg/ffprobe för bakgrundsjobb körs med lägsta prioritet.
  - Nyckelbildskontrollen startar inte längre fem ffprobe på en gång i bakgrunden, och filbevakningen går igenom mapparna utan att låsa servern (förut 0,8 s för 1 500 filmmappar).
  - Strömmens ffmpeg går strax under serverns egen prioritet (`STREAM_NICE`), så att segmenten alltid hinner skickas när omkodningen tar alla kärnor.
  - Omkodningen fortsätter tidigare när den ligger före spelaren (bygger upp ett större försprång) och nästa segment skickas inom ~50 ms från att det blivit klart.
  - **Webbspelaren:** begränsad buffert bakåt (en lång 4K-film fyllde webbläsarens minne och spelaren tömde bufferten), en minut framåt, små glapp mellan segment hoppas över direkt i stället för efter 3 s, och bandbredden mäts från första byte – väntan på omkodningen tolkas inte längre som ett långsamt nät (utanför hemmet bytte spelaren annars ner, vilket startade om omkodningen och gav ännu längre väntan).
- **Statistik i spelaren** (som YouTubes *Stats for nerds* och Plex): *Statistik* under ⚙ visar läge och skäl, upplösning och codec in och ut, bithastighet, buffert framåt, tappade bildrutor, nätverkshastighet och senaste segmentet, serverns omkodningshastighet (× realtid), hur långt före spelaren den ligger, om den hinner med och serverns svarstid. **Hack loggas med orsak:** när uppspelningen stannar för att bufferten tagit slut skriver servern i loggen och i *Spelas nu* om det var omkodningen, disken, nätet, att servern var upptagen (med vilka bakgrundsjobb) eller enheten.
- **Påbörjat = sett minst 2 minuter** (korta klipp under 8 minuter: en fjärdedel av längden), överallt. Ett avsnitt eller en film du bara tittat in i hamnar inte i *Fortsätt titta*, gör inte att serien föreslås, räknas inte i filtret *Påbörjade*, styr inte seriesidans *▶ Fortsätt*/nästa avsnitt, kortmenyn eller *Ikväll*, och utesluts inte från bio-lägets trailers, rekommendationer eller hyllor. Titeln börjar då om från början – ingen *Fortsätt från* och ingen framstegsstapel (API:ts `position` är 0 under gränsen, så apparna gör likadant). Gäller även nedladdningar i webbappen, IPTV-filmer, startcachen och diskrådgivarens "påbörjad". Gränsen finns på ett ställe (`server/resume.js`).
- **Rätta matchning och metadata utanför hemmet:** en administratör med tvåstegsverifiering (eller passkey) kan nu använda *Fel titel?*, *Redigera*, *Byt bild* och *Uppdatera metadata* även utifrån. Övrig administration kräver fortfarande hemnätet eller VPN. Valet *Rätta matchning och metadata utanför hemmet* under Administration → Säkerhet (på som standard, kan bara ändras hemifrån). Nytt fält `curateHere` i `/api/status` och inställningen `curateAnywhere` (`CURATE_ANYWHERE`).
- **Bättre matchning av barnprogram, barnfilmer och svenska serier** – mätt på en ny svensk korpus med 479 filer som körs genom hela skanningen (91,0 % → 100 %, mina egna felfall 41,9 % → 100 %, en kontrollgrupp skriven efteråt 30/30). Mappnamnet vägs alltid in när filnamnet är fattigt (`hn-sv.avi`, `disc1.mkv`, `03a - DextersRival.avi`), felstavade mappar hittas genom att söka på delar av titeln (*Dexters labratorium*), release-märkning i serie- och säsongsmappar rensas (`Band Of Brothers 2001 1080p BluRay DTS x264 D-Z0N3`, `Roast On the Coast Sverige S01E01 SWEDiSH 1080p WEB H264-DUMMESCHWEDEN`) och en rå mapp- eller filsträng blir aldrig seriens titel; release-grupper först i namnet (*Noscene-*, *pripps-*), *o* = *och*, *mej* = *mig*, felkodade å/ä/ö, obalanserade parenteser, svtplay-dl-namn och snyggare titlar på omatchade (*Anita och Televinken*). Nytt: segment `03a`/`03b` i tecknade serier, `Serie 103` = S01E03 eller absolut 103 (avgörs mot TMDB), filer utan nummer direkt i seriebiblioteket, fler sidor av TMDB:s sökning (*Clark* hittas, inte *Lois & Clark*), svensk språktagg ger förtur åt svenska originalserier (*Alla utom vi*, *Älska mig*), säsonger och antal avsnitt kontrolleras för de bästa kandidaterna även när det bara finns en (*The Big Bang Theory* i stället för en koreansk dokumentär), episode groups när TMDB:s standardnumrering saknar säsongen (*SpongeBob* S14E04), svenska premiärår (*Coco (2018)*), exakt titel före en längre som bara innehåller ordet, och originaltitlar på andra skriftsystem räknas som osannolika utanför anime och barnprogram. Vid lika bra träffar blir titeln omatchad med förslag i stället för fel.
- **Administration → Osäkra matchningar:** träffar med låg poäng eller en nära konkurrent, med *Godkänn*, förslagen och *Fel titel?*; *Omatchade titlar* visar också förslag. *Matcha omatchade och osäkra igen* rör aldrig låsta titlar och byter bara en träff mot en klart bättre. Serier som en äldre version matchat prövas om en gång (bara olåsta, och bara om den nya träffen är klart bättre). Nya fält `items.match_score`, `match_unsure`, `match_cands`, nya endpoints `GET /api/matches/unsure` och `POST /api/matches/:id/approve`, `POST /api/unmatched/retry` tar `{ unsure: true }` och `GET /api/unmatched` ger `suggestions`.
- **Rättat: samma serie som två kort** (t.ex. *Clarksons gård* med 32 och 16 osedda avsnitt): mappar med olika namn för samma serie (*Clarkson's Farm*/*Clarksons gård*, olika stavning eller en mapp per säsong) skapade en serierad per mappnamn och slogs aldrig ihop. Nu blir serier med samma TMDB-id, eller samma mappnamn bortsett från skiljetecken och år, en serie vid nästa skanning – Min lista, betyg, sedd-status, framsteg, samlingar, följningar och låsta fält följer med, mappnamnen sparas (`items.src_alias`) så att serien inte delas upp igen, och ett avsnitt som finns i båda mapparna blir en version av samma avsnitt. Serier med olika år eller olika TMDB-id slås aldrig ihop.
- **Rättat: avsnitt (och filmer) som stod still vid start** tills man pausade och startade igen. Spelaren försöker nu starta vid varje tecken på att data finns och med en vakt i 20 s tills filmen faktiskt spelar, i stället för att ge upp när de första försöken avbryts. En ny vakt (`player/stall.js`) märker när uppspelningen står still fast den ska spela – glapp i början av strömmen eller mellan två segment – och hoppar över glappet eller puttar igång den, som när man pausar och startar. Blockerar webbläsaren ljudet (t.ex. Safari efter en lång förberedelse) syns kontrollerna och en uppmaning i stället för en stilla bild.
- **Snabbare start av webbappen igen:** startsidan visas nu på ungefär 0,1 s vid återbesök (förut 0,26 s med 40 ms fördröjning till servern, 0,50 s med 100 ms) och första besöket är 10–15 % snabbare. Sidan och appens filer kommer ur webbläsarens cache och startsidan ritas med profilen och biblioteken från förra besöket medan servern kontrolleras (annan profil eller utloggad laddar om sidan). Startskriptet ligger direkt i sidan, så att de första anropen till servern går före allt annat, och startsidans samlingar kommer i samma svar som hyllorna (`/api/home?web=1`, nya fält `collectionsList`/`ownCollections` – apparnas svar är oförändrat): 19 förfrågningar före första kortet i stället för 33. Kortmenyn och bibliotekets filter laddas först när de behövs (12 moduler vid start, förut 14). Hyllorna ritas i två steg (de tre första direkt) och bara ändrade hyllor byts när servern svarat, hyllor utanför skärmen ritas inte förrän man skrollar dit, och pilarna på hyllorna tvingar inte längre fram en ny layout per hylla – de långa uppgifterna vid start blev 3–5 gånger kortare med 4x långsammare processor. Service workern installeras först när sidan är ritad och tar inte längre anslutningarna från startsidan vid första besöket. Engelska sidan: översättningen stoppar inte längre sidans inläsning (`defer`)
- **Rättat: spelarens kontroller låg ibland kvar över filmen** tills man pausade och startade igen. De döljs nu efter 3 s även om det inte gick vid första försöket (inställningspanelen var öppen eller pekaren stod över knapparna) – det provas igen varje sekund – och på pekskärm räknas inte den "fastnade" pekaren över knappen man tryckte på.
- **Musikvideor och synkade låttexter**: videofiler i musikbiblioteket känns igen och kopplas till låt och artist – samma namn som ljudfilen, Plex-namn (`Låt-video.mp4`, `-live`, `-lyrics`, `-concert`, `-interview`, `-behindthescenes`), mapparna *Music Videos*/*Musikvideor*/*Videos* i artistmappen och `Artist - Låt (Official Video)`. Hyllan *Musikvideor* på artist- och albumsidan (stillbild och längd), *Spela videon* i låtens ⋮-meny och en egen spelare i helskärmsrutan med föregående/nästa och automatisk fortsättning; filer som webbläsaren inte klarar görs om till MP4 i farten. Låttexter: SYLT och USLT ur ID3 (egen läsare – ffprobe läser inte SYLT), LYRICS/SYNCEDLYRICS-taggar i FLAC/Vorbis och utökad LRC med ordtider; synkad text går nu före osynkad, och LRCLIB:s synkade text används när filen bara har osynkad. Textpanelen slutar följa med en stund när man rullar själv, och nya **karaokeläget** visar texten stort i helskärm med raden som sjungs upplyst och orden som fylls i takt med sången; klick på en rad spolar dit, även med glapplös uppspelning. Ny tabell `music_videos`, nya endpoints `GET /api/music/videos/:vid`, `/stream`, `/play` och `/thumb`, nya fält `videos` (album/artist), `video` (låtar) och `lines[].words` (docs/api.md).
- **Ögonblick – klipp att dela inom hushållet**: *✂ Ögonblick* i webbspelaren sparar de senaste 30 sekunderna eller en egen start och ett eget slut (högst 3 min) med en titel. Servern gör klippet i bakgrunden – stream copy när en nyckelbild ligger vid starten, annars snabb omkodning till H.264/AAC med lägsta prioritet och ett jobb i taget – med valfri inbränd undertext och liten vattenstämpel. Hushållets flöde *Ögonblick* (`#/moments`, Mer → Ögonblick) visar miniatyrer, reaktioner och kommentarer; klippet spelas direkt eller med *Spela filmen härifrån*. *Dela utanför hemmet* ger en signerad länk som slutar gälla (1 h–30 dagar), kan återkallas och bara visar klippet, med Open Graph-förhandsvisning. Åldersgräns och bibliotek gäller både den som skapar och den som ser, barnprofiler delar inte utanför hemmet, familjefiltret tystar svordomar i klippen och tak för längd och lagring (`MOMENTS_MAX_SECONDS`, `MOMENTS_MAX_MB`, `MOMENTS_JOBS`).
- **Språkinlärning i webbspelaren** (som Language Reactor, men inbyggt och lokalt): *Språkinlärning* under ⚙ visar repliken på språket du lär dig med översättningen under – översättningen är den andra undertextens replik vid samma tid (ingen extern översättningstjänst). Valbar paus efter varje replik, *Upprepa repliken* (`r`), *Upprepa långsamt* (`x`, 0,75× med bibehållen tonhöjd), föregående/nästa replik (`a`/`d`) och *Välj ord* (`w`, ←/→, Enter) – med en verktygsrad ovanför kontrollerna som fungerar på telefonen. Ord som klickas sparas i profilens nya **Ordlista** (`#/vocab`, Mer → Ordlista) med meningen, översättningen, tidpunkten och titeln; där kan orden sökas, ändras, spelas från repliken, lyssnas på och exporteras till Anki som TSV/CSV (med Ankis filhuvud) eller ZIP med ljudklipp av repliken (MP3 med ffmpeg, kräver nedladdningsrätt, högst två samtidigt). Ny tabell `vocab`, nya endpoints `GET/POST /api/vocab`, `PUT/DELETE /api/vocab/:id`, `GET /api/vocab/:id/clip` och `GET /api/vocab/export` (docs/api.md). Webbvyn finns på svenska och engelska och ingår i tillgänglighetsgranskningen.
- **Ljudböcker:** *Lyssna i poddapp* på bokens sida och i en serie ger ett **privat RSS-flöde** med egen nyckel per profil (visas bara när det skapas, återkallas under *Statistik → Mina RSS-flöden*) – boken eller serien blir en podd i valfri poddapp, med kapitel som Podcasting 2.0 JSON och ljudet med Range. Nekas för barnprofiler, profiler med skärmtid och konton som inte får ladda ner. **Kapitelredigerare** för administratörer (byt namn, ändra starttid, lägg till/ta bort, förskjut alla, *sätt till nuvarande position*, hämta från Audnexus via ASIN med längdvarning) – sparas utan att filen skrivs om, och *Skriv in i filen* för M4B gör det på begäran (ffmpeg `-c copy`, atomärt byte, originalet i papperskorgen). **Slå ihop till M4B** för böcker i flera MP3-filer: kapitel, metadata och omslag följer med, bokens id, position och bokmärken består, originalen ligger i papperskorgen i 14 dagar och *Ångra* lägger tillbaka dem. **Metadatasökning i Audible** (välj butik/region under Administration) med uppläsare, serie och nummer; titlar som inte ser svenska ut prövas mot Audible först vid den automatiska matchningen. **Lyssningsstatistik** per bok och profil (totalt, per dag, utlästa böcker, hushållet för administratören), *Du har lyssnat …* på bokens sida, *Markera som oläst* och **jämn ljudnivå för tal** (kompressor i webbspelaren, i ljudmenyn och under *Mitt konto*).
- **Kvällsvalet: hushållet röstar fram filmen**: *Kvällsvalet* i menyn (`#/tonight`). En profil startar och väljer filter – filmer/serier, bibliotek, genrer, längd, lägsta betyg, bara osett, antal förslag och om alla eller majoriteten måste gilla. De andra går med på telefonen med en sexsiffrig kod eller QR-kod (även andra konton på servern), eller direkt från sin profil i hushållet. Alla sveper på samma förslag i samma ordning – med fingret, knapparna *Nej tack*/*Gilla*/*Ångra* eller ← → och Backsteg – och ser hur långt de andra kommit men aldrig vad de röstat. Förslagen räknas fram ur allas smak (sett och påbörjat, Min lista, egna betyg, filmserier, hushållets historik) med variation och jokerkort, och vägs så att det alla tycker om går före det en älskar och en annan ogillar. Match visas för alla direkt (SSE): *Spela här*, *Spela på TV:n …* via Spela på… eller *Titta tillsammans* för alla. Blir det ingen match visas de mest gillade och värden kan hämta fler förslag eller välja. Barnprofiler kan vara med: bara titlar som är tillåtna för varje deltagare visas (den lägsta åldersgränsen), även när någon går med mitt i. Allt ligger i minnet och städas bort (fyra timmar, en halvtimme utan anslutning eller efter matchen). Webbvyn finns på svenska och engelska och ingår i tillgänglighetsgranskningen.
- **Enkel inloggning med OpenID Connect och LDAP** (inbyggt – Jellyfin behöver två separata plugin): *Logga in med …* för Authentik, Authelia, Keycloak, Google m.fl. (Authorization Code + PKCE, discovery, JWKS och verifiering av ID-token med `node:crypto` för RS256/ES256, state bundet till webbläsaren, nonce, kontroll av utfärdare, `aud`/`azp` och giltighetstid med klockavvikelse) och LDAP i det vanliga formuläret med en egen minimal LDAP-klient (BER för bind, sökning och StartTLS; ldaps://; certifikatkontroll; tidsgränser; filtervärden escapas enligt RFC 4515). Grupper → roll (administratör, vanlig, barn med åldersgräns) och bibliotek; automatiska konton (valbart, kräver grupper eller tillåtna e-postadresser); befintliga konton kopplas bara med det kontots lösenord eller från *Mitt konto* – aldrig automatiskt på samma namn eller e-post. Ny adminvy *Enkel inloggning* (`#/sso`) med *Testa* och kopplade konton, panelen *Enkel inloggning* under *Mitt konto* och valet *Bara administratörer loggar in med lösenord* (administratörernas lösenord fungerar alltid). Hemligheterna sparas krypterade (`/config/sso.key`) och lämnas aldrig ut. En leverantör kan markeras som att den sköter tvåstegsverifieringen (räknas då för kravet utanför hemmet). Nya tabeller `sso_providers` och `sso_links`, ny kolumn `users.email`, nya endpoints under `/api/sso/*` och `/api/me/sso` (docs/api.md), miljövariablerna `OIDC_CLOCK_SKEW` och `OIDC_ALLOW_PRIVATE`
- **E-böcker och serietidningar** (som Kavita/Komga, inbyggt): ny bibliotekstyp *E-böcker* för EPUB, PDF och CBZ (CBR när den egentligen är ZIP). Metadata ur OPF (calibre-serier och EPUB 3-samlingar), `ComicInfo.xml` (serie, nummer, författare, åldersgräns, manga) eller mappen/filnamnet, och omslag. Läsare i webben: EPUB med sidbrytning, typsnitt, textstorlek, radavstånd, marginaler, tema (ljust/sepia/mörkt), innehållsförteckning, bokmärken och markeringar med anteckningar; serietidningar sida för sida, dubbelsida, manga höger→vänster och webtoon, med förladdning och zoom; tangentbord, pekskärm och TV-fjärr. Läspositionen sparas per profil och syns som *Fortsätt läsa* på startsidan; böckerna finns i sökningen. EPUB-innehåll visas i en sandlåde-iframe utan skript och utan externa resurser, arkiven läses med en egen ZIP-läsare med skydd mot zip-bomber och `../`-sökvägar. Barnprofiler ser biblioteket bara när det tillåts, och då bara böcker inom åldersgränsen. **OPDS-katalog** för läsappar (KOReader, Panels …) på `/api/opds` med eget lösenord för läsappar under *Mitt konto*, serier, sök och sidströmning (OPDS-PSE). Databasschema 7 (bibliotekstypen `ebook`).
- **Android-appen (främst Google TV) i fas med servern:** TV-guide i rutnät som styrs med D-pad (bläddrar en timme åt gången vid kanten, upp till en vecka bakåt), programrutan med *Titta live*, *Från början* och *Spela (catch-up)*, *Spela in* och favoritkanaler per profil; kanalbyte i live-spelaren med upp/ned, CH+/CH− och sifferknapparna (nästa kanal startas i förväg); IPTV-filmer och serier (Xtream) som hyllor med detaljsida och Fortsätt titta. Inspelningar i flikarna *Kommande* (med varning vid konflikt), *Pågår* (titta medan den spelas in, från början) och *Inspelat* med *Hoppa över reklam* (automatiskt när servern är inställd så). Titelsidan: egna betyg i stjärnor med halva steg, hyllan *Extramaterial* och temamusik enligt profilens val (låg volym, tonas in och ut, spelas inte när annan musik hörs). Sökningen har fliken *Repliker*. Spelaren visar *Familjefilter* och *Syntolkning* och hoppar över markerade scener i läget *Hoppa över scener*; undertextmenyn har *Synka automatiskt* för undertextfiler. Äldre servrar utan `/api/iptv` får den gamla kanallistan. Kontraktet (`test/contracts/apps.json`) har de nya fälten och 16 nya anrop.
- **Diskrådgivaren: frigör plats säkert**: nya adminvyn *Diskrådgivaren* (`#/shrink`) visar var platsen tar vägen – per bibliotek, serie, upplösning och codec, MB per minut, vad ingen i hushållet sett (aldrig eller inte på 365 dagar; Min lista, följda serier och påbörjade titlar märks), filmer i flera versioner (den mindre upplösningen som förslag att ta bort) och uppskattad vinst per titel med HEVC eller AV1. Uppskattningen bygger på bithastighet, upplösning och codec och kalibreras med *Provkoda* (en kort riktig kodning med samma kodare). **Omkodning i bakgrunden** (av tills administratören köar en titel eller en regel): grafikkortets kodare (NVENC/VAAPI/QSV) om den finns, x265/SVT-AV1 bara om administratören tillåter det; en fil åt gången, lägsta prioritet, inom ett tidsfönster (standard 01–07) och bara när ingen tittar – annars pausas ffmpeg – och pausbar. Alla ljud-, undertext- och bilagespår, kapitel och metadata följer med i samma ordning. Resultatet kontrolleras med ffprobe och mot originalet på stickprov (VMAF om ffmpeg har libvmaf, annars SSIM och PSNR); under gränsen behålls originalet och titeln markeras. Bytet är atomärt: kandidaten skrivs bredvid, originalet flyttas till papperskorgen (`.braxhn-papperskorg` i biblioteksmappen, 14 dagar, kan återställas eller tömmas) och titeln behåller id, framsteg, betyg och metadata – skannern känner igen filen, och rättad språkmärkning följer med. HDR, Dolby Vision och flätad bild hoppas över. Ny tabell `shrink_jobs`, nya admin-endpoints `/api/admin/shrink*`, miljövariablerna `SHRINK_WINDOW`, `SHRINK_TRASH_DAYS`, `SHRINK_TRASH_DIR`, `SHRINK_X265_PRESET`, `SHRINK_SVTAV1_PRESET`
- **Engelska i webbappen:** hela webbklienten finns nu även på engelska – vyerna, menyerna, dialogerna, toasts, felmeddelanden (även de vanligaste från servern), upplästa etiketter för skärmläsare och datum/tid/tal i engelskt format. Svenska är fortfarande standard. Språket väljs per profil under *Mitt konto → Språk* och sparas på servern; vid första inloggningen används webbläsarens språk, och inloggningssidan följer webbläsaren. Tekniskt: svenskan är nyckeln i `t('…')` och översättningen ligger i `web/i18n/en.js`, som bara laddas på engelska (inget extra vid start på svenska). Nytt i API:t: `lang` i `/api/status` och `PUT /api/me/lang`.
- **Familjefilter** (som VidAngel/ClearPlay, men helt lokalt): ljudet tystas där undertexten innehåller en svordom och undertexten visar `***` i stället. Tiderna kommer från repliksökningens index och undertextsynken. Svenska och engelska ordlistor (`server/familywords.js`) med ordgräns, böjningar, sammansättningar och fraser; administratören lägger till och stänger av ord och väljer standard för barnprofiler (*Administration → Familjefilter*). Läge per profil: *Av*, *Tysta svordomar* eller *Tysta + hoppa över markerade scener* (Mitt konto; barnprofilerna ändras av huvudkontot). Vuxna markerar scener att hoppa över under ⚙ i spelaren, för sig själva, hushållet eller (administratören) alla. Webbspelaren tystar på exakt tid med `video.muted` (timer + `requestVideoFrameCallback`) och behåller direktuppspelningen; apparna, Chromecast och AirPlay får ljudet tystat av servern (`volume=0` med `enable='between(t,a,b)'`, ljudet omkodas, bilden kopieras). `/playback` har det nya fältet `filter`. Repliksökningen maskerar också.
- **Tillgänglighet enligt WCAG 2.2 AA**: *Hoppa till innehållet* först på varje sida, en h1 och en egen fliktitel per sida, och fokus som flyttas till rubriken efter ett sidbyte. Alla fält har riktiga etiketter (74 fält i Administration, Mitt konto, Statistik, Önskningar och Kommande saknade dem), knappen för användarmenyn har ett namn även på telefon, säsongens avsnitt har en rubrik, och kontrasten i TV-guidens äldre program och på röda *Ta bort*-knappar räcker nu. **Spelaren:** helskärmsspelaren är modal (sidan bakom är inert och fokus hamnar på Spela/pausa, tillbaka på knappen som startade filmen i litet fönster/stängt), tidslinjen är ett reglage för skärmläsare och tangentbord (Home/End, Page Up/Down, "12:30 av 1:45:00"), volymen läses i procent och spelarens läge (*Pausad*, *Spelar*, *Laddar…*, volym, ljud av/på, undertexter) sägs av en sparsam live-region. Nya kortkommandon `c` (undertexter av/på) och `<`/`>` (hastighet); ?-dialogen visar allt, även kortmenyn (Shift+F10/Menu), TV-guiden och fotona. Kortmenyn lämnar fokus där det var. **Mitt konto → Tillgänglighet** (per enhet): textstorlek 100–200 % (all text i `rem`, följer även webbläsarens egen textstorlek; menyradens sidflikar flyttar till menyerna vid stor text), *Minska rörelse* och *Hög kontrast* utöver systemets val. `prefers-contrast: more` och Windows högkontrast (`forced-colors`) har egna stilar: fokus, valda flikar och förlopp ritas med systemfärger. **Undertexter enligt FCC:** storlek (nu upp till 200 %), typsnitt (även kapitäler och jämnbred), åtta textfärger, kantlinje (kontur, skugga, upphöjd, nedsänkt), bakgrund (ingen, halvgenomskinlig, täckande) i fyra färger och placering – i spelaren och under Mitt konto; tidigare val följer med. **Syntolkning:** *Mitt konto → Uppspelning → Syntolkning* väljer ljudspåret med ljudbeskrivning (`visual_impaired`, "Syntolkning", "AD") på samma språk när filmen har ett – i webben, apparna och Chromecast (nytt fält `audioDesc` i `/api/me/playback-prefs`, bara tillägg). Ny automatisk granskning `test/web-a11y.test.js` (eget skript utan beroenden i `test/helpers/a11y-audit.js`): namn, alt-text, rubriker, landmärken, aria-referenser, roller, tabindex, kontrast mot beräknad bakgrund, klickytor (2.5.8), fokusordning och synlig fokus med riktiga Tab-tryck, dialogernas fokusfälla – över alla vyer vid 375 och 1280 px och i TV-läge, med 200 % text, forced-colors och minska rörelse
- **Snabbstart när arraydiskarna sover** (Unraid-specifikt): början av det som troligen spelas härnäst – *Fortsätt titta* (även platsen där man slutade), nästa och nästnästa avsnitt i serier som hushållet tittar på och nyligen tillagt – kopieras till en mapp på cache-poolen/SSD:n tillsammans med filens index (MP4 med `moov` sist, slutet av MKV). Filmen startar då direkt i stället för efter 5–15 s, och läsningen går sömlöst över till originalfilen när disken vaknat: direktuppspelning får de cachade byte-intervallen med Range medan filen öppnas parallellt, och ffmpeg (remux/omkodning från början) får en sammansatt ström av cachen och filen. Kopieringen sker bara när disken ändå är vaken (I/O-räknarna i `/sys/block`, `hdparm -C`, annars efter skanning/uppspelning i samma mapp eller serie), högst 40 MB/s, en titel i taget och inom storleksgränsen (standard 20 GB, minst 1 GB lämnas ledigt). En kopia kastas när filen ändras – även mitt i en uppspelning. **Väckning i förväg:** titelsidan (serie: nästa avsnitt), pekaren på ett korts Spela och `/playback` läser några kilobyte av filen i bakgrunden. Ny panel under *Administration*: på/av, mapp, storlek, använt, träffgrad, väckningar, cachade titlar, *Fyll nu* och *Töm cachen*. Nytt valfritt fält *Snabbstart (startcache)* (`/prestart`) i Unraid-mallarna; miljövariablerna `PRESTART_DIR`, `PRESTART_MAX_GB`, `PRESTART_SECONDS`, `PRESTART_MBPS`, `PRESTART_AWAKE_MIN`. Nya endpoints `POST /api/items/:id/wake`, `GET/PUT /api/ops/prestart`, `POST /api/ops/prestart/clear` och `POST /api/ops/prestart/fill`
- **Hälsokontroll av biblioteket**: ett bakgrundsjobb med lägsta prioritet (pausar medan något spelas eller kodas om, syns i aktivitetspanelen) hittar trasiga och avkortade filer, avkodningsfel (stickprov), ljud ur synk, felmärkta ljud- och undertextspråk (undertextens text jämförs med vanliga ord), SD när resten av biblioteket är 1080p, dubbletter, saknade avsnitt i säsonger och för hög bithastighet. Bara nya och ändrade filer kontrolleras (mtime/storlek). Nya adminvyn *Hälsokontroll* (`#/health`) med filter per typ och bibliotek och åtgärderna *Ny version…* (Radarr/Sonarr söker, valfritt med spärr av den nuvarande releasen), *Be Sonarr söka* (saknade avsnitt), *Rätta språk…* (används av uppspelningen, förvalen och filtren i alla appar – filen skrivs aldrig om) och *Ignorera*. Nya tabeller `health_files`, `health_issues`, `lang_overrides`; nya admin-endpoints `/api/admin/health*`; miljövariablerna `HEALTH` och `HEALTH_SAMPLES`. Sonarrs sökning efter saknade avsnitt hittar nu serien även på sökvägen när TMDB-id saknas
- **Musikspelaren i webben: glapplöst, övertoning och jämn ljudnivå per spår eller album.** Låtarna hämtas och avkodas i förväg och nästa låt startar på exakt rätt sampel (Web Audio) – livealbum, klassiskt och mixade skivor spelas utan hack mellan spåren. Kodarens fördröjning och utfyllnad tas bort: servern läser den ur filhuvudet (MP3 med LAME/Xing-taggen, AAC i M4A med iTunSMPB eller redigeringslistan, FLAC, Opus och Vorbis) och webbläsaren skär bort det som blir över – Chromium gör det redan för MP3, andra webbläsare inte. **Övertoning** 2–12 sekunder (lika effekt), smart: aldrig mellan låtar som går ihop på samma album, halva längden när låten slutar i kort tystnad och ingen alls när den redan slutar i tystnad (då kortas bara pausen till en halv sekund). Servern mäter tystnaden i början och slutet av varje låt med ffmpeg i bakgrunden (lägsta prioritet, pausat medan video omkodas, cachat). **Jämn ljudnivå** med lägena *Spår*, *Album* och *Av* – albumläget använder albumets ReplayGain/R128-tagg, annars räknar servern fram albumets nivå ur låtarnas (även de som mätts med ffmpeg); toppvärdet hindrar att något klipps och en begränsare strax under 0 dBFS tar resten. Inställningarna finns under ⚙ i musikspelaren och under *Mitt konto → Lyssning* och sparas på kontot. Långa spår (över 20 minuter), ljudböcker, poddar, Chromecast och Safari på iPhone/iPad spelar som förut (där är glapplöst och övertoning av; ljudnivån följer med där den gjorde det förut). Servern (bara tillägg): `albumPeak` och `gapless` (`sampleRate`, `samples`, `skip`, `pad`, `silenceStart`, `silenceEnd`) i spårlistorna och `albumGain` även när bara spårens nivå är känd; `normMode`, `gapless` och `crossfade` i `/api/me/listening`; `gl=1` på `/api/music/tracks/:id/stream` ger FLAC när låten måste kodas om. Nya kolumner `tracks.gl`, `tracks.rg_album_peak`, `albums.rg_gain`, `albums.rg_peak` och `listen_prefs.norm_mode`/`gapless`/`crossfade` (tabellen skapas nu i `db.js`); miljövariabeln `MUSIC_GAPLESS` (0 = ingen analys)
- **Google TV-appen: bitström, HDR och bildfrekvens som i Kodi/Infuse.** Appen frågar Media3 vilka format förstärkaren/soundbaren tar emot som bitström (HDMI/eARC) och berättar det för servern: Dolby Digital, Dolby Digital Plus med Atmos (E-AC-3 JOC), DTS/DTS-HD och Dolby TrueHD spelas då orört direkt ur filen i stället för att konverteras till E-AC-3 eller AAC. Byter du ljudspår i en direktuppspelad film väljs spåret i spelaren utan omstart och utan remux (formatet som enheten inte klarar går fortfarande via servern). HDR skickas bara när TV:n visar just den typen (HDR10, HDR10+, HLG, Dolby Vision) och enheten har en 10-bitarsavkodare – annars tonmappar servern som förut; Dolby Vision kräver en Dolby Vision-avkodare (annars spelas HDR10-baslagret). **Automatisk bildfrekvensväxling** under *Inställningar → Bild och ljud på TV:n*: *Av* (standard), *Bara bildfrekvens* eller *Bildfrekvens och upplösning* – TV:n byter till filmens frekvens (23,976 → 23,976/47,952 Hz, 25 → 50 Hz …) medan spelaren väntar, och tillbaka när du slutar titta. Inställningssidan visar vad TV:n och förstärkaren klarar. Servern (bara tillägg): `atrack=1` (klienten väljer ljudspår själv – annat spår än standard ger direktuppspelning) och `hdrt=` (skärmens HDR-typer) i `/api/items/:id/playback`
- **Repliksökning**: sök på en replik – *"I'll be back"*, *"jag är din far"* – under den nya fliken *Repliker* i sökningen och hoppa direkt till scenen. Varje träff visar titel, avsnitt, tidpunkt, repliken med markerad träff, repliken före och efter och en bild från spolningsbilderna; klick spelar från två sekunder före repliken. Textundertexterna (externa och nedladdade `.srt/.ass/.vtt` och upp till tre inbäddade textspår per fil) indexeras i bakgrunden efter skanningen med SQLite FTS5 – bara nya och ändrade, inbäddade spår med lägsta prioritet och pausat medan video omkodas, och jobbet syns i aktivitetspanelen. Borttagna undertexter och titlar försvinner ur sökningen; undertextsynken läggs på vid sökningen. Behörighet som för all sökning (bibliotek, åldersgräns). Utan FTS5 används en enklare sökning. Nytt `GET /api/search/lines?q=`, nya tabeller `sub_index`, `sub_lines` och `sub_fts`, miljövariabeln `SUBINDEX` (0 = av)
- **IPTV** (som TiviMate): **flera källor samtidigt** – M3U-listor och **Xtream Codes-konton** (inloggningen prövas, kontots giltighet och anslutningar visas, lösenordet lämnas aldrig ut). Xtream ger även **filmer och serier** som egna hyllor per kategori med sökning, handling, avsnitt per säsong och *Fortsätt titta* (MP4 spelas direkt med spolning, annat via ffmpeg). **Flera XMLTV-guider** (även gzip) i prioritetsordning – källans, Xtream-serverns, listans `url-tvg` och gemensamma – utan dubbletter, med tidsförskjutning och schemalagd uppdatering per källa. M3U-tolken klarar `#EXTVLCOPT` (User-Agent/Referer), `|User-Agent=…` i adressen, `#KODIPROP`, `#EXTGRP`, catch-up-attributen och fientliga listor (egen läsare i linjär tid, tak på antal och längd). **TV-guide i rutnät** (`#/epg`): tusentals kanaler (bara det som syns ritas), grupper, favoriter per profil, dagar bakåt för catch-up, linje för nu, programruta med *Titta*, *Från början*, *Spela*, *Påminn mig* och *Spela in* – med piltangenter/fjärrkontroll och touch. **Catch-up** med Kodis lägen (default, append, shift, flussonic, xc) och platshållare; spolning utanför det som hämtats startar om från den tidpunkten. **Kanalhantering** (`#/iptvadmin`): byt namn, nummer, grupp och logotyp, dölj kanaler och hela grupper, ordning, guide-id och åldersgräns – kvar efter varje uppdatering. **Barnprofiler** ser kanaler, guide och filmer inom sin åldersgräns (kanalens eller gruppens; vuxengrupper får 18 automatiskt) – förut ingen live-TV alls. **Stabilitet:** reservström från samma kanal i en annan källa, automatisk återanslutning när bilden står still, tidsgräns mot källor som slutar svara, en ledig-tittad anslutning lämnas över vid kanalbyte (leverantörer med en anslutning), förstart av nästa kanal, kanalbyte med ▲/▼, Page Up/Down, Channel Up/Down och sifferknappar. Uppspelning som inte går att avkoda ger besked i stället för en evig slinga. **Säkerhet:** adresser i listorna får inte gå till `localhost`/länklokalt/metadatatjänsten (hemnätet valbart per källa), tids- och storleksgränser även för uppackad gzip, Xtream-inloggningen maskeras i fel och administrationen. Nya tabeller `iptv_sources`, `iptv_guides`, `channel_ext`, `iptv_groups`, `channel_favorites`, `iptv_reminders`, `iptv_vod`, `iptv_episodes`, `iptv_vod_progress`; nya endpoints under `/api/iptv/*` (docs/api.md); nytt fält `iptvVod` i `/api/status`. Miljövariabeln `IPTV_ALLOW_PRIVATE`
- **ffmpeg 7.1 och HEVC/AV1 vid omkodning:** Docker-imagen bygger nu på Debian 13 (trixie) med Debians ffmpeg 7.1 för amd64 och arm64 (förut 5.1) – från Debians signerade paketförråd, inget eget förråd eller egen nyckel (jellyfin-ffmpeg valdes bort av det skälet; dess `tonemap_cuda` används om det finns). Imagen har också Mesas Vulkan och, för amd64, oneVPL-körmiljön för Quick Sync. Vid start provar servern vad ffmpeg faktiskt klarar (`server/ffcaps.js`) i stället för att gå på versionen, så en äldre ffmpeg fungerar som förut. **HEVC och AV1 ut:** när webbläsaren kan avkoda det (`tc=hevc,av1` från webbspelaren) och grafikkortet kan koda det (`hevc/av1_nvenc`, `hevc/av1_vaapi`, `hevc/av1_qsv`) blir omkodningen HEVC eller AV1 i fMP4 i stället för H.264 – samma segmentrutnät, IDR först, inga B-bilder, 8 bitar BT.709 – med 40–50 % lägre bithastighetstak för samma kvalitet (märks mest utanför hemmet, även i ABR). Med processorn (x265/SVT-AV1) bara om administratören väljer det under *Administration → Omkodning* (eller `TRANSCODE_VCODEC=cpu`); *Alltid H.264* finns också. Varje kodare provkörs vid start med tvingade nyckelbilder (SVT-AV1 i ffmpeg 5.1/6.1 struntar i dem och väljs bort). Fallerar kodaren byter sessionen till H.264, kodaren används inte igen, och webbspelaren laddar om med H.264 vid ett avkodningsfel. Appar och Chromecast skickar inte `tc` och får H.264 som förut. **HDR-tonmappning på grafikkortet** i GPU-kedjan: NVIDIA med `tonemap_cuda` (jellyfin-ffmpeg), libplacebo (Vulkan) eller `tonemap_opencl` på den nedskalade bilden, Intel/AMD med libplacebo via `hwmap` (annars `tonemap_vaapi` som förut), och libplacebo/OpenCL i kedjor med processorfilter (inbränning, QSV). Varje väg provas vid start och stängs av om en körning misslyckas; till sist processorn. **Dolby Vision profil 5** får rätt färger med libplacebo på ett grafikkort (RPU-metadatan). Vulkan i programvara (lavapipe) används aldrig – den klarade 3 bilder/s i 1080p. **HEIC** i fotobiblioteket fungerar nu med imagen, och iPhonens rutnät av bildrutor sätts ihop till hela bilden (ffmpeg 7.1 läser rutorna men sätter inte ihop dem – miniatyren blev annars bara övre vänstra rutan). Nya fält (bara tillägg): `vcodec` i `/api/items/:id/playback`, `transcodeVcodec` och `transcode` i `/api/settings`; ny parameter `tc` (se `docs/api.md`). Nya miljövariabler `TRANSCODE_VCODEC`, `X265_PRESET`, `SVTAV1_PRESET`, `GPU_TONEMAP`; `TONEMAP` tar även `bt2390`. Testsamlingen kör HEVC/AV1-profiler och CI kör den mot både ffmpeg 7.1 (trixie) och 5.1 (bookworm)
- **Automatisk synk av undertexter**: *Synka automatiskt* under ⚙ i spelaren för externa och nedladdade undertexter. Servern läser ljudspåret med lägsta prioritet, hittar talet (energi per 10 ms) och jämför det med replikerna – grovt och sedan fint, ±3 minuter – och provar samtidigt de vanliga bildfrekvensfelen (25 ↔ 23,976, 25 ↔ 24, 24 ↔ 23,976). Resultatet visas med förlopp ("flyttad −2,5 s · takt 25 → 23,976 bilder/s") och kan ångras. Finjustering med −/+ (nu även 0,1 s) kan sparas för alla. Justeringen sparas per undertextfil och läggs på av servern, så även apparna och Chromecast får rätt tider. Nedladdade undertexter från OpenSubtitles synkas direkt i bakgrunden (*Synka nedladdade undertexter mot ljudet automatiskt* under Mitt konto → Uppspelning, på från början). Talet cachas per fil och ljudspår.
- **Bättre inspelning (DVR) än Plex och Jellyfin:** serieinspelningar med regler – kanal, veckodagar, tidsfönster (även över midnatt), *Bara nya avsnitt* (avsnittsnummer/undertitel, guidens nytt-flagga när avsnittsinfo saknas, redan inspelat eller **redan i seriebiblioteket**), *Behåll senaste N* (aldrig de som markerats *Behåll alltid*), prioritet, egna marginaler, format och omkodning per regel, paus – och en förhandsvisning av vilka sändningar regeln spelar in och varför. **Konflikter i förväg:** en simulering av tunrarna visar vilka bokningar som börjar sent, avbryts eller missas, vad de krockar med och andra sändningar av samma avsnitt (*Flytta*); serieinspelningar väljer och flyttar själva till en sändning som får en tuner, och en inspelning med högre prioritet tar tunern från en med lägre (det inspelade sparas). **Titta medan den spelas in** (HLS av den växande filen, hela det inspelade går att spola i – även i apparna, som får en `.m3u8`-adress från `/play`). Efterbearbetning till MP4, MKV (alla ljudspår och undertexter) eller orörd TS, valfri omkodning, metadata i filen och NFO bredvid, med namn som skannern känner igen (`Serie/Season 01/Serie - S01E02 - Titel`) – lägg till mappen i seriebiblioteket så hamnar inspelningarna under rätt serie. Inspelningsvyn har flikar (Kommande, Pågår, Inspelat, Serier, Konflikter) och diskutrymme med uppskattat behov för veckan. Reklamavbrotten blir kapitel i spelaren. Nya endpoints `GET /api/dvr/conflicts`, `POST /api/dvr/rules`, `POST /api/dvr/rules/preview`, `PUT /api/dvr/rules/:id`, `PUT /api/dvr/recordings/:rid`, `POST /api/dvr/recordings/:rid/swap`, `GET /api/dvr/recordings/:rid/live.m3u8`; nya fält (bara tillägg) i `/api/dvr`. Tabellerna `dvr_rules`/`recordings` skapas och migreras nu i `db.js` (nya kolumner `priority`, `pad_before`, `pad_after`, `format`, `transcode`, `days`, `time_from`, `time_to`, `skip_library`, `enabled`, `is_new`, `keep_forever`). Rättat: *Stoppa* på en inspelning vars ström stått still avslutade aldrig ffmpeg
- **Offline i webbappen**: *Spara offline* för filmer, avsnitt (även en hel säsong), album och ljudböcker – i kortmenyn ⋮, på titelsidan, albumsidan och ljudbokssidan. Kvalitet: *Original* när webbläsaren kan spela filen som den är, annars 1080p/720p/480p via serverns befintliga offline-omkodning. Filerna sparas i webbläsarens Cache Storage i bitar om 16 MB, med kö (en flik i taget), paus, återupptagning med Range där den avbröts, borttagning, `navigator.storage.persist()` och kontroll av utrymmet. Nya vyn *Nedladdat* (användarmenyn och *Mer*) visar använt utrymme och kvot och har en egen spelare som fungerar helt utan server (undertexter, nästa avsnitt, ljudbokens kapitel och hastighet). Service workern sparar sidan och startar appen i *Nedladdat* när servern inte svarar; nedladdningarna rensas aldrig vid uppdatering. Position som sparats offline skickas när servern svarar igen, med `at` så att ett senare framsteg från en annan enhet vinner. Utloggning döljer det sparade offline. Nya endpoints `GET /api/music/albums/:id/offline` och `GET /api/audiobooks/book/:id/offline` (kräver rätten att ladda ner); tillägg: `q=src` och `subs=1` i `/api/items/:id/offline`, `at` i `POST /api/items/:id/progress` och `POST /api/audiobooks/book/:id/progress`. Apparnas anrop är oförändrade
- **Redigera metadata och bilder med lås per fält** (som Plex, bättre): *Redigera* på titelsidan och i kortmenyn ⋮ öppnar en dialog med flikarna *Allmänt*, *Bilder* och *Avancerat*. Ändra titel, sorteringstitel, originaltitel, år, premiärdatum, tagline, beskrivning, genrer (med förslag från biblioteket), studio, åldersgräns och betyg – för avsnitt titel, beskrivning, säsong och avsnittsnummer. Varje fält har ett lås 🔒; ett ändrat fält låses automatiskt och skrivs aldrig över av *Uppdatera metadata*, NFO-filer, omskanning eller flytt av versioner (en utlösare i databasen lägger tillbaka låsta värden, vilken väg det än kommer från). **Bilder:** alla TMDB:s affischer, bakgrunder, logotyper, säsongsaffischer och stillbilder (svenska, engelska och utan text först) i ett rutnät – välj en –, eller ladda upp en egen (JPEG, PNG eller WebP, högst 15 MB, `IMAGE_UPLOAD_MAX_MB`; avkodas och konverteras med ffmpeg, logotyper behåller genomskinligheten). Vald eller uppladdad bild låses mot omskanning och lokala filer tills *Återställ till automatisk*. Platshållarfärg och nedskalade varianter räknas om. TMDB:s **logotyp** och **tagline** hämtas nu automatiskt och visas på titelsidan. Nya admin-endpoints `GET/PUT /api/items/:id/metadata`, `GET/POST/PUT/DELETE /api/items/:id/images/:type`; nya fält (bara tillägg) `tagline`, `logo` och `originalTitle` i `/api/items/:id`, bildtypen `logo` i `/api/image/:id/:type` (PNG). Nya kolumner `items.locked`, `items.img_locked`, `items.logo`, `items.tagline`. Rättat: *Uppdatera metadata* ersatte en lokal miniatyr (`<film>-thumb.jpg`) med en bild ur filmen
- **Snabbare första sidladdning:** startsidan laddar bara sina egna 15 moduler (förut 48) – spelaren, ljudspelaren, musiken, ljudböckerna, sökningen och övriga sidor hämtas med `import()` när startsidan visats, när muspekaren eller fokus når ett kort eller en länk, eller när sidan öppnas. En direktlänk hämtar sidans alla moduler parallellt i stället för en importnivå i taget (servern lägger beroendena i `index.html`). Startskriptet hämtar startsidans alla hyllor och titeln vid en direktlänk före modulerna, med hög prioritet. Mätt i Chromium med 100 ms fördröjning: första kortet efter 0,6 s i stället för 1,25 s utan cache; en direktlänk till en titel 0,7 s i stället för 1,4 s; med service worker och startsidan från förra besöket 0,20 s i stället för 0,23 s; Spela → bild oförändrat (±20 ms). *Spela på…* och Chromecast startar när sidan är ritad
- **Egna betyg** (som Plex, men även för avsnitt och med halva stjärnor): 1–5 stjärnor per profil för filmer, serier, avsnitt, album och låtar – på titelsidan (klick, piltangenter eller 1–5 var som helst på sidan), i kortmenyn ⋮, på albumsidan och i låtarnas ⋮. Sortera biblioteket på *Mitt betyg* och filtrera på lägsta eget betyg eller betygsatt/inte betygsatt (även i smarta samlingar, som då räknas med tittarens betyg). Smarta spellistor har *Mitt betyg* och *Mitt albumbetyg*. Betygen skickas till Trakt när kontot är kopplat (och vid varje synk), och musikappar kan sätta och visa dem (Subsonic `setRating`/`userRating`, heltal). Barnprofiler betygsätter bara det de får se. Nya tabeller `item_ratings`, `album_ratings`, `track_ratings`; nya endpoints `PUT /api/items/:id/rating`, `PUT /api/music/albums/:id/rating`, `GET/PUT /api/music/tracks/:id/rating`; nytt fält `userRating` (bara när det finns) och filterparametrarna `myRatingMin`, `rated`, `sort=myrating`
- **Extramaterial** (som Plex): `Featurettes/`, `Behind The Scenes/`, `Deleted Scenes/`, `Interviews/`, `Scenes/`, `Shorts/`, `Extras/` och `Other/` i filmens eller seriens mapp – och Plex-suffixen `-featurette`, `-behindthescenes`, `-deleted`, `-interview`, `-scene`, `-short`, `-other` – blir extramaterial kopplat till titeln i stället för att hoppas över. Titelsidan får hyllan *Extramaterial* grupperad per typ; varje fil spelas med en token som bara gäller den och med huvudtitelns åldersgräns, och klarar webbläsaren inte formatet gör servern om den (`?mp4=1`). Mappar med de namnen direkt i biblioteksmappen och hemvideobibliotek behandlas som förut, raderingsskyddet gäller extramaterialet, och bio-läget väljer fortfarande bara trailers. Tabellen `trailers` har fått `kind` och `title` (flyttad till `db.js`); `/api/items/:id` har nya fältet `extras`
- **Temamusik** (som Plex/Jellyfin): `theme.mp3` eller `theme.m4a` i seriens eller filmens mapp spelas svagt (25 %), tonas in och ut och tystnar när man lämnar sidan eller något annat börjar spela. Aldrig om något annat redan spelar och aldrig innan man rört sidan (webbläsarens autoplay-spärr). Val per profil under *Mitt konto → Temamusik* (standard på för serier, av för filmer). Nya kolumner `items.theme` och `users.theme_music`; nya endpoints `GET /api/items/:id/theme` och `GET/PUT /api/me/theme-music`; nytt fält `theme` i `/api/items/:id`
- **Snabbare sidladdning:** startsidan visas direkt från förra besöket och uppdateras tyst när servern svarat (sparad per profil i webbläsaren, tas bort vid utloggning). Varje fil i webbappen har nu en egen innehållshash i adressen, så en uppdatering hämtar bara de filer som faktiskt ändrats i stället för alla. Googles Cast-bibliotek och aktivitetsindikatorn laddas först efter att sidan visats. I mätning med 100 ms fördröjning: återbesök 480 → 320 ms till första kort (utan service workerns cache, som gör det snabbare än så)
- **Filter, sortering och smarta samlingar för filmer och serier**: filterpanel med genre (någon/alla), decennium/årsintervall, lägsta betyg, längd, upplösning, HDR/Dolby Vision, ljud (stereo/surround/Atmos/DTS:X), ljud- och undertextspråk, osedda/påbörjade/sedda, nyligen tillagda, åldersgräns, samling och – för serier – status och antal säsonger. Aktiva filter som chips, sortering på titel/år/betyg/tillagd/senast sedd/längd/blandat med stigande eller fallande, filtret sparas per bibliotek och står i adressen (`#/lib/1?…`) så att länken går att dela. **Blanda** spelar en slumpad titel (serie → slumpat avsnitt) ur filtreringen eller en samling. **Spara som smart samling:** en egen samling vars innehåll räknas fram vid varje visning (kan delas och visas på startsidan). Biblioteket laddas i sidor om 300 kort i webben. Servern: `/api/libraries/:id/items` tar emot de nya parametrarna (vitlistade, parametriserade – de gamla `sort`/`filter`/`limit`/`offset`/`collections` fungerar som förut) och har nya fält `query` och `total`; nya `GET /api/libraries/:id/facets`, `GET /api/libraries/:id/shuffle` och `GET /api/custom-collections/:cid/shuffle`; `smart: { library, query }` när en egen samling skapas/ändras (nya fält `smart`, `library`, `query`). Skannern sparar ljudspårens profil (Atmos) – nya kolumner `items.f_*` (ljud-/undertextspråk, kanaler, Atmos) räknas fram i bakgrunden, `custom_collections.kind`/`def`
- **Fotobibliotek**: ny bibliotekstyp *Foton* för JPEG, PNG, WebP, GIF, HEIC/HEIF och videoklipp från telefoner (MOV/MP4/M4V/3GP). **Tidslinje** per år, månad och dag (dagar med få foton delar rad) med virtuellt rutnät – bara det som syns ritas och fotona hämtas per månad, så 50 000 bilder rullar lika snabbt som 50 – årslist till höger och månadsetikett vid snabb rullning. **Album** = mapparna (omslag, antal, datum). **Favoriter** per profil. **Den här dagen**: foton från dagens datum tidigare år, även som hylla på startsidan (*Den här dagen i dina foton*, kan flyttas/döljas under *Anpassa startsidan*). **Helskärm** med svep och piltangenter, zoom (hjul, nyp, dubbelklick/dubbeltryck, +/−), information (datum och tid, kamera, objektiv, bländare/slutartid/ISO/brännvidd, storlek och GPS-koordinater som text – inga kartor eller externa tjänster), ladda ner originalet (rättigheten *nedladdning* gäller) och **bildspel** med övertoning, valbart tempo, blandad ordning och valfri musik ur musikbiblioteket (smarta listor och egna spellistor). Videoklippen spelas i den vanliga spelaren. EXIF läses i ren JS (datum/tid, orientering, kamera, exponering, GPS) och orienteringen tillämpas på miniatyrerna; miniatyrer (förgjorda i 320 px, upp till 2560 px i helskärm) och platshållarfärg görs i bakgrunden och väntar medan video omkodas. **Barnprofiler** ser inte fotobibliotek om inte administratören väljer *Barnprofiler får se fotona* på biblioteket (foton har ingen åldersgräns). Biblioteksbehörigheten per användare gäller som för allt annat, och raderingsskyddet (saknad/tom mapp, mer än hälften borta) gäller även foton. **HEIC** kräver ffmpeg 7.1 eller senare – Docker-imagen har Debians ffmpeg 5.1, så HEIC-filer hoppas över med en tydlig varning i skanningen (exportera som JPEG eller välj *Mest kompatibel* på iPhonen). Databasen: `libraries.type` tillåter `photo` (tabellen byggs om med alla rader och kolumner, `user_version` 6), ny kolumn `libraries.kids`, nya tabeller `photos` och `photo_favorites`. Nya endpoints under `/api/photos/*`; `/api/home` har det nya fältet `photoMemories` (bara webben). Fotobibliotek listas inte i `/api/libraries` för apparna (de känner inte till typen)
- Rättat: efter byte av kvalitet, ljudspår, nattläge/tydligare dialog (Safari) eller inbränd undertext blev filmen stående tills man pausade och startade igen. Den spelar nu vidare av sig själv – och en pausad film förblir pausad
- **Mycket bättre matchning av serier, barnfilm och tecknat:** tolkningen av filnamn har flyttat till `server/parse.js` och klarar svenska språk- och releasetaggar (*svenskt tal*, *Dubbad*, *SWEDiSH*, *Sv*, `[1080p]`, `(Disney)`, *Disney Klassiker 32 –*), id i namnet (`{tmdb-…}`, `[imdbid-…]`, `[tvdbid-…]`), MakeMKV-namn, *Säsong 2 Avsnitt 5*, *S2 A5*, *Del 4 av 20*, *Lucka 5*, `[1x01]`, `06 - Titel` i säsongsmappen, *Specials*/*Extra*, säsongspaket, kategorimappar som `Barn/Bluey/…` och datumavsnitt (matchas mot TMDB:s sändningsdatum). Ny matchning (`findMatch` i `server/match.js`): svenska och engelska sökningar med och utan år, TMDB:s alternativa titlar, omskrivningar för *och/and/&*, romerska siffror och undertitlar, och likvärdiga träffar avgörs av barnbibliotek/tecknat (animerat först), filmens längd, land och säsongs-/avsnittsantal. Mätt på en korpus med 373 namn mot en låtsas-TMDB: rätt TMDB-träff 88,5 % → 100 %, titeltolkning 91,2 % → 100 % (`test/match-corpus.test.js`). Omatchade titlar försöker igen en gång efter uppgraderingen. *Administration → Omatchade titlar* listar filnamn och tolkad titel med *Matcha* och *Försök matcha omatchade igen*; nya admin-endpoints `GET /api/unmatched` och `POST /api/unmatched/retry`. En serie vars mappnamn tolkas annorlunda nu (t.ex. `Barn/Bluey` → *Bluey*) byter namn och behåller metadata, låsning och Min lista
- Rättat: *Uppdatera metadata* på en låst titel (*Fel titel?*) kunde söka fram en annan titel
- **Omkodningen drar mycket mindre processor, särskilt 4K och HDR med grafikkort:** med NVIDIA och Intel/AMD (VAAPI) stannar bilderna nu på grafikkortet hela vägen – avkodning, nedskalning och färgkonvertering – i stället för att varje bild hämtades till processorn för skalning (som en 4K-bild). HDR med NVIDIA skalas ner på grafikkortet innan tonmappningen, så processorn tonmappar en fjärdedel så många bildpunkter. Testas vid start; fungerar det inte används processorfiltren automatiskt (`GPU_FILTERS=0` stänger av)
- Omkodningen ligger nu högst ~70 s före tittaren (förut upp till 4 minuter), som Plex – processorn arbetar inte i onödan med minuter som kanske aldrig ses
- Bakgrundsjobb (förhandsbilder, intro-detektering, platshållarfärger) körs med lägsta processor- och diskprioritet
- **Uppspelningsval per konto** (som Plex, sparade på servern): under *Mitt konto → Uppspelning* väljer var och en föredragna ljudspråk i ordning (originalspråk = filens förvalda spår; kommentarsspår och syntolkning väljs aldrig automatiskt), undertextläge *Av* / *Bara tvingade* / *När ljudet är på ett annat språk än mina språk* / *Alltid*, undertextspråk och om SDH ska föredras eller undvikas, automatisk överhoppning av intro, sammanfattning och eftertexter (nästa avsnitt) med nedräkningen *Hoppar över intro… Avbryt*, nästa avsnitt automatiskt med vald nedräkning och standardkvalitet hemma och utanför hemmet (inom administratörens tak). Servern väljer spåren: `/api/items/:id/playback` spelar det föredragna ljudspåret och kvaliteten när klienten inte valt själv (apparna får det direkt) och har nya fält `defaultAudio`, `defaultSub`, `autoSkip` och `autoNext`; `/api/items/:id` har `defaultAudio`/`defaultSub`. Nytt `GET/PUT /api/me/playback-prefs`. Webbläsarens gamla undertextspråk och kvalitet flyttas till kontot en gång; kvalitet som väljs under ⚙ gäller resten av besöket. Skannern märker kommentarsspår och ljudbeskrivning (ffprobes `comment`/`visual_impaired`) vid nästa analys – till dess känns de igen på spårets titel
- Rättat: ett ostängt `@media`-block i `style.css` gjorde att stilarna för bio-läget, castpanelen, Utvalt, Anpassa startsidan och hemvideor bara gällde på smala skärmar (ett test kontrollerar nu klamrarna)
- **Musikmetadata och låttexter från nätet**: artistsidan får stor bild (bakgrund med Fanart.tv-nyckel), biografi från Wikipedia (svenska först) som fälls ut, född/bildad, ursprung, genrer, *Populärt* (fem, *Visa fler*), album uppdelade i Album/EP/Singlar/Livealbum/Samlingar (MusicBrainz, annars gissat på antal låtar och längd), *Liknande artister*, *Relaterade artister* (MusicBrainz-relationer och Last.fm) och länkar; albumsidan får beskrivning och typ. Hämtas i bakgrunden efter musikskanningen – MusicBrainz matchas på namn och albumtitlar (hellre ingen träff än fel artist), högst ett anrop per sekund med User-Agent och kontaktadress, fasta värdar, tids- och storleksgräns. `artist.jpg` i artistens mapp går före bilderna från nätet. **Fel artist?** för administratören. **Synkade låttexter från LRCLIB** när låten saknar egen `.lrc`/tagg (i webben och musikappar, cachade i databasen, valfritt i förväg). Subsonic: `getArtistInfo2`/`getArtistInfo`/`getAlbumInfo2`/`getAlbumInfo` med biografi, MusicBrainz-id, signerade bildadresser och liknande artister; artistens omslag är artistbilden. Nya tabeller `artist_meta`, `album_meta`, `track_lyrics`; nya endpoints `GET /api/music/artists/:arid/image` och `/backdrop`, `GET/POST /api/music/artists/:arid/match` och `GET/PUT /api/music/meta` (admin), `GET /api/music/pubimg/:kind/:id/:sig`; nya fält (bara tillägg) `info`, `image`, `backdrop`, `related` och albumens `type` i `/api/music/artists/:arid`, `type`/`info` i `/api/music/albums/:aid`, `image` i artistlistan och `source: 'lrclib'`/`instrumental` i låttexten. Miljövariablerna `MUSIC_METADATA`, `MUSIC_LYRICS_ONLINE`, `MUSIC_LYRICS_BACKGROUND`, `MUSIC_META_CONTACT` och `FANART_API_KEY`
- **Lokal metadata från Kodi/Jellyfin (NFO och bilder)** (som Plex/Jellyfin/Kodi): `movie.nfo`/`<film>.nfo`, `tvshow.nfo` och `<avsnitt>.nfo` läses – titel, originaltitel, sorteringstitel, år, beskrivning, betyg, åldersgräns (mpaa/certification), genrer, studio, premiärdatum, säsong/avsnitt och TMDB/IMDb/TVDB-id. Ett id i NFO:n ger exakt matchning mot TMDB, och NFO:ns värden går före TMDB:s. Lokala bilder (`poster.jpg`, `folder.jpg`, `<film>-poster.jpg`, `fanart.jpg`, `backdrop.jpg`, `season01-poster.jpg`, `<avsnitt>-thumb.jpg` …) används före TMDB:s, får platshållarfärg och mindre varianter, och byts när filen ändras. Inställningen *Använd NFO* per bibliotek (på från början). NFO-filerna tolkas utan XML-motor, med storleksgräns och utan entiteter från DOCTYPE.
- **Flera mappar per bibliotek:** lägg till och ta bort mappar och byt namn under *Administration → Bibliotek → Ändra…* (och i installationsguiden: *I Filmer* lägger en föreslagen mapp i ett befintligt bibliotek). Raderingsskyddet gäller varje mapp för sig – en avmonterad disk tar aldrig bort något, inte heller från bibliotekets andra mappar. Filbevakning, webhooks från Sonarr/Radarr och diskövervakningen gäller alla mappar. `/api/libraries` har nya fälten `paths`, `nfo` och `home_video`; `path` är fortfarande den första mappen.
- **Hemvideor / andra videor:** inställning för filmbibliotek – ingen TMDB, titel från filnamnet, datum från filens inspelningstid (`creation_time`) eller filens tid, mapparna som navigering med brödsmulor (`2023 › Midsommar`) och sortering på datum. Klipp med samma namn i olika mappar blir inte versioner av varandra, och ett flyttat klipp behåller framsteget. Installationsguiden föreslår mappar som heter t.ex. *Hemvideo* som hemvideor.
- Rättat: kryssrutorna *Anime* och *Hemvideor* i *Lägg till bibliotek* visades för alla bibliotekstyper
- **Ljudanalys och låtradio**: servern analyserar musiken i bakgrunden – tempo, energi, dynamik, klang, tolv frekvensband, andel tal och ungefärlig tonart – med ffmpeg och ren JS (egen FFT, analysen i en egen tråd), lägsta CPU- och diskprioritet, en låt åt gången som standard och paus medan video omkodas. Fortsätter där den slutade efter omstart och analyserar om ändrade filer. **Starta låtradio** från en låt (⋮-menyn och ljudspelarens 📻), ett album eller en artist: kön fylls på av sig själv, blandar artister, upprepar inget och glider gradvis i stil. **Ljudresa** från en låt till en annan, **Liknande låtar** och **Liknande artister** (efter ljud, med en liten bonus för samma artist/album/genre/era). Musikhemmet får **stationerna** *Lugnt*, *Energi*, *Fokus* och *Fest* samt *Låtradio från din lyssning* – de ligger också bland de smarta listorna (`/api/music/:lib/home` → `smart`, id `sonic-*`), så iOS/tvOS-appen och bilen visar dem utan uppdatering. Egna smarta spellistor kan filtrera och sortera på *Tempo (BPM)* och *Energi*. Administration → *Ljudanalys* visar *x av y låtar analyserade*, tid per låt, av/på och antal samtidiga analyser. Nya endpoints `GET /api/music/tracks/:tid/similar`, `GET /api/music/artists/:arid/similar`, `POST /api/music/radio`, `POST /api/music/journey`, `GET/PUT /api/music/sonic` (admin); `/api/music/:lib/home` har fått fältet `sonic` (bara tillägg). Miljövariablerna `MUSIC_SONIC` och `MUSIC_SONIC_SECONDS`
- **iPhone/iPad/Apple TV-appen ikapp med webben:** ny flik **Live-TV** med kanallista (logga, *Nu* med förlopp och *Sen*), TV-guide där ett program kan ses direkt eller **bokas för inspelning**, och **Inspelningar** (spela, ta bort, avboka kommande). **Byt profil** under Inställningar, med PIN (eller huvudkontots lösenord från en barnprofil). **Min lista** på titelsidan och som hylla och egen sida. Startsidan visar alla hyllor servern skickar i användarens ordning från *Anpassa startsidan*: egna samlingar, *Kommer snart*, *Eftersom du såg …*, *Rekommenderat*, *Topprankat*, *Glömda guldkorn*, *Kort film ikväll*, *Den här dagen*, *Dagens genre* och *Fortsätt lyssna* (ljudböcker och poddar startar direkt). **Bio-läge:** är det påslaget på servern spelas trailerna före filmen med *Hoppa över* och *Hoppa över alla*. **Nattläge och tydligare dialog** i spelarens meny (Apple TV: menyraden *Ljudläge*) och under Inställningar – servern filtrerar ljudet. Alla nya fält är valfria, så appen fungerar mot äldre servrar. Top Shelf på Apple TV är inte byggt (se `apps/apple/README.md`)
- **Webhooks för händelser** (som Plex Pass, men gratis): *Administration → Notiser → Webhooks för händelser* (och *Mitt konto → Webhooks* för den egna profilen). Händelserna `media.play`, `media.pause`, `media.resume`, `media.stop`, `media.scrobble` (sett ≥ 90 %), `library.new` (nya filmer och avsnitt – ett säsongspaket blir en händelse), `library.scan.done`, `request.new`, `recording.done` och `server.update` skickas som JSON i Plex-stil (profil, enhet och IP, titel, år, serie/säsong/avsnitt, TMDB-id, bibliotek, position, längd, läge och kvalitet) eller som Discord-/ntfy-meddelande – till Home Assistant, n8n, Discord eller ntfy. Varje anrop signeras med HMAC-SHA256 (`X-BraXhn-Signature: sha256=<hex>`, nyckeln visas en gång), skickas i en kö med omförsök (30 s, 1, 2, 4 … min, högst 8 försök och ett dygn; 4xx utom 408/429 ger upp direkt) och syns i en leveranslogg. Lokala adresser spärras som för poddar; administratören kan uttryckligen tillåta hemnätet (192.168/16, 10/8, 172.16/12, 100.64/10, fc00::/7) för en webhook – loopback, länklokala adresser (molnens metadatatjänst) och multicast spärras alltid. Profilernas egna webhooks får bara profilens egna uppspelningar och nya titlar inom åldersgränsen; barnprofiler har inga. Paus och fortsätter läses ur framstegsanropen som webben och apparna redan skickar – apparna behöver inte uppdateras
- **Tittarstatistik som Tautulli** (*Statistik → Tittarstatistik och historik*): historik över alla uppspelningar med start, slut, faktiskt sedd tid (spolning räknas inte), enhet, IP, hemma/utifrån, direkt/remux/omkodning, kvalitet och uppskattad bithastighet. Filter på profil, bibliotek, typ, läge, plats, period (7 dagar–allt eller egna datum) och sökning; klicka på en titel eller profil för att filtrera. Topplistor, grafer per dag, veckodag och timme, samtidiga strömmar och bandbredd över tid (SVG), export till CSV (semikolon för svenska Excel, skydd mot formler). Historiken sparas ett år (inställbart, `HISTORY_DAYS`), tidigare visades bara 30 dagar. Titlarna kopieras in i historiken så att den finns kvar när filen tas bort
- **Min historik** (kontomenyn och Mitt konto): vad jag har sett med datum, sökbart, som CSV, och enskilda rader kan tas bort. Barnprofiler ser bara sin egen historik och kan inte radera den
- **Delning med rättigheter per användare** (som Plex): välj per konto och profil vilka bibliotek som syns, om kontot får ladda ner, högsta kvalitet utanför hemmet och hur många strömmar som får spelas samtidigt (*Administration → Användare → Rättigheter*). Ett otillåtet bibliotek är osynligt överallt – titlar, bilder, strömmar, sök, startsidans hyllor, kalendern, samlingar, personer, musik (även musikappar), ljudböcker och *Ditt år* – och kontrolleras på servern. Profiler ärver kontot. DLNA har ett eget val av bibliotek. Standard är som förut: alla bibliotek och nedladdning tillåten.
- **Inbjudningslänkar:** skapa en länk (engångs, giltig 1–30 dagar) med förvalda rättigheter, bibliotek, nedladdning, fjärråtkomst, åldersgräns och kvalitetstak; mottagaren skapar sitt konto själv på `#/invite/…`. Token sparas bara hashad och gissning spärras som vid inloggning.
- **Android-appen ikapp (telefon, bil och Google TV, appversion 0.6.0):** telefonappen syns nu i **Android Auto** som mediaapp med flikarna Musik, Ljudböcker och Poddar (bilens egen mediaspelare i Android Automotive får trädet som förut). **Byt profil** under Inställningar (PIN, eller huvudkontots lösenord från en barnprofil), **Min lista** på titelsidan och som hylla, och startsidans nya hyllor – *Fortsätt lyssna* (spelas i ljudspelaren), *Kommer snart*, *Eftersom du såg …*, *Rekommenderat för dig*, egna samlingar, *Kort film ikväll*, *Topprankat*, *Den här dagen*, *Dagens genre* och *Glömda guldkorn* – i den ordning som valts under *Anpassa startsidan*, utan dolda hyllor. Spelaren har fått **bild-i-bild** på telefon (knapp eller hemknappen), **hastighet** 0,75–2×, **bio-läge** (trailers och förfilm före filmen med *Hoppa över*, bara när det är påslaget under Mitt konto) och **nattläge/tydligare dialog** (`night=1`/`dialog=1`, även under Inställningar). På Google TV läggs *Fortsätt titta* i systemets rad *Fortsätt titta* (Watch Next, androidx.tvprovider) – Google TV visar den troligen bara för godkända appar. I bilen (Android Automotive och Android Auto): roten blir Musik/Ljudböcker/Poddar när spelaren anger en gräns för antalet flikar, musikens **Stationer** och låtradio från ljudanalysen får en egen mapp, varje artist har *Radio: artist* (`POST /api/music/radio`), sökningen omfattar även ljudböcker och poddar, och **röststyrning** spelar bästa träffen. Inga serverändringar; kontraktstestet täcker de nya anropen (`/api/profiles`, `/api/profiles/switch`, `/api/items/:id/watchlist`, `/api/me/cinema`, `/api/music/radio`) och fälten
- **Installationsguide första gången**: efter att administratörskontot skapats leder `#/setup` genom språk och tidszon, TMDB-nyckel med *Testa*, förslag på bibliotek ur mapparna under `MEDIA_ROOT` (gissad typ från mappnamn och filinnehåll, lägg till med en knapp, skanningen visas live), hårdvaruomkodning (vad containern ser, hur `HWACCEL` ställs in i Unraid-mallen och en kort testkodning), åtkomst utanför hemmet (VPN eller egen adress, 2FA-krav, länkar till säkerhetskontrollen och Let's Encrypt) och hushållet (konton, barnprofiler, inloggning med kod, apparna). Stegindikator, Tillbaka/Nästa/Hoppa över, sparat läge och en sammanfattning med vad som återstår. Startsidan visar *Slutför installationen* för administratören tills guiden är klar; *Administration → Kör guiden igen*. Nya admin-endpoints `GET/PUT /api/setup`, `GET /api/setup/suggest`, `POST /api/setup/tmdb-test`, `GET /api/setup/hw`, `POST /api/setup/hw-test`; `/api/status` har fått fältet `user.setupPending`
- **Musikappar via Subsonic/OpenSubsonic** (som Navidrome): Symfonium, Amperfy och play:Sub (med CarPlay), Feishin, Supersonic och Sonos via Music Assistant kan nu spela musiken från BraXhn TV. Var och en skapar ett eget *lösenord för musikappar* under Mitt konto (visas en gång, kan återkallas) som bara gäller musik-API:t under `/rest`. Bläddra, sök, listor, spellistor (smarta listor skrivskyddade), favoriter på låtar/album/artister, strömning direkt eller omkodad, nedladdning, omslag, låttexter och scrobbling (via samma kö som webben och apparna). Spärr mot gissning, samma regler för fjärråtkomst och tvåstegsverifiering som apparna, barnprofiler tillåts men inte profiler med skärmtid för ljud. Kan stängas av i Administration → Säkerhet eller med `SUBSONIC=0`. Se *Musikappar (Subsonic)* i README
- **Bio-läge – trailers före filmen** (som Cinema Trailers i Plex): under *Mitt konto → Bio-läge* väljer var och en 1–3 trailers före filmer. Trailers väljs bland lokala trailers för filmer i biblioteket som du inte har sett, helst i liknande genre och efter vad du brukar titta på, och barnprofiler får bara trailers inom sin åldersgräns. Administratören kan ange en egen förfilm (fil eller mapp att slumpa från, under mediamappen) som spelas allra sist. Spelaren visar *Trailer: … – finns i biblioteket* med länk, *Hoppa över* och *Hoppa över alla*. Bara när en film startas från början – inte avsnitt eller *Fortsätt titta*. `/api/items/:id/playback?cinema=1` ger det nya valfria fältet `preroll` (apparna kan använda det senare, se `docs/api.md`)
- **Chromecast i nivå med Plex:** framsteg och *sedd* sparas medan du castar (var 10:e sekund, vid paus, byte av avsnitt och stopp), en panel längst ner styr Chromecasten (titel, spolning, paus, ±10 s, volym, ljud- och undertextspår, stopp) och följer med mellan sidorna, nästa avsnitt köas automatiskt med en egen tidsbegränsad länk, och musik (med kön), ljudböcker och poddar kan castas från ljudspelaren från samma position. En sida som laddas om hittar tillbaka till en pågående cast. Ny parameter `queue=1` i `/playback` (länkar för ett köat avsnitt utan att det räknas som *spelas nu*)
- **Spela på… – fjärrstyr en annan webbläsare** (som Plex Companion och Jellyfins fjärrkontroll): välj *Spela på…* på titelsidan eller i spelaren och starta filmen på t.ex. TV:ns webbläsare. En fjärrkontroll längst ner styr paus, spolning, ±10 s, ljud- och undertextspår, volym, nästa avsnitt och stopp med live-status, och *Flytta hit* fortsätter på den egna enheten från samma position. Mottagaren visar *Styrs från …* och en stor *Tryck för att starta* när webbläsaren kräver ett tryck. Enheterna går att byta namn på och dölja. Vuxna profiler i hushållet ser varandras enheter (PIN-skyddade profiler bara för sig själva och huvudkontot), barnprofiler bara sina egna, och åldersgränsen kontrolleras mot profilen på mottagaren. Chromecast finns kvar
- **En startsida för hela familjen:** *Utvalt* överst på bred skärm (fem osedda titlar med stor bild, beskrivning, *Spela* och *Mer info*, byter långsamt, står still vid fokus/muspekare/paus och med *minska rörelse*, styrs med tangentbord och fjärrkontroll) och nya hyllor: *Eftersom du såg …*, *Topprankat i biblioteket*, *Glömda guldkorn*, *Kort film ikväll*, *Den här dagen*, *Dagens genre* och *Fortsätt lyssna* (ljudböcker och poddar). Allt följer profilens åldersgräns och cachas kort per användare (töms vid nytt framsteg och efter skanning). **Anpassa startsidan** (längst ner och under Mitt konto): visa/dölj och ordna hyllorna, välj Utvalt alltid/på bred skärm/aldrig – sparas på servern per användare (`/api/me/home-layout`). Nya fält i `/api/home` (`featured`, `because`, `topRated`, `hiddenGems`, `shortTonight`, `onThisDay`, `genreOfDay`, `listening`, `homeLayout`); befintliga är oförändrade. Premiärdatum från TMDB sparas nu (`items.released`) vid metadatahämtning. Mätt med 4 000 filmer och 400 serier: `/api/home` median 33 ms (före 38–40 ms) eftersom *Rekommenderat för dig* nu cachas tillsammans med de nya hyllorna; första anropet efter ändrat framsteg 56–59 ms (före 42–50 ms)
- **Scrobbling av musik till ListenBrainz och Last.fm** (som Navidrome): varje person kopplar sina konton under *Mitt konto → Scrobbling* – ListenBrainz med användartoken, Last.fm genom att logga in och godkänna på last.fm (kräver en API-nyckel för servern, `LASTFM_API_KEY`/`LASTFM_SECRET` eller Administration). Låtar från webben och apparna visas som *spelas nu* och räknas efter halva låten eller 4 minuter (inte under 30 s), utan att apparna behöver uppdateras. Lyssningar som inte kunde skickas sparas och skickas senare med ökande väntetid. Barnprofiler kan inte koppla och ärver ingen koppling
- **Smarta spellistor med egna regler** (som i Navidrome): välj fält (titel, artist, album, albumartist, genre, år, längd, antal spelningar, senast spelad, tillagd, favorit, bibliotek, filformat, bithastighet), villkor (är, är inte, innehåller, börjar med, större/mindre än, mellan, inom/inte inom senaste N dagar) och värde, i grupper med *alla* eller *någon* (en nivå). Sortera på valfritt fält eller slumpvis, med gräns i antal låtar eller minuter. Redigeraren i Musik → Spellistor visar antalet träffar medan du skriver. Listorna är privata eller delas med alla på servern (var och en ser dem med sina egna spelningar och favoriter), räknas om när de öppnas och syns i iOS/tvOS-appen och bilen bland de andra smarta listorna utan appuppdatering
- **Egna samlingar för filmer och serier** (som Collections i Plex/Jellyfin): namn, beskrivning, sortering (egen ordning, titel, år, senast tillagda) och *Visa på startsidan*. Lägg till via ⋮ → *Lägg till i samling…* (med *Ny samling…*) eller *+ Samling* på titelsidan; ordna med dra och släpp eller ↑/↓. Delade samlingar (alla profiler) skapas av administratören på hemnätet, privata av vem som helst. Barnprofiler ser bara titlar inom åldersgränsen och bara samlingar med någon sådan titel. Visas på startsidan, i biblioteken och under *Samlingar* tillsammans med TMDB:s filmserier. Nytt API `/api/custom-collections` och fältet `customCollections` i `/api/home`; `/api/collections` är oförändrat
- **Kommande avsnitt och saknade avsnitt:** ny sida *Kommande* (menyn *Mer* och kontomenyn) med avsnitt per dag för pågående serier i biblioteket – Idag, I morgon, veckodagar – och veckovy på bred skärm, filter för serier du följer, och markering *I biblioteket*/*Saknas*/*Följer*. Startsidan får hyllan *Kommer snart* (sju dagar, nytt fält `upcoming` i `/api/home`). Seriesidan visar sända avsnitt som saknas i intervall (*Saknas: S02E04–E06*) och knappen *Sök i Sonarr*. Datumen hämtas från TMDB en gång per dygn, utspritt; är Sonarr kopplat används även Sonarrs kalender för tid och kanal. **Prenumerera i telefonens kalender** via en iCal-länk under *Mitt konto* – med en egen nyckel som bara gäller kalendern och kan återkallas. Barnprofiler ser bara serier inom åldersgränsen
- **Logga in med kod på TV** (som Jellyfins Quick Connect): välj *Logga in med kod* på inloggningssidan eller i Apple TV-/Google TV-appen (även iPhone/iPad och bilen), så visas en sexsiffrig kod och i webben en QR-kod. Godkänn från telefonen under **Godkänn inloggning på TV** i menyn eller under Mitt konto – du ser enhet och IP-adress innan du godkänner, och TV:n loggas in på den profil du använder. Koden gäller 5 minuter och en gång, felaktiga koder begränsas, fjärr- och 2FA-reglerna gäller som vid vanlig inloggning. Kan stängas av i Administration → Säkerhet. Nya endpoints `POST /api/quickconnect`, `GET /api/quickconnect/:secret` och `POST /api/quickconnect/approve`; `/api/status` har fått fältet `quickConnect`
- Webben: en länk som öppnas utan att man är inloggad (t.ex. QR-koden) öppnas efter inloggningen i stället för startsidan
- **Ny sökning:** en universell sökning (`/api/search/all`) över filmer, serier, avsnitt, personer, artister, album, låtar, ljudböcker, poddar, kanaler och TV-program, med resultat medan man skriver. Söknycklar utan diakritiska tecken gör att ”anglagard” hittar *Änglagård*, ”amelie” *Amélie* och ”spiderman” *Spider-Man*; ett stavfel tolereras (”matirx”), året kan anges (”matrix 1999”) och originaltiteln (från TMDB, sparas vid nästa metadatahämtning), författare och uppläsare är sökbara. Träffarna rankas: exakt titel, början av titeln, början av ord, innehåller, stavfel. Webbens sökvy visar grupperna som hyllor, går att styra med piltangenterna från sökrutan och sparar de senaste sökningarna. `/api/search`, `/api/search/people` och musiksökningen har samma fält som förut men den nya matchningen
- Rättat: sökningen hittade inte *Änglagård* med ”änglag” (SQLite `LIKE` skiljer bara på stora och små bokstäver för a–z), och `%` och `_` fungerade som jokertecken. Musiksökningen i ett bibliotek visade träffar från alla musikbibliotek
- **Upplevd snabbhet i webben (som Jellyfin):** medan affischer, bakgrunder och miniatyrer laddas visas bildens medelfärg i stället för en grå ruta. Färgen räknas fram med ffmpeg när bilden sparas och i bakgrunden för befintliga bibliotek (16 bilder per körning, en körning i taget) och skickas som nya fält i listsvaren (`ph`, `phBackdrop`, `phThumb`, `showPh` – bara tillägg, apparna påverkas inte). De första åtta korten på en sida hämtas genast med hög prioritet, resten när de närmar sig skärmen. Administration, statistik, live-TV/TV-guide/inspelningar, önskningar, strömmande och årssammanfattningen laddas först när de öppnas (31 i stället för 38 moduler vid start). I mätning med 100 ms fördröjning och ett bibliotek på 300 filmer och 400 serier: startsidan 84 i stället för 91 anrop och 486 i stället för 517 kB vid första besöket, första kortet efter 1,1 i stället för 1,3 s
- Stora API-svar (över 64 kB, t.ex. bibliotek med tusentals titlar) komprimeras utanför händelseloopen, med brotli (~20 % mindre än gzip) när webbläsaren stöder det. ETag och 304 fungerar som förut
- Rättat: antalet sedda avsnitt per serie kunde ta över en sekund för ett seriebibliotek när databasens statistik var inaktuell (t.ex. efter första skanningen) – SQLite gick igenom alla användarens visningar för varje serie. Frågan läser nu seriens avsnitt först: 400 serier med 40 000 avsnitt och 10 000 visningar tar 12 ms i stället för 1,2 s
- **Metadata och kapitel för ljudböcker från nätet** (som Audiobookshelf): beskrivning, omslag (om boken saknar eget), utgivningsår, förlag, ISBN, genrer, serie och uppläsare hämtas i bakgrunden efter skanningen från Google Books (svenska titlar söks först bland svenska böcker) med Open Library som reserv. Har boken ett ASIN (taggen `asin` eller angivet för hand) hämtas uppläsare, serie och **kapitel från Audnexus** när filen saknar egna kapitel och längden stämmer (±2 %). *Fel bok?* på bokens sida söker och låser rätt träff, *Redigera* ändrar fälten för hand (ändringarna står kvar vid omskanning). Bokens sida visar serien med länk till de andra böckerna i den, och biblioteket kan grupperas per serie eller författare. Kan stängas av under Administration → Inställningar (eller `BOOK_METADATA=0`). Apparna får nya fält i `/api/audiobooks/*` (`series`, `seriesNo`, `publisher`, `genres` …) – inga befintliga ändras
- **Nattläge och tydligare dialog** i spelaren (⚙ → Ljud, och Mitt konto): jämnare ljudnivå på kvällen och förstärkta röster. Görs i webbläsaren med WebAudio; i Safari, på Chromecast och i appar som skickar `night=1`/`dialog=1` filtrerar servern ljudet (AAC stereo med förstärkt centerkanal) medan bilden fortfarande kopieras
- **Undertextens utseende:** storlek, färg (vit/gul), bakgrund (kantlinje, halvgenomskinlig ruta eller ingen) och placering, för både textundertexter och bildundertexter (PGS). Undertexten lyfts automatiskt över kontrollerna när de syns. Sparas per konto i webbläsaren
- **Kapitellistan visar en förhandsbild** för varje kapitel (från spolningsbilderna)
- **Uppspelningshastighet** 0,75–2× i spelaren, tydligare fokusmarkering och pilar mellan spelarens knappar för tangentbord och fjärrkontroll; Escape stänger inställningar och kapitellista
- **Sök efter poddar på namn** (Apples poddkatalog, som Audiobookshelf): skriv poddens namn och prenumerera med ett klick – RSS-adressen behöver inte letas upp längre
- **Serverlogg i Administration** med filter och automatisk uppdatering, loggfiler per dag i `/config/logs` (sju dagar) och knappen *Ladda ner diagnostik*. Fel i webbappen hos användarna (t.ex. i Safari på iPhone) rapporteras till loggen. Nycklar och lösenord maskeras
- **Kortkommandon:** `?` visar en lista, `/` söker; i spelaren även `j`/`l`, ↑ ↓ för volym och `0`–`9` för att hoppa i filmen
- **Snabbare start av webbappen:** appens filer hämtas från versionerade adresser (`/v/<bygge>/…`) som cachas för alltid, alla moduler förladdas parallellt i stället för en importnivå i taget, och de första API-anropen (status, bibliotek, startsidan) startar redan medan modulerna laddas. Filerna komprimeras en gång med brotli/gzip i stället för vid varje förfrågan. Vid återbesök hämtas inga filer alls – i mätning med 100 ms fördröjning gick startsidan från 2,0 till 0,5 s
- Snabbare första visning av nya affischer: en förfrågan väntar högst 0,3 s på att bilden skalas ned och får annars originalet direkt (den nedskalade används nästa gång). Upp till fyra bilder skalas samtidigt på maskiner med många kärnor
- Stora bibliotek visar de första korten direkt och resten i omgångar, i stället för att rita tusentals kort på en gång
- **Uppgraderingstester** (`test/upgrade.test.js`): databaser skapade av äldre versioner (0.5.0–0.9.3, genererade ur git med `test/fixtures/db/make.mjs`) uppgraderas med den nuvarande koden, och testet kontrollerar att inga rader, konton, lösenord eller framsteg försvinner, att säkerhetskopian före uppgraderingen tas och att servern startar och inloggningen fungerar
- **Kontraktstester mot apparna** (`test/api-contract.test.js`, `test/contracts/apps.json`): alla `/api`-anrop som iOS/tvOS- och Android-appen gör körs mot en riktig server, och svaren kontrolleras mot de fält och typer apparna avkodar. Ändras ett fält som en installerad app läser misslyckas testet och visar vilken app som går sönder. `/api/status` har fått fältet `api` (API-version, nu 1). Regler i `docs/api.md`
- Rättat: en manuell inspelning bokad med decimalsekunder (`/api/dvr/manual`) gjorde att Android-appen inte kunde visa inspelningslistan. Tiderna sparas nu i hela sekunder
- **Kanaler för uppdateringar:** `:latest` uppdateras nu bara när en version ges ut (stabil), `:beta` för förhandsversioner och `:edge` vid varje ändring. Utgåvor ges ut med en knapp i GitHub Actions och får en release med ändringsloggen, så att servern kan visa "ny version finns"
- **Testsamling för mediahanteringen** (`test/conformance.test.js`, `test/media/`): syntetiska källor i de vanligaste formaten (HDR10, HLG, Dolby Vision-märkt HEVC, H.264 High 10, VP9, MPEG-4, flätad MPEG-2, anamorf bild, VFR, 50 bilder/s, DTS/TrueHD/E-AC-3/FLAC/Opus, flera ljudspår, SRT/ASS/PGS) spelas med klientprofiler för Chrome, Safari, iOS-/tvOS-appen, Android och utanför hemmet, och varje HLS-ström kontrolleras med ffprobe. En snabb delmängd ingår i `npm test`; hela matrisen körs i det nya arbetsflödet `conformance.yml` på Linux (samma ffmpeg som Docker-imagen) och på macOS med AVPlayer och WebKit. Se `docs/testsamling.md`
- Rättat: DTS-, TrueHD- och FLAC-surround i H.264-filmer blev E-AC-3 i TS-segment för Safaris egen HLS-spelare (iPhone), som inte startar då – ljudet blir nu AAC där, som för Dolby Digital
- Rättat: efter spolning i en omkodad film med orört ljud (AAC/AC-3) innehöll första segmentet upp till flera sekunder ljud från före spolpunkten, som överlappade föregående segment
- Rättat: efter spolning i en remuxad film där ljudet konverteras (t.ex. AC-3/DTS → AAC) saknades ljudet de första ~0,25 s av segmentet
- Rättat: första segmentet vid omkodning kunde överlappa nästa (AAC-ljudets inledande ram gav negativ tid och TS-muxern sköt fram segmentet) – vid 50 bilder/s en hel bild, som Chrome kan avbryta på
- Rättat: BANDWIDTH i mastern för omkodning med kvalitetsgräns räknade bara med bildens tak; segmenten låg upp till 20 % över. Nu samma värde som i ABR-mastern (tak + marginal + ljud)
- Rättat: flätade filmer (t.ex. MPEG-2 från DVB/DVD, 1080i) omkodades utan avflätning och fick kam i bilden. Gäller filer som skannats efter uppdateringen
- Rättat: efter spolning i remuxade och omkodade filmer blev segmenten fel i Docker-imagen (Debians ffmpeg 5.1): ett segment per nyckelbild i stället för var 6:e sekund, så spellistan inte stämde och uppspelningen kunde hacka eller hoppa. ffmpeg 5.1 och 6.x tolkar delningstiderna olika; servern testar nu vid start vilket som gäller
- Rättat: Dolby Vision profil 5 till Apple-appen fick taggen hev1 i stället för dvh1 med ffmpeg 5.1 (Docker-imagen), och Apple spelar inte hev1. Servern sätter nu taggen i initsegmentet själv
- iOS-appen anger att den spelar med Apples egen HLS-spelare (`nhls=1`), så att Dolby Digital inte skickas i TS-segment till iPhone/iPad (samma fel som i Safari). tvOS-appen skickar fortfarande Dolby Digital orört
- Rättat: när man stängde webbspelaren efter att ha börjat casta till Chromecast stoppades Chromecastens ström också (och andra enheter på samma konto som tittade på samma film). Webbspelaren stoppar nu bara sin egen uppspelning
- Rättat: undertexter som började läsas men aldrig blev klara (spelaren stängd mitt i) låg kvar i minnet och på disken tills servern startades om. De städas nu bort efter 30 minuter
- Rättat: undertextlistan läste mappen på disken många gånger för varje uppspelning – när en arraydisk vaknar kunde det frysa servern en stund. Listan sparas nu i 30 s (en ny extern undertextfil syns därför inom en halv minut)
- Rättat: köerna för nyckelbildsindexering och undertextläsning kunde släppa fram en körning för mycket, så att fler än tänkt läste disken samtidigt
- Musik och ljudböcker: högst 3 samtidiga omkodningar per användare och 8 totalt (tidigare obegränsat). Spolning i ett omkodat spår ersätter den gamla körningen. När taket nås får spelaren "För många ljudströmmar omkodas samtidigt just nu"
- Rättat: offline-status för en film vars fil flyttats eller tagits bort gav serverfel – nu "Filen finns inte längre". Städningen av offline-cachen kan inte längre krascha servern
- Rättat: "Fortsätt titta" sorteras på när du senast tittade. Nästa avsnitt i en serie du nyss tittat på hamnade förut sist, efter halvsedda filmer från förra veckan
- Rättat: "Markera som osedd" på en serie lade den i "Fortsätt titta", och efter ett sett specialavsnitt föreslogs nästa specialavsnitt i stället för säsong 1. Specialavsnitt (säsong 0) föreslås nu bara för serier utan vanliga säsonger
- Rättat: ljudboksbibliotek fick en tom rad "Nytt i …" på startsidan
- Rättat: "Spelat nyligen" i musiken visade albumen i fel ordning och kunde vara tom om du nyss lyssnat i ett annat musikbibliotek
- Rättat: barnprofiler kunde se namn, beskrivning och bilder för samlingar med bara filmer över åldersgränsen, och antalet filmer i en samling räknade även dem. Nu syns bara samlingar och filmer som profilen får se
- Rättat: en lokal TV-guidefil i en mapp som bara börjar som /config (t.ex. /config2) eller via en symlänk ut ur /config godtogs
- Rättat: filbevakningen missade ljudböcker (.m4b) och flera ljudformat (.oga, .aif/.aiff, .ape, .wv, .mka) samt nya mappar med punkt i namnet (t.ex. "Film.2020"). Bevakningen startas nu efter svaret och ett bibliotek i taget, så att det inte segar när man lägger till eller ändrar bibliotek
- Snabbare startsida, musikhem och TV-guide: rekommendationernas kandidater och översikten över smarta spellistor sparas en kort stund, och nya index för TV-guiden och nyligen tillagda låtar

### Säkerhet
- En fientlig HEIC-fil (60 kB, tomma utsträckningar i `iloc`) i fotobiblioteket kunde låsa hela servern i 40 sekunder vid skanningen – EXIF-läsaren har nu ett tak och tar linjär tid
- Extramaterial med `?mp4=1`: taket på två samtidiga omgörningar kunde kringgås med samtidiga förfrågningar (platsen togs först efter ffprobe) – nu tas platsen direkt, och `HEAD` startar ingen ffmpeg
- Fotobibliotekets videoklipp: varje bildförfrågan startade en egen ffmpeg för stillbilden, utan tak. Nu högst två samtidigt, samma stillbild en gång och ett klipp som inte går att läsa försöks igen först efter en timme
- Kvalitet ur adressen (`?q=`), kvalitetstaket utanför hemmet och webhookformatet slås bara upp bland egna nycklar – `q=constructor` eller `__proto__` räknades förut som en giltig kvalitet
- IPTV: ffmpeg följde leverantörens omdirigeringar och segmenten i en HLS-spellista till vilka adresser som helst – även `localhost` och molnens metadatatjänst – och gjorde egna DNS-uppslag efter kontrollen (DNS-rebinding). Nu går ffmpegs http/https för live-TV, catch-up, filmer och inspelningar genom en *strömvakt* i servern som kontrollerar varje anslutning mot källans regler i samma anslutning som görs. Inspelningar kontrollerades förut inte alls
- IPTV: en fientlig TV-guide kunde låsa servern i minuter (tusentals ofullständiga taggar i ett program tolkades i kvadratisk tid, 240 kB → 9 s; ett element som aldrig tog slut lästes till 64 MB). Guiden tolkas nu i linjär tid och ett element får vara högst 1 MB
- Inspelning: en programtitel som `. ..` i guiden blev mappen `..` – inspelningen hamnade utanför inspelningsmappen (och `tvshow.nfo` skrevs där). Punkter och mellanslag först och sist tas nu bort
- Inspelning: att flytta en bokning till en sändning som någon annan redan bokat lade den andras inspelning i den egna serieregeln, och *Behåll senaste N* kunde sedan ta bort den. Den andras bokning lämnas nu orörd
- Inspelning: ffmpegs felrad (ffmpeg 5.1 och äldre skriver adressen) kunde visa Xtream-inloggningen i inspelningslistan och notisen – bara värden visas nu, som för live-TV
- Familjefiltret: en barnprofil fick originalljudet genom att skicka `ffc=1` (som webbspelaren), ta bort `ff=1` ur HLS-adressen eller hämta direktfilen. För barnprofiler tystar servern nu alltid (även i webbspelaren), HLS-sessionen tystas oavsett adressen och direktfil, nedladdning och offline nekas för titlar med svordomar. Barnprofiler kan inte heller ändra undertextsynken, som flyttar tystnaden (gällde dessutom alla profiler)
- Repliksökningen: en sökning på två bokstäver rankade hela indexet (1,8 s per sökning med en miljon repliker, servern stilla). Ett sista ord kortare än tre tecken söks nu som helt ord och högst 20 000 träffar rankas
- Snabbstart: en klient som gick igenom biblioteket kunde väcka alla arraydiskar. Högst 30 väckningar per profil och minut

## 0.9.3
- Rättat: HDR-filmer som omkodades till SDR kom aldrig igång ("Startar omkodning…"). Efter avkodning på grafikkortet saknar bilderna ofta färginformation och tonmappningen stannade med "no path between colorspaces". Källans färgegenskaper sätts nu uttryckligen. Felet räknades dessutom som ett hårdvarufel, så NVENC stängdes av till nästa omstart – det gör det inte längre

## 0.9.2
- Rättat: på iPhone kunde flikmenyn längst ner (och ljudspelaren) hamna mitt på skärmen när man skrollade, t.ex. efter att tangentbordet varit uppe. De följer nu den synliga ytans nederkant, och flikmenyn göms medan tangentbordet visas

## 0.9.1
- Rättat: HDR-filmer som omkodades (t.ex. utanför hemmet eller med vald kvalitet) gav "avkodningsfel" på iPhone. Omkodningen blir H.264 i 8 bitar, men bilden märktes fortfarande som HDR (PQ/BT.2020) när skärmen klarar HDR – en kombination som iPhone inte spelar. HDR tonmappas nu alltid till SDR vid omkodning och märks som BT.709 (remux utan omkodning behåller HDR som förut)

## 0.9.0
- Strömning utanför hemmet: webbspelaren mäter uppkopplingen (i förväg och vid start, högst 1,5 s) och servern väljer kvalitet efter vad som ryms – aldrig över inställd maxkvalitet. "Spara data" i telefonen ger högst 480p
- Anpassningsbar kvalitet har fått ett 360p-steg, och steget som ryms i uppkopplingen listas först (iPhone börjar på första varianten i stället för att fastna på ett för tungt steg). Spelaren hämtar aldrig högre upplösning än skärmen visar
- Omkodning med kvalitetsgräns kodar kvalitetsstyrt med tak (x264 CRF, NVENC VBR) i stället för fast bithastighet: lugna scener tar mindre bandbredd med samma bild
- Utanför hemmet blir ljudet AAC stereo 128 kbit/s vid omkodning (surround/Dolby tog 0,4–0,6 Mbit/s av uppkopplingen)
- **Bilder i rätt storlek:** affischer, bakgrunder, avsnittsminiatyrer, samlings- och personbilder samt omslag till musik, ljudböcker och poddar kan hämtas nedskalade med `?w=` (`/api/image/…`, `/api/collection-image/…`, `/api/people/:id/image`, `/api/music/cover/…`, `/api/audiobooks/cover/…`, `/api/podcasts/:id/image`). Bredden avrundas uppåt till 160, 240, 320, 480, 720 eller 1280 px; andra värden ignoreras och ger originalet, som också skickas när det redan är smalare (ingen förstoring) eller om skalningen misslyckas. Varje storlek görs en gång med ffmpeg (högst två åt gången) och sparas i `cache/img`; byts bilden görs nya storlekar och de gamla tas bort. Behörighet och åldersgränser är oförändrade
- Webben ber om bilder efter hur stora de visas (kortstorleken, skärmens pixeltäthet upp till 2×): på en telefon blir en affisch t.ex. 320 px (18 kB i stället för 39 kB med testbilden), på datorn 160 px. Bakgrunden överst på titelsidor hämtas i skärmens bredd. Omslag i listor (38–52 px) hämtas i 160 px

## 0.8.2
- Rättat: efter en uppdatering kunde webbläsaren visa den nya sidan med den gamla stilmallen (cachad i en timme), så att layouten blev helt trasig. Stilmall och startmodul har nu versionsnummer i adressen, och appens filer kontrolleras mot servern vid varje besök (ETag – oförändrade filer laddas inte om)

## 0.8.1
- Förhandsbilderna för spolning skapas mycket snabbare: med filmens nyckelbilder kända hoppar ffmpeg direkt till en bild var 10:e sekund i stället för att läsa hela filen och avkoda varje nyckelbild (för en stor 4K-film från många minuter till under en minut). Två filmer bearbetas samtidigt

## 0.8.0
- **Nytt utseende i Plex-stil** i webben: mörkare neutral bakgrund och tätare text, smal **sidomeny** med ikoner (Hem, ett val per bibliotek, Live-TV/Poddar och *Mer*; ☰ visar namnen och valet sparas), menyrad med rubrik, sidflikar (Hem, Min lista, Önskningar, Statistik), sök, aktivitet och ett **reglage för kortstorlek** (sparas i webbläsaren). På telefon ligger biblioteken som knappar under sökfältet och flikmenyn finns kvar längst ner
- Startsidan består av **hyllor** som skrollar i sidled med ‹ › (bläddrar en sida, inaktiva vid ändarna) och fäster vid korten; piltangenter/D-pad flyttar mellan korten och raderna
- Nya **affischkort**: titel, år/avsnittstitel/antal säsonger och "S3 · A23" under bilden, tunn framstegslinje, märke med antal osedda avsnitt eller ✓, och vid hovring/fokus ▶ (spelar direkt – serier nästa avsnitt), ✎ (redigera, administratörer) och ⋮
- **Nyligen tillagda** i seriebibliotek visar ett kort per serie och säsong med nyaste avsnittet och antal nya; kortet öppnar rätt säsong (`#/item/:id/:säsong`). API: `GET /api/home` har fått `rows[].seasons` för seriebibliotek, serier har `seasons` (antal säsonger) och avsnitt `showPoster`/`showThumb` – befintliga fält är oförändrade

## 0.7.0
- "Håll mig inloggad i 30 dagar" vid inloggning (även med passkey). Valt: inloggningen gäller i 30 dagar räknat från senaste besöket (kakan förnyas). Ej valt: webbläsaren glömmer inloggningen när den stängs, och den går ut efter 12 timmar utan aktivitet. Valet sparas till nästa gång och följer med vid profilbyte
- Pågående jobb (skanning, analys, omkodning, inspelning, nedladdning, undertexter, nyckelbilder) finns för administratören via `/api/jobs`
- **Snabbåtgärder på korten**: ⋮ på varje affisch (hovring, högerklick, långtryck på telefonen, Menu-tangenten/Shift+F10 på tangentbord och fjärrkontroll) öppnar en meny med spela/fortsätt, sedd/osedd (även hela säsongen), Min lista, *Ta bort från Fortsätt titta*, följ serien, titta tillsammans, ladda ner och – för administratörer – uppdatera metadata, fel titel, redigera och analysera intro igen. Kortet ändras direkt och det mesta går att ångra i meddelandet. På telefon visas menyn som ett ark nerifrån
- Nytt i API:t: `GET /api/items/:id/state` (Min lista, följer, nästa avsnitt) och `POST /api/items/:id/continue` (tar bort en titel ur Fortsätt titta utan att markera den som sedd, med ångra). Barnprofiler kan inte nå titlar över åldersgränsen – inte heller längre via `POST /api/items/:id/watched`
- **Aktivitet** i menyraden för administratörer: en ring runt ikonen medan servern skannar, analyserar, kodar om eller spelar in, och en panel med förloppet (bygger på `GET /api/jobs`)
- Webbgränssnittet har fått gemensamma komponenter (`web/js/ui/`, se `docs/ui-komponenter.md`): alla `confirm()`/`prompt()` är ersatta med riktiga dialoger som fungerar med fjärrkontroll, i installerad app och med skärmläsare (PIN och lösenord i dolda fält, Avbryt i fokus vid borttagning, Escape stänger, fokus tillbaka); skelett i sidans form medan den laddas; enhetliga tomma lägen och fel med *Försök igen*; meddelanden med Ångra som läses upp; alla ikonknappar har namn; flikar med piltangenter; minst 44 px stora mål på pekskärm

## 0.6.1
- Rättat: undertexter som slogs på mitt i en film syntes inte (eller först efter flera minuter). Ett inbäddat spår lästes från filmens början och skickades först när hela filen var läst – för en stor film tar det minuter. Nu läses spåret där tittaren är (text och Blu-ray/PGS), visas inom någon sekund och fylls sedan i medan man tittar; efter spolning läses det nya stället direkt. Färdiga spår sparas som förut

## 0.6.0
- Omstrukturering utan ändrad funktion: serverns routes är uppdelade per område (`server/routes/`) med säkerhetsmodellen samlad i `server/http/router.js`, och webbklienten är uppdelad i ES-moduler (`web/js/`)
- Drift: segment långt bakom uppspelningen tas bort (en hel film hamnar inte längre i /transcode, som ofta ligger i RAM); säkerhetskopia av databasen före varje uppgradering (`backups/före-uppgradering-*.db`) och varning om en äldre version startas mot en nyare databas; containern startar snabbare (ägarbyte bara på filer som behöver det); ordnad avstängning (omkodningar stoppas, databasen stängs); tidsstämplar i loggen; hälsokontrollen frågar databasen; tidszon (`TZ`, standard Europe/Stockholm) för skärmtid, inspelningar och nattliga säkerhetskopior
- CI: imagen röktestas (startas, hälsokontroll, integritetskontroll, ffmpeg) innan den publiceras, bygget cachas och varje version får även en `sha-`-tagg att gå tillbaka till
- Snabbare: gzip och ETag för webbappen, JSON och bilder (biblioteket med 4 000 filmer: 1,4 MB → 95 kB), "Nästa avsnitt" på startsidan, långa bibliotek ritar bara synliga kort
- Spelaren stängs vid utloggning, utgången inloggning och profilbyte (en barnprofil kunde annars titta vidare på en film som spelades i litet fönster); efter ny inloggning kommer man tillbaka till sidan man var på; uppspelningsfel försöks igen högst några gånger och visar sedan ett begripligt fel
- Ingen kontakt med servern visar "Servern svarar inte" med en Försök igen-knapp; tydlig fokusmarkering för tangentbord och fjärrkontroll; stöd för "minska rörelse"; inga sidor går att skrolla i sidled på telefonen; tomma vyer för musik och ljudböcker utan bibliotek; "Spela in serien" har två tydliga knappar i stället för en fråga där Avbryt betydde något
- Filnamn: å/ä/ö från macOS (SMB) går att söka på och slås ihop rätt, "Film cd1/cd2" blir delar i stället för versioner, dubbelavsnitt "S01E01E02" och "The 100 - 101" i en säsongsmapp tolkas rätt; inspelningar får rätt datum i filnamnet efter midnatt
- Rättat: omkodade filmer kunde stoppa i Chrome med "formatet stöds inte" (särskilt med NVENC). Segmenten överlappade i avkodningstid på grund av B-bilder; omkodningen görs nu utan B-bilder så att segmenten passar exakt ihop
- Snabbare start när filmen ändå måste omkodas (t.ex. vald kvalitet 1080p för en 4K-film): servern väntar inte längre upp till 10 s på nyckelbilder som inte behövs. En film som bakgrundsanalysen redan köat flyttas först i kön när någon trycker Spela
- Omkodning av 4K med processorn använder snabbare inställningar (x264 superfast, enklare skalning)
- Fungerar inte hårdvaruomkodningen visar loggen och Administration → Säkerhet nu en konkret åtgärd (t.ex. saknad --runtime=nvidia, för gammal drivrutin, för många samtidiga kodningar)
- Rättat: appikonerna (hemskärmen på telefonen, iPhone/Apple TV/Android-apparna) var tomma/svarta – de är omritade. Ta bort webbappen från hemskärmen och lägg till den igen för att få den nya ikonen
- Avsnitt utan nummer i filnamnet matchas mot TMDB på titel (över alla säsonger, även specialavsnitt) i stället för att få fel avsnitts namn; titlar som skrivits över återställs vid nästa skanning. Serier som inte hittades försöker igen när avsnitt tillkommer och en gång i veckan
- Snabbare start: stickproven som kontrollerar filens index körs samtidigt, och spelaren väntar högst 10 s på nyckelbilder. Loggen visar för varje uppspelning vad som valdes, hur lång tid beslutet tog, när första segmentet var klart och om servern inte hinner med
- Granskning av dataskydd: en omdöpt eller uppgraderad fil (t.ex. 720p → 1080p via Sonarr/Radarr) behåller nu framsteg, sett-markering och Min lista; omdöpta musikfiler behåller spellistor, favoriter och historik; onumrerade avsnitt behåller sitt nummer; säkerhetskopior och cachefiler skrivs atomiskt (en avbruten kopia kan inte längre tränga undan en hel); återställning godtar bara en BraXhn-databas
- Granskning av säkerhet: skadliga mediefiler kan inte längre låsa servern via undertext- eller nyckelbildstolken; barnprofiler kan inte hämta bilder från titlar över åldersgränsen; ogiltiga adresser ger 400/404 i stället för internt fel
- Snabbare start: nyckelbilderna läses ur filens eget index (MKV/MP4) på någon sekund i stället för att hela filen läses, så att filmer kan skickas utan omkodning direkt första gången. ffmpeg startas redan när man trycker Spela, och omkodning börjar med korta segment (2 s)
- Blu-ray-undertexter (PGS) visas som bilder i webbspelaren i stället för att brännas in – strömmen startar inte om och behöver inte omkodas när undertexten väljs
- Vid NVIDIA/Intel/AMD-omkodning avkodas videon också på grafikkortet (`HW_DECODE=0` stänger av)
- Unraid: ny mall `braxhn-tv-nvidia.xml` med `--runtime=nvidia` och NVIDIA-variablerna färdiga; den vanliga mallen har fält för NVIDIA och `/dev/dri`
- Rättat: alla omkodningar misslyckades när HWACCEL=nvenc var satt utan NVIDIA-drivrutin i containern (`Cannot load libcuda.so.1`). Servern provar nu hårdvaruomkodaren vid start och går automatiskt över till processorn om den inte fungerar; säkerhetskontrollen visar varför
- Serier med lösare filnamn känns igen: "Byggare Bob 026 - Titel", "Kaspar2", "Lille Luj Disc3", "Turesdvd2", "Sunes.Jul.Volym.2-8". Avsnitt utan nummer i en seriemapp numreras i namnordning
- Filmer som inte analyserats än startar utan omkodning: nyckelbilderna tas fram direkt när man trycker på Spela (före bakgrundsanalysen, högst 25 s väntan), och bakgrundsanalysen indexerar nyckelbilder före miniatyrer m.m.
- Rättat: filmer som omkodades startade inte på iPhone/iPad (Safaris egen HLS-spelare klarar inte Dolby Digital i TS-segment – ljudet blir nu AAC där). Spelaren visar "Startar omkodning…" och ett begripligt fel om uppspelningen misslyckas
- Ny logotyp (räls mot en linuxserver, X som andreaskors) i webben, som appikon i iOS, Android och Google TV, och som appikon och topphylla på Apple TV
- Installerbar app på telefonen: manifest med ikoner, service worker (startar även utan kontakt med servern), "Installera som app" i menyn, meny längst ner på telefon, anpassad spelare och kompakt litet fönster
- Rättat: många filmer startade inte när de omkodades (spelaren gav upp efter 10 s och bytte kvalitetssteg, vilket startade om omkodningen). Spelaren väntar nu upp till 60 s, och flera kvalitetssteg används bara utanför hemmet
- Bättre matchning mot TMDB: titlar på två språk, ett ord för mycket, "01" i stället för "del 1", utgåvetillägg (Director's Cut, Extended) och kvalitetsord (1080p, BluRay, x264) – och hellre ingen träff än fel film. Titlar som tidigare inte hittades försöker igen
- Dubbletter (samma film i flera kvaliteter eller med olika filnamn) slås ihop till en film; servern väljer fil efter önskad kvalitet
- Filmbiblioteket visar filmer i samma samling som ett samlingskort (kan stängas av med "Alla filmer")
- Ny spelare: egen kontrollrad med tidslinje, titel och tid, ⏮ ⟲10 ▶ ⟳30 ⏭ ⏹, inställningar (kvalitet, ljud, undertexter), volym och helskärm – visas vid paus eller när musen rör sig. Inga dubbla tidslinjer längre
- Litet fönster: filmen fortsätter i en rad längst ner medan man bläddrar (← Tillbaka, Escape eller Bakåt); klicka på bilden för att gå tillbaka till helskärm, ⏹ stoppar
- Rättat: skanningar och "Hämta om all metadata" fick vänta i timmar bakom tunga analyser (miniatyrer, nyckelbilder, intro, förhandsbilder). Analyserna körs nu i en egen bakgrundskö, och adminsidan visar båda köerna
- Kopierade Blu-ray-skivor (`BDMV/STREAM/*.m2ts`) blir en film med skivans namn – varningstexter, loggor och andra klipp på skivan skannas inte längre in som egna titlar (de som redan finns tas bort vid nästa skanning)
- Rättat: containern startade inte (avslutades direkt utan begriplig logg) när omkodningsmappen var en monterad volym – nu töms bara innehållet
- Unraid-mallen har fått *Port i containern*, så att servern kan köras med egen IP-adress (Custom: br0) på t.ex. port 80
- Anpassningsbar kvalitet (ABR): vid omkodning med automatisk kvalitet kan spelaren växla ner till 720p/480p när nätet blir sämre
- Flera versioner av samma film (t.ex. 4K och 1080p) visas som en film; servern väljer bästa versionen per enhet och webben har en versionsväljare
- Rollista och personsidor från TMDB, och sökning på personer; apparna visar rollistan i detaljvyn
- Trailers: lokala trailerfiler spelas från titelsidan (och skannas inte längre in som egna filmer), TMDB-trailern öppnas på YouTube
- Årssammanfattning ("Ditt år") per person
- Live-TV: pausa och spola tillbaka (timeshift, standard 2 timmar) med disktak och Live-knapp
- Inspelningar: reklamavbrott hittas i bakgrunden och kan hoppas över med en knapp eller automatiskt
- Sovtimer i webben, iOS/tvOS och Android/bil
- Jämn ljudnivå i musik (ReplayGain/R128, annars mätning i bakgrunden)
- Låttexter från .lrc eller taggar, synkade i webben
- Smarta spellistor i webben, iOS och bilen
- Inställbara hopp för ljudböcker och poddar; hoppa över tystnad i poddar på Android
- Skärmtid för profiler med "Tiden är slut för idag"-skärm
- Följ serier: "Nytt för dig" i webben och apparna, och personliga notiser om nya avsnitt via ntfy eller webhook
- Automatisk offline-synk av nästa osedda avsnitt i iOS- och Android-appen
- Diskövervakning med notiser och tidigare städning av omkodningsmappen
- Import av tittarhistorik från Plex och Jellyfin/Emby
- Prometheus-mätvärden på /metrics
- DLNA/UPnP för smart-TV utan app (avstängt som standard)

## 0.5.1
- Stabilitet: servern kraschar inte längre när ett live-segment, en inspelning eller ett poddavsnitt raderas under uppspelning, och avbrutna spolningar lämnar inga öppna filer
- Omkodning/remux pausas när den ligger långt före spelaren – en 4K-film fyller inte längre disken på några minuter
- Säkerhet: profilernas sessioner loggas ut tillsammans med kontot, passkey-data kan inte längre stoppa servern, barnprofiler kan inte byta till en profil med högre åldersgräns utan lösenord, och att lägga till en passkey kräver tvåstegskod när 2FA är på
- En trasig säkerhetskopia byts aldrig in vid återställning
- Ljudböcker tas inte bort när en mapp tillfälligt inte går att läsa; filer där ffprobe misslyckades läses om vid nästa skanning
- Poddar: manuellt nedladdade avsnitt raderas inte efter 15 minuter, och datum med CEST/BST tolkas rätt
- Webben: titelsidan räknas inte som uppspelning, musikbaren stoppar ljudet helt, menyn kommer tillbaka efter Bakåt
- iOS/tvOS: poddlistan visas igen
- Android: nedladdningar kan spelas utan nät från Inställningar, spelade låtar räknas, och byte av ljudspår eller undertext lämnar ingen omkodning kvar på servern
- Musik- och ljudboksbibliotek visas inte längre som tomma rutnät i apparna
- Serier med samma namn men olika år ("Doctor Who (1963)" och "(2005)") hålls isär; serier som redan slagits ihop delas upp vid nästa skanning
- Två enheter på samma konto kan titta på samma titel samtidigt utan att stoppa varandras omkodning
- Webben: låtar, kapitel, träffar i TV-guiden och mappväljaren går att välja med tangentbord och fjärrkontroll; Bakåt stänger spelaren; TV-guiden går att bläddra ett dygn bakåt
- iOS: nedladdningar som blir klara i bakgrunden sparas direkt, inte först när appen öppnas

## 0.5.0
- Notiser till mobilen (ntfy, Pushover, Gotify, Discord, Telegram, webhook) vid attacker, spärrade konton, certifikat- och backupproblem
- Servern talar om när en ny version finns
- Manuell matchning ("fel film?"), anime med absolut avsnittsnumrering
- Undertexter laddas ner automatiskt vid skanning, på flera språk
- Kapitel och val av ljudspår/undertexter i apparna
- Krypterade säkerhetskopior till annan mapp eller S3-kompatibel lagring (Backblaze B2, Wasabi, MinIO, AWS)
- Sonarr/Radarr: direkt skanning via webhook och önskemål av filmer och serier från appen
- Trakt: synk av sett-status och scrobbling
- Ljudböcker (kapitel, position) och poddar (RSS)
- Live-TV och inspelning (HDHomeRun och M3U/XMLTV)
- App för Google TV/Android TV

## 0.4.0
- Let's Encrypt inbyggt, passkeys
- Musik, profiler med åldersgräns, titta tillsammans, offline-nedladdning
- HEVC/HDR/Dolby Vision-remux, förhandsbilder vid spolning, hoppa över sammanfattning
- Statistik, säkerhetskopior, filbevakning

## 0.3.0
- Säkerhet för internet: 2FA, spärrar, hashade token, säkerhetslogg
