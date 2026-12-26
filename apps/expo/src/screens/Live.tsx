// Live-TV: kanallistan med vad som går nu och sedan (som webbens Live-TV), kanalens TV-guide de närmaste tolv
// timmarna och spelaren för en kanal. Samma API som webben och de andra apparna: GET /api/live/channels,
// GET /api/live/guide och POST /api/live/:cid/play (ger HLS-adressen med en kortlivad mediatoken). Barnprofiler ser
// bara kanaler inom profilens åldersgräns; får profilen inte se live-TV alls svarar servern 403 med en förklaring, som
// visas. Skärmtiden räknas av servern medan kanalen spelar och kan stoppa den (felet visas då i spelaren).
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEvent } from 'expo';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { C, R } from '../theme';
import { absolute, api, ensureImageToken, imageFailed, session } from '../api';
import { Button, Empty, ErrorState, Loading, useImageToken } from '../components/ui';
import { nowPlaying, pause as pauseAudio } from '../music';
import { clock } from '../lengthcore';
import { nowNext, onAir, progressOf, upcoming, type GuideChannel, type LiveChannel, type LiveProg } from '../livecore';
import type { Props } from '../nav';
import { t } from '../i18n';

const nowSec = () => Date.now() / 1000;
/** Sidan ritas om varje halvminut, så att nu/sedan och framstegen följer klockan */
function useClock(ms = 30000) {
  const [now, setNow] = useState(nowSec);
  useEffect(() => { const h = setInterval(() => setNow(nowSec()), ms); return () => clearInterval(h); }, [ms]);
  return now;
}
const span = (p: LiveProg) => `${clock(p.start * 1000)}–${clock(p.stop * 1000)}`;

/** Kanalens logotyp (hämtas via servern med bildtoken), annars numret eller början av namnet */
function Logo({ ch }: { ch: Pick<LiveChannel, 'id' | 'name' | 'number' | 'logo'> }) {
  useImageToken();
  const [failed, setFailed] = useState(false);
  const uri = `${session.server}/api/live/logo/${ch.id}${session.imgToken ? '?t=' + session.imgToken : ''}`;
  return (
    <View style={st.logo}>
      <Text style={st.logoText} numberOfLines={1}>{ch.number || ch.name.slice(0, 3)}</Text>
      {ch.logo && !failed ? <Image source={{ uri }} onError={() => { setFailed(true); imageFailed(uri); }} style={[StyleSheet.absoluteFill, st.logoImg]} contentFit="contain" /> : null}
    </View>
  );
}

function Header({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <View style={st.top}>
      <Pressable onPress={onBack} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Tillbaka')} style={st.back}><Ionicons name="chevron-back" size={24} color={C.text} /></Pressable>
      <Text style={st.title} numberOfLines={1}>{title}</Text>
      {right}
    </View>
  );
}

/** Kanallistan: logotyp, namn, programmet som går nu med framsteg och nästa program */
export function LiveScreen({ navigation }: Props<'Live'>) {
  const insets = useSafeAreaInsets();
  const now = useClock();
  const [channels, setChannels] = useState<LiveChannel[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { await ensureImageToken(); const r = await api<{ channels: LiveChannel[] }>('/api/live/channels'); setChannels(r.channels || []); setError(''); }
    catch (e: any) { setError(e?.message || t('Kunde inte hämta kanalerna')); }
  }, []);
  // Hämtas igen när man kommer tillbaka från spelaren (programmen kan ha bytts)
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return (
    <View style={[st.root, { paddingTop: insets.top }]}>
      <Header title={t('Live-TV')} onBack={() => navigation.goBack()} />
      <View style={st.body}>
        {error && !channels ? <ErrorState error={error} onRetry={load} />
          : !channels ? <Loading />
          : !channels.length ? <Empty text={`${t('Inga kanaler ännu')}\n${t('En administratör behöver lägga till en TV-källa.')}`} />
          : (
            <FlatList data={channels} keyExtractor={(c) => String(c.id)} contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: insets.bottom + 20 }}
              refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.accent} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
              renderItem={({ item: ch }) => {
                const nn = nowNext(ch, now);
                return (
                  <View style={st.row}>
                    <Pressable style={st.rowMain} onPress={() => navigation.push('LivePlayer', { id: ch.id, name: ch.name })} accessibilityRole="button"
                      accessibilityLabel={nn.now ? t('Titta på {name}: {title}', { name: ch.name, title: nn.now.title }) : t('Titta på {name}', { name: ch.name })}>
                      <Logo ch={ch} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={st.name} numberOfLines={1}>{ch.name}</Text>
                        {nn.now ? (
                          <>
                            <Text style={st.prog} numberOfLines={1}>{nn.now.title}</Text>
                            <View style={st.barBg}><View style={[st.barFill, { width: `${progressOf(nn.now, now) * 100}%` }]} /></View>
                          </>
                        ) : <Text style={st.dim} numberOfLines={1}>{t('Ingen TV-guide just nu')}</Text>}
                        {nn.next ? <Text style={st.dim} numberOfLines={1}>{`${clock(nn.next.start * 1000)} ${nn.next.title}`}</Text> : null}
                      </View>
                    </Pressable>
                    <Pressable onPress={() => navigation.push('LiveChannel', { id: ch.id, name: ch.name })} hitSlop={6} style={st.guideBtn}
                      accessibilityRole="button" accessibilityLabel={t('TV-guide för {name}', { name: ch.name })}>
                      <Ionicons name="list" size={22} color={C.dim} />
                    </Pressable>
                  </View>
                );
              }} />
          )}
      </View>
    </View>
  );
}

