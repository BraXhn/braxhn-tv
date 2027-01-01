# BraXhn TV på Raspberry Pi 4

En färdig avbild för minneskortet som gör en Raspberry Pi 4 till en TV-box för BraXhn TV. Den startar direkt i
webbappens TV-läge (styrs med TV:ns fjärrkontroll via HDMI-CEC) och spelar filmer och serier i en egen spelare (mpv)
med hårdvaruavkodning – 4K HEVC utan omkodning.

**Inte provad på en riktig Raspberry Pi än.** Allt utom själva hårdvaran (avkodaren, CEC, skärmlägen) är testat på
en vanlig dator; avbilden byggs av GitHub Actions.

## Det här behövs

- Raspberry Pi 4 (2 GB räcker, 4 GB är bättre) med officiell strömadapter (5,1 V 3 A). Pi 3 och Pi 5 stöds inte än.
- Ett minneskort på minst 16 GB (A1/A2-klassat går snabbare).
- En micro-HDMI-kabel till TV:n – använd porten närmast strömkontakten (HDMI 0).
- En BraXhn TV-server i en version nyare än 1.5.5 (den som har stöd för skärmen).

## Installera

1. Hämta `BraXhnTV-Pi4-<version>.img.xz` från [utgåvorna](https://github.com/BraXhn/braxhn-tv/releases) eller från
   senaste körningen av *Actions → Raspberry Pi-avbild → Artifacts*. Kontrollera gärna summan i `.sha256`-filen.
2. Öppna [Raspberry Pi Imager](https://www.raspberrypi.com/software/), välj *Raspberry Pi 4*, *Använd egen* och
   filen. Hoppa över Imagers anpassningar (användare, SSH) – de behövs inte. Skriv till minneskortet.
3. Vill du förbereda wifi och server från datorn: öppna startpartitionen (*bootfs*) och skriv i `braxhn.txt`
   (se nedan). Annars frågar skärmen.
4. Sätt kortet i Pi:n, anslut HDMI (och gärna nätverkskabel) och sist strömmen.

## Första starten

Skärmen visar *Välkommen*. Med TV:ns fjärrkontroll (pilar och OK) väljer du:

1. **Nätverk** – med kabel är det redan klart. Annars väljer du wifi i listan och skriver lösenordet med
   tangentbordet på skärmen.
2. **Server** – skärmen letar själv efter BraXhn TV i hemnätet. Hittas den inte skriver du adressen
   (t.ex. `192.168.1.10` eller `tv.exempel.se`).
3. Webbappen öppnas. Logga in med koden: skärmen visar en sexsiffrig kod som du godkänner från telefonen.

Fungerar inte fjärrkontrollen: slå på *HDMI-CEC* i TV:ns inställningar (Anynet+ hos Samsung, SimpLink hos LG, Bravia
Sync hos Sony, EasyLink hos Philips). Ett USB-tangentbord eller en USB-fjärrkontroll fungerar också.

## Fjärrkontrollen

| Knapp | I webbappen | I spelaren |
|---|---|---|
| Pilar, OK | flytta, välja | ← → spola 10 s, OK visar raden / pausar |
| Tillbaka / Exit | tillbaka | stänger spelaren (positionen sparas) |
| Play/Paus | – | spela/pausa |
| ⏪ ⏩ | – | spola 30 s |
| ⏭ ⏮ (eller kanal +/−) | – | nästa/förra avsnitt |
| Ner | – | ljud och undertext (och *Spela i webbläsarens spelare*) |
| Info / Meny | – | titel och tid |
| Sifferknappar | inloggningskoden | – |
| Blå knapp, Setup eller Hem-menyn | skärmens inställningar | – |

Sista 10 sekunderna av ett avsnitt visas *Nästa avsnitt om …* när automatisk uppspelning är på.

## Skärmens inställningar

Blå knapp (eller Setup) öppnar dem när som helst. Där finns wifi, server och:

- **Byt upplösning och frekvens efter filmen** (på) – TV:n ställs om till filmens upplösning och bildfrekvens
  (23,976/24/25/50/60 Hz) så att panoreringar inte hackar, och tillbaka efteråt. Vissa TV-apparater är svarta en
  sekund vid bytet; stäng av om det stör.
- **Spela filmer med skärmens egen spelare** (på) – av = webbläsarens spelare, i högst 1080p.
- **Ljud orört till förstärkaren** (av) – Dolby Digital, DTS och TrueHD skickas som de är över HDMI. Bara om
  förstärkaren eller soundbaren klarar det.
- **Slå på TV:n när skärmen startar** och **Styr med TV:ns fjärrkontroll** (HDMI-CEC, på).
- **Uppdatera skärmen automatiskt** (på) – hämtar nya versioner från din server.
- *Sök efter uppdatering*, *Starta om skärmen* och uppgifter om skärmen (adress, spelarläge, temperatur, version).

## braxhn.txt

Filen ligger på startpartitionen och kan skrivas från vilken dator som helst innan kortet sätts i. Den läses vid
varje start, men bara när den har ändrats – annars gäller det som valts på skärmen.

```
server=192.168.1.10
wifi_ssid=Hemma
wifi_password=hemligt
wifi_country=SE
hostname=braxhn-vardagsrum
```

Lösenordet tas bort ur filen när wifi-nätverket sparats.

## Vad spelas hur

Webbappen frågar skärmen vad den klarar och servern väljer:

- **HEVC (H.265) upp till 4K60, även 10 bitar:** spelas direkt i hårdvara.
- **H.264 upp till 1080p:** direkt i hårdvara. H.264 i högre upplösning kodas om av servern till 1080p.
- **AV1, VP9 och äldre format upp till 1080p:** direkt (Pi:ns processor). Högre kodas om.
- **HDR (HDR10, HLG, Dolby Vision):** servern tonmappar till SDR. Pi:ns skärmväg kan inte skicka HDR än.
- **Ljud:** allt mpv kan (DTS, TrueHD, FLAC …) avkodas till PCM, eller skickas orört med *Ljud orört till
  förstärkaren*.
- Familjefilter, bio-läget med trailers och Titta tillsammans spelas i webbläsarens spelare som förut.

## Uppdateringar

Skärmens program (agenten, spelarraden, inställningssidorna) följer med servern och hämtas från
`/api/pi/agent` när servern uppdaterats. Den nya versionen provas först (`--selftest`); startar den inte, eller har
den inte bekräftat inom tre minuter, läggs förra versionen tillbaka. Går ingenting att starta används versionen från
avbilden. Själva systemet (Raspberry Pi OS, Chromium, mpv) får säkerhetsuppdateringar automatiskt
(`unattended-upgrades`). En ny avbild behövs bara för större ändringar.

Når skärmen servern utan https (vanligt på hemnätet) kan svaret ha ändrats på vägen. Då jämförs filerna först med
samma version på GitHub, och bara exakt likadana filer installeras. Äldre versioner än den som körs tas aldrig emot.
Kommer skärmen inte åt GitHub behåller den sin version och försöker igen senare.

## Felsökning

- **Svart skärm efter starten:** vänta en minut (första starten utökar filsystemet). Prova HDMI-porten närmast
  strömkontakten.
- **Skärmen hittar inte servern:** skriv adressen. Servern måste nås från Pi:n på port 8420 (eller din https-adress).
- **Hackig bild:** kolla *Spelarläge* under inställningarna. *Programvara* betyder att hårdvaruavkodningen inte
  startade – starta om skärmen. 4K H.264 kodas om av servern; det är väntat.
- **Inget ljud via förstärkaren:** stäng av *Ljud orört till förstärkaren*.
- **Loggar:** skärmen har ingen inloggning (SSH är av). Sätt kortet i en dator och läs `/var/lib/braxhn/` på
  rotpartitionen (ext4, läses direkt i Linux): `agent.log`, `launcher.log`, `mpv.log` och `mpv-fel.txt`.

## För utvecklare

- `agent/braxhn_pi.py` – agenten: HTTP-brygga på `127.0.0.1:8771` (webben postar `native-*`-meddelanden till
  `/msg` och lyssnar på `/events`), mpv via JSON-IPC, CEC via kernelns `rc-cec` + uinput, wifi med `nmcli`,
  sökning efter servern, självuppdatering. Bara Pythons standardbibliotek.
- `agent/braxhn.lua` + `input.conf` – spelarraden och tangenterna i mpv.
- `agent/setup.*` – skärmens egna sidor (välkommen, wifi, server, inställningar).
- `agent/launcher.py` – startaren med återställning; följer bara med avbilden.
- `image/` – pi-gen-steget (`stage-braxhn`) och `config`. Bygget: `.github/workflows/pi-image.yml`.
- Tester: `python3 -m unittest discover -s apps/pi/test -p 'test_*.py'` (kör riktig mpv utan bild om den finns)
  och `python3 apps/pi/agent/braxhn_pi.py --selftest`. Webbens och serverns del: `test/pi-native.test.js`.
