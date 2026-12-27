# BraXhn TV i App Store

Så kommer iPhone/iPad- och Apple TV-appen till TestFlight och App Store. Det som bara ägaren kan göra står först;
resten sköter repot (`.github/workflows/apple-release.yml`).

## 1. Engångssteg (ägaren)

1. **Apple Developer Program** (99 USD/år) på <https://developer.apple.com/programs/>. Som privatperson visas ditt
   namn som säljare. Som företag behövs ett D-U-N-S-nummer.
2. **App-id:** developer.apple.com → *Certificates, Identifiers & Profiles* → *Identifiers* → `+` → *App IDs* →
   Bundle ID `net.braxhn.tv` (explicit). Förmågan **Push Notifications** behövs för push-notiserna (Mina ärenden):
   släppflödet slår på den själv via App Store Connect API (`appstore/push-capability.mjs`). Står det en varning om
   det i körningen: bocka i *Push Notifications* på app-id:t för hand och spara. Själva notiserna skickas av BraXhn
   Relay med en egen APNs-nyckel (se `relay/README.md` → *Push-notiser*), inte av appen eller flödet.
3. **Appen i App Store Connect:** <https://appstoreconnect.apple.com> → *Appar* → `+` → *Ny app*. Välj både **iOS** och
   **tvOS**, namnet *BraXhn TV* (är det upptaget: t.ex. *BraXhn TV – egen mediaserver*), primärt språk svenska,
   Bundle ID `net.braxhn.tv`, SKU t.ex. `braxhn-tv`. iPhone, iPad och Apple TV delar app-id, så det blir en app i
   butiken (Universal Purchase).
4. **EU:s näringsidkarstatus (DSA):** App Store Connect → *Affärsverksamhet* → ange om du är näringsidkare. Utan svaret
   syns appen inte i EU. Är du *näringsidkare* visas adress, telefon och e-post i App Store; för en gratis hobbyapp är
   *inte näringsidkare* oftast rätt.
5. **API-nyckel för uppladdning:** App Store Connect → *Användare och åtkomst* → *Integrationer* → *App Store Connect
   API* → *Teamnycklar* → `+`, rollen **App Manager**. Ladda ner `AuthKey_<id>.p8` (går bara en gång).
6. **Hemligheter i GitHub:** repot → *Settings* → *Secrets and variables* → *Actions* → *New repository secret*:

   | Namn | Värde |
   |---|---|
   | `APPLE_TEAM_ID` | Team-ID (10 tecken), developer.apple.com → *Membership details* |
   | `APPSTORE_KEY_ID` | Nyckelns id (Key ID) |
   | `APPSTORE_ISSUER_ID` | *Issuer ID* överst på samma sida |
   | `APPSTORE_KEY_P8` | Hela innehållet i `.p8`-filen, med raderna `-----BEGIN PRIVATE KEY-----` och `END` |

   Klistra aldrig in nyckeln någon annanstans (chatt, ärenden, e-post). Läcker den: återkalla den på samma sida.

## 2. Ladda upp ett bygge

GitHub → *Actions* → **Apple-app till TestFlight och App Store** → *Run workflow* (från `main`, välj båda, iOS eller
tvOS). Flödet signerar appen automatiskt med nyckeln, sätter versionen från `package.json` och ett byggnummer som
stiger vid varje körning, och laddar upp. Efter en kvart syns bygget under *TestFlight* i App Store Connect.

- **TestFlight för familjen:** *TestFlight* → *Interna testare* → lägg till upp till 100 personer med Apple-id i ditt
  team, eller *Externa testare* med en offentlig länk (första bygget granskas kort av Apple).
- **Till App Store:** fyll i App Store-sidan med flödet nedan (avsnitt 3), sedan i App Store Connect: fliken för iOS
  (och tvOS) → välj bygget → fyll i det som flödet inte gör → *Skicka för granskning*. Det sista gör bara du.

Flödet stoppar om raden *Stöd projektet* (`DONATION_LINK`) är påslagen i `project.yml` – donationer är inte tillåtna i
App Store-appar (regel 3.2.1(vi)).

## 3. Det som fylls i i App Store Connect

### Fyll i App Store-sidan (flödet)

