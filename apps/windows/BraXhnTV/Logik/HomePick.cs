using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BraXhnTV;

/// <summary>
/// Hemma via den publika adressen (server/localaddr.js, /api/local): när servern är sparad med en publik adress (en
/// domän, BraXhn Relay) och datorn står på hemnätet öppnar appen serverns hemadress i stället. Då kommer
/// förfrågningarna från hemnätet, servern räknar uppspelningen som hemma och filmerna spelas utan omkodning.
/// Samma regler som Apple-appen (apps/apple/Shared/LocalPick.swift) och Android-appen (LocalPick.kt). Testas i
/// BraXhnTV.Tests (HomePickTest); MainForm.Hemma.cs sköter när provet görs.
///
/// Servern ger, över den inloggade publika adressen, sina hemadresser och ett prov (n, proof). Hemadressens
/// /api/local/ping?n=… svarar med samma id och proof bara när förfrågan kommer från hemnätet. En annan maskin med
/// samma IP på ett annat nät kan inte svara rätt, så appen skickar ingen inloggning dit förrän beviset stämmer.
/// </summary>
public static class HomePick
{
    /// <summary>Så länge väntar appen på hemadresserna (ms)</summary>
    public const int ProbeMs = 1200;
    public const int MaxAddrs = 4;

    /// <summary>Svaret från GET /api/local. Saknade fält blir tomma – då provas inget.</summary>
    public sealed record Info(string Id, bool Here, IReadOnlyList<string> Addrs, string N, string Proof)
    {
        public static readonly Info None = new("", false, [], "", "");
    }

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";

    public static Info Parse(string? json)
    {
        try
        {
            if (JsonNode.Parse(json ?? "") is not JsonObject o) return Info.None;
            var addrs = (o["addrs"] as JsonArray)?.Select(Str).Where(a => a.Length > 0).ToList() ?? [];
            return new Info(Str(o["id"]), o["here"] is JsonValue h && h.TryGetValue<bool>(out var b) && b, addrs, Str(o["n"]), Str(o["proof"]));
        }
        catch { return Info.None; }
    }

    static readonly Regex PrivateV4 = new(@"^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.\d{1,3}\.\d{1,3}$");
    static readonly Regex OriginRe = new(@"^https?://[^/\s?#@\\]+$", RegexOptions.IgnoreCase);

    static string? Host(string url) =>
        Uri.TryCreate(url.Trim(), UriKind.Absolute, out var u) && u.Host.Length > 0 ? u.Host.Trim('[', ']').ToLowerInvariant() : null;

    /// <summary>En adress i hemnätet: privat IPv4, .local/.lan/.home eller ett namn utan punkt (inte datorn själv)</summary>
    public static bool IsLocalUrl(string url)
    {
        var h = Host(url);
        if (h == null || h == "localhost" || h.StartsWith("127.", StringComparison.Ordinal)) return false;
        return PrivateV4.IsMatch(h) || !h.Contains('.') && !h.Contains(':') || h.EndsWith(".local", StringComparison.Ordinal)
            || h.EndsWith(".lan", StringComparison.Ordinal) || h.EndsWith(".home", StringComparison.Ordinal);
    }

    /// <summary>
    /// Adresserna som får provas: bara origin (inga sökvägar eller inloggningsuppgifter), inga dubbletter, högst
    /// MaxAddrs, aldrig datorn själv. http bara till adresser i hemnätet; https till vilken värd som helst (certifikatet
    /// kontrolleras). Den sparade adressen själv provas inte.
    /// </summary>
    public static List<string> Candidates(Info info, string saved = "")
    {
        var out1 = new List<string>();
        foreach (var raw in info.Addrs)
        {
            var a = raw.Trim().TrimEnd('/');
            if (!OriginRe.IsMatch(a) || Host(a) is not string h || h == "localhost" || h.StartsWith("127.", StringComparison.Ordinal)) continue;
            if (!a.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && !IsLocalUrl(a)) continue;
            if (saved.Length > 0 && Address.SameOrigin(a, saved)) continue;
            if (!out1.Contains(a, StringComparer.OrdinalIgnoreCase)) out1.Add(a);
            if (out1.Count == MaxAddrs) break;
        }
        return out1;
    }

