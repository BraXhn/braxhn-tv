using System.Text.Json.Nodes;
using BraXhnTV;
using Xunit;

public class MediaKeysTest
{
    static WebMedia Web(string json) => MediaKeys.ParseWeb(JsonNode.Parse(json));

    [Fact]
    public void Webbens_meddelande_tolkas_och_rensas()
    {
        var w = Web("""{"t":"ms","state":"paused","video":false,"title":"Låt\u0007","artist":"Artist","album":"Skiva","next":true,"prev":false}""");
        Assert.Equal(new WebMedia("paused", false, "Låt", "Artist", "Skiva", true, false), w);
        Assert.Equal("none", Web("""{"t":"ms","state":"hackad"}""").State);
        Assert.Equal(200, Web($$"""{"state":"playing","title":"{{new string('x', 5000)}}"}""").Title.Length);
        Assert.Equal("none", MediaKeys.ParseWeb(null).State);
    }

    [Fact]
    public void Inbyggda_spelaren_gar_fore_webben_och_pausat_syns_kvar()
    {
        var web = Web("""{"state":"playing","title":"Podd"}""");
        var n = MediaKeys.Pick(true, false, "Filmen", true, web);
        Assert.Equal(MediaSource.Native, n.Source);
        Assert.True(n.Playing && n.Video && n.CanNext);
        Assert.Equal("Filmen", n.Title);
        var p = MediaKeys.Pick(false, true, "", false, Web("""{"state":"paused","title":"Podd"}"""));
        Assert.Equal(MediaSource.Web, p.Source);
        Assert.False(p.Playing);
        Assert.Equal(MediaState.Off, MediaKeys.Pick(false, true, "", false, Web("""{"state":"none"}""")));
        Assert.Equal(MediaState.Off, MediaKeys.Pick(false, true, "", false, null));
    }

    [Fact]
    public void Horlurarnas_spela_och_paus_vaxlar_aldrig_fel()
    {
        // AirPods skickar Spela när det är pausat och Paus när det spelas – fel håll gör ingenting
        Assert.Equal(PlayerAction.TogglePause, MediaKeys.NativeAction(MediaButton.Pause, paused: false));
        Assert.Equal(PlayerAction.None, MediaKeys.NativeAction(MediaButton.Pause, paused: true));
        Assert.Equal(PlayerAction.TogglePause, MediaKeys.NativeAction(MediaButton.Play, paused: true));
        Assert.Equal(PlayerAction.None, MediaKeys.NativeAction(MediaButton.Play, paused: false));
        Assert.Equal(PlayerAction.Next, MediaKeys.NativeAction(MediaButton.Next, false));
        Assert.Equal(PlayerAction.Back10, MediaKeys.NativeAction(MediaButton.Previous, false));
        Assert.Equal(PlayerAction.Forward10, MediaKeys.NativeAction(MediaButton.FastForward, false));
        Assert.Equal("play", MediaKeys.WebAction(MediaButton.Play));
        Assert.Equal("nexttrack", MediaKeys.WebAction(MediaButton.Next));
        Assert.Equal("seekbackward", MediaKeys.WebAction(MediaButton.Rewind));
    }
}
