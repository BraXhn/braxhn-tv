// Live-TV i administrationen: "Lägg till färdig källa" (offentliga listor ur server/iptv/presets.js – bara id:t skickas)
// och en kort guide för antenn-TV med HDHomeRun (SVT:s kanaler gratis via marknätet). Används av views/iptvadmin.js
// (Källor) och views/admin.js (Live-TV och inspelning).
import { $$, api, esc, toast, toastErr, t } from '../core.js';
import { boot, route } from '../router.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';

/** Dialogen med de färdiga källorna. Efter tillägg ritas sidan om. */
export async function presetDialog() {
  const { presets } = await api('/iptv/presets');
  const card = (p) => `<div class="isrc-row"><div><b>${esc(p.name)}</b>${p.added ? ` <span class="ok-badge">${t('Tillagd')}</span>` : ''}
      <p class="small" style="margin:4px 0">${esc(p.about)}</p>
      ${p.warning ? `<div class="dvrwarn small" role="note"><b>${t('Tänk på:')}</b> ${esc(p.warning)}</div>` : ''}
      <div class="muted small">${p.guide ? t('TV-guide ingår.') : t('Ingen TV-guide ingår – lägg till en under TV-guider om du vill.')} ${t('Listan uppdateras en gång om dygnet och vuxenkanaler visas inte.')}</div></div>
    <div class="row"><button class="primary small" data-padd="${esc(p.id)}"${p.added ? ' disabled' : ''}>${p.added ? t('Redan tillagd') : t('Lägg till')}</button></div></div>`;
  const h = openDialog({ title: t('Lägg till färdig källa'), size: 'wide',
    body: `<p class="muted small">${t('Färdiga listor med gratiskanaler. Kanalerna hämtas från internet och skickas vidare till dina skärmar via servern.')}</p>
      <div class="isrc">${presets.map(card).join('')}</div>` });
  for (const b of $$('[data-padd]', h.el)) b.onclick = async () => {
    const p = presets.find(x => x.id === b.dataset.padd);
    if (p.warning && !(await confirmDialog(p.warning, { title: t('Lägga till {name}?', { name: p.name }), okLabel: t('Lägg till ändå') }))) return;
    b.disabled = true;
    try {
      toast(t('Hämtar listan…'));
      const r = await api('/iptv/presets/' + encodeURIComponent(p.id), { method: 'POST', body: { accept: !!p.warning }, bg: true });
      void r;
      toast(t('{name} är tillagd', { name: p.name }));
      h.close();
      await boot(); // sidomenyn får Live-TV direkt (byggs annars bara när sidan laddas)
      route();
    } catch (e) { b.disabled = false; toastErr(e); }
  };
}

/** Kort guide: antenn-TV med HDHomeRun, med sökning på hemnätet och tillägg av den som hittas */
export function antennaGuide() {
  const h = openDialog({ title: t('Antenn-TV med HDHomeRun'), size: 'wide', body: `
    <p>${t('SVT1 HD, SVT2 HD, SVT Barn/SVT24 och Kunskapskanalen sänds <b>gratis och okrypterat</b> i marknätet (DVB-T2). Med en antenn och en HDHomeRun kan servern visa dem på alla skärmar hemma – med TV-guide och inspelning.')}</p>
    <h3>${t('Det här behövs')}</h3>
    <ul>
      <li>${t('En <b>HDHomeRun som klarar DVB-T2</b>. Den som säljs för Europa i dag är <b>HDHomeRun FLEX QUATRO (HDFX-4DT)</b>. Äldre modeller fungerar om det står DVB-T2 på förpackningen. Modeller för USA, till exempel FLEX 4K och FLEX DUO, tar inte emot svensk TV.')}</li>
      <li>${t('En TV-antenn (inomhus eller på taket) som tar emot marknätet där du bor.')}</li>
      <li>${t('En nätverkskabel från HDHomeRun till routern.')}</li>
    </ul>
    <h3>${t('Så gör du')}</h3>
    <ol>
      <li>${t('Koppla antennen och nätverkskabeln till HDHomeRun och sätt i strömmen.')}</li>
      <li>${t('Öppna HDHomeRun-appen (eller enhetens sida i webbläsaren) och kör <b>kanalsökningen</b> för antenn. Välj Sverige om du får frågan. Det tar några minuter.')}</li>
      <li>${t('Kom tillbaka hit och tryck på <b>Sök efter HDHomeRun</b> nedan. Hittas den inte kan du skriva in dess IP-adress (den står i HDHomeRun-appen eller i routern).')}</li>
      <li>${t('Kanalerna dyker upp under Live-TV. Kanaler som är krypterade (betal-TV) tas inte med.')}</li>
    </ol>
    <div class="row" style="align-items:flex-end;margin-top:12px"><button type="button" class="primary" id="agdisc">${t('Sök efter HDHomeRun')}</button>
      <div style="flex:1;min-width:180px"><label for="agip">${t('IP-adress (om sökningen inte hittar den)')}</label><input id="agip" inputmode="decimal" placeholder="192.168.1.50"></div>
      <button type="button" class="ghost" id="agadd">${t('Lägg till')}</button></div>
    <div id="agres" class="small" aria-live="polite" style="margin-top:8px"></div>` });
  const res = h.$('#agres');
  const add = async (url) => {
    try {
      toast(t('Hämtar kanalerna…'));
      await api('/live/tuners', { method: 'POST', body: { kind: 'hdhr', url }, bg: true });
      toast(t('HDHomeRun är tillagd'));
      h.close();
      await boot();
      route();
    } catch (e) { toastErr(e); }
  };
  h.$('#agdisc').onclick = async () => {
    res.textContent = t('Söker…');
    try {
      const r = await api('/live/discover', { method: 'POST' });
      if (!r.found.length) { res.textContent = t('Ingen HDHomeRun hittades. Skriv in IP-adressen i stället – sökningen hittar den bara när servern och HDHomeRun är på samma nätverk.'); return; }
      res.innerHTML = r.found.map(u => `<div class="row" style="align-items:center"><span>${t('Hittade {u}', { u: esc(u) })}</span><button type="button" class="primary small" data-agu="${esc(u)}">${t('Lägg till')}</button></div>`).join('');
      for (const b of $$('[data-agu]', res)) b.onclick = () => add(b.dataset.agu);
    } catch (e) { res.textContent = ''; toastErr(e); }
  };
  h.$('#agadd').onclick = () => { const v = h.$('#agip').value.trim(); if (!v) { toast(t('Skriv in IP-adressen först')); return; } add(v); };
}