    /// <summary>Har svaret ett prov som hemadressen kan besvara (id, n och proof)?</summary>
    public static bool CanProve(Info info) => info.Id.Length > 0 && info.N.Length > 0 && info.Proof.Length > 0;

    /// <summary>Ska appen prova alls? Inte när servern redan ser datorn som hemma, eller när provet saknas.</summary>
    public static bool ShouldProbe(Info info) => !info.Here && CanProve(info);

    /// <summary>Pingens adress på en hemadress</summary>
    public static string PingUrl(string origin, string n) => origin.TrimEnd('/') + "/api/local/ping?n=" + Uri.EscapeDataString(n);

    /// <summary>Stämmer svaret från pingen exakt med serverns id och provets bevis?</summary>
    public static bool Matches(Info info, string? pingJson)
    {
        if (info.Id.Length == 0 || info.Proof.Length == 0) return false;
        try
        {
            return JsonNode.Parse(pingJson ?? "") is JsonObject o && Str(o["id"]) == info.Id && Str(o["proof"]) == info.Proof;
        }
        catch { return false; }
    }

    /// <summary>
    /// Samma sida på en annan adress: sökväg, frågor och ankare från url, ursprunget från origin. Används när appen byter
    /// mellan den sparade adressen och hemadressen (och tillbaka), så att man hamnar där man var.
    /// </summary>
    public static string Rebase(string url, string origin)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https")) return origin.TrimEnd('/') + "/";
        return origin.TrimEnd('/') + u.PathAndQuery + u.Fragment;
    }

    /// <summary>
    /// Profilen som är inloggad enligt GET /api/status (user.id), annars null. /api/status svarar alltid 200 – även
    /// utan inloggning (user = null) – så statuskoden räcker inte.
    /// </summary>
    public static long? StatusUser(string? statusJson)
    {
        try
        {
            return JsonNode.Parse(statusJson ?? "") is JsonObject o && o["user"] is JsonObject u && u["id"] is JsonValue v
                && v.TryGetValue<long>(out var id) ? id : null;
        }
        catch { return null; }
    }

    static readonly Regex LoginPage = new(@"^#/(login|profiles|invite)(/|\?|$)");

    /// <summary>
    /// Sidan i appen (#/…) som man ska komma tillbaka till efter bytet med engångskoden, annars null. Samma regler som
    /// webbens homeBack (web/js/views/login.js): bara #/-vägar, aldrig inloggningen, profilvalet eller en inbjudan.
    /// </summary>
    public static string? BackPage(string? url)
    {
        if (url == null || !Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https")) return null;
        var h = u.Fragment;
        if (h.Length is < 3 or > 500 || !h.StartsWith("#/", StringComparison.Ordinal) || h[2] == '/' || LoginPage.IsMatch(h)) return null;
        return h.Skip(1).Any(c => c == '#' || c == '\\' || char.IsWhiteSpace(c)) ? null : h;
    }

    /// <summary>
    /// Hemadressens sida för engångskoden: #/login/home/&lt;kod&gt; och, när den går att ta med, den urlkodade sidan man
    /// var på (url), så att man hamnar där efter inloggningen i stället för på startsidan.
    /// </summary>
    public static string HandoffUrl(string origin, string code, string? url)
    {
        var back = BackPage(url);
        return origin.TrimEnd('/') + "/#/login/home/" + code + (back != null ? "/" + Uri.EscapeDataString(back) : "");
    }

    /// <summary>Är sidan inloggningen eller profilvalet (#/login…, #/profiles)?</summary>
    public static bool IsLoginPage(string? url) =>
        url != null && Uri.TryCreate(url, UriKind.Absolute, out var u) && Regex.IsMatch(u.Fragment, @"^#/(login|profiles)(/|\?|$)");

    /// <summary>Lämnade webbvyn just inloggningen (eller profilvalet) för en vanlig sida? Webbens inloggning laddar inte om sidan.</summary>
    public static bool LeftLogin(string? before, string? now) => IsLoginPage(before) && !IsLoginPage(now) && now != null && !Address.IsLocalPage(now);
}
