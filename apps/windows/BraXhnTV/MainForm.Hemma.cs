using System.Net;
using System.Net.NetworkInformation;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BraXhnTV;

/// <summary>
/// Hemma via den publika adressen (Logik/HomePick.cs, server/localaddr.js). Är servern sparad med en publik adress
/// (en domän, BraXhn Relay) räknar servern allt som "utanför hemmet" – även hemma – och filmerna omkodas. Står datorn på
/// hemnätet öppnar appen därför serverns hemadress: samma inloggning (en engångskod från /api/local/handoff) och samma
/// sida, men förfrågningarna kommer från hemnätet, så filmerna spelas orörda (i den inbyggda spelaren när den kan).
///
/// När: efter att serverns sida laddats på den sparade adressen (start, inloggning, Ladda om), när fönstret aktiveras
/// och när nätet ändras – men aldrig medan något spelas. Hemadressen kontrolleras igen när fönstret aktiveras och när
/// nätet ändras; svarar den inte, eller inte med rätt bevis, går appen tillbaka till den sparade adressen och samma sida.
///
/// SÄKERHET: hemadressen är oftast http. Inloggningen (kakan för den sparade adressen) skickas bara till den sparade
/// adressen. Pingen till hemadressen görs utan kakor och utan omdirigeringar; först när den svarat med serverns id och
/// rätt bevis öppnas den, och då med en engångskod som bara gäller på hemnätet i två minuter.
/// </summary>
sealed partial class MainForm
{
    string? homeOrigin;            // hemadressen som webbvyn använder just nu (null = den sparade adressen)
    bool homeBusy;
    DateTime homeTried, homeLost, homeVerified;
    bool homeWatching;
    System.Windows.Forms.Timer? homeNetTimer;

    /// <summary>Hör adressen till servern som är öppen (den sparade adressen eller hemadressen)?</summary>
    bool IsServerUri(string? uri) => current != null && uri != null
        && (Address.SameOrigin(uri, current.Url) || homeOrigin != null && Address.SameOrigin(uri, homeOrigin));

    static string HomeMenuText => L.T("Hemma: använd serverns hemadress", "At home: use the server's home address");

    /// <summary>Adressen som webbvyn använder för servern just nu</summary>
    string ServerOrigin => homeOrigin ?? current?.Url ?? "";

