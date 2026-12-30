// Svar på supportärenden via e-post (bara Microsoft 365): servern läser nya meddelanden i brevlådan med Microsoft Graph
// var POLL_MS och lägger in svaret i ärendets tråd som om det skrivits i appen (support.reply – samma regler: bara när
// teamet bett om mer information, en vanlig användares svar väntar på administratörens granskning).
//
// Säkerhet – ett svar läggs bara in när ALLT stämmer:
//   1. Meddelandet är skickat till en svarsadress som bara servern kan skapa: support+t<ärende>-<användare>-<HMAC>@domän
//      (email.replyAddress, Reply-To i mejlet om ärendet). Andra meddelanden i brevlådan rörs aldrig – brevlådan kan vara
//      ägarens vanliga supportadress.
//   2. Avsändaren (From) är samma bekräftade adress som användaren i svarsadressen har, och användaren är ärendets
//      anmälare eller en administratör (rollen kontrolleras nu, inte när mejlet skickades).
//   3. Exchange har inte underkänt avsändaren (Authentication-Results med dmarc=fail, eller spf=fail utan dkim=pass).
//   4. Det är inget automatiskt svar (frånvaro, studs: Auto-Submitted, X-Autoreply, X-Auto-Response-Suppress …).
// Ett behandlat meddelande markeras som läst med kategorin "BraXhn TV" (syns i Outlook) och tas inte igen.
// Bara det nya i svaret sparas: citerad text, "Den … skrev:", Outlooks avdelare och signaturer klipps bort (stripReply).
import { get, getSetting, setSetting } from './db.js';
import * as email from './email.js';
import * as graph from './mail/graph.js';
import * as support from './support.js';
import { audit } from './auth.js';

export const POLL_MS = 2 * 60e3;
const seen = new Set(); // id:n som redan behandlats (Graph kan ge samma meddelande igen när tiden är densamma)
export const stats = { lastPoll: 0, lastError: '', added: 0, rejected: 0 };

/** Bara det nya i ett svar: citat, rubriker från det ursprungliga mejlet och signaturer tas bort */
export function stripReply(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  const out = [];
  const CUT = [
    /^\s*(On|Den|Le|Am|El|Op)\s.{4,200}(wrote|skrev|a écrit|schrieb|escribió|schreef)\s*:?\s*$/i,
    /^\s*-{2,}\s*(Original Message|Ursprungligt meddelande|Ursprungligt e-postmeddelande|Forwarded message|Vidarebefordrat meddelande)\s*-{2,}/i,
    /^\s*_{8,}\s*$/, // Outlook: linjen före "Från:/From:"
    /^\s*(From|Från|Sent|Skickat|Date|Datum)\s*:\s.+/i,
    /^\s*(Sent from my|Skickat från min|Hämta Outlook|Get Outlook for)\b/i,
    /^-- ?$/ // signatur
  ];
  for (const l of lines) {
    if (CUT.some(re => re.test(l))) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l.replace(/\s+$/, ''));
  }
  // "Den 2 jan. 2027 kl. 10:12 skrev Bo <bo@example.se>:" kan brytas över två rader
  while (out.length && /^\s*(On|Den)\s.{4,}$/i.test(out.at(-1)) && !/[.!?]$/.test(out.at(-1))) out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, support.MAX_REPLY);
}

const header = (m, name) => (m.headers || []).filter(h => String(h?.name || '').toLowerCase() === name).map(h => String(h.value || ''));
/** Automatiskt svar (frånvaro, studs, kvitto)? */
export function automatic(m) {
  const auto = header(m, 'auto-submitted')[0];
  if (auto && !/^no\b/i.test(auto)) return true;
  if (header(m, 'x-autoreply').length || header(m, 'x-autorespond').length || /^(bulk|junk|list|auto_reply)$/i.test(header(m, 'precedence')[0] || '')) return true;
  if (/^(automatic reply|autosvar|automatiskt svar|out of office|frånvaro|undeliverable|olevererbart|delivery status notification)\b/i.test(m.subject || '')) return true;
  return /^(mailer-daemon|postmaster|no-?reply)@/i.test(m.from || '');
}
/** Har Exchange underkänt avsändaren? (Authentication-Results) */
export function spoofed(m) {
  const ar = header(m, 'authentication-results').join(' ').toLowerCase();
  if (!ar) return false;
  if (/\bdmarc=fail\b/.test(ar)) return true;
  return /\bspf=(fail|softfail)\b/.test(ar) && !/\bdkim=pass\b/.test(ar);
}