Texterna, nyckelorden, kategorin och länkarna står i `apps/apple/appstore/metadata.json` (svenska och engelska) och
fylls i av flödet `.github/workflows/appstore-metadata.yml`. Ändra dem där; texterna nedan ska vara desamma (ett test
jämför dem).

1. GitHub → *Actions* → **App Store-sidan (texter, nyckelord och kategori)** → *Run workflow* från `main` med
   *Torrkörning*: **ja**. Läs loggen: den visar vad som skulle ändras och ändrar ingenting.
2. Ser det rätt ut: kör igen med *Torrkörning*: **nej**.

Flödet skapar versionen (numret från `package.json`) för iPhone/iPad och Apple TV om den saknas, eller byter numret på
versionen som går att redigera, och fyller i namn, undertitel, integritets-URL, kategori (Underhållning, sekundär Foto
och video), beskrivning, nyckelord, kampanjtext, support- och marknadsförings-URL och copyright på båda språken. Det
skickar **aldrig** något till granskning och rör inte pris, tillgänglighet, åldersgräns, appintegritet eller
granskningsinformationen – de fyller du i själv i App Store Connect. Skärmbilder kan skriptet ladda upp från en mapp
(`node apps/apple/appstore/metadata.mjs --skarmbilder=<mapp>`, undermappar `<språk>/<enhetstyp>`, t.ex.
`sv/APP_IPHONE_67`, `sv/APP_IPAD_PRO_3GEN_129`, `sv/APP_APPLE_TV`). I flödet: fyll i *skarmbilder_kor* med id:t för en
lyckad körning av skärmbildsflödet nedan (siffrorna i körningens adress); tomt rör inte skärmbilderna.

### Resten, för hand

| Fält | Vad |
|---|---|
| Integritetspolicy (URL) | <https://github.com/BraXhn/braxhn-tv/blob/main/docs/integritet-appar.md> |
| Appintegritet | *Kundsupport*, *Produktinteraktion* och *Annan diagnostikdata*: inte kopplat till identitet, ingen spårning, syfte *Appfunktionalitet* (samma som `PrivacyInfo.xcprivacy`) |
| Kategori | Underhållning (sekundär: Foto och video) |
| Åldersgräns | Svara på frågorna. Appen visar det som finns på användarens egen server, så svara ärligt om innehåll som kan förekomma; *Obegränsad webbåtkomst*: nej |
| Exportregler | Besvaras redan i appen (`ITSAppUsesNonExemptEncryption = false`: bara Apples vanliga https) |
| Pris | Gratis, alla länder (eller bara Sverige) |
| Skärmbilder | iPhone 6,9", iPad 13" och Apple TV (1920×1080). Tas automatiskt, se *Skärmbilder* nedan |
| Support-URL | <https://github.com/BraXhn/braxhn-tv/issues> |

### Skärmbilder

GitHub → *Actions* → **Apple-app – skärmbilder till App Store** → *Run workflow* (valfri gren). Flödet
(`.github/workflows/apple-screenshots.yml`, ca 45–90 minuter; byggmaskinen *xcode-27* som
standard, samma Xcode som släppflödet, eller *macos-15*) gör allt själv:

1. Startar två demoservrar på Mac-maskinen, en med svenska och en med engelska texter (`scripts/appstore-demo.mjs`).
   Biblioteket är korta klipp ur **Blender Foundations öppna filmer** – *Big Buck Bunny*, *Elephants Dream*, *Sintel*,
   *Tears of Steel* och *Caminandes: Gran Dillama* – med titlar och beskrivningar i NFO-filer, affischer och
   bakgrunder ur filmerna och musiken från *Elephants Dream* och *Tears of Steel*. Allt hämtas från
   download.blender.org; inga TMDB-anrop och inga nycklar.
2. Bygger appen för simulatorn och kör UI-testerna (`apps/apple/UITests`, målen `BraXhnTV-iOS-UITests` och
   `BraXhnTV-tvOS-UITests`). Testet loggar in via appens vanliga inloggningsskärm – appen har inget särskilt läge
   – och tar bilder av startsidan, en films sida, spelaren, biblioteket och musiken.
