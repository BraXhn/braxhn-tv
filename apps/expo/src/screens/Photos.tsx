// Fotobiblioteket: tidslinjen per månad (nyast först) och albumen (bibliotekets mappar), och fotot i helskärm med
// svep mellan fotona. Samma API som webben (server/routes/photos.js) – vad profilen får se bestämmer servern (en
// barnprofil ser ett fotobibliotek bara när administratören slagit på det). Reglerna (månader, bildstorlekar, mappar,
// bläddring) står i photocore.ts, samma som iPhone- och Android-appen. Videoklipp spelas i den vanliga spelaren.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { C, R } from '../theme';
import { api, ensureImageToken, imageFailed, session } from '../api';
import { Empty, ErrorState, Loading, useImageToken } from '../components/ui';
import { albumCrumbs, gridColumns, photoMonths, photoWidth, stepIndex, type Photo, type PhotoAlbum, type PhotoTimeline } from '../photocore';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { Props, Stack as StackParams } from '../nav';
import { locale, t, tn } from '../i18n';

const GAP = 3;
const imgUrl = (id: number, w: number) => `${session.server}/api/photos/${id}/img?w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
// Tiden är bildens väggklocka räknad som UTC (server/photos.js) – visas därför med tidszonen UTC, som webben
const monthName = (ym: string) => {
  try { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 15)).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }); } catch { return ym; }
};
const whenOf = (s: number) => {
  try { return new Date(s * 1000).toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }); } catch { return ''; }
};
const nPhotos = (n: number) => tn(n, '1 foto', '{n} foton');

// Fotona som helskärmsvisningen bläddrar i (månaden eller mappen man öppnade fotot i) – för många för sidans parametrar
let viewing: Photo[] = [];

/** Rutnätet: kvadratiska miniatyrer, minst tre per rad */
function PhotoGrid({ photos, width, onOpen }: { photos: Photo[]; width: number; onOpen: (i: number) => void }) {
  const { scale } = useWindowDimensions();
  useImageToken();
  const cols = gridColumns(width - GAP * 2, 110, GAP);
  const cell = Math.floor((width - GAP * (cols + 1)) / cols);
  if (cell <= 0) return null;
  const w = photoWidth(cell * scale);
  return (
    <View style={[st.grid, { padding: GAP, gap: GAP }]}>
      {photos.map((p, i) => {
        const uri = imgUrl(p.id, w);
        return (
          <Pressable key={p.id} onPress={() => onOpen(i)} accessibilityRole="imagebutton" accessibilityLabel={p.v ? t('Videoklipp från {when}', { when: whenOf(p.t) }) : t('Foto från {when}', { when: whenOf(p.t) })}
            style={{ width: cell, height: cell, backgroundColor: p.c || C.bg3 }}>
            <Image source={{ uri }} onError={() => imageFailed(uri)} style={StyleSheet.absoluteFill} contentFit="cover" transition={100} recyclingKey={String(p.id)} />
            {p.v ? <View style={st.vid}><Ionicons name="play" size={12} color="#fff" />{p.d ? <Text style={st.vidText}>{`${Math.floor(p.d / 60)}:${String(p.d % 60).padStart(2, '0')}`}</Text> : null}</View> : null}
            {p.fav ? <Ionicons name="heart" size={14} color="#fff" style={st.fav} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** En månad i tidslinjen: fotona hämtas när månaden kommer i bild (listan ritar bara det som syns) */
function MonthBlock({ lib, ym, count, width, open }: { lib: number; ym: string; count: number; width: number; open: (photos: Photo[], i: number) => void }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api<{ photos: Photo[] }>(`/api/photos/lib/${lib}/month/${ym}`).then((r) => setPhotos(r.photos || [])).catch((e) => setError(e?.message || t('Kunde inte hämta fotona')));
  }, [lib, ym]);
  useEffect(() => { load(); }, [load]);
  return (
    <View>
      <View style={st.monthHead}><Text style={st.h2}>{monthName(ym)}</Text><Text style={st.dim}>{nPhotos(count)}</Text></View>
      {error ? <Pressable onPress={load} style={{ padding: 14 }} accessibilityRole="button"><Text style={st.err}>{`${error} ${t('Tryck för att försöka igen.')}`}</Text></Pressable>
        : photos ? <PhotoGrid photos={photos} width={width} onOpen={(i) => open(photos, i)} />
        : <View style={{ height: Math.min(400, Math.ceil(count / 3) * 120) }} />}
    </View>
  );
}

/** Ett fotobibliotek: Tidslinje och Album */
export const PhotosScreen = ({ route }: Props<'Photos'>) => <PhotosView id={route.params.id} name={route.params.name} />;
/** En mapp i albumen (egen sida, så att Tillbaka går upp en mapp och bibliotekets namn överst går till början) */
export const PhotoAlbumScreen = ({ route }: Props<'PhotoAlbum'>) => <PhotosView {...route.params} />;

function PhotosView({ id, name, folder }: { id: number; name: string; folder?: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<StackParams>>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<'timeline' | 'albums'>(folder != null ? 'albums' : 'timeline');
  const [timeline, setTimeline] = useState<PhotoTimeline | null>(null);
  const [album, setAlbum] = useState<PhotoAlbum | null>(null);
  const [error, setError] = useState('');
  const open = useCallback((photos: Photo[], index: number) => { viewing = photos; navigation.push('PhotoView', { index }); }, [navigation]);
  const load = useCallback(async () => {
    setError('');
    try {
      await ensureImageToken();
      if (tab === 'timeline') setTimeline(await api<PhotoTimeline>(`/api/photos/lib/${id}/timeline`));
      else setAlbum(await api<PhotoAlbum>(`/api/photos/lib/${id}/albums?folder=${encodeURIComponent(folder || '')}`));
    } catch (e: any) { setError(e?.message || t('Kunde inte hämta fotona')); }
  }, [id, tab, folder]);
  useEffect(() => { load(); }, [load]);
  const months = photoMonths(timeline?.days);
  const crumbs = albumCrumbs(folder || '');
  const loaded = tab === 'timeline' ? timeline : album;

  return (
    <View style={[st.root, { paddingTop: insets.top }]}>
      <View style={st.top}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Tillbaka')} style={st.back}><Ionicons name="chevron-back" size={24} color={C.text} /></Pressable>
        <Text style={st.title} numberOfLines={1}>{folder ? crumbs[crumbs.length - 1]?.name || name : name}</Text>
      </View>
      <View style={st.body}>
        {folder == null ? (
          <View style={st.tabs}>
            {([['timeline', t('Tidslinje')], ['albums', t('Album')]] as const).map(([k, label]) => (
              <Pressable key={k} onPress={() => setTab(k)} style={[st.chip, tab === k && st.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}>
                <Text style={[st.chipText, tab === k && { color: C.accent }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.crumbs}>
            <Pressable onPress={() => navigation.popTo('Photos', { id, name })} accessibilityRole="link"><Text style={st.crumb}>{name}</Text></Pressable>
            {crumbs.map((c, i) => (
              <React.Fragment key={c.path}>
                <Ionicons name="chevron-forward" size={14} color={C.dim} />
                {i === crumbs.length - 1 ? <Text style={[st.crumb, { color: C.text }]}>{c.name}</Text>
                  : <Pressable onPress={() => navigation.push('PhotoAlbum', { id, name, folder: c.path })} accessibilityRole="link"><Text style={st.crumb}>{c.name}</Text></Pressable>}
              </React.Fragment>
            ))}
          </ScrollView>
        )}
        {error && !loaded ? <ErrorState error={error} onRetry={load} />
          : !loaded ? <Loading />
          : tab === 'timeline' ? (
            !months.length ? <Empty text={`${t('Inga foton ännu')}\n${t('Inga foton har lagts in i biblioteket än.')}`} />
              : <FlatList data={months} keyExtractor={(m) => m.ym} windowSize={5} initialNumToRender={2} contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
                renderItem={({ item: m }) => <MonthBlock lib={id} ym={m.ym} count={m.count} width={width} open={open} />} />
          ) : album ? (
            <FlatList data={album.folders} keyExtractor={(f) => f.path} contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
              ListEmptyComponent={!album.photos.length ? <Text style={[st.dim, { padding: 20, textAlign: 'center' }]}>{t('Album är mapparna i fotobiblioteket – lägg foton i undermappar så visas de här.')}</Text> : undefined}
              renderItem={({ item: f }) => {
                const uri = f.cover ? imgUrl(f.cover.id, 240) : '';
                return (
                  <Pressable onPress={() => navigation.push('PhotoAlbum', { id, name, folder: f.path })} style={st.folder} accessibilityRole="button" accessibilityLabel={`${f.name}, ${nPhotos(f.count)}`}>
                    <View style={[st.cover, { backgroundColor: f.cover?.c || C.bg3 }]}>
                      {uri ? <Image source={{ uri }} onError={() => imageFailed(uri)} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Ionicons name="folder-outline" size={26} color={C.dim} />}
                    </View>
                    <View style={{ flex: 1 }}><Text style={st.name} numberOfLines={1}>{f.name}</Text><Text style={st.dim}>{nPhotos(f.count)}</Text></View>
                    <Ionicons name="chevron-forward" size={18} color={C.dim} />
                  </Pressable>
                );
              }}
              ListFooterComponent={album.photos.length ? <PhotoGrid photos={album.photos} width={width} onOpen={(i) => open(album.photos, i)} /> : undefined} />
          ) : null}
      </View>
    </View>
  );
}

/** Fotot i helskärm: svep (eller pilarna) mellan fotona i månaden eller mappen, datum och nummer överst */
export function PhotoViewScreen({ navigation, route }: Props<'PhotoView'>) {
  const insets = useSafeAreaInsets();
  const { width, height, scale } = useWindowDimensions();
  const [photos] = useState(() => viewing);
  const [index, setIndex] = useState(() => Math.min(Math.max(0, route.params.index), Math.max(0, photos.length - 1)));
  const list = useRef<FlatList<Photo>>(null);
  useImageToken();
  const w = photoWidth(Math.max(width, height) * scale);
  const go = (delta: number) => {
    const n = stepIndex(index, photos.length, delta);
    if (n == null) return;
    setIndex(n); list.current?.scrollToIndex({ index: n, animated: true });
  };
  const cur = photos[index];
  if (!cur) return <View style={st.viewer}><Empty text={t('Fotot finns inte')} /></View>;
  const prev = stepIndex(index, photos.length, -1), next = stepIndex(index, photos.length, 1);
  return (
    <View style={st.viewer}>
      <StatusBar hidden />
      <FlatList ref={list} data={photos} horizontal pagingEnabled showsHorizontalScrollIndicator={false} keyExtractor={(p) => String(p.id)}
        initialScrollIndex={index} getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })} windowSize={3} initialNumToRender={1} maxToRenderPerBatch={2}
        onMomentumScrollEnd={(e) => { const i = Math.round(e.nativeEvent.contentOffset.x / width); if (i !== index && photos[i]) setIndex(i); }}
        renderItem={({ item: p }) => {
          const uri = imgUrl(p.id, w);
          return (
            <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
              <Image source={{ uri }} onError={() => imageFailed(uri)} style={{ width, height }} contentFit="contain" transition={150} accessibilityLabel={whenOf(p.t)} />
              {p.v && p.item ? (
                <Pressable onPress={() => navigation.push('Player', { id: p.item!, start: 0, title: whenOf(p.t) })} style={st.play} accessibilityRole="button" accessibilityLabel={t('Spela videoklippet')}>
                  <Ionicons name="play" size={34} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          );
        }} />
      <View style={[st.vtop, { paddingTop: insets.top + 6, paddingLeft: insets.left + 6, paddingRight: insets.right + 14 }]} pointerEvents="box-none">
        <Pressable onPress={() => navigation.goBack()} style={st.close} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Stäng')}><Ionicons name="close" size={24} color="#fff" /></Pressable>
        <Text style={st.vtitle} numberOfLines={1}>{whenOf(cur.t)}</Text>
        <Text style={st.vcount}>{`${index + 1} / ${photos.length}`}</Text>
      </View>
      {prev != null ? <Pressable onPress={() => go(-1)} style={[st.arrow, { left: insets.left + 8 }]} accessibilityRole="button" accessibilityLabel={t('Föregående')}><Ionicons name="chevron-back" size={26} color="#fff" /></Pressable> : null}
      {next != null ? <Pressable onPress={() => go(1)} style={[st.arrow, { right: insets.right + 8 }]} accessibilityRole="button" accessibilityLabel={t('Nästa')}><Ionicons name="chevron-forward" size={26} color="#fff" /></Pressable> : null}
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.chrome },
  top: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,.4)' },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 17, fontWeight: '700', flex: 1 },
  body: { flex: 1, backgroundColor: C.bg },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 10 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: C.bg2, justifyContent: 'center' },
  chipOn: { backgroundColor: C.bg3 },
  chipText: { color: C.dim, fontSize: 14, fontWeight: '600' },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 12 },
  crumb: { color: C.accent, fontSize: 14, fontWeight: '600' },
  monthHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingHorizontal: 14, paddingTop: 18, paddingBottom: 8 },
  h2: { color: C.text, fontSize: 18, fontWeight: '700', textTransform: 'capitalize' },
  dim: { color: C.dim, fontSize: 13 },
  err: { color: C.err, fontSize: 14 },
  name: { color: C.text, fontSize: 15, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  vid: { position: 'absolute', right: 4, bottom: 4, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, borderRadius: 4, backgroundColor: 'rgba(0,0,0,.6)' },
  vidText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  fav: { position: 'absolute', left: 4, bottom: 4 },
  folder: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  cover: { width: 64, height: 64, borderRadius: R.sm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: '#000' },
  vtop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 10, backgroundColor: 'rgba(0,0,0,.45)' },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  vtitle: { color: '#fff', fontSize: 15, fontWeight: '600', flex: 1 },
  vcount: { color: '#fff', fontSize: 13, opacity: 0.8 },
  arrow: { position: 'absolute', top: '50%', marginTop: -24, width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,.4)' },
  play: { position: 'absolute', width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,.55)' },
});
