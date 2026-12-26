// Helskärmsspelaren: stort omslag, tidslinje att dra i, reglagen och kön (musik) eller kapitel och hastighet (tal).
// Musik har också låttexten (LyricsView): synkad text följer låten och markerar raden som sjungs, som webben.
// Månen överst: sovtimern (music.ts setAudioSleep), som webbens ljudspelare. Hjärtat vid låtens namn: favorit.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R } from '../theme';
import { api, fmtTime } from '../api';
import { type Track, bookCoverUrl, chapterAt, close, currentTrack, jumpTo, next, episodeImageUrl, prev, removeAt, seek, setAudioSleep, setFavorite, setRate, shuffleRest, toggle, toggleRepeat, useAudioSleep, useNowPlaying } from '../music';
import { SLEEP_MINUTES } from '../sleepcore';
import { albumCover, Cover, Sheet } from '../components/audio';
import type { Props } from '../nav';
import { t } from '../i18n';
import { activeLine, lyricsFollow, lyricsFrom, lyricsState, seekTarget, type Lyrics } from '../lyricscore';

const RATES = [0.8, 1, 1.15, 1.25, 1.5, 1.75, 2];

export default function NowPlaying({ navigation }: Props<'NowPlaying'>) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const np = useNowPlaying();
  const [view, setView] = useState<'cover' | 'list' | 'lyrics'>('cover');
  const [rateMenu, setRateMenu] = useState(false);
  const [sleepMenu, setSleepMenu] = useState(false);
  const sl = useAudioSleep();
  const [favNote, setFavNote] = useState('');
  const curId = np.mode === 'music' ? np.queue[np.idx]?.id : undefined;
  useEffect(() => { setFavNote(''); }, [curId]); // felet gäller låten det sades om
  if (!np.mode) {
    return (
      <View style={[ns.root, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => navigation.goBack()} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Stäng')}><Ionicons name="chevron-down" size={28} color={C.text} /></Pressable>
        <Text style={[ns.sub, { textAlign: 'center', marginTop: 40 }]}>{t('Inget spelas just nu.')}</Text>
      </View>
    );
  }
  const music = np.mode === 'music';
  const cur = currentTrack();
  const ch = np.mode === 'book' ? chapterAt(np.pos) : null;
  const title = music ? cur?.title || '' : np.mode === 'book' ? np.book?.title || '' : np.episode?.title || '';
  const sub = music ? cur?.artist || '' : np.mode === 'book' ? [np.book?.author, ch?.title].filter(Boolean).join(' · ') : np.episode?.podcastTitle || '';
  const uri = music ? (cur ? albumCover(cur, 600) : null) : np.mode === 'book' ? (np.book?.cover ? bookCoverUrl(np.book.id, 600) : null) : np.episode ? episodeImageUrl(np.episode, 600) : null;
  const size = Math.min(width - 56, height * 0.42, 420);
  const label = music ? t('Kö') : t('Kapitel');
  const hasList = music ? np.queue.length > 1 : (np.book?.chapters.length || 0) > 1;
  const what = music ? t('låten') : np.mode === 'book' ? t('kapitlet') : t('avsnittet'); // som webben
  const sleepText = sl.label === 'end' ? t('slut') : typeof sl.label === 'number' ? t('{v} min', { v: sl.label }) : '';
  const sleepA11y = sl.label === 'end' ? t('Sovtimer, pausar vid slutet') : typeof sl.label === 'number' ? t('Sovtimer, {v} minuter kvar', { v: sl.label }) : t('Sovtimer');
  const sleepLine = sl.countdown != null ? t('Sovtimern pausar om {v} s', { v: sl.countdown }) : !np.playing && sl.note ? sl.note : '';

  return (
    <View style={[ns.root, { paddingTop: insets.top + 4, paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={ns.top}>
        <Pressable onPress={() => navigation.goBack()} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Minimera spelaren')}><Ionicons name="chevron-down" size={28} color={C.text} /></Pressable>
        <Text style={ns.topT} numberOfLines={1}>{music ? (np.radio ? (np.radio.name ? t('Låtradio: {v}', { v: np.radio.name }) : t('Låtradio')) : cur?.album || '') : np.mode === 'book' ? t('Ljudbok') : t('Podd')}</Text>
        <Pressable onPress={() => setSleepMenu(true)} style={[ns.iconBtn, sleepText ? ns.sleepOn : null]} accessibilityRole="button" accessibilityLabel={sleepA11y} accessibilityState={{ selected: sl.on }} testID="np-sleep">
          <Ionicons name={sl.on ? 'moon' : 'moon-outline'} size={20} color={sl.on ? C.accent : C.dim} />
          {sleepText ? <Text style={ns.sleepT} numberOfLines={1}>{sleepText}</Text> : null}
        </Pressable>
        <Pressable onPress={() => { close(); navigation.goBack(); }} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Stäng spelaren')}><Ionicons name="close" size={24} color={C.dim} /></Pressable>
      </View>

      {view === 'lyrics' && music && cur ? (
        <LyricsView key={cur.id} track={cur} pos={np.pos} />
      ) : view === 'cover' || view === 'lyrics' || !hasList ? (
        <View style={ns.coverWrap}>
          <Pressable disabled={!music || !cur?.albumId} onPress={() => { navigation.goBack(); if (cur?.albumId) navigation.navigate('Album', { id: cur.albumId }); }} accessibilityRole="button" accessibilityLabel={t('Gå till albumet')}>
            <Cover uri={uri} size={size} icon={np.mode === 'book' ? 'book' : np.mode === 'podcast' ? 'mic' : 'musical-notes'} style={{ borderRadius: R.md }} />
          </Pressable>
        </View>
      ) : music ? (
        <FlatList style={ns.list} data={np.queue} keyExtractor={(x, i) => x.id + ':' + i} initialScrollIndex={Math.max(0, np.idx - 2)} getItemLayout={(_, i) => ({ length: 54, offset: 54 * i, index: i })}
          renderItem={({ item, index }) => (
            <Pressable onPress={() => jumpTo(index)} style={[ns.qrow, index === np.idx && { backgroundColor: C.bg2 }]} accessibilityRole="button" accessibilityLabel={t('Spela {title}', { title: item.title })}>
              <Cover uri={albumCover(item, 120)} size={38} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[ns.qT, index === np.idx && { color: C.accent }, index < np.idx && { color: C.dim }]} numberOfLines={1}>{item.title}</Text>
                <Text style={ns.qS} numberOfLines={1}>{item.artist || ''}</Text>
              </View>
              {index !== np.idx ? <Pressable onPress={() => removeAt(index)} hitSlop={8} style={ns.iconBtnSm} accessibilityRole="button" accessibilityLabel={t('Ta bort {title} ur kön', { title: item.title })}><Ionicons name="close" size={18} color={C.dim} /></Pressable> : null}
            </Pressable>
          )} />
      ) : (
        <FlatList style={ns.list} data={np.book?.chapters || []} keyExtractor={(_, i) => String(i)}
          renderItem={({ item }) => {
            const on = item === ch;
            return (
              <Pressable onPress={() => seek(item.start)} style={[ns.qrow, on && { backgroundColor: C.bg2 }]} accessibilityRole="button" accessibilityLabel={t('Gå till {title}', { title: item.title })}>
                <Text style={[ns.qT, { flex: 1 }, on && { color: C.accent }]} numberOfLines={1}>{item.title}</Text>
                <Text style={ns.qS}>{fmtTime(item.start)}</Text>
              </Pressable>
            );
          }} />
      )}

      <View style={ns.info}>
        <View style={ns.titleRow}>
          <Text style={[ns.title, { flex: 1 }]} numberOfLines={2} testID="np-title">{title}</Text>
          {music && cur ? (
            <Pressable onPress={() => { setFavNote(''); setFavorite(cur.id, !cur.favorite).catch((e: any) => setFavNote(e?.message || t('Favoriten gick inte att spara – kontrollera nätet och försök igen.'))); }}
              style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Favorit: {title}', { title: cur.title })} accessibilityState={{ selected: !!cur.favorite }} testID="np-fav">
              <Ionicons name={cur.favorite ? 'heart' : 'heart-outline'} size={26} color={cur.favorite ? C.accent : C.dim} />
            </Pressable>
          ) : null}
        </View>
        <Text style={[ns.sub, (np.error || np.stopped) ? { color: C.err } : null]} numberOfLines={2}>{np.stopped || np.error || sub}</Text>
        {favNote ? <Text style={[ns.sleepLine, { color: C.err }]} numberOfLines={2}>{favNote}</Text> : null}
        {sleepLine ? <Text style={ns.sleepLine} numberOfLines={1} testID="np-sleep-line">{sleepLine}</Text> : null}
      </View>

      <Scrubber pos={np.pos} dur={np.dur} onSeek={seek} />

      <View style={ns.controls}>
        {music ? (
          <Pressable onPress={shuffleRest} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Blanda resten av kön')}><Ionicons name="shuffle" size={24} color={C.dim} /></Pressable>
        ) : (
          <Pressable onPress={() => setRateMenu(true)} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Hastighet {v} gånger', { v: np.rate })}><Text style={ns.rate}>{np.rate}×</Text></Pressable>
        )}
        <Pressable onPress={prev} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={music ? t('Föregående') : t('Bakåt 15 sekunder')}>
          <Ionicons name={music ? 'play-skip-back' : 'play-back'} size={30} color={C.text} />
        </Pressable>
        <Pressable onPress={toggle} style={ns.play} accessibilityRole="button" accessibilityLabel={np.playing ? t('Pausa') : t('Spela')}>
          {np.buffering ? <ActivityIndicator color={C.onAccent} /> : <Ionicons name={np.playing ? 'pause' : 'play'} size={34} color={C.onAccent} style={!np.playing ? { marginLeft: 4 } : null} />}
        </Pressable>
        <Pressable onPress={next} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={music ? t('Nästa') : t('Framåt 30 sekunder')}>
          <Ionicons name={music ? 'play-skip-forward' : 'play-forward'} size={30} color={C.text} />
        </Pressable>
        {music ? (
          <Pressable onPress={toggleRepeat} style={ns.iconBtn} accessibilityRole="button" accessibilityLabel={t('Upprepa kön')} accessibilityState={{ selected: np.repeat }}><Ionicons name="repeat" size={24} color={np.repeat ? C.accent : C.dim} /></Pressable>
        ) : <View style={ns.iconBtn} />}
      </View>

      <View style={ns.bottom}>
        {hasList ? (
          <Pressable onPress={() => setView(view === 'list' ? 'cover' : 'list')} style={ns.listBtn} accessibilityRole="button" accessibilityLabel={view !== 'list' ? (music ? t('Visa kön') : t('Visa kapitlen')) : t('Visa omslaget')}>
            <Ionicons name={view !== 'list' ? 'list' : 'image-outline'} size={18} color={C.text} />
            <Text style={ns.listBtnT}>{view !== 'list' ? (music ? t('{label} ({n} kvar)', { label, n: np.queue.length - np.idx - 1 }) : label) : t('Omslag')}</Text>
          </Pressable>
        ) : null}
        {music ? (
          <Pressable onPress={() => setView(view === 'lyrics' ? 'cover' : 'lyrics')} style={[ns.listBtn, view === 'lyrics' && ns.listBtnOn]} accessibilityRole="button" accessibilityLabel={view === 'lyrics' ? t('Visa omslaget') : t('Visa låttexten')} accessibilityState={{ selected: view === 'lyrics' }} testID="np-lyrics">
            <Ionicons name={view === 'lyrics' ? 'image-outline' : 'reader-outline'} size={18} color={C.text} />
            <Text style={ns.listBtnT}>{view === 'lyrics' ? t('Omslag') : t('Låttext')}</Text>
          </Pressable>
        ) : null}
      </View>

      <Sheet visible={sleepMenu} onClose={() => setSleepMenu(false)} title={t('Sovtimer')} items={[
        ...SLEEP_MINUTES.map((m) => ({ icon: 'moon-outline' as const, label: t('{m} minuter', { m }), onPress: () => setAudioSleep(m) })),
        { icon: 'stop-circle-outline' as const, label: t('När {what} tar slut', { what }), on: sl.end, onPress: () => setAudioSleep('end') },
        ...(sl.on ? [{ icon: 'close-circle-outline' as const, label: t('Stäng av sovtimern'), onPress: () => setAudioSleep(0) }] : []),
      ]} />
      <Sheet visible={rateMenu} onClose={() => setRateMenu(false)} title={t('Hastighet')} items={RATES.map((r) => ({ icon: r === np.rate ? 'checkmark' : 'speedometer-outline', label: `${r}×`, on: r === np.rate, onPress: () => setRate(r) }))} />
    </View>
  );
}

/**
 * Låttexten till låten som spelas (GET /api/music/tracks/:tid/lyrics, samma text som webbens låttextpanel). Synkad
 * text: raden som sjungs markeras och rullas till mitten, och ett tryck på en rad spolar dit. Har man rullat själv
 * följer texten inte med på fyra sekunder. Vanlig text visas som den är, utan markering.
 */
function LyricsView({ track, pos }: { track: Track; pos: number }) {
  const [ly, setLy] = useState<Lyrics | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scroller = useRef<ScrollViewInstance>(null);
  const rows = useRef<{ y: number; h: number }[]>([]);
  const boxH = useRef(0);
  const manual = useRef(0);
  useEffect(() => {
    let live = true;
    setLy(null); setFailed(false); rows.current = []; manual.current = 0;
    api(`/api/music/tracks/${track.id}/lyrics`, { timeout: 15000 })
      .then((j) => { if (live) setLy(lyricsFrom(j)); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [track.id, attempt]);
  const idx = activeLine(ly, pos);
  const centre = (i: number, animated = true) => {
    const r = rows.current[i];
    if (r) scroller.current?.scrollTo({ y: Math.max(0, r.y - boxH.current / 2 + r.h / 2), animated });
  };
  useEffect(() => { if (idx >= 0 && lyricsFollow(manual.current, Date.now())) centre(idx); }, [idx]);

  if (failed) {
    return (
      <View style={ns.lyMsg}>
        <Text style={ns.lyMsgT}>{t('Kunde inte hämta låttexten. Kontrollera nätet och försök igen.')}</Text>
        <Pressable onPress={() => setAttempt(attempt + 1)} style={[ns.listBtn, { marginTop: 14 }]} accessibilityRole="button"><Text style={ns.listBtnT}>{t('Försök igen')}</Text></Pressable>
      </View>
    );
  }
  if (!ly) return <View style={ns.lyMsg}><ActivityIndicator color={C.dim} size="small" /><Text style={[ns.lyMsgT, ns.lyWait]}>{t('Hämtar låttext…')}</Text></View>;
  const state = lyricsState(ly);
  if (state !== 'text') return <View style={ns.lyMsg}><Text style={ns.lyMsgT}>{state === 'instrumental' ? t('Instrumental – ingen text') : t('Ingen låttext')}</Text></View>;
  return (
    <ScrollView ref={scroller} style={ns.list} contentContainerStyle={ns.lyBody} testID="np-lyrics-text"
      onLayout={(e) => { boxH.current = e.nativeEvent.layout.height; }}
      onScrollBeginDrag={() => { manual.current = Date.now(); }}>
      {ly.lines.map((l, i) => {
        const at = seekTarget(ly, i);
        const on = i === idx;
        return (
          <Pressable key={i} disabled={at == null} onPress={() => { if (at == null) return; manual.current = 0; seek(at); }}
            onLayout={(e) => { rows.current[i] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height }; if (on && lyricsFollow(manual.current, Date.now())) centre(i, false); }}
            accessibilityRole={at == null ? 'text' : 'button'} accessibilityLabel={l.text || undefined} accessibilityHint={at == null ? undefined : t('Spola hit')} accessibilityState={{ selected: on }}>
            <Text style={[ns.lyLine, ly.synced && ns.lySync, ly.synced && i < idx && ns.lyPast, on && ns.lyOn]}>{l.text || ' '}</Text>
          </Pressable>
        );
      })}
      {ly.source === 'lrclib' ? <Text style={ns.lySrc}>{t('Text från LRCLIB')}</Text> : null}
    </ScrollView>
  );
}

/** Tidslinjen: tryck eller dra för att spola. Visar platsen medan fingret drar och spolar när det släpps. */
function Scrubber({ pos, dur, onSeek }: { pos: number; dur: number; onSeek: (s: number) => void }) {
  const [w, setW] = useState(1);
  const [drag, setDrag] = useState<number | null>(null);
  const x0 = useRef(0);
  const at = (x: number) => Math.max(0, Math.min(1, x / w)) * dur;
  const shown = drag ?? pos;
  const frac = dur > 0 ? Math.min(1, shown / dur) : 0;
  return (
    <View style={ns.scrub}>
      <View style={ns.track} onLayout={(e) => { setW(e.nativeEvent.layout.width || 1); }}
        onStartShouldSetResponder={() => dur > 0} onMoveShouldSetResponder={() => dur > 0}
        onResponderGrant={(e) => { x0.current = e.nativeEvent.pageX - e.nativeEvent.locationX; setDrag(at(e.nativeEvent.locationX)); }}
        onResponderMove={(e) => setDrag(at(e.nativeEvent.pageX - x0.current))}
        onResponderRelease={(e) => { const s = at(e.nativeEvent.pageX - x0.current); setDrag(null); onSeek(s); }}
        onResponderTerminate={() => setDrag(null)}
        accessibilityRole="adjustable" accessibilityLabel={t('Tidslinje')} accessibilityValue={{ min: 0, max: Math.round(dur), now: Math.round(shown), text: t('{got} av {size}', { got: fmtTime(shown), size: fmtTime(dur) }) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => onSeek(pos + (e.nativeEvent.actionName === 'increment' ? 15 : -15))}>
        <View style={ns.rail}><View style={[ns.fill, { width: `${frac * 100}%` }]} /></View>
        <View style={[ns.knob, { left: frac * w - 7 }, drag != null && { transform: [{ scale: 1.3 }] }]} />
      </View>
      <View style={ns.times}><Text style={ns.time} testID="np-time">{fmtTime(shown)}</Text><Text style={ns.time}>{dur > 0 ? '-' + fmtTime(Math.max(0, dur - shown)) : ''}</Text></View>
    </View>
  );
}

const ns = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.chrome, paddingHorizontal: 20 },
  top: { flexDirection: 'row', alignItems: 'center', height: 48 },
  topT: { flex: 1, color: C.dim, fontSize: 13.5, fontWeight: '600', textAlign: 'center' },
  iconBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  iconBtnSm: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  coverWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1, marginHorizontal: -8, marginVertical: 8 },
  qrow: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 54, paddingHorizontal: 8, borderRadius: R.sm },
  qT: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  qS: { color: C.dim, fontSize: 12.5, marginTop: 1 },
  info: { marginTop: 8 },
  title: { color: C.text, fontSize: 21, fontWeight: '800' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sub: { color: C.dim, fontSize: 15, marginTop: 4 },
  scrub: { marginTop: 14 },
  track: { height: 28, justifyContent: 'center' },
  rail: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,.15)', overflow: 'hidden' },
  fill: { height: 4, backgroundColor: C.accent },
  knob: { position: 'absolute', top: 7, width: 14, height: 14, borderRadius: 7, backgroundColor: C.text },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: C.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  play: { width: 70, height: 70, borderRadius: 35, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  rate: { color: C.text, fontSize: 16, fontWeight: '700' },
  sleepOn: { width: undefined, minWidth: 48, flexDirection: 'row', gap: 4, paddingHorizontal: 6 },
  sleepT: { color: C.accent, fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sleepLine: { color: C.accent, fontSize: 13, marginTop: 4 },
  bottom: { flexDirection: 'row', justifyContent: 'center', gap: 10, minHeight: 54 },
  listBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, marginTop: 10, alignSelf: 'center', paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.bg2 },
  listBtnOn: { borderWidth: 1, borderColor: C.accent },
  lyBody: { paddingHorizontal: 8, paddingVertical: 24 },
  lyLine: { color: C.text, fontSize: 18, lineHeight: 26, paddingVertical: 4 },
  lySync: { color: C.dim, fontSize: 20, lineHeight: 28, fontWeight: '700' },
  lyPast: { opacity: 0.55 },
  lyOn: { color: C.accent, opacity: 1 },
  lySrc: { color: C.dim, fontSize: 12, marginTop: 18 },
  lyMsg: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  lyMsgT: { color: C.dim, fontSize: 15, textAlign: 'center' },
  lyWait: { marginTop: 10 },
  listBtnT: { color: C.text, fontSize: 14, fontWeight: '600' },
});
