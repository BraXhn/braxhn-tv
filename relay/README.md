# BraXhn Relay

Reläet för fjärråtkomst utan portöppning. Det finns som färdig image, `ghcr.io/braxhn/braxhn-relay:latest` (amd64 och arm64), och startas med `docker-compose.yml` i den här mappen.

**Som Plex fjärråtkomst, men med ditt eget relä:** BraXhn TV nås utanför hemmet utan portöppning i routern, utan VPN och utan omvänd proxy hemma. Hemservern ansluter själv **ut** till reläet och håller en krypterad tunnel öppen; appar, webbläsare, Chromecast och musik- och läsappar ansluter till reläets adress (t.ex. `https://tv.example.com`) och trafiken går genom tunneln hem.

```
telefon / bil / Chromecast ──https──▶  BraXhn Relay (VPS)  ◀──utgående tunnel──  BraXhn TV hemma (Unraid)
```

**Reläet måste köras på en plats som nås från internet**, en liten VPS (1 kärna och 512 MB räcker), en server hos en vän eller en dator med publik IP. Det kan inte köras på samma Unraid som BraXhn TV om du inte ändå öppnar portar dit (då behövs inget relä). Reläet är en egen liten Docker-image, utan ffmpeg och utan npm-beroenden.

### Uppsättning med Caddy (rekommenderas)

Caddy hämtar och förnyar certifikatet från Let's Encrypt automatiskt. På servern som nås från internet:

1. **Domän:** peka ett namn, t.ex. `tv.example.com`, på serverns publika IP (A-post, eller AAAA för IPv6). En gratis DuckDNS-adress fungerar också. Öppna port **80** och **443** i serverns brandvägg.
2. **Filer:** hämta de två filerna till en mapp på reläservern:
   ```
   mkdir -p braxhn-relay && cd braxhn-relay
   curl -fsSLO https://raw.githubusercontent.com/BraXhn/braxhn-tv/main/relay/docker-compose.yml
   curl -fsSLO https://raw.githubusercontent.com/BraXhn/braxhn-tv/main/relay/Caddyfile
   ```
   och skapa en fil `.env` bredvid dem:
   ```
   RELAY_DOMAIN=tv.example.com
   RELAY_ADMIN_TOKEN=<lång slumpad text, t.ex. från: openssl rand -hex 24>
   ```
   (`RELAY_ADMIN_TOKEN` är valfri. Utan den finns ingen adminsida, och parningskoden visas bara i loggen.)
3. **Starta:** `docker compose up -d`, och sedan `docker compose logs relay`. Där står en rad som
   `Start: parningskod ABCD-EFGH-JKLM-NPQR (gäller 15 minuter, en gång)`.
4. **Para hemma:** i BraXhn TV, **Administration → Fjärråtkomst via relä** (från hemnätet): ange reläets adress `https://tv.example.com` och koden, och klicka *Para*. Status visar *Ansluten* inom några sekunder.
5. **Använd adressen:** logga in på `https://tv.example.com` i webbläsaren, eller ange den som serveradress i apparna. Sätt gärna samma adress som *Publik adress* under *Administration → Inställningar → Utanför hemmet* (inbjudningar, Chromecast och länkar använder den).

Ny kod: `docker restart braxhn-relay` eller `docker kill -s HUP braxhn-relay` (koden loggas), eller **Skapa parningskod** på reläets adminsida `https://tv.example.com/_relay/admin` (med `RELAY_ADMIN_TOKEN`). Där syns också vilka servrar som är parade, om de är anslutna, varifrån och hur mycket trafik som gått, och där tar du bort en server. **Koppla bort** i BraXhn TV stänger tunneln och ber reläet glömma servern.

### Uppdatera

```
docker compose pull && docker compose up -d
```

Kör det i mappen med `docker-compose.yml`. Parningen ligger i volymen `relay_data` och finns kvar. Anslutningen bryts några
sekunder, och hemservern ansluter igen själv. Versionen står först i `docker compose logs relay`.

