using System.Drawing;
using BraXhnTV;
using Xunit;

/// <summary>
/// Musen över den inbyggda spelaren (Logik/Spelarrad.cs): hör fönstret under pekaren till appen (OwnedBy), och
/// varför en rörelse inte räknades (MouseCheck). Felet i 1.4.3: raderna syntes bara vid paus, eftersom muslagret
/// aldrig räknades som appens fönster.
/// </summary>
public class MusenTest
{
    // Ett påhittat fönsterträd, som Windows har det när spelaren är öppen. Varje fönster: förälder (barnfönster) och
    // ägare (fönster som appen visar med Show(owner)). WS_POPUP: bara sådana fönster får ägaren från GetParent.
    sealed record Fonster(nint Parent, nint Owner, bool Popup);

    const nint App = 100, Panel = 101, Mpv = 102, WebView = 103, Muslager = 200, Raden = 201, Tips = 202,
        AnnatProgram = 300, AnnatBarn = 301, Skrivbordet = 1;

    static readonly Dictionary<nint, Fonster> Trad = new()
    {
        [App] = new(0, 0, false),
        [Panel] = new(App, 0, false),             // spelarens panel i appens fönster
        [Mpv] = new(Panel, 0, false),             // mpv:s fönster (en egen tråd) i panelen
        [WebView] = new(App, 0, false),           // webbvyn
        [Muslager] = new(0, App, false),          // MouseLayer: kantlöst WinForms-fönster, ägt av appen, inte WS_POPUP
        [Raden] = new(0, App, false),             // LayerWindow (raderna), likadant
        [Tips] = new(0, Raden, true),             // förklaringen över en knapp: ägd av raden, WS_POPUP
        [AnnatProgram] = new(0, 0, false),
        [AnnatBarn] = new(AnnatProgram, 0, false),
        [Skrivbordet] = new(0, 0, false),
    };

    // Som GetAncestor(GA_ROOT): bara föräldrarna
    static nint Root(nint h)
    {
        if (!Trad.TryGetValue(h, out var f)) return 0;
        while (f.Parent != 0) { h = f.Parent; f = Trad[h]; }
        return h;
    }

    // Som GetWindow(GW_OWNER)
    static nint Owner(nint h) => Trad.TryGetValue(h, out var f) ? f.Owner : 0;

    // Som GetAncestor(GA_ROOTOWNER) i 1.4.3: följer GetParent, som bara ger ägaren för WS_POPUP-fönster
    static nint RootOwnerSomIWindows(nint h)
    {
        for (var i = 0; i < 32; i++)
        {
            var f = Trad[h];
            var next = f.Parent != 0 ? f.Parent : f.Popup ? f.Owner : 0;
            if (next == 0) return h;
            h = next;
        }
        return h;
    }

    static bool Hor(nint h) => Spelarrad.OwnedBy(h, App, Root, Owner);

    [Fact]
    public void Muslagret_och_raderna_hor_till_appen()
    {
        // Muslagret täcker hela bilden: WindowFromPoint ger det överallt över filmen
        Assert.True(Hor(Muslager), "muslagret");
        Assert.True(Hor(Raden), "raderna");
        Assert.True(Hor(Tips), "förklaringen över en knapp (ägd av raden)");
    }

    [Fact]
    public void Felet_i_1_4_3_GA_ROOTOWNER_gav_muslagret_sjalvt()
    {
        // Den gamla regeln: h == app || GetAncestor(h, GA_ROOTOWNER) == app
        Assert.Equal(Muslager, RootOwnerSomIWindows(Muslager));
        Assert.False(Muslager == App || RootOwnerSomIWindows(Muslager) == App);
        // … medan mpv:s fönster (ett barnfönster) räknades, men det ligger under muslagret och syns aldrig under pekaren
        Assert.Equal(App, RootOwnerSomIWindows(Mpv));
    }

    [Fact]
    public void Appens_barnfonster_hor_till_appen()
    {
        Assert.True(Hor(App));
        Assert.True(Hor(Panel));
        Assert.True(Hor(Mpv), "mpv:s fönster");
        Assert.True(Hor(WebView), "webbvyn");
    }

    [Fact]
    public void Andra_fonster_hor_inte_till_appen()
    {
        Assert.False(Hor(AnnatProgram));
        Assert.False(Hor(AnnatBarn));
        Assert.False(Hor(Skrivbordet));
        Assert.False(Hor(0), "inget fönster");
        Assert.False(Spelarrad.OwnedBy(Muslager, 0, Root, Owner), "appen har inget fönster");
        Assert.False(Hor(999), "okänt fönster");
    }

    [Fact]
    public void En_agarkedja_som_gar_runt_laser_inte_appen()
    {
        // Ska inte finnas i Windows, men en loop får aldrig hänga spelaren
        Assert.False(Spelarrad.OwnedBy(7, App, h => h, h => h == 7 ? 8 : 7));
    }

    static readonly Rectangle Yta = new(100, 50, 1280, 720);

    [Fact]
    public void Varfor_musen_inte_raknades()
    {
        var mitt = new Point(700, 400);
        Assert.Equal(Spelarrad.MouseResult.Wakes, Spelarrad.MouseCheck(Yta, mitt, true, true, new Size(10, 0)));
        Assert.Equal(Spelarrad.MouseResult.NoArea, Spelarrad.MouseCheck(Rectangle.Empty, mitt, true, true, new Size(10, 0)));
        Assert.Equal(Spelarrad.MouseResult.OutsideArea, Spelarrad.MouseCheck(Yta, new Point(1600, 400), true, true, new Size(10, 0)));
        Assert.Equal(Spelarrad.MouseResult.NotOverApp, Spelarrad.MouseCheck(Yta, mitt, true, false, new Size(10, 0)));
        Assert.Equal(Spelarrad.MouseResult.TooSmall, Spelarrad.MouseCheck(Yta, mitt, true, true, new Size(2, 2)));
        // MouseWakes är samma regel
        Assert.True(Spelarrad.MouseWakes(Yta, mitt, true, true, new Size(10, 0)));
        Assert.False(Spelarrad.MouseWakes(Yta, mitt, true, true, new Size(2, 2)));
    }

    [Fact]
    public void Klockan_ser_samma_punkt_tva_ganger_utan_att_raderna_vaknar()
    {
        // Reserven läser Cursor.Position var 0,2 s även när muslagret redan räknat rörelsen: samma punkt igen är ingen rörelse
        var p = new Point(700, 400);
        Assert.Equal(Spelarrad.MouseResult.TooSmall, Spelarrad.MouseCheck(Yta, p, true, true, new Size(0, 0)));
    }
}
