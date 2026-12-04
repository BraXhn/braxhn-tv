// Administration – Readarr (böcker): två valfria instanser, en för e-böcker och en för ljudböcker, med adress,
// API-nyckel (visas aldrig igen), kvalitetsprofil, metadataprofil och rotmapp som hämtas från Readarr (anslutningstest),
// och webhook-adressen för direkt skanning. Servern: server/readarr.js, server/routes/readarr.js.
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, act, api, esc, status as S, toast, toastErr, t } from '../core.js';

const KINDS = () => [['ebook', t('Readarr för e-böcker')], ['audiobook', t('Readarr för ljudböcker')]];

export async function adminReadarr() {
  const el = $('#adm-readarr'); if (!el) return;
  const R = await api('/integrations/readarr');
  if (!el.isConnected) return;
  const hook = (S.publicUrl || location.origin) + R.webhookPath;
  el.innerHTML = `<h2>${t('Readarr (böcker)')}</h2>
    <p class="muted small">${t('Med Readarr kan familjen önska e-böcker och ljudböcker. Många kör en Readarr för e-böcker och en för ljudböcker – fyll i den eller de du har. Readarr underhålls inte längre av sina utvecklare och kan sluta fungera; en fork med samma API (/api/v1) fungerar också.')}</p>
    <p class="muted small">${t('<b>Direkt skanning:</b> lägg till en webhook i Readarr (Settings → Connect → + → Webhook, händelserna <i>On Release Import</i>, <i>On Upgrade</i>, <i>On Rename</i> och <i>On Delete</i>) med adressen nedan. Lägg till <code>&amp;format=ebook</code> eller <code>&amp;format=audiobook</code> sist om sökvägarna inte räcker för att skilja dem åt. Sökvägarna mappas som för Sonarr/Radarr, t.ex. <code>/books=/media/Böcker</code>.')}</p>
    <div class="row"><input id="rdhook" readonly aria-label="${t('Webhook-adress för Readarr')}" value="${esc(hook)}" style="flex:1"><button type="button" class="ghost small" id="rdcopy">${t('Kopiera')}</button></div>
    <form id="rdform">
    ${KINDS().map(([k, name]) => { const x = R[k]; return `<h3 style="margin:18px 0 0;font-size:.9375rem">${name}</h3>
      <div class="row"><div style="flex:2;min-width:200px"><label for="rd${k}u">${t('Adress')}</label><input id="rd${k}u" value="${esc(x.url)}" placeholder="http://192.168.1.10:${k === 'ebook' ? 8787 : 8788}" inputmode="url" autocomplete="off"></div>
      <div style="flex:1;min-width:160px"><label for="rd${k}k">${t('API-nyckel')}</label><input id="rd${k}k" type="password" autocomplete="off" placeholder="${x.keySet ? t('•••••• (sparad)') : 'Settings → General'}"></div></div>
      <div class="row" style="align-items:flex-end"><div style="flex:1;min-width:140px"><label for="rd${k}p">${t('Kvalitetsprofil')}</label><select id="rd${k}p"><option value="0">${t('Första')}</option>${x.profile ? `<option value="${x.profile}" selected>${t('Profil {prof}', { prof: x.profile })}</option>` : ''}</select></div>
      <div style="flex:1;min-width:140px"><label for="rd${k}m">${t('Metadataprofil')}</label><select id="rd${k}m"><option value="0">${t('Första')}</option>${x.meta ? `<option value="${x.meta}" selected>${t('Profil {prof}', { prof: x.meta })}</option>` : ''}</select></div>
      <div style="flex:1;min-width:140px"><label for="rd${k}r">${t('Rotmapp')}</label><select id="rd${k}r"><option value="">${t('Första')}</option>${x.root ? `<option value="${esc(x.root)}" selected>${esc(x.root)}</option>` : ''}</select></div>
      <button type="button" class="ghost small" data-rdload="${k}">${t('Testa och hämta från Readarr')}</button></div>
      <p class="muted small" id="rd${k}st" aria-live="polite">${x.url && x.keySet ? '' : t('Inte inställd')}</p>`; }).join('')}
    <div class="row" style="margin-top:12px"><button class="primary">${t('Spara')}</button></div></form>`;
  $('#rdcopy').onclick = () => navigator.clipboard?.writeText($('#rdhook').value).then(() => toast(t('Kopierat')), () => toast(t('Markera och kopiera adressen själv')));
  const body = (k) => ({ url: $(`#rd${k}u`).value, ...($(`#rd${k}k`).value ? { key: $(`#rd${k}k`).value } : {}), profile: $(`#rd${k}p`).value, meta: $(`#rd${k}m`).value, root: $(`#rd${k}r`).value });
  $$('[data-rdload]').forEach(b => b.onclick = async () => {
    const k = b.dataset.rdload, x = R[k];
    b.disabled = true; $(`#rd${k}st`).textContent = t('Ansluter…');
    try {
      // Adressen och nyckeln sparas först, så att testet gäller det som står i fälten
      await api('/integrations/readarr', { method: 'PUT', body: { [k]: { url: $(`#rd${k}u`).value, ...($(`#rd${k}k`).value ? { key: $(`#rd${k}k`).value } : {}) } } });
      $(`#rd${k}k`).value = ''; $(`#rd${k}k`).placeholder = t('•••••• (sparad)');
      const o = await api('/integrations/readarr/options?format=' + k);
      const cur = (id) => $(`#rd${k}${id}`).value;
      const p = +cur('p') || x.profile, m = +cur('m') || x.meta, r = cur('r') || x.root;
      $(`#rd${k}p`).innerHTML = o.profiles.map(q => `<option value="${q.id}" ${q.id === p ? 'selected' : ''}>${esc(q.name)}</option>`).join('');
      $(`#rd${k}m`).innerHTML = o.metaProfiles.map(q => `<option value="${q.id}" ${q.id === m ? 'selected' : ''}>${esc(q.name)}</option>`).join('');
      $(`#rd${k}r`).innerHTML = o.roots.map(q => `<option value="${esc(q.path)}" ${q.path === r ? 'selected' : ''}>${q.free != null ? t('{path} ({v} GB ledigt)', { path: esc(q.path), v: Math.round(q.free / 1e9) }) : esc(q.path)}</option>`).join('');
      $(`#rd${k}st`).textContent = t('Ansluten till {app} {v} – välj profiler och rotmapp och tryck Spara', { app: o.app, v: o.version || '' });
    } catch (e) { $(`#rd${k}st`).textContent = e.message; toastErr(e); }
    finally { b.disabled = false; }
  });
  $('#rdform').onsubmit = act(async (e) => {
    e.preventDefault();
    await api('/integrations/readarr', { method: 'PUT', body: { ebook: body('ebook'), audiobook: body('audiobook') } });
    for (const k of ['ebook', 'audiobook']) { if ($(`#rd${k}k`).value) { $(`#rd${k}k`).value = ''; $(`#rd${k}k`).placeholder = t('•••••• (sparad)'); } }
    toast(t('Sparat – ladda om sidan för att se knappen Önska en bok'));
  });
}
