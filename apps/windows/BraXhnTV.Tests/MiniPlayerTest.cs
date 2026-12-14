using System.Drawing;
using BraXhnTV;
using Xunit;

/// <summary>Det lilla fönstret för den inbyggda spelaren: var det hamnar och vilka tangenter som går till spelaren</summary>
public class MiniPlayerTest
{
    [Fact]
    public void Nere_till_hoger_en_tredjedel_av_bredden()
    {
        var r = MiniPlayer.Place(new Size(1600, 900), 1);
        Assert.Equal(new Rectangle(1600 - 20 - 480, 900 - 20 - 270, 480, 270), r);
    }

    [Fact]
    public void Minst_och_hogst()
    {
        // Smalt fönster: minst 320 bred
        Assert.Equal(320, MiniPlayer.Place(new Size(900, 700), 1).Width);
        // Stor skärm: högst 560 bred
        Assert.Equal(560, MiniPlayer.Place(new Size(3840, 2160), 1).Width);
        // 150 % skalning: gränserna följer med
        Assert.Equal(840, MiniPlayer.Place(new Size(5760, 3240), 1.5).Width);
    }

    [Fact]
    public void Ryms_i_ett_litet_fonster()
    {
        foreach (var client in new[] { new Size(300, 600), new Size(800, 200), new Size(1, 1), new Size(360, 240) })
        {
            var r = MiniPlayer.Place(client, 1);
            Assert.True(r.Width >= 1 && r.Height >= 1);
            Assert.True(r.X >= 0 && r.Y >= 0);
            Assert.True(r.Right <= client.Width && r.Bottom <= client.Height, $"{r} i {client}");
        }
        Assert.Equal(Rectangle.Empty, MiniPlayer.Place(new Size(0, 0), 1));
    }

    [Fact]
    public void Bara_mediatangenterna_till_spelaren()
    {
        Assert.True(MiniPlayer.KeyForPlayer(PlayerUi.VkMediaPlayPause));
        Assert.True(MiniPlayer.KeyForPlayer(PlayerUi.VkMediaNext));
        Assert.True(MiniPlayer.KeyForPlayer(PlayerUi.VkMediaStop));
        Assert.False(MiniPlayer.KeyForPlayer(PlayerUi.VkSpace));
        Assert.False(MiniPlayer.KeyForPlayer(PlayerUi.VkLeft));
        Assert.False(MiniPlayer.KeyForPlayer('P'));
        Assert.Equal(PlayerAction.Mini, PlayerUi.ForKey('P'));
    }
}
