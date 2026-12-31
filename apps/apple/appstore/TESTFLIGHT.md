# Extern test i TestFlight och App Store-granskning

Det här klistrar du in i App Store Connect när BraXhn TV (iPhone, iPad och Apple TV) ska ut till **externa testare**
i TestFlight och sedan till **App Store**. Texterna på engelska klistras in som de står (granskarna läser engelska);
förklaringarna runt dem är till dig. App Store-sidans texter (beskrivning, nyckelord, kampanjtext) står i
`metadata.json` och fylls i av flödet, se [APPSTORE.md](../APPSTORE.md). Skärmbilderna tas av skärmbildsflödet
(APPSTORE.md → *Skärmbilder*).

Allt som skickar något till Apple (*Skicka till granskning*, *Skicka för granskning*, *Släpp*) gör bara du.

## 1. Checklista, i ordning

### Extern test i TestFlight

1. **Bygget:** kör *Apple-app till TestFlight och App Store* (APPSTORE.md → *2. Ladda upp ett bygge*) från `main` för
   båda plattformarna. Vänta tills bygget **1.7.12 (18.1) eller senare** syns under *TestFlight* för både iOS och
   tvOS och har lämnat läget *Bearbetas*. Exportfrågan om kryptering ska inte dyka upp (se *Vanliga frågor* nedan);
   gör den det ändå: svara *Inga av algoritmerna ovan*.
2. **Testinformation:** *TestFlight* → *Testinformation* (vänstermenyn). Fyll i avsnitt 2 nedan på engelska:
   *Beta App Description*, *Feedback Email*, *Marketing URL*, *Privacy Policy URL*, och under *Beta App Review
   Information* ditt namn, telefon och e-post, **Sign-in required** ikryssat med demokontots användarnamn och lösenord
   (avsnitt 4) och *Review Notes* (avsnitt 5).
3. **Demoservern** ska vara igång och nås från internet innan du skickar in (avsnitt 4). Prova inloggningen från
   mobilnätet, inte hemma.
4. **Extern grupp:** *TestFlight* → *Externa testare* → `+` → t.ex. *Familj och vänner*. Lägg till bygget för iOS
   och för tvOS (*Byggen* → `+`), och fyll i *Vad ska testas* (avsnitt 3) för varje bygge.
5. **Skicka till beta-granskning** (*Submit for Review*). Det första bygget granskas av Apple, oftast inom ett dygn.
   Senare byggen av samma version brukar gå igenom direkt.
6. När bygget är godkänt: bjud in testare med e-post, eller slå på **offentlig länk** för gruppen och dela den.
   Testarna installerar appen **TestFlight** och öppnar inbjudan på iPhone, iPad eller Apple TV.

### App Store

7. **Texterna:** kör flödet *App Store-sidan (texter, nyckelord och kategori)* torrt och sedan på riktigt
   (APPSTORE.md → *3. Det som fylls i*). Det fyller i namn, undertitel, kampanjtext, beskrivning, nyckelord, kategori
   och länkar på svenska och engelska.
8. **Skärmbilder:** titta igenom bilderna från skärmbildsflödet (bara fritt innehåll) och ladda upp dem med flödet
   (*skarmbilder_kor*) eller för hand: iPhone 6,9", iPad 13" och Apple TV, på båda språken.