    static HttpClient HomeHttp(int ms)
    {
        var http = new HttpClient(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromMilliseconds(ms) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("BraXhnTV-Windows/" + AppInfo.Version);
        return http;
    }

    /// <summary>Webbvyns kakor för en adress som Cookie-rubrik (null = inga, dvs. inte inloggad där)</summary>
    async Task<string?> CookiesFor(string url)
    {
        var core = web?.CoreWebView2;
        if (core == null) return null;
        try
        {
            var c = await core.CookieManager.GetCookiesAsync(url);
            return c.Count > 0 ? string.Join("; ", c.Select(x => x.Name + "=" + x.Value)) : null;
        }
        catch { return null; }
    }

    /// <summary>GET /api/local på den sparade adressen (inloggad): hemadresserna och ett nytt prov. null = gick inte.</summary>
    async Task<HomePick.Info?> LocalInfoAsync(ServerEntry sv)
    {
        var ck = await CookiesFor(sv.Url);
        if (ck == null) return null;
        try
        {
            using var http = HomeHttp(8000);
            using var req = new HttpRequestMessage(HttpMethod.Get, sv.Url + "/api/local");
            req.Headers.Add("Cookie", ck);
            using var r = await http.SendAsync(req);
            return r.IsSuccessStatusCode ? HomePick.Parse(await r.Content.ReadAsStringAsync()) : null;
        }
        catch { return null; }
    }

    /// <summary>Provar hemadresserna samtidigt: den första som svarar med rätt id och bevis, annars null</summary>
    static async Task<string?> ProbeAsync(HomePick.Info info, IReadOnlyList<string> candidates)
    {
        if (candidates.Count == 0) return null;
        using var http = HomeHttp(HomePick.ProbeMs);
        var tries = candidates.Select(async a =>
        {
            try
            {
                using var r = await http.GetAsync(HomePick.PingUrl(a, info.N));
                return r.IsSuccessStatusCode && HomePick.Matches(info, await r.Content.ReadAsStringAsync()) ? a : null;
            }
            catch { return null; }
        }).ToList();
        while (tries.Count > 0)
        {
            var done = await Task.WhenAny(tries);
            tries.Remove(done);
            if (await done is string hit) return hit;
        }
        return null;
    }

    /// <summary>Spelas något på sidan (eller i den inbyggda spelaren)? Då byts inte adressen.</summary>
    async Task<bool> BusyPlayingAsync()
    {
        if (player != null || webAwake != "none") return true;
        try
        {
            var r = await (web?.CoreWebView2?.ExecuteScriptAsync("[...document.querySelectorAll('video,audio')].some(e => e.currentSrc && !e.ended)") ?? Task.FromResult("false"));
            return r == "true";
        }
        catch { return true; }
    }

    void StartHomeWatch()
    {
        if (homeWatching) return;
        homeWatching = true;
        // Nätet ändras (annat wifi, kabeln ur, VPN): kontrollera hemadressen en stund senare (flera händelser i rad)
        homeNetTimer = new System.Windows.Forms.Timer { Interval = 3000 };
        homeNetTimer.Tick += (_, _) => { homeNetTimer.Stop(); homeTried = homeVerified = DateTime.MinValue; _ = HomeCheckAsync("nätet ändrades"); };
        NetworkChange.NetworkAddressChanged += (_, _) => { if (!IsDisposed) BeginInvoke(() => { homeNetTimer.Stop(); homeNetTimer.Start(); }); };
    }

    /// <summary>
    /// Sidan har laddats, fönstret aktiverats eller nätet ändrats: är vi hemma (byt till hemadressen), eller har vi
    /// lämnat hemmet (tillbaka till den sparade adressen)?
    /// </summary>
    async Task HomeCheckAsync(string why)
    {
        var sv = current;
        if (sv == null || homeBusy || web?.CoreWebView2 == null) return;
        if (Address.IsLocalPage(web.CoreWebView2.Source)) return;
        StartHomeWatch();
        homeBusy = true;
        try
        {
            if (homeOrigin != null) await HomeStillAsync(sv, why);
            else await HomeEnterAsync(sv, why);
        }
        catch (Exception ex) { Logg.Write("hemma: " + ex.GetType().Name); }
        finally { homeBusy = false; }
    }

    async Task HomeEnterAsync(ServerEntry sv, string why)
    {
        if (!cfg.HomeAddress || HomePick.IsLocalUrl(sv.Url)) return;
        var now = DateTime.UtcNow;
        if (now - homeTried < TimeSpan.FromSeconds(20) || now - homeLost < TimeSpan.FromMinutes(1)) return;
        homeTried = now;
        var info = await LocalInfoAsync(sv);
        if (info == null || !HomePick.ShouldProbe(info) || current != sv) return;
        var candidates = HomePick.Candidates(info, sv.Url);
        if (candidates.Count == 0)
        {
            if (!homeNoAddrLogged) { homeNoAddrLogged = true; Logg.Write("hemma: servern känner inte till någon hemadress (Administration → Hemadress)"); }
            return;
        }
        var hit = await ProbeAsync(info, candidates);
        if (hit == null || current != sv || homeOrigin != null) return;
        if (await BusyPlayingAsync()) { homeTried = DateTime.MinValue; Logg.Write("hemma: hemadressen svarar, men något spelas – byter senare"); return; }
        var core = web?.CoreWebView2;
        if (core == null) return;
        // Inloggad på hemadressen sedan förut: samma sida där. Annars en engångskod från den sparade adressen.
        string target;
        var homeCk = await CookiesFor(hit);
        if (homeCk != null && await LoggedInAsync(hit, homeCk)) target = HomePick.Rebase(core.Source, hit);
        else
        {
            var code = await HandoffAsync(sv);
            if (code == null || current != sv) return;
            target = hit + "/#/login/home/" + code;
        }
        homeOrigin = hit;
        homeVerified = DateTime.UtcNow;
        serverHttp?.Dispose(); serverHttp = null;
        Logg.Write($"hemma: öppnar hemadressen {Address.Label(hit)} ({why})");
        core.Navigate(target);
    }
    bool homeNoAddrLogged;

    static async Task<bool> LoggedInAsync(string origin, string cookies)
    {
        try
        {
            using var http = HomeHttp(3000);
            using var req = new HttpRequestMessage(HttpMethod.Get, origin + "/api/me");
            req.Headers.Add("Cookie", cookies);
            using var r = await http.SendAsync(req);
            return r.StatusCode == HttpStatusCode.OK;
        }
        catch { return false; }
    }

    /// <summary>POST /api/local/handoff på den sparade adressen (inloggad): engångskoden för hemadressen</summary>
    async Task<string?> HandoffAsync(ServerEntry sv)
    {
        var ck = await CookiesFor(sv.Url);
        if (ck == null) return null;
        try
        {
            using var http = HomeHttp(8000);
            using var req = new HttpRequestMessage(HttpMethod.Post, sv.Url + "/api/local/handoff") { Content = new StringContent("{}", Encoding.UTF8, "application/json") };
            req.Headers.Add("Cookie", ck);
            using var r = await http.SendAsync(req);
            if (!r.IsSuccessStatusCode) { Logg.Write($"hemma: engångskoden nekades ({(int)r.StatusCode})"); return null; }
            var code = JsonNode.Parse(await r.Content.ReadAsStringAsync())?["code"]?.GetValue<string>() ?? "";
            return Regex.IsMatch(code, "^[a-f0-9]{64}$") ? code : null;
        }
        catch { return null; }
    }

    /// <summary>Används hemadressen: svarar den fortfarande som just den här servern på hemnätet?</summary>
    async Task HomeStillAsync(ServerEntry sv, string why)
    {
        var home = homeOrigin;
        if (home == null || DateTime.UtcNow - homeVerified < TimeSpan.FromSeconds(20)) return;
        homeVerified = DateTime.UtcNow;
        var info = await LocalInfoAsync(sv);
        bool ok;
        if (info != null && HomePick.ShouldProbe(info)) ok = await ProbeAsync(info, [home]) != null;
        else if (info is { Here: true }) ok = true;   // den sparade adressen ser oss hemma ändå (t.ex. via VPN)
        else
        {
            // Den sparade adressen svarar inte (internet nere hemma?): räcker att hemadressen svarar som hemnät (400 = prov saknas)
            try { using var http = HomeHttp(HomePick.ProbeMs); using var r = await http.GetAsync(home + "/api/local/ping"); ok = r.StatusCode == HttpStatusCode.BadRequest; }
            catch { ok = false; }
        }
        if (!ok && homeOrigin == home && current == sv) LeaveHome($"hemadressen svarar inte längre ({why})");
    }

    /// <summary>Tillbaka till den sparade adressen och samma sida (utanför hemmet nu, eller hemadressen slutade svara)</summary>
    void LeaveHome(string why)
    {
        var sv = current;
        if (homeOrigin == null || sv == null) return;
        homeOrigin = null;
        homeLost = DateTime.UtcNow;
        serverHttp?.Dispose(); serverHttp = null;
        Logg.Write("hemma: " + why + " – tillbaka till " + Address.Label(sv.Url));
        var src = web?.CoreWebView2?.Source;
        web?.CoreWebView2?.Navigate(src != null && !Address.IsLocalPage(src) ? HomePick.Rebase(src, sv.Url) : sv.Url);
    }
}
