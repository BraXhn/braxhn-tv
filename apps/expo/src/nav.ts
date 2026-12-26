// Sidorna i appen och vad de tar emot
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
export type Tab = 'home' | 'search' | 'music' | 'list' | 'account';
export type Stack = {
  Main: { tab?: Tab } | undefined;
  Library: { id: number; name: string };
  Item: { id: number };
  Player: { id: number; start: number; title?: string; sleep?: { until: number; end: boolean } };
  // Musik, ljudböcker och poddar
  Album: { id: number };
  Artist: { id: number };
  Playlist: { id: number; lib?: number; smart?: string; name?: string };
  Book: { id: number };
  Podcast: { id: number };
  NowPlaying: undefined;
  // Live-TV: kanallistan, en kanals TV-guide och spelaren för en kanal
  Live: undefined;
  LiveChannel: { id: number; name: string };
  LivePlayer: { id: number; name: string };
  // Fotobiblioteket: tidslinjen och albumen, en mapp i albumen och fotot i helskärm (index i månaden eller mappen)
  Photos: { id: number; name: string };
  PhotoAlbum: { id: number; name: string; folder: string };
  PhotoView: { index: number };
  // Nedladdat (fungerar utan nät)
  Downloads: undefined;
  // Feedback och felrapporter (från Konto och från spelaren vid ett fel) och Mina ärenden
  Feedback: { kind?: 'idea' | 'bug'; area?: string } | undefined;
  Tickets: undefined;
};
export type Props<T extends keyof Stack> = NativeStackScreenProps<Stack, T>;