/** Ett meddelande: 'skip' (inte till en svarsadress – rörs inte), 'added', eller ett skäl att neka */
export async function handle(m) {
  const target = [...m.to, ...m.cc].map(a => email.parseReply(a)).find(Boolean);
  if (!target) return 'skip';
  if (automatic(m)) return 'auto';
  if (spoofed(m)) return 'spoofed';
  const r = support.ticket(target.ticket);
  const u = get('SELECT id, name, is_admin, parent_id FROM users WHERE id=?', target.uid);
  if (!r || !u) return 'unknown';
  const to = email.recipient(u.id);
  if (!to || to.email !== String(m.from || '').toLowerCase()) return 'sender';
  const owner = r.user_id === u.id, admin = !!u.is_admin && !u.parent_id;
  if (!owner && !admin) return 'sender';
  const text = stripReply(m.text);
  if (!text) { await email.replyFailed(u.id, r.id, 'Svaret var tomt – skriv svaret överst i mejlet').catch(() => {}); return 'empty'; }
  try { support.reply(r, { id: u.id, name: u.name, is_admin: admin ? 1 : 0 }, { text }); }
  catch (e) {
    if (e.status) { await email.replyFailed(u.id, r.id, e.message).catch(() => {}); return 'refused'; }
    throw e;
  }
  audit('support_reply_email', { user: u, detail: `#${r.id}` });
  return 'added';
}

/** En genomgång av nya meddelanden. Returnerar { checked, added, rejected } */
export async function pollOnce() {
  if (!email.receiving()) return { checked: 0, added: 0, rejected: 0, off: true };
  const c = email.cfg();
  let since = getSetting('email_in_since', '');
  // Första gången: bara det som kommer från och med nu (gamla meddelanden i brevlådan rörs inte)
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since)) { setSetting('email_in_since', new Date().toISOString().replace(/\.\d+Z$/, 'Z')); return { checked: 0, added: 0, rejected: 0 }; }
  const res = { checked: 0, added: 0, rejected: 0 };
  for (let page = 0; page < 4; page++) {
    const list = await graph.inbox(c.graph, since, 25);
    let next = since;
    for (const m of list) {
      if (m.received > next) next = m.received;
      if (seen.has(m.id) || (m.categories || []).includes(graph.CATEGORY)) continue;
      res.checked++;
      let out;
      try { out = await handle(m); } catch (e) { console.warn('[e-post] svar via e-post:', e.message); continue; } // försöker igen nästa gång
      if (out === 'skip') { seen.add(m.id); continue; }
      if (out === 'added') { res.added++; stats.added++; } else { res.rejected++; stats.rejected++; console.warn(`[e-post] svar via e-post lades inte in (${out})`); }
      try { await graph.markDone(c.graph, m.id, m.categories); } catch (e) { console.warn('[e-post] kunde inte markera meddelandet:', e.message); }
      seen.add(m.id);
    }
    if (seen.size > 5000) { const keep = [...seen].slice(-2000); seen.clear(); keep.forEach(x => seen.add(x)); }
    if (next !== since) { since = next; setSetting('email_in_since', since); }
    if (list.length < 25) break;
  }
  return res;
}
let running = false;
setInterval(async () => {
  if (running || !email.receiving()) return;
  running = true;
  try { await pollOnce(); stats.lastPoll = Date.now(); stats.lastError = ''; }
  catch (e) { stats.lastError = String(e.message).slice(0, 300); console.warn('[e-post] läsa brevlådan:', stats.lastError); }
  finally { running = false; }
}, POLL_MS).unref();
