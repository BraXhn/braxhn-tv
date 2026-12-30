# E-post (valfritt)

BraXhn TV kan skicka e-post – och med Microsoft 365 även ta emot svar på supportärenden. Det är **helt valfritt**:
utan e-post fungerar servern precis som förut, och ingen behöver ange en e-postadress.

Med e-post påslaget kan servern skicka:

- **Glömt lösenordet?** – en länk på inloggningssidan för att välja ett nytt lösenord.
- **Bekräftelse av e-postadress** – när någon lägger till eller byter adress under *Mitt konto → E-post*. Adressen
  används först när den är bekräftad.
- **Inbjudningar** – skriv mottagarens adress när du skapar inbjudan under *Administration → Användare*.
- **Supportärenden** – svar och ny status till den som skickade ärendet, och nya ärenden och svar att granska till
  administratörerna. Med Microsoft 365 kan man **svara direkt på mejlet**, så hamnar svaret i ärendet.
- **Uppfyllda önskningar** – när en film, serie, musik eller bok som någon önskat finns i biblioteket.
- **Nya filmer och serier** – en sammanfattning varje dag eller vecka, med affischer. Bara det som profilen får se
  (bibliotek och åldersgräns).
- **Viktiga kontohändelser** – nytt lösenord, inloggning utanför hemmet, avstängd tvåstegsverifiering, ny passkey och
  ändrad e-postadress.

Administratören väljer vilka sorters mejl servern skickar. Varje användare väljer sedan själv under
*Mitt konto → E-post* vilka hen vill ha, och varje mejl har en länk för att sluta få det. Mejlen är på svenska eller
engelska efter mottagarens språk och har inga spårningsbilder.

## Vilken leverantör ska jag välja?

| | Microsoft 365 | Annan e-posttjänst (SMTP) |
|---|---|---|
| Passar | Outlook/Exchange, t.ex. `support@braxhn.net` | Brevo, SMTP2GO, Gmail, Mailjet, en egen server |
| Inloggning | App i Microsoft Entra (ingen användares lösenord) | Användarnamn och lösenord eller applösenord |
| Svar via e-post | Ja | Nej – servern kan bara skicka |

Microsoft stänger av inloggning med lösenord för SMTP (*Basic authentication*) i Exchange Online. Använd därför
**Microsoft 365** om din adress ligger hos Microsoft – då loggar servern in som en app med en egen nyckel i stället
för med ett lösenord.

## Microsoft 365 steg för steg (exempel: support@braxhn.net)

Du behöver vara administratör i Microsoft 365. Det tar ungefär 15 minuter.

### 1. Skapa en appregistrering

