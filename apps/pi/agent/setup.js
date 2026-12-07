// Raspberry Pi-skärmens egna sidor (setup.html): start, wifi, serverns adress och inställningar. Pratar med agenten
// (braxhn_pi.py) på samma adress. Fjärrkontrollen: pilarna flyttar fokus (närmaste knapp åt det hållet), OK väljer,
// Tillbaka går ett steg tillbaka. Ett skärmtangentbord skriver lösenord och adresser.
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
let state = null;
let stack = [];        // vyer att gå tillbaka till
let wifiPick = null;   // nätverket som lösenordet gäller
let firstRun = false;  // guiden vid första start: wifi → server → BraXhn TV

async function call(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Något gick fel – försök igen');
  return d;
}
function toast(text, ms = 4000) {
  const t = $('#toast'); t.textContent = text; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- vyer ----------
let current = null;
function show(name, { push = true } = {}) {
  if (push && current && current !== name && !['start'].includes(current)) stack.push(current);
  current = name;
  for (const s of $$('main > section')) s.hidden = s.id !== 'v-' + name;
  const enter = VIEWS[name]; if (enter) enter();
  setTimeout(() => focusFirst(), 0);
}
function back() {
  if (current === 'wifi-pw') return show('wifi', { push: false });
  if (current === 'server-addr') return show('server', { push: false });
  const prev = stack.pop();
  if (prev) return show(prev, { push: false });
  if (state?.server && state.serverOk !== false) location.href = state.server + '/';
}
function focusFirst() {
  const sec = $('main > section:not([hidden])'); if (!sec) return;
  const el = $('.list .item, .list .opt, .osk button, button.primary, button', sec);
  el?.focus();
}

const VIEWS = {
  wifi: () => { scanWifi(); },
  server: () => { scanServers(); },
  'server-addr': () => { const i = $('#server-addr'); if (!i.value && state?.server) i.value = state.server.replace(/^https?:\/\//, '').replace(/:8420$/, ''); $('#server-err').textContent = ''; },
  'wifi-pw': () => { $('#wifi-pw').value = ''; $('#wifi-pw-err').textContent = ''; $('#wifi-pw-title').textContent = `Lösenord för ${wifiPick?.ssid || ''}`; },
  settings: () => { renderSettings(); }
};

// ---------- start: vänta på servern ----------
async function start() {
  try { state = await call('/api/state'); } catch { state = null; }
  $('#ver').textContent = state ? 'skärm ' + state.version : '';
  const hash = location.hash.slice(1);
  if (location.pathname === '/setup') {
    return show(hash === 'wifi' ? 'wifi' : hash === 'server' ? 'server' : 'settings', { push: false });
  }
  if (!state?.server) { firstRun = true; return show('welcome', { push: false }); }
  show('start', { push: false });
  $('#start-msg').textContent = 'Ansluter till BraXhn TV…';
  $('#start-sub').textContent = state.server.replace(/^https?:\/\//, '');
  const until = Date.now() + 45000;
  let last = null;
  while (Date.now() < until) {
    try { last = await call('/api/check'); if (last.ok) { location.href = state.server + '/'; return; } } catch (e) { last = { error: e.message }; }
    if (!state.network?.connected) {
      try { state = await call('/api/state'); } catch {}
      $('#start-msg').textContent = state?.network?.connected ? 'Ansluter till BraXhn TV…' : 'Väntar på nätverket…';
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  try { state = await call('/api/state'); } catch {}
  $('#problem-title').textContent = state?.network?.connected ? 'Hittar inte servern' : 'Skärmen har inget nätverk';
  $('#problem-text').textContent = state?.network?.connected
    ? `${last?.error || 'Servern svarar inte'}. Kontrollera att servern är igång, eller välj en annan server.`
    : 'Anslut en nätverkskabel eller välj wifi.';
  show('problem', { push: false });
}

// ---------- wifi ----------
const bars = (s) => s >= 75 ? '▂▄▆█' : s >= 50 ? '▂▄▆ ' : s >= 25 ? '▂▄  ' : '▂   ';
async function scanWifi() {
  $('#wifi-status').textContent = 'Söker efter nätverk…';
  $('#wifi-list').innerHTML = '';
  $('#wifi-skip').hidden = !firstRun;
  let nets = [];
  try { nets = (await call('/api/wifi')).networks || []; } catch {}
  $('#wifi-status').textContent = nets.length ? 'Välj ditt nätverk.' : 'Hittade inga nätverk. Kontrollera att routern är på, eller anslut en nätverkskabel.';
  $('#wifi-list').innerHTML = nets.map((n, i) => `<button class="item" role="listitem" data-wifi="${i}"><span class="grow">${esc(n.ssid)}</span>
    ${n.active ? '<span class="tag">Ansluten</span>' : ''}<span class="tag">${n.secure ? 'Lösenord' : 'Öppet'}</span><span class="bars">${bars(n.signal)}</span></button>`).join('');
  $$('[data-wifi]').forEach(b => b.onclick = () => {
    wifiPick = nets[+b.dataset.wifi];
    if (wifiPick.secure && !wifiPick.active) show('wifi-pw'); else connectWifi('');
  });
  focusFirst();
}
async function connectWifi(password) {
  toast(`Ansluter till ${wifiPick.ssid}…`, 30000);
  try {
    const r = await call('/api/wifi', { ssid: wifiPick.ssid, password });
    if (!r.ok) throw new Error(r.error);
    toast(`Ansluten till ${wifiPick.ssid}`);
    state = await call('/api/state').catch(() => state);
    if (firstRun || !state?.server) return show('server');
    show('settings', { push: false });
  } catch (e) {
    toast(e.message);
    if (current === 'wifi-pw') $('#wifi-pw-err').textContent = e.message;
  }
}

// ---------- servern ----------
async function scanServers() {
  $('#server-status').textContent = 'Letar efter BraXhn TV i hemnätet… (tar upp till en halv minut)';
  $('#server-list').innerHTML = '';
  let list = [];
  try { list = (await call('/api/discover')).servers || []; } catch {}
  if (current !== 'server') return;
  $('#server-status').textContent = list.length ? 'Välj din server.' : 'Hittade ingen server i hemnätet. Skriv adressen i stället.';
  $('#server-list').innerHTML = list.map((s, i) => `<button class="item" role="listitem" data-srv="${i}"><span class="grow">${esc(s.url.replace(/^https?:\/\//, ''))}</span><span class="tag">version ${esc(s.version)}</span></button>`).join('');
  $$('[data-srv]').forEach(b => b.onclick = () => useServer(list[+b.dataset.srv].url));
  focusFirst();
}
async function useServer(addr) {
  toast('Kontrollerar servern…', 20000);
  try {
    const r = await call('/api/server', { server: addr });
    toast('Klart! Öppnar BraXhn TV…');
    location.href = r.server + '/';
  } catch (e) {
    toast(e.message, 8000);
    if (current === 'server-addr') $('#server-err').textContent = e.message;
  }
}

// ---------- inställningar ----------
async function renderSettings() {
  try { state = await call('/api/state'); } catch {}
  const s = state?.settings || {};
  $$('[data-set]').forEach(b => b.setAttribute('aria-pressed', String(!!s[b.dataset.set])));
  const net = state?.network?.connected ? `${state.network.type === 'kabel' ? 'Kabel' : 'Wifi'}${state.network.name ? ' – ' + state.network.name : ''}` : 'Inte ansluten';
  const PLAYER_MODE = { 'zero-copy': 'Hårdvara (bäst)', gpu: 'Hårdvara med kopiering', software: 'Programvara (långsamt)' };
  const rows = [['Server', state?.server ? state.server.replace(/^https?:\/\//, '') : 'Ingen vald'], ['Nätverk', net],
    ['Skärmens adress', state?.ip || '–'], ['Namn i nätverket', state?.hostname || '–'], ['Modell', state?.model || '–'],
    ['Spelarläge', PLAYER_MODE[state?.profile] || 'Inte provat än'], ['Temperatur', state?.temp != null ? state.temp.toString().replace('.', ',') + ' °C' : '–'], ['Skärmens version', state?.version || '–']];
  $('#about').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

// ---------- skärmtangentbordet ----------
const ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '⌫'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'å', '@'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ö', 'ä', '.'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', '_', '/', ':', ',', '!'],
  [['⇧', 'w2'], ['mellanslag', 'w4'], ['.se', 'w2'], ['.local', 'w2'], ['Klar', 'w2 ok']]
];
let shift = false;
function buildKeyboards() {
  for (const box of $$('.osk')) {
    box.innerHTML = ROWS.flat().map(k => {
      const [label, cls] = Array.isArray(k) ? k : [k, ''];
      return `<button type="button" class="${cls}" data-k="${esc(label)}">${esc(label)}</button>`;
    }).join('');
    const input = $('#' + box.dataset.for);
    box.onclick = (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k;
      if (k === '⌫') input.value = input.value.slice(0, -1);
      else if (k === '⇧') { shift = !shift; relabel(); return; }
      else if (k === 'mellanslag') input.value += ' ';
      else if (k === 'Klar') return submit(box.dataset.for);
      else { input.value += shift && k.length === 1 ? k.toUpperCase() : k; if (shift) { shift = false; relabel(); } }
    };
  }
}
function relabel() {
  for (const b of $$('.osk [data-k]')) if (b.dataset.k.length === 1 && /\p{L}/u.test(b.dataset.k)) b.textContent = shift ? b.dataset.k.toUpperCase() : b.dataset.k;
}
function submit(id) {
  if (id === 'wifi-pw') return connectWifi($('#wifi-pw').value);
  if (id === 'server-addr') { const v = $('#server-addr').value.trim(); if (!v) { $('#server-err').textContent = 'Skriv serverns adress'; return; } return useServer(v); }
}

// ---------- knappar ----------
document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-go]'); if (go) return show(go.dataset.go);
  const set = e.target.closest('[data-set]');
  if (set) {
    const on = set.getAttribute('aria-pressed') !== 'true';
    set.setAttribute('aria-pressed', String(on));
    try { await call('/api/settings', { [set.dataset.set]: on }); } catch (er) { toast(er.message); set.setAttribute('aria-pressed', String(!on)); }
    return;
  }
  const a = e.target.closest('[data-act]'); if (!a) return;
  switch (a.dataset.act) {
    case 'retry': return start();
    case 'welcome-next': return show(state?.network?.connected ? 'server' : 'wifi');
    case 'wifi-scan': return scanWifi();
    case 'wifi-skip': return show('server');
    case 'server-scan': return scanServers();
    case 'server-manual': return show('server-addr');
    case 'open': if (state?.server) location.href = state.server + '/'; else show('server'); return;
    case 'reboot': toast('Startar om…', 20000); return call('/api/reboot', {}).catch(er => toast(er.message));
    case 'update': {
      toast('Söker efter uppdatering…', 20000);
      try {
        const r = await call('/api/update', {});
        toast(r.updated ? `Uppdaterar till ${r.updated} – skärmen startar om` : r.latest ? 'Skärmen har den senaste versionen' : (r.error || 'Klart'));
      } catch (er) { toast(er.message); }
    }
  }
});
$('#wifi-show').onchange = (e) => { $('#wifi-pw').type = e.target.checked ? 'text' : 'password'; };

// ---------- fjärrkontrollen: pilar, OK och Tillbaka ----------
const isBack = (e) => ['BrowserBack', 'GoBack', 'Back', 'XF86Back', 'Escape'].includes(e.key) || (e.key === 'Backspace' && !isTyping(document.activeElement));
const isTyping = (el) => el && (el.tagName === 'INPUT' && /^(text|password)$/.test(el.type));
function visible(el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
function moveFocus(dir) {
  const cur = document.activeElement;
  const all = $$('main > section:not([hidden]) button, main > section:not([hidden]) input').filter(visible);
  if (!cur || !all.includes(cur)) { all[0]?.focus(); return; }
  const c = cur.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of all) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const dx = x - cx, dy = y - cy;
    const ok = dir === 'left' ? dx < -4 : dir === 'right' ? dx > 4 : dir === 'up' ? dy < -4 : dy > 4;
    if (!ok) continue;
    const main = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
    const side = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = main + side * 2.5;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
}
document.addEventListener('keydown', (e) => {
  if (isBack(e)) { e.preventDefault(); back(); return; }
  const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
  if (dir) {
    if (isTyping(document.activeElement) && (dir === 'left' || dir === 'right')) return; // markören i fältet
    e.preventDefault(); moveFocus(dir); return;
  }
  if (e.key === 'Enter' && isTyping(document.activeElement)) { e.preventDefault(); submit(document.activeElement.id); }
});

buildKeyboards();
start();
