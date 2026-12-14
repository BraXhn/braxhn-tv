using System.Drawing;

namespace BraXhnTV;

/// <summary>
/// Det lilla fönstret för den inbyggda spelaren (P eller knappen uppe till höger): filmen spelar vidare i ett hörn
/// nere till höger medan man bläddrar i biblioteket. Testas i BraXhnTV.Tests (MiniPlayerTest).
/// </summary>
public static class MiniPlayer
{
    /// <summary>
    /// Var det lilla fönstret ligger i appens fönster (klientytan). dpi: skärmens skala (1 = 96 dpi). Ungefär en
    /// tredjedel av bredden i 16:9, minst 320 och högst 560 bildpunkter (gånger skalan), och aldrig större än att
    /// det får plats med marginalen runt om.
    /// </summary>
    public static Rectangle Place(Size client, double dpi)
    {
        if (client.Width <= 0 || client.Height <= 0) return Rectangle.Empty;
        dpi = Math.Max(1, dpi);
        var margin = (int)Math.Round(20 * dpi);
        var w = Math.Clamp(client.Width * 0.3, 320 * dpi, 560 * dpi);
        // Litet fönster: hälften av bredden eller höjden får räcka
        w = Math.Min(w, Math.Max(1, client.Width - 2 * margin));
        w = Math.Min(w, Math.Max(1, (client.Height - 2 * margin) * 16 / 9.0));
        var width = Math.Max(1, (int)Math.Round(w));
        var height = Math.Max(1, (int)Math.Round(width * 9 / 16.0));
        var x = Math.Max(0, client.Width - margin - width);
        var y = Math.Max(0, client.Height - margin - height);
        return new Rectangle(x, y, width, height);
    }

    /// <summary>
    /// Tangenterna i det lilla fönstret: bara mediatangenterna (spela/paus, nästa, stopp) går till spelaren, allt
    /// annat till sidan man bläddrar i.
    /// </summary>
    public static bool KeyForPlayer(int vk) =>
        vk is PlayerUi.VkMediaPlayPause or PlayerUi.VkMediaNext or PlayerUi.VkMediaStop or PlayerUi.VkVolumeMute;
}
