using System.Text.Json.Nodes;

namespace BraXhnTV;

/// <summary>Vad som visas i Windows medieruta (SMTC): ingenting, webbens spelare eller den inbyggda spelaren</summary>
public enum MediaSource { None, Web, Native }

/// <summary>Knapparna i medierutan, på tangentbordet och i hörlurarna (AirPods, Bluetooth)</summary>
public enum MediaButton { Play, Pause, Stop, Next, Previous, FastForward, Rewind }

/// <summary>Det som medierutan ska visa just nu</summary>
public sealed record MediaState(MediaSource Source, bool Playing, bool Video, string Title, string Artist, string Album, bool CanNext, bool CanPrevious)
{
    public static readonly MediaState Off = new(MediaSource.None, false, false, "", "", "", false, false);
}

/// <summary>Det webbsidan berättar (meddelandet ms från Inject.cs): spelas, pausat eller inget, och vad</summary>
public sealed record WebMedia(string State, bool Video, string Title, string Artist, string Album, bool Next, bool Previous);

/// <summary>
/// Regler för medieknapparna: vilken spelare som styrs och vad en knapp gör. Själva medierutan sköts av MediaControls.cs
/// (bara Windows); det här går att testa var som helst.
/// </summary>
public static class MediaKeys
{
    const int MaxText = 200;

    static string Text(JsonNode? m, string k)
    {
        var s = m?[k] is JsonValue v && v.TryGetValue<string>(out var x) ? x : "";
        s = new string(s.Where(c => !char.IsControl(c)).ToArray()).Trim();
        return s.Length > MaxText ? s[..MaxText] : s;
    }
    static bool Flag(JsonNode? m, string k) => m?[k] is JsonValue v && v.TryGetValue<bool>(out var b) && b;

    /// <summary>Webbens meddelande { t: 'ms', state, video, title, artist, album, next, prev }; okänt läge = inget</summary>
    public static WebMedia ParseWeb(JsonNode? m)
    {
        var state = Text(m, "state");
        if (state is not ("playing" or "paused")) state = "none";
        return new WebMedia(state, Flag(m, "video"), Text(m, "title"), Text(m, "artist"), Text(m, "album"), Flag(m, "next"), Flag(m, "prev"));
    }

    /// <summary>
    /// Den inbyggda spelaren går före webben när den har startat; annars webben så länge något spelas eller är pausat
    /// (då kan hörlurarnas knapp starta igen). Inget av dem: medierutan stängs.
    /// </summary>
    public static MediaState Pick(bool nativeStarted, bool nativePaused, string nativeTitle, bool nativeHasNext, WebMedia? web)
    {
        if (nativeStarted) return new MediaState(MediaSource.Native, !nativePaused, true, nativeTitle, "", "", nativeHasNext, false);
        if (web == null || web.State == "none") return MediaState.Off;
        return new MediaState(MediaSource.Web, web.State == "playing", web.Video, web.Title, web.Artist, web.Album, web.Next, web.Previous);
    }

    /// <summary>
    /// Knappen för den inbyggda spelaren. Spela och Paus är var för sig (hörlurarna skickar Spela när det är pausat och
    /// tvärtom) – en Spela när filmen redan spelas gör ingenting. Föregående spolar tillbaka (det finns inget föregående avsnitt).
    /// </summary>
    public static PlayerAction NativeAction(MediaButton b, bool paused) => b switch
    {
        MediaButton.Play => paused ? PlayerAction.TogglePause : PlayerAction.None,
        MediaButton.Pause => paused ? PlayerAction.None : PlayerAction.TogglePause,
        MediaButton.Stop => PlayerAction.Stop,
        MediaButton.Next => PlayerAction.Next,
        MediaButton.Previous or MediaButton.Rewind => PlayerAction.Back10,
        MediaButton.FastForward => PlayerAction.Forward10,
        _ => PlayerAction.None,
    };

    /// <summary>Knappen till webbsidan: namnen i Media Session (navigator.mediaSession.setActionHandler)</summary>
    public static string WebAction(MediaButton b) => b switch
    {
        MediaButton.Play => "play",
        MediaButton.Pause => "pause",
        MediaButton.Stop => "stop",
        MediaButton.Next => "nexttrack",
        MediaButton.Previous => "previoustrack",
        MediaButton.FastForward => "seekforward",
        _ => "seekbackward",
    };
}