9. **App Privacy (Appintegritet):** *Appinformation* → *Appintegritet* → *Kom igång*. Du svarar själv; så här ser
   koden ut i dag (samma som `Shared/PrivacyInfo.xcprivacy` och [integritetspolicyn](../../../docs/integritet-appar.md)):
   - *Samlar du in data?* **Ja**, tre typer:
     - **Kundsupport** (*Customer Support*): feedback och ärenden som användaren själv skickar (Inställningar →
       *Skicka feedback*, *Mina ärenden*, *Rapportera felet* i spelaren).
     - **Produktinteraktion** (*Product Interaction*): vad som spelats och hur långt, så att *Fortsätt titta* fungerar.
     - **Annan diagnostikdata** (*Other Diagnostic Data*): appversion, enhet och felet i felrapporter som användaren
       själv skickar.
   - För alla tre: syfte **Appfunktionalitet**, **inte kopplad** till användarens identitet, **ingen spårning**.
   - Inget annat: ingen plats, inga kontakter, ingen reklam, inga analysverktyg från andra. Inloggningen och
     användarnamnet går bara till användarens egen server (inte till dig). Push-notisernas token går via serverns
     BraXhn Relay till Apple och sparas inte där.
   - *Integritetspolicy (URL)*: <https://github.com/BraXhn/braxhn-tv/blob/main/docs/integritet-appar.md>
10. **Åldersgräns:** *Appinformation* → *Åldersgräns* → svara på frågorna (se *Vanliga frågor*).
11. **Pris och tillgänglighet:** gratis; alla länder eller bara Sverige. Kontrollera att EU-frågan om
    näringsidkare är besvarad (APPSTORE.md, steg 4), annars syns appen inte i EU.
12. **Versionen för iOS och för tvOS:** välj bygget (samma som i TestFlight), fyll i *App Review Information* på samma
    sätt som i steg 2 (demokontot och avsnitt 5), och *Copyright* om flödet inte gjort det.
13. Demoservern igång igen? Då **Skicka för granskning** – för iOS och tvOS. Låt demoservern vara igång tills båda är
    godkända (oftast 1–3 dygn; svarar granskaren med en fråga kan det ta längre).

## 2. Testinformation (TestFlight → Testinformation)

**Beta App Description** (klistra in):

```text
BraXhn TV plays movies, shows, music, audiobooks, podcasts, live TV and photos from your own BraXhn TV media server, on iPhone, iPad and Apple TV. The app contains no content of its own and needs a BraXhn TV server (free and open source, https://github.com/BraXhn/braxhn-tv) that you or your family run, or an account on someone else's server.

Sign in with the server's address and your username and password. At home the app finds the server on the local network and plays files untouched in full quality; away from home it uses the server's public address and adapts the quality to the network.

Please tell us what works and what doesn't: use Settings → Send feedback in the app, or send an email.
```

| Fält | Värde |
|---|---|
| Feedback Email | `support@braxhn.net` |
| Marketing URL | <https://github.com/BraXhn/braxhn-tv> |
| Privacy Policy URL | <https://github.com/BraXhn/braxhn-tv/blob/main/docs/integritet-appar.md> |
| Beta App Review Information → Contact | Ditt namn, telefonnummer och e-post (`support@braxhn.net`) |
| Sign-in required | Ja: demokontots **användarnamn** och **lösenord** (avsnitt 4). Skriv dem bara där, aldrig i en fil i repot |
| Review Notes | Avsnitt 5 |

## 3. Vad ska testas – 1.7.12

TestFlight visar texten för testarnas språk. Fyll i båda om du har lagt till svenska under *Testinformation*,
annars bara den engelska.

**English (What to Test):**

```text
Thank you for testing BraXhn TV 1.7.12! Please try:
• Sign in to your server, at home and away from home (mobile data)
• Movies and shows: start, pause, scrub, Continue watching and next episode
• Audio and subtitles: pick them on the title page before playing, and try Search subtitles… when a movie has none
• 4K, HDR and Dolby Vision movies on a screen that supports them, and surround sound via AirPlay or Apple TV
• Music, audiobooks and podcasts, also in the background and on the lock screen
• Downloads on iPhone and iPad: download a movie or an album and play it in flight mode
• Requests: search for something that is missing and request it
• Apple TV: the remote, the timeline previews and Who's watching?
Send feedback in the app (Settings → Send feedback) or email support@braxhn.net.
```

**Svenska (Vad ska testas):**

