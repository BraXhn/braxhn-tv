// Lägg till server: serverns adress, namn och lösenord (och kod från autentiseringsappen när kontot har
// tvåstegsverifiering). Samma sida används när en sparad server behöver lösenordet igen – då är adressen ifylld.
// Har servern enkel inloggning (t.ex. Authentik eller Authelia) visas "Logga in med …": inloggningen sker i
// webbläsaren och appen får tillbaka en engångskod via braxhntv://sso (regler och flöde: ../ssocore.ts).
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C, R } from '../theme';
import { ApiError, addServer, api, normalizeServer, serverLabel, type Server } from '../api';
import { Button } from '../components/ui';
import { t } from '../i18n';
import { SSO_REDIRECT, ssoBeginOk, ssoButtons, ssoErrorCode, ssoReturn, type SsoError, type SsoProvider } from '../ssocore';

/** Felkoderna från enkel inloggning (samma texter som webbens inloggningssida, web/js/views/login.js) */
const ssoText = (e: SsoError): string => ({
  state: t('Inloggningen gick ut eller startades i en annan webbläsare – försök igen.'),
  denied: t('Inloggningen avbröts hos leverantören.'),
  token: t('Inloggningen kunde inte verifieras. Kontrollera att klockan går rätt på servern och hos leverantören, eller be administratören titta i säkerhetsloggen.'),
  provider: t('Leverantören för enkel inloggning svarar inte just nu – försök igen om en stund.'),
  groups: t('Ditt konto är inte med i någon grupp som får använda BraXhn TV.'),
  email: t('Din e-postadress är inte tillåten på den här servern.'),
  noaccount: t('Det finns inget konto kopplat till din inloggning – be administratören att skapa ett eller koppla ditt konto.'),
  linked: t('Användaren hos leverantören är redan kopplad till ett annat konto.'),
  remote: t('Ditt konto får bara användas på hemnätverket'),
  '2fa': t('Tvåstegsverifiering krävs för inloggning utanför hemmet. Aktivera den under Mitt konto från hemnätet.'),
  disabled: t('Den här inloggningen är avstängd.'),
  blocked: t('För många försök – vänta en stund och försök igen'),
})[e];