/** En kanals TV-guide: programmen från det som går nu och tolv timmar framåt, med Titta när programmet går */
export function LiveChannelScreen({ navigation, route }: Props<'LiveChannel'>) {
  const { id, name } = route.params;
  const insets = useSafeAreaInsets();
  const now = useClock();
  const [ch, setCh] = useState<GuideChannel | null | undefined>(undefined);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      await ensureImageToken();
      const g = await api<{ channels: GuideChannel[] }>('/api/live/guide?hours=12');
      setCh((g.channels || []).find((c) => c.id === id) || null); setError('');
    } catch (e: any) { setError(e?.message || t('Kunde inte hämta TV-guiden')); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const progs = upcoming(ch?.programs, now);
  const watch = () => navigation.push('LivePlayer', { id, name });
  return (
    <View style={[st.root, { paddingTop: insets.top }]}>
      <Header title={name} onBack={() => navigation.goBack()} />
      <View style={st.body}>
        {error && ch === undefined ? <ErrorState error={error} onRetry={load} />
          : ch === undefined ? <Loading />
          : (
            <FlatList data={progs} keyExtractor={(p) => String(p.id)} contentContainerStyle={{ padding: 14, gap: 8, paddingBottom: insets.bottom + 20 }}
              ListHeaderComponent={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                {ch ? <Logo ch={ch} /> : null}
                <Button label={t('Titta live')} icon="play" kind="primary" onPress={watch} />
              </View>}
              ListEmptyComponent={<Text style={[st.dim, { paddingVertical: 20 }]}>{t('Kanalen har ingen TV-guide just nu.')}</Text>}
              renderItem={({ item: p }) => {
                const on = onAir(p, now);
                return (
                  <Pressable onPress={on ? watch : undefined} disabled={!on} style={[st.prow, on && st.prowOn]} accessibilityRole={on ? 'button' : 'text'}
                    accessibilityLabel={`${span(p)} ${p.title}${on ? ' – ' + t('Titta') : ''}`}>
                    <Text style={[st.time, on && { color: C.accent }]}>{on ? t('Nu') : clock(p.start * 1000)}</Text>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={st.prog} numberOfLines={2}>{p.title}</Text>
                      {p.subtitle ? <Text style={st.dim} numberOfLines={1}>{p.subtitle}</Text> : null}
                      <Text style={st.dim}>{span(p)}</Text>
                      {on ? <View style={st.barBg}><View style={[st.barFill, { width: `${progressOf(p, now) * 100}%` }]} /></View> : null}
                    </View>
                    {on ? <Ionicons name="play-circle" size={28} color={C.accent} /> : null}
                  </Pressable>
                );
              }} />
          )}
      </View>
    </View>
  );
}

