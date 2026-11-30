// Blandad ordning för Blanda en serie (server/serieshuffle.js) – rena funktioner utan databas, så att de kan testas
// direkt (test/serieshuffle.test.js). Blandnyckeln är "<frö>" eller "<frö>.<säsong>"; fröet är ett heltal 1–2^32−1.
const KEY_RE = /^(\d{1,10})(?:\.(\d{1,4}))?$/;

/** Blandnyckeln tolkad: { seed, season } eller null om den saknas eller är ogiltig */
export function parseKey(key) {
  const m = KEY_RE.exec(String(key ?? ''));
  if (!m) return null;
  const seed = Number(m[1]);
  if (!(seed > 0 && seed <= 0xffffffff)) return null;
  return { seed, season: m[2] != null ? Number(m[2]) : null };
}
/** Ny blandnyckel (slumpat frö, ev. säsong) */
export const newKey = (season = null) => String(1 + Math.floor(Math.random() * 0xfffffffe)) + (season != null ? '.' + season : '');

// Ett 32-bitars tal ur fröet och avsnittets id (murmur3:s slutblandning) – sprider även närliggande id jämnt
function mix(seed, id) {
  let h = (seed ^ Math.imul(id >>> 0, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
/** Id:n i blandad ordning för fröet (ren funktion): varje id exakt en gång */
export function order(ids, seed) {
  return [...new Set(ids)].map(id => [mix(seed, id), id]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[1]);
}