**Har du byggt reläet själv tidigare** (`build: .` i `docker-compose.yml`): byt raderna `build: .` och
`image: braxhn-relay:local` mot `image: ghcr.io/braxhn/braxhn-relay:latest` och kör kommandot ovan i samma mapp.

**Bygga själv** går fortfarande: `docker build -t braxhn-relay:local .` i den här mappen, och
`RELAY_IMAGE=braxhn-relay:local` i `.env`. Vill du stanna på en viss version: `RELAY_IMAGE=ghcr.io/braxhn/braxhn-relay:1.0.1`.

### Utan Caddy (egen omvänd proxy eller egna certifikat)

- **Egen omvänd proxy** (Nginx, Nginx Proxy Manager, Traefik, HAProxy) på reläservern: skicka allt för domänen till reläets port 8080 med **HTTP/1.1 och uppgradering påslagen** (tunneln är en HTTP-uppgradering, `Upgrade: braxhn-relay/1`, som WebSocket), `Host` oförändrad och `X-Forwarded-For`/`X-Forwarded-Proto`, och **utan buffring och tidsgräns** (video, SSE och tunneln är långlivade). Nginx:
  ```nginx
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $http_connection;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 0;
  }
  ```
  I Nginx Proxy Manager: *Websockets Support* på och raderna utom `location` under *Advanced*. HTTP/2 mot klienterna är bra, men proxyn måste prata HTTP/1.1 med reläet. Reläet litar på `X-Forwarded-*` bara från privata adresser (proxy på samma maskin eller i samma Docker-nät). Ange annars proxyns adress i `RELAY_TRUSTED_PROXIES`.
- **Egna certifikat utan proxy:** sätt `RELAY_TLS_CERT` och `RELAY_TLS_KEY` (sökvägar i containern, t.ex. från certbot), `RELAY_PORT=443` och publicera porten (`-p 443:443`); filerna läses in igen var sjätte timme och vid `SIGHUP`. Reläet har ingen egen Let's Encrypt-klient. Använd Caddy om du vill att det sköts automatiskt.
- **Bara för test** fungerar `http://` (t.ex. reläet på en annan dator i hemmet). Administrationen varnar då: utan HTTPS kan inloggningar och video avlyssnas.

### Säkerhet

- **Allt som kommer via reläet räknas som utanför hemmet**, även om tunneln kommer från samma dator och vad klienten än skickar för `X-Forwarded-For`: administration nekas (*Administration är bara tillåten från hemnätverket*), rättning av matchning och metadata följer inställningen för rättning utanför hemmet (på som standard; tvåstegsverifiering krävs bara om ägaren slagit på det, `CURATE_REQUIRE_2FA`), konton utan *fjärråtkomst* nekas, kravet på tvåstegsverifiering utanför hemmet gäller, kvalitetsgränsen utanför hemmet gäller och DLNA och installationen av första kontot nås inte. Parning och bortkoppling görs bara från hemnätet.
- **Inloggningsspärren** gäller per klient: reläet skickar klientens IP i tunnelns egna rubriker (som klienten aldrig når), och hemservern använder den för spärrar och säkerhetsloggen, aldrig för beslut om betrott nät. Klientens egna `X-Forwarded-*` tas bort.
- **Parningen:** koden är 16 tecken (80 bitar), gäller 15 minuter, en gång och högst tre felaktiga försök. Koden skickas aldrig: server och relä gör ett X25519-nyckelutbyte som bekräftas med HMAC nycklad med koden, och den gemensamma hemligheten (HKDF-SHA256) sparas i reläets datafil (läsbar bara för reläet) och i serverns inställningar. Hemligheten skickas aldrig heller.
- **Tunneln:** engångsutmaning från reläet och HMAC-SHA256-bevis åt båda hållen innan den öppnas, fel bevis, återanvänd utmaning eller okänd server nekas (och för många fel ger 429). Hemservern ansluter inte till ett relä som inte kan bevisa hemligheten. Hjärtslag var 15:e sekund; hemservern ansluter igen med växande paus (1 s … 60 s).
- **Ingen öppen proxy:** reläet skickar bara vidare till parade servrar som är anslutna just nu (per domännamn, eller till den enda parade servern), aldrig till en adress klienten anger; `CONNECT`, absoluta adresser och WebSocket-uppgraderingar går inte vidare. Gränser: rubriker 16 kB och 20 s, uppladdning `RELAY_MAX_BODY_MB`, `RELAY_RATE` förfrågningar per minut och `RELAY_MAX_PER_IP` samtidiga per klient-IP, och svar med rubriker inom `RELAY_RESPONSE_TIMEOUT`, men ingen gräns för hur länge en ström (film, SSE) pågår.
- Reläet loggar aldrig token, kakor eller lösenord. Bara anslutningar, parningar och nekade försök (med IP).
- Reläet ser trafiken okrypterad innan den går in i tunneln (som varje omvänd proxy). Kör det på en server du litar på.