```text
Tack för att du testar BraXhn TV 1.7.12! Prova gärna:
• Logga in på din server, hemma och utanför hemmet (mobilnät)
• Filmer och serier: starta, pausa, spola, Fortsätt titta och nästa avsnitt
• Ljud och undertext: välj på titelsidan innan filmen startar, och prova Sök undertext… när en film saknar undertext
• 4K-, HDR- och Dolby Vision-filmer på en skärm som klarar det, och surroundljud via AirPlay eller Apple TV
• Musik, ljudböcker och poddar, även i bakgrunden och på låsskärmen
• Nedladdningar på iPhone och iPad: ladda ner en film eller ett album och spela i flygplansläge
• Önska: sök efter något som saknas och önska det
• Apple TV: fjärrkontrollen, förhandsbilderna i tidslinjen och Vem tittar?
Skicka feedback i appen (Inställningar → Skicka feedback) eller mejla support@braxhn.net.
```

**Nyheter i versionen** (*What's New*): visas inte för den allra första versionen i App Store. Till nästa version,
eller om du vill ha en rad för 1.7.12 i TestFlight:

```text
Välj ljud och undertext innan filmen startar, och sök en undertext på nätet när den saknas – nu även i spelaren på Apple TV. 4K HDR-filmer startar snabbare och buffrar mindre, filmer med undertext från Blu-ray startar utan omkodning, och du kan önska poddar och musik.
```

```text
Pick audio and subtitles before the movie starts, and search for subtitles online when they are missing – now also in the player on Apple TV. 4K HDR movies start faster and buffer less, movies with Blu-ray subtitles start without transcoding, and you can request podcasts and music.
```

CarPlay står inte med någonstans: bilen visar appen först när Apple har gett rätten för CarPlay (apps/apple/README.md
→ *CarPlay*). Lägg till det i texterna först när rätten finns och bygget har den.

## 4. Demoservern för granskningen

Granskarna har ingen egen server, så de behöver ett konto på en BraXhn TV-server som går att nå från internet, med
bara fritt innehåll. Gör så här (på en dator eller server som får stå på i några dagar, t.ex. Unraid eller en VPS):

1. **Starta demobiblioteket.** Kräver Node 22.13 eller senare, `ffmpeg`, `ffprobe`, `curl` och `unzip`, och en klon
   av repot:
   ```bash
   git clone https://github.com/BraXhn/braxhn-tv.git && cd braxhn-tv
   node scripts/appstore-demo.mjs --work ~/braxhn-demo --serier
   ```
   Skriptet hämtar korta klipp ur Blender Foundations öppna filmer och musik från download.blender.org (inga
   nycklar, inga TMDB-anrop) och startar två servrar i bakgrunden: svenska texter på port **8420** och engelska på
   port **8421**. `--serier` lägger till en serie med två säsonger, så att granskaren ser säsonger och avsnitt.
   Använd den **engelska** servern (port 8421) för granskningen. Servrarna startar inte av sig själva efter en
   omstart av datorn; kör då skriptet igen (och steg 2 igen).
2. **Byt alla lösenord innan servern nås utifrån.** Skriptets konton och lösenord står öppet i repot (de är till för
   skärmbilderna). Öppna `http://<datorns-ip>:8421` i webbläsaren hemma och logga in som `admin` med lösenordet i
   `scripts/appstore-demo.mjs` (`ADMIN_PW`). Byt sedan:
   - administratörens lösenord till ett nytt, långt lösenord som bara du har;
   - under *Administration → Användare*: ta bort kontona `familjen`, `familjen-ipad` och `familjen-tv` (eller ge dem
     nya lösenord), och skapa ett **vanligt konto** (inte administratör, ingen barnprofil) med t.ex. användarnamnet
     `appreview` och ett nytt, långt lösenord. Det är det kontot granskarna får.
3. **Gör servern nåbar med https.** Något av:
   - **BraXhn Relay:** *Administration → Fjärråtkomst via relä* på demoservern, para med ditt relä (README.md →
     *BraXhn Relay*). Adressen blir reläets, t.ex. `https://demo.braxhn.net`.
   - **Inbyggd Let's Encrypt** eller din omvända proxy (README.md → *Titta utanför hemmet*), med en egen
     underdomän som pekar på port 8421.
   Lägg inte demon på samma adress som din riktiga server, och dela aldrig ett konto på din riktiga server med
   familjens filmer: Apple ska bara se fritt innehåll.
4. **Prova från mobilnätet** (wifi av): logga in i TestFlight-appen med adressen, `appreview` och lösenordet, och
   spela en film och en låt.
5. **Fyll i App Store Connect:** under *Sign-in information* skriver du **användarnamnet** och **lösenordet**. Adressen
   står i granskningsanteckningarna: byt `https://demo.example.com` i avsnitt 5 mot den riktiga adressen innan du
   klistrar in. Lösenordet skrivs bara i App Store Connect, aldrig i anteckningarna, ett ärende eller en fil i repot.
6. **Efteråt:** när både beta-granskningen och App Store-granskningen är klara kan du stänga av demoservern (`kill`
   på numren i `~/braxhn-demo/pids`) eller byta lösenordet. Vid nästa inskick behövs den igen.

**Innehållet i demon** (fritt licensierat): korta klipp ur filmerna *Big Buck Bunny*, *Elephants Dream*, *Sintel*,
*Tears of Steel* och *Caminandes: Gran Dillama* © Blender Foundation | www.blender.org, Creative Commons Attribution (CC BY).
Musiken: *Elephants Dream* – Jan Morgenstern (CC BY), även som ljudboken *Dream of the Elephants*; *Tears of Steel* –
© Joram Letwory, www.tearsofsteel.org (CC BY-ND 3.0). Serien *Open Movies* är delar av samma filmer.

## 5. Granskningsanteckningar (App Review Information → Notes)

Samma text för beta-granskningen (TestFlight) och App Store. Byt adressen innan du klistrar in; användarnamn och
lösenord står i fälten *Sign-in information*, inte här.

```text
BraXhn TV is a client for the user's own media server. The server is free, open-source software (https://github.com/BraXhn/braxhn-tv) that people install at home, for example on a NAS. The app contains no content and no built-in catalog: everything shown comes from the server the user signs in to.

HOW TO SIGN IN
1. Open the app. On the sign-in screen, enter the server address: https://demo.example.com
2. Enter the username and password from the Sign-in information fields and tap Sign in.
The same account works on iPhone, iPad and Apple TV. On Apple TV you can also type with the iPhone keyboard.

DEMO CONTENT
The demo server only contains freely licensed content: the Blender Foundation open movies Big Buck Bunny, Elephants Dream, Sintel, Tears of Steel and Caminandes: Gran Dillama (CC BY, www.blender.org), the music from Elephants Dream by Jan Morgenstern (CC BY, also shown as an audiobook) and from Tears of Steel by Joram Letwory (CC BY-ND 3.0). The TV show "Open Movies" is made of parts of the same films.

FEATURES THAT NEED A REAL SERVER OR CONTENT
The demo server has movies, a TV show, music and an audiobook. These features depend on what the user's own server has and are empty or hidden on the demo: live TV and recordings (needs TV channels on the server), podcasts, photos, searching subtitles online (needs a subtitle service key on the server), 4K/HDR/Dolby Vision and Dolby Atmos (needs such files and a screen or speakers that support them), and SSO sign-in. Requests ("Request") only send a wish to the server's administrator; the app never downloads anything from the internet by itself. Downloads for offline use are available on iPhone and iPad (not on Apple TV).

PERMISSIONS
- Local network: used only to find the user's own server on the home network (faster start and full quality).
- Background audio: music, audiobooks and podcasts keep playing when the app is in the background.
- Push notifications (iPhone and iPad, optional): replies to the user's own support tickets and requests.
- NSAllowsArbitraryLoads: users connect to their own server, which on a home network is usually reached by IP address or a local name (e.g. http://192.168.1.10:8420 or http://nas.local) without a public certificate. Plain http is only used for addresses on the local network and for the address the user typed in; the sign-in is only sent to the saved server address or to a home address the server has proven to be itself.

OTHER
- No in-app purchases, no subscriptions, no ads, no tracking and no third-party analytics.
- Accounts are created by the person who runs the server (or with an invitation link from them); there is no public sign-up. Single sign-on, if the server has it, uses the server's own identity provider.
- Account deletion: users can delete their account in the app under Settings → Delete My Account, right below Sign out (on iPhone and iPad: More → Settings; on Apple TV: the Settings tab). The app explains what is deleted, asks for the password and then deletes the account and its profiles on the server. Server administrators and sub-profiles are shown who can delete them instead. The demo account can be deleted this way.
- Ratings and reviews are only visible to people with an account on the same server; the author and the server's administrator can delete them.
- Encryption: the app only uses Apple's standard HTTPS and Keychain (ITSAppUsesNonExemptEncryption = NO).

Contact: support@braxhn.net
```

## 6. Vanliga granskningsfrågor

| Fråga | Svar |
|---|---|
| **Kryptering / exportregler** | Besvarat i appen: `ITSAppUsesNonExemptEncryption: false` för både iOS och tvOS (`apps/apple/project.yml`). Appen använder bara Apples vanliga https och nyckelringen (en SHA-256 för filnamn är ingen kryptering). App Store Connect frågar därför inte; gör den det: *Inga av algoritmerna ovan* / ingen egen kryptering. |
| **Åldersgräns** | Du svarar själv. Appen har inget eget innehåll, men visar det som finns på användarens server, och det kan vara vad som helst. Svara ärligt på vad som *kan* förekomma (det ger troligen en högre gräns); svara inte *Inget* bara för att demon är barnvänlig. *Obegränsad webbåtkomst*: **nej** (appen har ingen webbläsare). Barnprofiler med åldersgräns och skärmtid styrs på servern. |
| **Användargenererat innehåll** | Omdömen och svar (stjärnor och text) och feedback. De syns bara för konton på samma server, den som skrev och serverns administratör kan ta bort dem, och feedback granskas av administratören innan den skickas vidare. Det finns ingen öppen gemenskap mellan servrar. Svara utifrån det. |
| **Inloggning krävs** | Ja: appen är en klient till användarens egen server. Demokontot i *Sign-in information*, adressen i anteckningarna. Ingen inloggning med Google/Facebook o.d., så *Logga in med Apple* krävs inte. |
| **Köp i appen** | Inga köp, inga prenumerationer, ingen reklam. Raden *Stöd projektet* är avstängd i App Store-bygget (släppflödet stoppar annars). |
| **Konto i appen** | Konton skapas av den som driver servern, eller med en inbjudningslänk som öppnas i appen (*Skapa ditt konto*), och raderas i appen under *Inställningar → Radera mitt konto*. Se *Radera konto* nedan. |

**Radera konto (regel 5.1.1(v)).** En app där man kan *skapa* ett konto ska också låta användaren radera kontot i
appen. Det görs under **Inställningar → Radera mitt konto** (direkt under *Logga ut*; på iPhone och iPad *Mer → Inställningar*, på Apple TV fliken *Inställningar*):
appen förklarar vad som raderas, användaren bekräftar med sitt lösenord (konton från enkel inloggning med kontots
namn), och servern raderar kontot och alla profiler i hushållet (`DELETE /api/me`, samma som webbens *Integritet*).
Sedan loggar appen ut och tar bort nedladdningar och cache. Administratörer och profiler ser en förklaring i stället
(en annan administratör respektive huvudkontot tar bort dem), barnprofiler ser ingenting. Granskarna kan alltså
radera demokontot: kontrollera före varje ny granskning att `appreview` finns, och skapa det igen annars (avsnitt 4).