/** Spelaren för en kanal: telefonens egen spelare med HLS-strömmen från servern (liggande läge går bra här) */
export function LivePlayerScreen({ navigation, route }: Props<'LivePlayer'>) {
  const { id, name } = route.params;
  const insets = useSafeAreaInsets();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const player = useVideoPlayer(null);
  const { status, error: playerError } = useEvent(player, 'statusChange', { status: player.status });

  // Musik eller en ljudbok som spelar pausas; liggande läge tillåts medan spelaren är öppen
  useEffect(() => {
    if (nowPlaying.get().playing) pauseAudio();
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  // Servern ger strömmen (skärmtid, barnprofilens gräns och antalet tuners kontrolleras där – felet visas som det är)
  useEffect(() => {
    let live = true;
    setError('');
    (async () => {
      try {
        const r = await api<{ url: string }>(`/api/live/${id}/play`, { method: 'POST' });
        if (!live) return;
        await player.replaceAsync({ uri: absolute(r.url), contentType: 'hls', metadata: { title: name } });
        if (live) player.play();
      } catch (e: any) { if (live) setError(e?.message || t('Kanalen kunde inte startas')); }
    })();
    return () => { live = false; };
  }, [id, name, attempt, player]);

  const msg = error || (status === 'error' ? (playerError?.message ? t('Kanalen kunde inte startas: {why}', { why: playerError.message }) : t('Kanalen kunde inte startas')) : '');
  return (
    <View style={st.player}>
      <StatusBar hidden />
      <VideoView player={player} style={st.video} contentFit="contain" nativeControls allowsPictureInPicture fullscreenOptions={{ enable: true }} />
      {(status === 'loading' || status === 'idle') && !msg ? (
        <View style={st.center} pointerEvents="none">
          <ActivityIndicator color={C.accent} size="large" />
          <Text style={st.wait}>{t('Laddar…')}</Text>
        </View>
      ) : null}
      {msg ? (
        <View style={st.center}>
          <Ionicons name="alert-circle-outline" size={40} color={C.err} />
          <Text style={st.msg}>{msg}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
            <Button label={t('Försök igen')} onPress={() => setAttempt((n) => n + 1)} />
            <Button label={t('Stäng')} kind="primary" onPress={() => navigation.goBack()} />
          </View>
        </View>
      ) : null}
      <View style={[st.ptop, { paddingTop: insets.top + 6, paddingLeft: insets.left + 6 }]} pointerEvents="box-none">
        <Pressable onPress={() => navigation.goBack()} style={st.close} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Tillbaka')}><Ionicons name="chevron-back" size={24} color="#fff" /></Pressable>
        <Text style={st.ptitle} numberOfLines={1}>{name}</Text>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.chrome },
  top: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,.4)' },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 17, fontWeight: '700', flex: 1 },
  body: { flex: 1, backgroundColor: C.bg },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg2, borderRadius: R.lg, borderWidth: 1, borderColor: C.line },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  guideBtn: { width: 48, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderLeftColor: C.line },
  logo: { width: 72, height: 48, borderRadius: R.sm, backgroundColor: C.bg3, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  logoImg: { backgroundColor: 'rgba(0,0,0,.6)', margin: 0 },
  logoText: { color: C.text, fontWeight: '700', fontSize: 13 },
  name: { color: C.text, fontSize: 15, fontWeight: '700' },
  prog: { color: C.text, fontSize: 14 },
  dim: { color: C.dim, fontSize: 13 },
  barBg: { height: 3, borderRadius: 2, backgroundColor: C.bg3, marginVertical: 3 },
  barFill: { height: 3, borderRadius: 2, backgroundColor: C.accent },
  prow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: R.md, backgroundColor: C.bg2 },
  prowOn: { borderWidth: 1, borderColor: C.accent },
  time: { color: C.dim, fontSize: 14, fontWeight: '700', width: 48 },
  player: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1, alignSelf: 'stretch', width: '100%', height: '100%' },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
  wait: { color: '#fff', fontSize: 14, opacity: 0.8 },
  msg: { color: '#fff', fontSize: 16, textAlign: 'center', lineHeight: 22 },
  ptop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 16, paddingBottom: 10 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,.45)' },
  ptitle: { color: '#fff', fontSize: 16, fontWeight: '700', flex: 1, textShadowColor: '#000', textShadowRadius: 4 },
});