### Bandbredd

All video går **två gånger** genom reläservern (in från hemmet, ut till tittaren), så både din uppladdning hemma och VPS:ens trafikkvot räknas. En film i 1080p är 3–8 Mbit/s, två timmar ≈ 3–7 GB per tittare. Välj maxkvalitet utanför hemmet efter den långsammaste länken (*Administration → Inställningar → Utanför hemmet*), och kontrollera VPS:ens trafikgräns. Tunneln lägger till fördröjningen hem–relä, men flödeskontrollen är anpassad för långa avstånd (4 MB per ström).

Hela tunneln är en enda anslutning, så allt som hemservern skickat ligger i samma kö. I versionen efter 1.4.0 håller hemservern själv den kön kort (ungefär 0,2 s, `server/tunnelq.js`): sidor, omslag och knappar går före en film eller ljudbok som spelas, och hastighetsprovet fyller inte tunneln. Det är en ändring i BraXhn TV, inte i reläet, **reläet behöver inte byggas om**, och ett äldre relä fungerar med en ny server och tvärtom (kön använder bara vanliga HTTP/2-PING).

### Push-notiser till iPhone- och iPad-appen (APNs)

Reläet kan skicka riktiga push-notiser till BraXhn TV-appen på iPhone och iPad, till exempel när någons supportärende
får svar. Apple tar bara emot push från den som har **appens APNs-nyckel**, och den hör till utvecklarkontot som äger
appen `net.braxhn.tv` i App Store. Det är bara det relä som drivs av appens ägare som kan ha nyckeln, på ett eget relä
utan nyckel är push av, och allt annat fungerar som vanligt (hemservern märker det själv och skickar ingenting).
Hemservrarna ser aldrig nyckeln: de ber reläet skicka med en förfrågan som är signerad med parningens hemlighet
(`POST /_relay/push`, HMAC över tid, engångs-nonce och kroppen, så att en inspelad förfrågan inte kan spelas upp igen),
och reläet skickar bara till sin egen app.

Så slår operatören på push:

1. **Nyckeln:** developer.apple.com → *Certificates, Identifiers & Profiles* → *Keys* → `+` → ge den ett namn, bocka i
   **Apple Push Notifications service (APNs)** (miljö *Sandbox & Production*) → *Continue* → *Register* → **Download**
   `AuthKey_<KEY ID>.p8` (går bara en gång). Notera *Key ID* (10 tecken) och ditt *Team ID* (*Membership details*).
2. **Lägg filen på reläservern** bredvid `docker-compose.yml`, som `apns/AuthKey.p8`, läsbar för användaren i containern:
   ```
   mkdir -p apns && cp AuthKey_ABC123DEFG.p8 apns/AuthKey.p8
   sudo chown 1000:1000 apns/AuthKey.p8 && chmod 400 apns/AuthKey.p8
   ```
