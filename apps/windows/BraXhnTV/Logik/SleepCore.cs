namespace BraXhnTV;

/// <summary>
/// Sovtimern i den inbyggda spelaren (mpv), utan Windows Forms och mpv – ren logik. Samma regler som webbspelaren
/// (web/js/player/sleep.js), Expo-appen (apps/expo/src/sleepcore.ts) och iPhone-appen (SleepCore.swift):
/// <list type="bullet">
/// <item>valen: 15, 30, 45 eller 60 minuter, när avsnittet/filmen tar slut, eller av</item>
/// <item>de sista tio sekunderna tonas ljudet ner och bilden mörknar; sista minuten syns en nedräkning</item>
/// <item>spelaren pausas 0,3 s före slutet (positionen sparas, Fortsätt titta börjar där)</item>
/// <item>pausad av användaren: nedtoningen väntar, men minuttimern går ändå och stänger av sig utan att något pausas</item>
/// <item>timern följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med)</item>
/// <item>"när avsnittet tar slut" stoppar i stället för att nästa avsnitt startar</item>
/// </list>
/// Tiderna är millisekunder sedan 1970 som i webben (Date.now()), så att svaren blir exakt desamma. Testas i
/// BraXhnTV.Tests/SleepCoreTest.cs mot test/fixtures/sleep.json (räknas om mot webben och Expo i test/apple-sleep.test.js).
/// Spelaren: SleepTick i MainForm.Spelare.cs.
/// </summary>
public static class SleepCore
{
    /// <summary>Sekunder nedtoning före pausen (som webben)</summary>
    public const double Fade = 10;
    public static readonly int[] Minutes = [15, 30, 45, 60];
    /// <summary>Sekunder kvar då spelaren pausar (lite före slutet, så att avsnittet inte hinner ta slut och nästa starta)</summary>
    public const double StopAt = 0.3;
    /// <summary>Sekunder före pausen då nedräkningen syns</summary>
    public const double CountdownFrom = 60;
    /// <summary>Menyvalet "när avsnittet eller filmen tar slut" (0 = av, annars minuter)</summary>
    public const int EndChoice = -1;

    /// <summary>Until: klockslag (ms sedan 1970) för pausen, 0 = ingen minuttimer. End: pausa när filmen/avsnittet tar slut.</summary>
    public readonly record struct State(double Until, bool End);

    public static readonly State Off = default;

    /// <summary>Nu i millisekunder sedan 1970 (som webbens Date.now())</summary>
    public static double Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static bool On(State? s) => s is State x && (x.Until != 0 || x.End);

    /// <summary>Valet → timerns läge: 0 = av, antal minuter eller EndChoice. now i ms.</summary>
    public static State Set(int choice, double now) =>
        choice == EndChoice ? new State(0, true) : choice > 0 ? new State(now + choice * 60_000.0, false) : Off;

    /// <summary>Timern som följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med)</summary>
    public static State Carry(State? s, double now)
    {
        if (s is not State x) return Off;
        if (x.End) return new State(0, true);
        return x.Until > now ? new State(x.Until, false) : Off;
    }

    /// <summary>
    /// Sekunder kvar till pausen. pos/dur = sekunder i filmen, rate = uppspelningshastighet. Oändligt = okänt (ingen
    /// timer, eller filmens längd är inte känd än). Som webbens sleepLeft.
    /// </summary>
    public static double Left(State s, double now, double pos, double dur, double rate = 1)
    {
        if (s.End) return dur > 0 && double.IsFinite(pos) ? Math.Max(0, (dur - pos) / (rate > 0 ? rate : 1)) : double.PositiveInfinity;
        return s.Until != 0 ? (s.Until - now) / 1000 : double.PositiveInfinity;
    }

    /// <summary>Nedtoningens styrka 1 (full volym) → 0 (tyst) de sista Fade sekunderna. Som webbens sleepFade.</summary>
    public static double FadeLevel(double left) => left < Fade ? Math.Max(0, left / Fade) : 1;

    /// <summary>Ett steg i spelarens mätning</summary>
    /// <param name="Left">Sekunder kvar (oändligt = okänt eller ingen timer)</param>
    /// <param name="Fade">Volym och ljusstyrka 1 → 0; 1 när spelaren är pausad (nedtoningen väntar)</param>
    /// <param name="Stop">Pausa nu och stäng av timern</param>
    /// <param name="Countdown">Sekunder i nedräkningen som syns sista minuten, annars null</param>
    /// <param name="Label">Knappen: minuter kvar (minst 1), EndChoice (när avsnittet tar slut) eller null (av)</param>
    public readonly record struct Tick(double Left, double Fade, bool Stop, int? Countdown, int? Label);

    /// <summary>
    /// paused = spelaren står still (användaren pausade, eller filmen har inte startat): nedtoningen väntar, men
    /// minuttimern går ändå och stänger av sig (Stop) utan att något pausas. Som Expo-appens sleepTick.
    /// </summary>
    public static Tick Step(State s, double now, double pos, double dur, double rate, bool paused)
    {
        if (!On(s)) return new Tick(double.PositiveInfinity, 1, false, null, null);
        var left = Left(s, now, pos, dur, rate);
        var known = double.IsFinite(left);
        return new Tick(
            left,
            paused ? 1 : FadeLevel(left),
            left <= StopAt,
            known && left <= CountdownFrom ? (int?)Math.Max(0, Math.Ceiling(left)) : null,
            s.End ? EndChoice : Math.Max(1, (int)Math.Ceiling((known ? left : 0) / 60)));
    }

    /// <summary>Ska nästa avsnitt hållas tillbaka (kortets nedräkning, slutet)? Ja när timern väntar på slutet.</summary>
    public static bool StopsNext(State? s) => s is State x && x.End;

    /// <summary>Volymen (0–100) under nedtoningen: volymen före den gånger styrkan</summary>
    public static double Volume(int before, double fade) => Math.Clamp(before * Math.Clamp(fade, 0, 1), 0, 100);

    /// <summary>
    /// mpv:s ljusstyrka (−100–0) under nedtoningen: 0 (vanlig) → −75 (som webbens opacity 0,25), i hela steg så att
    /// bilden inte ställs om i onödan
    /// </summary>
    public static int Brightness(double fade) => -(int)Math.Round((1 - Math.Clamp(fade, 0, 1)) * 75, MidpointRounding.AwayFromZero);
}
