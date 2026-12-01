using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using BraXhnTV;
using Xunit;

/// <summary>
/// Sovtimern i den inbyggda spelaren (Logik/SleepCore.cs). Alla fall i test/fixtures/sleep.json, som
/// test/apple-sleep.test.js räknar om mot webbens sleep.js och Expo-appens sleepcore.ts, så att reglerna inte kan glida
/// isär – samma fil som iPhone-appens SleepCoreTests.swift läser.
/// </summary>
public class SleepCoreTest
{
    const double Now = 1_796_158_800_000; // 2026-12-01 21:00 UTC i ms, som i fixturen
    const double Minute = 60_000;

    /// <summary>test/fixtures/sleep.json i repot (tre mappar upp från den här filen)</summary>
    static JsonObject Fixture([CallerFilePath] string here = "")
    {
        var root = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", "..", ".."));
        var file = Path.Combine(root, "test", "fixtures", "sleep.json");
        return JsonNode.Parse(File.ReadAllText(file))!.AsObject();
    }

    static List<JsonObject> Cases(JsonObject f, string key)
    {
        var c = f[key]!.AsArray().Select(x => x!.AsObject()).ToList();
        Assert.NotEmpty(c);
        return c;
    }

    /// <summary>Ett tal ur fixturen; null = missing (oändligt för left, NaN för pos och dur)</summary>
    static double Num(JsonNode? v, double missing) => v is JsonValue j && j.TryGetValue<double>(out var d) ? d : missing;

    static SleepCore.State? State(JsonNode? v) =>
        v is JsonObject o ? new SleepCore.State(Num(o["until"], 0), o["end"] is JsonValue e && e.GetValue<bool>()) : null;

    static void Same(double want, double got, string msg)
    {
        if (double.IsInfinity(want) || double.IsInfinity(got) || double.IsNaN(want)) Assert.True(want.Equals(got), $"{msg}: väntat {want}, fick {got}");
        else Assert.True(Math.Abs(want - got) < 1e-9, $"{msg}: väntat {want}, fick {got}");
    }

    [Fact]
    public void Fixturen_samma_konstanter_som_webben()
    {
        var f = Fixture();
        Assert.Equal(Now, Num(f["now"], 0));
        Assert.Equal(SleepCore.Fade, Num(f["fadeSeconds"], 0));
        Assert.Equal(SleepCore.StopAt, Num(f["stopAt"], 0));
        Assert.Equal(f["minutes"]!.AsArray().Select(x => x!.GetValue<int>()), SleepCore.Minutes);
        Assert.Equal(new[] { 0, 15, 30, 45, 60, SleepCore.EndChoice }, PlayerUi.SleepMinutes);
    }

    [Fact]
    public void Left_och_fade_som_webben()
    {
        var f = Fixture();
        foreach (var c in Cases(f, "left"))
        {
            var s = State(c["s"])!.Value;
            Same(Num(c["left"], double.PositiveInfinity), SleepCore.Left(s, Now, Num(c["pos"], double.NaN), Num(c["dur"], double.NaN), Num(c["rate"], 1)), c.ToJsonString());
        }
        foreach (var c in Cases(f, "fade"))
            Same(Num(c["fade"], double.NaN), SleepCore.FadeLevel(Num(c["left"], double.PositiveInfinity)), c.ToJsonString());
    }

    [Fact]
    public void Set_och_carry_som_Expo()
    {
        var f = Fixture();
        foreach (var c in Cases(f, "set"))
        {
            var choice = c["v"] is JsonValue v && v.TryGetValue<string>(out var str) ? (str == "end" ? SleepCore.EndChoice : 0) : (int)Num(c["v"], 0);
            Assert.True(State(c["s"]) == SleepCore.Set(choice, Now), c.ToJsonString());
        }
        foreach (var c in Cases(f, "carry"))
            Assert.True(State(c["out"]) == SleepCore.Carry(State(c["s"]), Now), c.ToJsonString());
    }

    [Fact]
    public void Tick_som_Expo()
    {
        var f = Fixture();
        foreach (var c in Cases(f, "tick"))
        {
            var s = State(c["s"])!.Value;
            var o = c["out"]!.AsObject();
            var k = SleepCore.Step(s, Num(c["now"], 0), Num(c["pos"], double.NaN), Num(c["dur"], double.NaN), Num(c["rate"], 1), c["paused"] is JsonValue p && p.GetValue<bool>());
            var msg = c.ToJsonString();
            Same(Num(o["left"], double.PositiveInfinity), k.Left, "left " + msg);
            Same(Num(o["fade"], double.NaN), k.Fade, "fade " + msg);
            Assert.True(o["stop"]!.GetValue<bool>() == k.Stop, "stop " + msg);
            Assert.True((o["countdown"] is JsonValue cd ? cd.GetValue<int>() : (int?)null) == k.Countdown, "countdown " + msg);
            int? label = o["label"] is JsonValue l ? (l.TryGetValue<string>(out var ls) ? (ls == "end" ? (int?)SleepCore.EndChoice : null) : (int?)l.GetValue<int>()) : null;
            Assert.True(label == k.Label, "label " + msg);
        }
    }

