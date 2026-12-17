using BraXhnTV;
using Xunit;

/// <summary>Hemma via den publika adressen: vilka hemadresser som provas och när svaret räknas (samma regler som Apple-appen)</summary>
public class HomePickTest
{
    const string Json = """{"id":"abc","here":false,"addrs":["http://192.168.1.10:8420","http://192.168.1.10:8420/","https://tv.example.se","http://evil.example.com","http://127.0.0.1:8420","http://nas.local:8420","http://u:p@192.168.1.2","http://192.168.1.3/path"],"n":"1900000000.0123","proof":"ff00"}""";

    [Fact]
    public void Tolkar_svaret()
    {
        var i = HomePick.Parse(Json);
        Assert.Equal("abc", i.Id);
        Assert.False(i.Here);
        Assert.Equal("ff00", i.Proof);
        Assert.True(HomePick.ShouldProbe(i));
        Assert.Equal(HomePick.Info.None, HomePick.Parse("inte json"));
        Assert.False(HomePick.ShouldProbe(HomePick.Parse("""{"id":"abc","here":true,"addrs":[],"n":"x","proof":"y"}""")));
        Assert.False(HomePick.ShouldProbe(HomePick.Parse("""{"id":"abc","addrs":["http://10.0.0.2"]}""")));
    }

    [Fact]
    public void Bara_hemadresser_och_https()
    {
        var c = HomePick.Candidates(HomePick.Parse(Json), "https://tv.example.se");
        // http bara i hemnätet, inte datorn själv, inga sökvägar eller inloggningsuppgifter, inte den sparade, inga dubbletter
        Assert.Equal(new[] { "http://192.168.1.10:8420", "http://nas.local:8420" }, c);
        Assert.Contains("https://tv.example.se", HomePick.Candidates(HomePick.Parse(Json)));
    }

    [Theory]
    [InlineData("http://192.168.1.10:8420", true)]
    [InlineData("http://10.0.0.5", true)]
    [InlineData("http://172.20.1.1:8420", true)]
    [InlineData("http://172.32.1.1:8420", false)]
    [InlineData("http://tvserver:8420", true)]
    [InlineData("http://nas.lan", true)]
    [InlineData("http://example.com", false)]
    [InlineData("http://127.0.0.1:8420", false)]
    [InlineData("http://localhost:8420", false)]
    public void Hemnatets_adresser(string url, bool local) => Assert.Equal(local, HomePick.IsLocalUrl(url));

    [Fact]
    public void Svaret_maste_stamma_exakt()
    {
        var i = HomePick.Parse(Json);
        Assert.True(HomePick.Matches(i, """{"id":"abc","proof":"ff00"}"""));
        Assert.False(HomePick.Matches(i, """{"id":"abc","proof":"ff01"}"""));
        Assert.False(HomePick.Matches(i, """{"id":"abd","proof":"ff00"}"""));
        Assert.False(HomePick.Matches(i, """{"error":"Okänd endpoint"}"""));
        Assert.False(HomePick.Matches(i, null));
        Assert.False(HomePick.Matches(HomePick.Info.None, """{"id":"","proof":""}"""));
    }

    [Fact]
    public void Pingens_adress_och_samma_sida_pa_annan_adress()
    {
        Assert.Equal("http://192.168.1.10:8420/api/local/ping?n=1%2B2", HomePick.PingUrl("http://192.168.1.10:8420/", "1+2"));
        Assert.Equal("http://192.168.1.10:8420/?x=1#/title/5", HomePick.Rebase("https://tv.example.se/?x=1#/title/5", "http://192.168.1.10:8420"));
        Assert.Equal("https://tv.example.se/", HomePick.Rebase("about:blank", "https://tv.example.se"));
    }
}
