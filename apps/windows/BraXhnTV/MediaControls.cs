using Windows.Media;

namespace BraXhnTV;

/// <summary>
/// Windows medieruta (System Media Transport Controls) för appens fönster: titeln i volymrutan och på låsskärmen, och
/// knapparna från tangentbordets medietangenter, hörlurar (AirPods och andra Bluetooth-hörlurar) och medierutan. WebView2
/// kopplar inte webbens Media Session dit, därför gör appen det själv – för webbens spelare och den inbyggda spelaren.
/// Reglerna (vilken spelare, vad en knapp gör) står i Logik/MediaKeys.cs.
/// </summary>
sealed class MediaControls
{
    readonly SystemMediaTransportControls smtc;
    MediaState shown = MediaState.Off;

    /// <summary>En knapp trycktes (på en annan tråd – den som tar emot flyttar till fönstrets tråd)</summary>
    public event Action<MediaButton>? Pressed;

    MediaControls(SystemMediaTransportControls s)
    {
        smtc = s;
        smtc.ButtonPressed += (_, e) =>
        {
            MediaButton? b = e.Button switch
            {
                SystemMediaTransportControlsButton.Play => MediaButton.Play,
                SystemMediaTransportControlsButton.Pause => MediaButton.Pause,
                SystemMediaTransportControlsButton.Stop => MediaButton.Stop,
                SystemMediaTransportControlsButton.Next => MediaButton.Next,
                SystemMediaTransportControlsButton.Previous => MediaButton.Previous,
                SystemMediaTransportControlsButton.FastForward => MediaButton.FastForward,
                SystemMediaTransportControlsButton.Rewind => MediaButton.Rewind,
                _ => null,
            };
            if (b != null) Pressed?.Invoke(b.Value);
        };
        smtc.IsEnabled = false;
    }

    /// <summary>Medierutan för fönstret, eller null (äldre Windows eller fel) – appen fungerar då som förut</summary>
    public static MediaControls? For(IntPtr hwnd)
    {
        try { return new MediaControls(SystemMediaTransportControlsInterop.GetForWindow(hwnd)); }
        catch (Exception ex) { Logg.Write("medieruta: kunde inte startas – " + ex.Message); return null; }
    }

    public void Show(MediaState s)
    {
        if (s == shown) return;
        shown = s;
        try
        {
            var d = smtc.DisplayUpdater;
            if (s.Source == MediaSource.None)
            {
                smtc.PlaybackStatus = MediaPlaybackStatus.Closed;
                d.ClearAll();
                d.Update();
                smtc.IsEnabled = false;
                return;
            }
            smtc.IsEnabled = true;
            smtc.IsPlayEnabled = smtc.IsPauseEnabled = smtc.IsStopEnabled = true;
            smtc.IsFastForwardEnabled = smtc.IsRewindEnabled = true;
            smtc.IsNextEnabled = s.CanNext;
            smtc.IsPreviousEnabled = s.CanPrevious || s.Source == MediaSource.Native;
            smtc.PlaybackStatus = s.Playing ? MediaPlaybackStatus.Playing : MediaPlaybackStatus.Paused;
            d.ClearAll();
            if (s.Video)
            {
                d.Type = MediaPlaybackType.Video;
                d.VideoProperties.Title = s.Title.Length > 0 ? s.Title : AppInfo.Name;
                d.VideoProperties.Subtitle = s.Artist;
            }
            else
            {
                d.Type = MediaPlaybackType.Music;
                d.MusicProperties.Title = s.Title.Length > 0 ? s.Title : AppInfo.Name;
                d.MusicProperties.Artist = s.Artist;
                d.MusicProperties.AlbumTitle = s.Album;
            }
            d.Update();
        }
        catch (Exception ex) { Logg.Write("medieruta: " + ex.Message); }
    }
}
