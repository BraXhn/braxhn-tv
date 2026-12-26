package net.braxhn.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Enkel inloggning (SsoCore.kt): samma fall som Expo-appens test/expo-sso.test.js. Serverns sida provas i
// test/sso-app.test.js. Körs på JVM utan Android: gradle testReleaseUnitTest
class SsoCoreTest {
    private val state = "abcdefghijklmnopqrstuvwxyz012-_9"
    private val code = "a".repeat(64)

    @Test fun knapparBaraForOidcNarServernKanLoggaInAppar() {
        val list = listOf(SsoProvider(1, "Authentik", "oidc"), SsoProvider(2, "Katalog", "ldap"), SsoProvider(0, "x", "oidc"), SsoProvider(3, "", "oidc"))
        assertEquals(listOf(SsoProvider(1, "Authentik", "oidc")), SsoCore.buttons(SsoProviders(list, app = true)))
        assertEquals(emptyList<SsoProvider>(), SsoCore.buttons(SsoProviders(list, app = false)))
        assertEquals(emptyList<SsoProvider>(), SsoCore.buttons(null))
    }

    @Test fun svaretFranBeginKontrolleras() {
        val ok = SsoBegin("https://tv.example.com/api/sso/oidc/1/start?app=$state", state, "b".repeat(64))
        assertTrue(SsoCore.beginOk(ok))
        assertFalse(SsoCore.beginOk(ok.copy(url = "javascript:alert(1)")))
        assertFalse(SsoCore.beginOk(ok.copy(url = "net.braxhn.tv://sso")))
        assertFalse(SsoCore.beginOk(ok.copy(state = "kort")))
        assertFalse(SsoCore.beginOk(ok.copy(secret = "x")))
        assertFalse(SsoCore.beginOk(null))
    }

    @Test fun kodenEllerFeletBaraForAppensEgenInloggning() {
        assertEquals(SsoResult.Code(code), SsoCore.result("net.braxhn.tv://sso?code=$code&state=$state", state))
        assertEquals(SsoResult.Code(code), SsoCore.result("net.braxhn.tv://sso?state=$state&code=$code", state))
        assertEquals(SsoResult.Failed("denied"), SsoCore.result("net.braxhn.tv://sso?error=denied&state=$state", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=$code&state=${"x".repeat(32)}", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=$code", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=$code&state=", ""))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=$code&state=$state", null))
        assertNull(SsoCore.result("net.braxhn.tv://annat?code=$code&state=$state", state))
        assertNull(SsoCore.result("https://evil.example/sso?code=$code&state=$state", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=XYZ&state=$state", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?error=%3Cb%3E&state=$state", state))
        assertNull(SsoCore.result("net.braxhn.tv://sso?code=%E0%A4%A&state=$state", state))
        assertNull(SsoCore.result(null, state))
    }

    @Test fun okandaFelkoderBlirForsokIgen() {
        for (e in SsoCore.ERRORS) assertEquals(e, SsoCore.errorCode(e))
        assertEquals("state", SsoCore.errorCode("nytt-fel"))
    }
}