3. Sparar bilderna som artifacten **appstore-skarmbilder** (zip) under körningen: `sv/` och `en-US/`, med en mapp
   per enhetstyp i App Store Connect – `APP_IPHONE_67` (6,9" iPhone, 1320×2868), `APP_IPAD_PRO_3GEN_129` (13" iPad,
   liggande 2752×2064) och `APP_APPLE_TV` (1920×1080). Flödet fallerar om en bild har mått som Apple inte godtar.

Titta igenom bilderna först: de ska bara visa det fria innehållet. Ladda sedan upp dem med flödet *App Store-sidan*
ovan (*skarmbilder_kor* = skärmbildskörningens id), eller för hand under *Svenska* och *English (U.S.)*.

**Erkännande** (finns också i `ERKANNANDE.txt` i zip-filen): filmerna © Blender Foundation | www.blender.org,
Creative Commons Attribution (CC BY). Musik: *Elephants Dream* – Jan Morgenstern (CC BY); *Tears of Steel* –
© Joram Letwory, www.tearsofsteel.org (CC BY-ND 3.0). Samma demobibliotek passar demoservern till granskningen nedan.

### Beskrivning (svenska)

> BraXhn TV spelar filmer, serier, musik, ljudböcker, poddar och foton från din egen BraXhn TV-server – hemma och på
> resan. Appen innehåller inget eget innehåll: du ansluter till en server som du eller din familj driver.
>
> • Filmer och serier med undertexter, Fortsätt titta och nästa avsnitt
> • Musik med låttexter, spellistor och nedladdning för bilen och flyget
> • Ljudböcker och poddar som minns var du var
> • Barnprofiler med åldersgräns och skärmtid
> • Hemma spelas filerna orörda i full kvalitet; ute anpassas kvaliteten efter nätet
> • Ingen reklam, ingen spårning

### Description (English)

> BraXhn TV plays movies, shows, music, audiobooks, podcasts and photos from your own BraXhn TV server – at home and on
> the go. The app contains no content of its own: you connect to a server that you or your family run.
>
> • Movies and shows with subtitles, Continue watching and next episode
> • Music with lyrics, playlists and downloads for the car and the plane
> • Audiobooks and podcasts that remember where you were
> • Child profiles with age limits and screen time
> • At home files play untouched in full quality; away the quality adapts to the network
> • No ads, no tracking

Nyckelord (högst 100 tecken, inga andra appars namn – regel 2.3.7):

- svenska: `mediaserver,film,serier,musik,ljudböcker,poddar,hemmabio,streaming,undertexter,barnprofil,nas`
- engelska: `media server,movies,tv shows,music,audiobooks,podcasts,home theater,streaming,self-hosted,lyrics`

### Information till granskningen (App Review Information → Notes, på engelska)

> BraXhn TV is a client for the user's own, self-hosted media server (similar to Plex, Jellyfin or Infuse). The app
> contains no content; users connect to a server they run at home.
>
> Demo account: server address `<https://demo.din-domän.se>`, user `granskning`, password `<lösenord>`. The demo
> server only contains public-domain / Creative Commons films (Blender Foundation open movies) and music.
>
> NSAllowsArbitraryLoads: users connect to their own server, which on a home network is usually reached by IP address
> or a local name (e.g. http://192.168.1.10:8420 or http://nas.local) without a public certificate. The app only uses
> plain http for addresses on the local network and for the address the user typed in; sign-in is only sent to the
> saved server address or to a home address the server has proven to be itself.
>
> Local network access is used only to find the user's own server at home.
>
> Background audio is used for music, audiobooks and podcasts.
>
> Single sign-on (if the server has it) uses the user's own identity provider, not a third-party social login.

**Demoservern** fyller du i ovan: en BraXhn TV-server som går att nå utifrån under granskningen (några dagar), med ett
vanligt konto utan administratör och bara fritt innehåll. Byt lösenordet efteråt.

## 4. Kontrollera innan första inskick

- [ ] Appen startar och går att logga in på i TestFlight på en riktig iPhone och Apple TV.
- [ ] Demokontot fungerar utifrån (mobilnät, inte hemma).
- [ ] Ikonerna ser rätt ut (`iOS/Assets.xcassets/AppIcon.appiconset/icon-1024.png` utan genomskinlighet, Apple TV:s
      lager i `tvOS/Assets.xcassets`).
- [ ] Skärmbilderna visar bara fritt innehåll.