3. **I `.env`:**
   ```
   APNS_KEY_ID=ABC123DEFG
   APNS_TEAM_ID=XYZ987TEAM
   ```
4. **Starta om:** `docker compose up -d`. I `docker compose logs relay` står
   `Push-notiser till apparna: på (net.braxhn.tv, nyckel ABC123DEFG)`, och reläets adminsida har raden *Push-notiser till
   apparna*. I BraXhn TV visar *Administration → Fjärråtkomst via relä* att push är på, med knappen *Skicka testnotis
   till mig*.

Utan Docker Compose: sätt `APNS_KEY_FILE` (sökväg i containern) eller `APNS_KEY` (hela PEM-texten; radbrytningar får
skrivas `\n`), `APNS_KEY_ID` och `APNS_TEAM_ID`. Samma nyckel fungerar för både TestFlight/App Store (production) och
appar byggda från Xcode (sandbox); appen talar om vilken miljö dess token hör till.

Gränser och loggar: högst `RELAY_PUSH_RATE` notiser per minut och hemserver (standard 120) och 100 enheter per förfrågan.
Loggen visar hur många som skickades och varför något misslyckades, men aldrig enheternas token (bara de första tecknen
av en hash). Token som Apple svarar 410 eller `BadDeviceToken` på skickas tillbaka till hemservern, som glömmer dem.
Svarar Apple 403 står *APNs nekade reläets nyckel* i loggen: kontrollera nyckelns id, team-id och att den inte är återkallad.

### Reläets miljövariabler

| Variabel | Standard | Beskrivning |
|---|---|---|
| `RELAY_PORT` / `RELAY_BIND` | 8080 / alla | Port och adress reläet lyssnar på |
| `RELAY_PUBLIC_URL` | adressen parningen kom in på | Reläets publika adress, t.ex. `https://tv.example.com` (visas i BraXhn TV) |
| `RELAY_ADMIN_TOKEN` | – | Lösenord till adminsidan `/_relay/admin` (minst 16 tecken). Utan den: ingen adminsida, koden bara i loggen |
| `RELAY_DATA_DIR` | /data | Parade servrar och deras hemligheter (`relay.json`, 0600) |
| `RELAY_TLS_CERT` / `RELAY_TLS_KEY` | – | Egna certifikat (PEM). Då serverar reläet HTTPS själv |
| `RELAY_TRUSTED_PROXIES` | privata adresser | Proxyadresser (CIDR) som får ange klientens IP med `X-Forwarded-For`; `none` när reläet nås direkt |
| `RELAY_MAX_BODY_MB` | 512 | Största uppladdning genom reläet |
| `RELAY_RATE` / `RELAY_MAX_PER_IP` | 3000 / 64 | Förfrågningar per minut och samtidiga förfrågningar per klient-IP |
| `RELAY_RESPONSE_TIMEOUT` | 120 | Sekunder hemservern har på sig att börja svara |
| `RELAY_CODE_TTL_MIN` | 15 | Minuter en parningskod gäller |
| `RELAY_DEBUG` | – | 1 = logga fel mot hemservern per förfrågan (felsökning; adresser utan token) |
| `APNS_KEY_FILE` / `APNS_KEY` | – | APNs-nyckeln (.p8) som fil eller text. Utan nyckel är push av |
| `APNS_KEY_ID` / `APNS_TEAM_ID` | – | Nyckelns id och utvecklarkontots team-id (10 tecken var) |
| `APNS_TOPIC` | net.braxhn.tv | Appens bundle-id: reläet skickar bara till den |
| `RELAY_PUSH_RATE` | 120 | Push-notiser per minut och hemserver |


## Testerna

Testerna ligger i `test/relay.test.js` och `test/relay-push.test.js` (push mot en låtsad APNs) och körs med resten av sviten (`npm test`).