1. Gå till [entra.microsoft.com](https://entra.microsoft.com) och logga in som administratör.
2. Välj **Identitet → Program → Appregistreringar → Ny registrering**.
3. Namn: `BraXhn TV`. Kontotyper: **Endast konton i den här organisationskatalogen**. Lämna *Omdirigerings-URI* tom.
   Tryck **Registrera**.
4. På appens översiktssida finns två värden du behöver senare:
   - **Program-id (klient)** – det är *Klient-id* i BraXhn TV.
   - **Katalog-id (klientorganisation)** – det är *Katalog-id* i BraXhn TV.

### 2. Ge appen rätt att skicka och läsa e-post

1. I appen: **API-behörigheter → Lägg till en behörighet → Microsoft Graph → Programbehörigheter**.
2. Kryssa i **Mail.Send** (skicka) och **Mail.ReadWrite** (läsa svar och markera dem som lästa).
   Vill du bara skicka räcker *Mail.Send* – stäng då av *Ta emot svar* i BraXhn TV.
3. Tryck **Bevilja administratörsmedgivande för …** och bekräfta. Status ska bli en grön bock.

### 3. Begränsa appen till brevlådan (viktigt)

Utan begränsning får appen skicka och läsa i **alla** brevlådor i organisationen. Begränsa den till
`support@braxhn.net`. Det görs i Exchange Online PowerShell (`Install-Module ExchangeOnlineManagement`, sedan
`Connect-ExchangeOnline`).

**Sätt A – RBAC för program (Microsofts rekommendation):**

```powershell
# En grupp med brevlådan (en e-postaktiverad säkerhetsgrupp går också)
New-ManagementScope -Name "BraXhn TV" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'support@braxhn.net'"
# Appen som tjänsteobjekt i Exchange: AppId = Program-id, ObjectId = objekt-id från Företagsprogram i Entra
New-ServicePrincipal -AppId <Program-id> -ObjectId <objekt-id> -DisplayName "BraXhn TV"
New-ManagementRoleAssignment -App <Program-id> -Role "Application Mail.Send" -CustomResourceScope "BraXhn TV"
New-ManagementRoleAssignment -App <Program-id> -Role "Application Mail.ReadWrite" -CustomResourceScope "BraXhn TV"
```

Med RBAC för program tar du sedan **bort** behörigheterna *Mail.Send* och *Mail.ReadWrite* från appen i Entra (steg 2),
annars gäller de fortfarande för alla brevlådor. Behörigheterna kommer då från Exchange i stället.
Kontrollera med `Test-ServicePrincipalAuthorization -Identity <Program-id> -Resource support@braxhn.net`.

**Sätt B – Application Access Policy (äldre, fungerar fortfarande):**

```powershell
New-DistributionGroup -Name "BraXhn TV-brevlådor" -Type Security -Members support@braxhn.net
New-ApplicationAccessPolicy -AppId <Program-id> -PolicyScopeGroupId "BraXhn TV-brevlådor" -AccessRight RestrictAccess -Description "BraXhn TV får bara använda support@"
Test-ApplicationAccessPolicy -AppId <Program-id> -Identity support@braxhn.net   # ska ge Granted
```

Ändringar kan ta upp till en timme innan de gäller.

### 4. Skapa en klienthemlighet

1. I appen: **Certifikat och hemligheter → Klienthemligheter → Ny klienthemlighet**.
2. Beskrivning: `BraXhn TV`. Giltighetstid: välj den längsta (24 månader) och **skriv upp datumet i kalendern**.
3. Kopiera **Värde** direkt (inte *Hemlighets-id*) – det visas bara en gång.

När hemligheten gått ut slutar e-posten fungera och Administration → E-post visar *Klienthemligheten har gått ut*.
Skapa då en ny och klistra in den.

### 5. Fyll i Administration → E-post

1. Öppna BraXhn TV hemma och gå till **Administration → E-post**.
2. **Skicka med:** Microsoft 365.
3. **Avsändaradress:** `support@braxhn.net`. **Avsändarens namn:** till exempel `Braxhn TV`.
4. **Katalog-id**, **Klient-id** och **Klienthemlighet (Värde)** från stegen ovan. **Brevlåda** kan vara tom (då används
   avsändaradressen).
5. Kryssa i vilka mejl servern ska skicka och om svar på ärenden ska tas emot. Tryck **Spara**.
6. Kontrollera att servern har en **publik adress** (*Administration → Inställningar*, eller ett parat relä). Länkarna i
   mejlen går dit – utan den kan mejlen inte innehålla länkar.

Klienthemligheten sparas krypterad på servern (nyckeln ligger i `/config/email.key`) och visas aldrig igen – inte ens
för administratören. Lämna fältet tomt när du sparar för att behålla den.

### 6. Skicka ett testmejl

Skriv din egen adress under **Skicka testmejl till** och tryck **Skicka testmejl**. Det fungerar när mejlet kommer
fram. Är *Ta emot svar* på provar servern samtidigt att den får läsa brevlådan. Står det ett fel säger det vad som
behöver rättas (fel hemlighet, saknad behörighet, brevlådan utanför begränsningen …).

### 7. Svar via e-post

Mejl om ett ärende har en egen svarsadress, till exempel `support+t12-3-…@braxhn.net`. Exchange Online levererar
sådana *plusadresser* till `support@braxhn.net` (påslaget som standard sedan 2022; annars:
`Set-OrganizationConfig -AllowPlusAddressInRecipients $true`). Servern läser brevlådan varannan minut och:

- tar **bara** meddelanden som skickats till en sådan svarsadress – övriga mejl i brevlådan rörs inte,
- kontrollerar att avsändaren är den som skickade ärendet (med samma bekräftade adress) eller en administratör,
- hoppar över automatiska svar (frånvaro, studsar) och mejl som Exchange underkänt (SPF/DMARC),
- sparar bara det nya i svaret – citerad text och signaturer tas bort,
- lägger in svaret som om det skrivits i appen (samma regler: bara när teamet bett om mer information, och en vanlig
  användares svar granskas av administratören),
- markerar meddelandet som läst med kategorin **BraXhn TV** i Outlook.

Kan ett svar inte läggas in får avsändaren ett kort mejl om varför. Inget av det här kräver att du ändrar något i
Outlook.

## Annan e-posttjänst (SMTP)

Välj **Annan e-posttjänst (SMTP)** och fyll i server, port, kryptering, användarnamn och lösenord. Med SMTP kan servern
bara skicka; svar på ärenden via e-post kräver Microsoft 365.

| Tjänst | Server | Port och kryptering | Användarnamn och lösenord |
|---|---|---|---|
| Brevo | `smtp-relay.brevo.com` | 587, STARTTLS | SMTP-inloggningen och SMTP-nyckeln under *SMTP & API* |
| SMTP2GO | `mail.smtp2go.com` | 587, STARTTLS (eller 465, TLS) | En SMTP-användare som du skapar under *SMTP Users* |
| Gmail | `smtp.gmail.com` | 465, TLS (eller 587, STARTTLS) | Din Gmail-adress och ett **applösenord** (Google-konto → Säkerhet → Tvåstegsverifiering → Applösenord) |

Hos Brevo och SMTP2GO måste avsändaradressen (eller domänen) vara verifierad hos tjänsten först. En server i hemnätet
utan inloggning kan använda kryptering *Ingen* – servern skickar aldrig ett lösenord okrypterat.

## DNS: så att mejlen inte hamnar i skräpposten

Lägg in de här posterna hos den som har din domän (exemplen gäller `braxhn.net`):

- **SPF** – vilka som får skicka för domänen. Med Microsoft 365: TXT-post på `braxhn.net` med
  `v=spf1 include:spf.protection.outlook.com -all`. Använder du även en SMTP-tjänst lägger du till dess `include:`
  i samma post (det får bara finnas en SPF-post).
- **DKIM** – en digital signatur. I Microsoft 365: *Microsoft Defender → E-post och samarbete → Principer → DKIM*,
  välj domänen, skapa nycklarna och lägg in de två CNAME-posterna (`selector1._domainkey` och `selector2._domainkey`)
  som visas. SMTP-tjänsterna visar sina egna DKIM-poster när du verifierar domänen.
- **DMARC** – vad mottagaren ska göra med mejl som inte klarar SPF/DKIM. Börja med en TXT-post på
  `_dmarc.braxhn.net` med `v=DMARC1; p=none; rua=mailto:support@braxhn.net` och skärp till `p=quarantine` när allt
  fungerat ett tag.

## Om något inte fungerar

- **Administration → E-post** visar senast skickade mejl, senaste fel och hur många som väntar i kön. Mejl som inte gick
  att skicka försöker servern igen (efter 1 minut, 5 minuter, 15 minuter och sedan längre) – ett e-postfel stoppar
  aldrig något annat på servern.
- Kommer mejlen inte fram men det står inget fel: titta i skräpposten och kontrollera DNS-posterna ovan.
- *Hittar inte brevlådan*: brevlådan måste vara en riktig brevlåda (eller delad brevlåda) i Microsoft 365, och ingå i
  begränsningen i steg 3.
- Vill du sluta använda e-post: välj **Av – ingen e-post** och spara. Användarnas adresser ligger kvar men används inte.