    /// <summary>Expo-appens endAction: 'sleep' (spelaren stannar, inget nästa avsnitt) precis när timern väntar på slutet</summary>
    [Fact]
    public void Slutet_som_Expo()
    {
        var f = Fixture();
        var cases = Cases(f, "end");
        Assert.Contains(cases, c => c["action"]!.GetValue<string>() == "sleep");
        Assert.Contains(cases, c => c["action"]!.GetValue<string>() != "sleep");
        foreach (var c in cases)
            Assert.True((c["action"]!.GetValue<string>() == "sleep") == SleepCore.StopsNext(State(c["s"])), c.ToJsonString());
    }

    // Samma fall som test/expo-sleep.test.js och SleepCoreTests.swift

    [Fact]
    public void Ett_steg_i_spelaren()
    {
        var s = SleepCore.Set(15, Now);
        SleepCore.Tick At(double secs, bool paused = false) => SleepCore.Step(s, s.Until - secs * 1000, 100, 1300, 1, paused);
        Assert.Equal(new SleepCore.Tick(900, 1, false, null, 15), At(15 * 60));
        Assert.Equal(15, At(14 * 60 + 1).Label); // avrundas uppåt
        Assert.Null(At(61).Countdown);
        Assert.Equal(60, At(60).Countdown); // sista minuten
        Assert.Equal(1, At(30).Label); // minst 1 min på knappen
        Assert.Equal(1.0, At(10).Fade);
        Assert.Equal(0.5, At(5).Fade);
        Assert.Equal(1.0, At(5, paused: true).Fade); // pausad: nedtoningen väntar
        Assert.False(At(0.31).Stop);
        Assert.True(At(0.3).Stop);
        Assert.True(At(-20, paused: true).Stop); // minuterna gick ut medan den var pausad: timern stängs av
        Assert.Equal(new SleepCore.Tick(double.PositiveInfinity, 1, false, null, null), SleepCore.Step(SleepCore.Off, Now, 1, 2, 1, false));
        var e = SleepCore.Set(SleepCore.EndChoice, Now);
        Assert.Equal(SleepCore.EndChoice, SleepCore.Step(e, Now, 1200, 1320, 1, false).Label);
        Assert.Null(SleepCore.Step(e, Now, 1200, 1320, 1, false).Countdown);
        Assert.Equal(50, SleepCore.Step(e, Now, 1270, 1320, 1, false).Countdown);
        Assert.Equal(0.5, SleepCore.Step(e, Now, 1315, 1320, 1, false).Fade);
        Assert.True(SleepCore.Step(e, Now, 1319.7, 1320, 1, false).Stop);
        Assert.Equal(new SleepCore.Tick(double.PositiveInfinity, 1, false, null, SleepCore.EndChoice), SleepCore.Step(e, Now, 50, 0, 1, false)); // längden okänd: väntar
        Assert.Equal(10.0, SleepCore.Step(e, Now, 1300, 1320, 2, false).Left); // dubbel hastighet
    }

    [Fact]
    public void Foljer_med_till_nasta_avsnitt()
    {
        Assert.Equal(new SleepCore.State(Now + 5 * Minute, false), SleepCore.Carry(new SleepCore.State(Now + 5 * Minute, false), Now)); // minuterna fortsätter räkna
        Assert.Equal(SleepCore.Off, SleepCore.Carry(new SleepCore.State(Now - 1, false), Now)); // redan ute: följer inte med
        Assert.Equal(new SleepCore.State(0, true), SleepCore.Carry(new SleepCore.State(0, true), Now));
        Assert.Equal(SleepCore.Off, SleepCore.Carry(null, Now));
        Assert.False(SleepCore.On(SleepCore.Set(0, Now)));
        Assert.True(SleepCore.On(SleepCore.Set(15, Now)));
        Assert.True(SleepCore.StopsNext(SleepCore.Set(SleepCore.EndChoice, Now)));
        Assert.False(SleepCore.StopsNext(SleepCore.Set(30, Now)));
    }

    [Fact]
    public void Nedtoningen_i_mpv()
    {
        Assert.Equal(80.0, SleepCore.Volume(80, 1));
        Assert.Equal(40.0, SleepCore.Volume(80, 0.5));
        Assert.Equal(0.0, SleepCore.Volume(80, 0));
        Assert.Equal(100.0, SleepCore.Volume(100, 1.5));
        // Bilden mörknar till −75 (som webbens opacity 0,25)
        Assert.Equal(0, SleepCore.Brightness(1));
        Assert.Equal(-38, SleepCore.Brightness(0.5));
        Assert.Equal(-75, SleepCore.Brightness(0));
    }
}
