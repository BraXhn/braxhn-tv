# Integritetspolicy för BraXhn TV-apparna

*Gäller apparna BraXhn TV för iPhone, iPad och Apple TV (och Android). Senast ändrad 2026-12-27.*
*English below.*

## Kort sagt

BraXhn TV är en app för **din egen mediaserver**. Appen pratar bara med den server du själv skriver in. Ingen
spårning, ingen reklam och ingen statistik åt annonsörer. Tre slags uppgifter kan ändå samlas in, och de används bara
för att appen ska fungera och kopplas inte till vem du är:

- **Kundsupport:** feedback och frågor som du själv skickar från appen.
- **Hur du använder appen:** vad du spelat och hur långt du kommit, så att du kan fortsätta där du slutade.
- **Övrig diagnostik:** tekniska uppgifter i felrapporter som du själv skickar, till exempel appversion och vad som
  gick fel.

Allt det går till din server. Feedback och felrapporter granskas av din administratör innan utvecklarna kan läsa dem,
och utvecklarna ser aldrig ditt namn, dina adresser eller din inloggning.

## Vad appen gör med uppgifter

- **Inloggningen** till din server sparas i enhetens nyckelring (Keychain på Apple) och skickas bara till din server.
- **Inställningar, nedladdade filmer, musik och böcker** sparas bara i appens egen mapp på enheten. De tas bort när du
  tar bort appen eller nedladdningen.
- **Det du tittar på och lyssnar på** (position, historik, favoriter) sparas på din server, som du eller din
  administratör styr. Appen skickar det inte någon annanstans.
- **Hemnätverket:** appen frågar om den får använda det lokala nätverket. Den använder det bara för att hitta din
  server hemma (snabbare start och full kvalitet). Svarar du nej används alltid adressen du skrev in.
- **Feedback och felrapporter** som du själv skickar från appen går till din server. Där granskar din administratör
  dem innan något kan läsas av utvecklarna, och utvecklarna ser aldrig ditt namn, dina adresser eller din inloggning.
- **Push-notiser (iPhone och iPad):** tillåter du notiser skickar appen enhetens notisadress (en token från Apple) till
  din server. När något händer, till exempel att ditt ärende fått svar, ber servern BraXhn Relay skicka notisen via
  Apple. Notisen säger bara vad som hänt, aldrig vad ärendet handlar om. Reläet ser token och notisens korta text men
  sparar dem inte. Stänger du av notiser eller loggar ut glömmer servern token.

## Vem är ansvarig för uppgifterna på servern?

Servern drivs av dig eller av den som bjudit in dig (till exempel någon i familjen). Den personen bestämmer över
uppgifterna där och kan visa, ladda ner och ta bort dem (i webben under *Mitt konto → Integritet och mina uppgifter*).

## Barn

Appen har barnprofiler med åldersgräns och skärmtid som styrs av den vuxna på servern. Inga uppgifter om barn
skickas till oss.

## Kontakt

Frågor om appen: öppna ett ärende på <https://github.com/BraXhn/braxhn-tv/issues>.

---

# Privacy policy for the BraXhn TV apps

*Applies to the BraXhn TV apps for iPhone, iPad and Apple TV (and Android). Last changed 2026-12-27.*

## In short

BraXhn TV is an app for **your own media server**. The app only talks to the server you enter yourself. No
tracking, no ads and no analytics for advertisers. Three kinds of data can still be collected. They are used only to
make the app work and are not linked to who you are:

- **Customer support:** feedback and questions you send from the app yourself.
- **Product interaction:** what you have played and how far you got, so that you can continue where you left off.
- **Other diagnostic data:** technical details in bug reports you send yourself, such as the app version and what went
  wrong.

All of it goes to your server. Feedback and bug reports are reviewed by your administrator before the developers can
read them, and the developers never see your name, your addresses or your sign-in.

## What the app does with data

- **Your sign-in** to your server is stored in the device keychain and is only sent to your server.
- **Settings and downloaded movies, music and books** are stored only in the app's own folder on the device. They are
  removed when you delete the app or the download.
- **What you watch and listen to** (position, history, favourites) is stored on your server, which you or your
  administrator control. The app does not send it anywhere else.
- **Local network:** the app asks for access to the local network. It only uses it to find your server at home
  (faster start and full quality). If you say no, the address you entered is always used.
- **Feedback and bug reports** that you send from the app go to your server. Your administrator reviews them before
  the developers can read anything, and the developers never see your name, addresses or sign-in.
- **Push notifications (iPhone and iPad):** if you allow notifications, the app sends the device's notification address
  (a token from Apple) to your server. When something happens, for example your ticket gets a reply, the server asks
  BraXhn Relay to send the notification through Apple. It only says what happened, never what the ticket is about.
  The relay sees the token and the short text but does not store them. If you turn notifications off or sign out, the
  server forgets the token.

## Who is responsible for the data on the server?

The server is run by you or by whoever invited you (for example someone in your family). That person controls the
data there and can view, download and delete it (on the web under *My account → Privacy and my data*).

## Children

The app has child profiles with age limits and screen time, controlled by the adult on the server. No data about
children is sent to us.

## Contact

Questions about the app: open an issue at <https://github.com/BraXhn/braxhn-tv/issues>.