export default function Login({ onDone, onCancel, again }: { onDone: () => void; onCancel?: () => void; again?: Server | null }) {
  const [server, setSrv] = useState(again?.url || '');
  const [name, setName] = useState(again?.user || '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [need2fa, setNeed2fa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sso, setSso] = useState<SsoProvider[]>([]);
  const [ssoWait, setSsoWait] = useState(false);
  // Inloggningen i webbläsaren som pågår: serverns adress, state att jämföra och nyckeln att lösa in koden med
  const pending = useRef<{ url: string; state: string; secret: string } | null>(null);

  // Knapparna för enkel inloggning: frågar servern en kort stund efter att adressen skrivits
  useEffect(() => {
    const url = normalizeServer(server);
    setSso([]);
    if (!url) return;
    let alive = true;
    const timer = setTimeout(() => {
      api('/api/sso/providers', { server: url, auth: false, timeout: 8000 }).then((r) => { if (alive) setSso(ssoButtons(r)); }).catch(() => {});
    }, 600);
    return () => { alive = false; clearTimeout(timer); };
  }, [server]);

  // Webbläsaren skickar tillbaka till braxhntv://sso: koden löses in med nyckeln (bara för appens egen inloggning).
  // Lyssnaren läggs en gång och anropar den senaste ssoBack (med sidans aktuella onDone).
  const backRef = useRef<(link: string) => Promise<void>>(async () => {});
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => { void backRef.current(url); });
    return () => sub.remove();
  }, []);

  async function ssoBack(link: string) {
    const p = pending.current;
    const r = p ? ssoReturn(link, p.state) : null;
    if (!p || !r) return;
    pending.current = null;
    if ('error' in r) { setSsoWait(false); setError(ssoText(ssoErrorCode(r.error))); return; }
    setBusy(true); setError('');
    try {
      const res = await api<{ token: string; user?: { name: string } }>('/api/sso/app/redeem', { server: p.url, auth: false, method: 'POST', body: { code: r.code, secret: p.secret } });
      await addServer(p.url, res.user?.name || '', res.token);
      onDone();
    } catch (e: any) { setError(e?.message || t('Inloggningen misslyckades')); }
    finally { setBusy(false); setSsoWait(false); }
  }

  backRef.current = ssoBack;

  async function startSso(provider: SsoProvider) {
    const url = normalizeServer(server);
    if (!url) return setError(t('Skriv serverns adress, t.ex. 192.168.1.10 eller tv.example.com'));
    setBusy(true); setError('');
    try {
      const b = ssoBeginOk(await api('/api/sso/app/begin', { server: url, auth: false, method: 'POST', body: { provider: provider.id, redirect: SSO_REDIRECT } }));
      if (!b) throw new ApiError(t('Inloggningen misslyckades'));
      pending.current = { url, state: b.state, secret: b.secret };
      setSsoWait(true);
      await Linking.openURL(b.url).catch(() => {
        pending.current = null; setSsoWait(false);
        throw new ApiError(t('Det gick inte att öppna webbläsaren – logga in med namn och lösenord i stället.'));
      });
    } catch (e: any) { setError(e?.message || t('Inloggningen misslyckades')); }
    finally { setBusy(false); }
  }

  async function submit() {
    const url = normalizeServer(server);
    if (!url) return setError(t('Skriv serverns adress, t.ex. 192.168.1.10 eller tv.example.com'));
    if (!name.trim() || !password) return setError(t('Skriv namn och lösenord'));
    setBusy(true); setError('');
    try {
      // Kontrollera först att adressen går till en BraXhn TV-server – då blir felet begripligt
      const st = await api<{ name?: string; needsSetup?: boolean }>('/api/status', { server: url, auth: false, timeout: 10000 });
      if (st.needsSetup) throw new ApiError(t('Servern är inte installerad än. Öppna den i en webbläsare och gör klart installationen först.'));
      const r = await api<{ token: string; user?: { name: string } }>('/api/login', { server: url, auth: false, method: 'POST', body: { name: name.trim(), password, app: true, ...(code ? { code: code.trim() } : {}) } });
      await addServer(url, r.user?.name || name.trim(), r.token);
      onDone();
    } catch (e: any) {
      if (e?.data?.need2fa) { setNeed2fa(true); setError(code ? e.message : ''); }
      else setError(e?.message || t('Inloggningen misslyckades'));
    } finally { setBusy(false); }
  }

  return (
    <SafeAreaView style={st.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={st.scroll} keyboardShouldPersistTaps="handled">
          <View style={st.brand}>
            <Image source={require('../../assets/logo.png')} style={st.logo} />
            <Text style={st.brandText}>BraXhn TV</Text>
          </View>
          <View style={st.panel}>
            <Text style={st.h2}>{again ? t('Logga in på {v}', { v: serverLabel(again) }) : t('Lägg till server')}</Text>
            <Text style={st.label}>{t('Serverns adress')}</Text>
            <TextInput style={st.input} value={server} onChangeText={setSrv} placeholder={t('192.168.1.10 eller tv.example.com')} placeholderTextColor={C.dim}
              autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="next" accessibilityLabel={t('Serverns adress')} />
            {sso.map((p) => (
              <Button key={p.id} label={t('Logga in med {name}', { name: p.name })} kind="primary" onPress={() => startSso(p)} disabled={busy} style={{ marginTop: 12 }} />
            ))}
            {ssoWait ? <Text style={st.help}>{t('Logga in i webbläsaren – sedan kommer du tillbaka hit.')}</Text> : null}
            {sso.length ? <Text style={[st.label, { marginTop: 16 }]}>{t('eller med användarnamn och lösenord')}</Text> : null}
            <Text style={st.label}>{t('Namn')}</Text>
            <TextInput style={st.input} value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} textContentType="username" autoComplete="username" returnKeyType="next" accessibilityLabel={t('Namn')} />
            <Text style={st.label}>{t('Lösenord')}</Text>
            <TextInput style={st.input} value={password} onChangeText={setPassword} secureTextEntry textContentType="password" autoComplete="current-password" returnKeyType="go" onSubmitEditing={submit} accessibilityLabel={t('Lösenord')} />
            {need2fa ? (<>
              <Text style={st.label}>{t('Kod från din autentiseringsapp')}</Text>
              <TextInput style={st.input} value={code} onChangeText={setCode} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus returnKeyType="go" onSubmitEditing={submit} accessibilityLabel={t('Kod från din autentiseringsapp')} />
            </>) : null}
            {error ? <Text style={st.err} accessibilityRole="alert">{error}</Text> : null}
            <Button label={busy ? t('Loggar in…') : again ? t('Logga in') : t('Lägg till')} kind="primary" onPress={submit} disabled={busy} style={{ marginTop: 16 }} />
            {onCancel ? <Button label={t('Avbryt')} onPress={onCancel} disabled={busy} style={{ marginTop: 10 }} /> : null}
          </View>
          <Text style={st.help}>{t('Hemma räcker serverns IP-adress. Utanför hemmet behövs en https-adress, t.ex. via BraXhn Relay.')}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20, gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 6 },
  logo: { width: 44, height: 44, borderRadius: 10 },
  brandText: { color: C.text, fontSize: 24, fontWeight: '800' },
  panel: { backgroundColor: C.bg2, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, padding: 18 },
  h2: { color: C.text, fontSize: 19, fontWeight: '700', marginBottom: 6 },
  label: { color: C.dim, fontSize: 13, marginTop: 12, marginBottom: 5 },
  input: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, borderRadius: R.sm, color: C.text, fontSize: 16, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44 },
  err: { color: C.err, fontSize: 14, marginTop: 12, lineHeight: 20 },
  help: { color: C.dim, fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
