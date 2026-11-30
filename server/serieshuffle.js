// "Blanda" för en serie eller en säsong: avsnitten spelas i slumpad ordning, utan upprepning tills alla spelats.
//
// Ordningen sparas inte på servern. Den räknas fram ur ett slumpat frö: varje avsnitt får ett tal ur (frö, avsnittets
// id) och avsnitten sorteras efter det. Samma frö ger alltid samma ordning, så spelaren behöver bara skicka med fröet
// (blandnyckeln, t.ex. "123456789" eller "123456789.2" för säsong 2) när den hämtar nästa avsnitt:
// GET /api/items/:id?shuffle=<nyckel> ger nextId/nextEpisode/prevId i den blandade ordningen. Webben, apparna och
// Chromecast kan alltså följa samma ordning utan något eget minne. Kommer ett nytt avsnitt under tiden sorteras det in.
//
// Avsnitten hämtas med listItems, så profilens åldersgräns och bibliotek gäller som i alla listor. Specialavsnitt
// (säsong 0) blandas bara in när serien saknar vanliga säsonger, eller när man blandar just den säsongen.
// Framsteg från en blandad uppspelning sparas med progress.shuffled = 1 och påverkar inte Fortsätt titta (routes/library.js).
import { listItems } from './http/context.js';
import { newKey, order, parseKey } from './shufflecore.js';

/** Avsnitten som blandas (listItems-format, i vanlig ordning) – inom profilens åldersgräns och bibliotek */
export function episodesOf(uid, showId, season = null) {
  if (season != null) return listItems(uid, 'i.parent_id=? AND i.season=?', [showId, season], 'i.season, i.episode', 5000, 0, { slim: true });
  const all = listItems(uid, 'i.parent_id=?', [showId], 'i.season, i.episode', 5000, 0, { slim: true });
  const regular = all.filter(e => e.season > 0);
  return regular.length ? regular : all;
}

/**
 * Starta en blandning: { item: serien, play: första avsnittet, shuffle: nyckeln } eller null (inga avsnitt).
 * show = seriens rad (listItems-format eller items-rad), season = bara den säsongen.
 */
export function start(uid, show, season = null) {
  const eps = episodesOf(uid, show.id, season);
  if (!eps.length) return null;
  const key = newKey(season), ids = order(eps.map(e => e.id), parseKey(key).seed);
  return { item: show, play: eps.find(e => e.id === ids[0]), shuffle: key };
}

/**
 * Grannarna i den blandade ordningen för avsnittet epId i serien showId: { prevId, nextId } (null i början/slutet).
 * Är avsnittet inte med i blandningen (t.ex. ett specialavsnitt) blir nästa det första i ordningen.
 */
export function around(uid, showId, epId, key) {
  const k = parseKey(key);
  if (!k) return null;
  const ids = order(episodesOf(uid, showId, k.season).map(e => e.id), k.seed);
  const i = ids.indexOf(epId);
  return { prevId: i > 0 ? ids[i - 1] : null, nextId: ids[i + 1] ?? null };
}
