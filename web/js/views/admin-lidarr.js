// Administration → Sonarr, Radarr och Trakt: Lidarr (önskningar av musik). Adress, API-nyckel (visas aldrig igen),
// kvalitetsprofil, metadataprofil och rotmapp hämtade från Lidarr, anslutningstest och webhook-adressen.
// Servern: server/routes/lidarr.js.
// @lazy – laddas med administrationen (views/admin.js), förladdas inte från index.html
import { $, api, esc, t, toast, toastErr } from '../core.js';

/** Avsnittet i panelen (L = GET /api/integrations/lidarr, base = serverns publika adress) */
export const lidarrHtml = (L, base) => `<h3 style="margin:18px 0 0;font-size:.9375rem">${t('Lidarr (musik)')}</h3>
  <p class="muted small">${t('Användarna kan önska album och artister. Lägg till en webhook i Lidarr (Settings → Connect → + → Webhook, händelserna <i>On Release Import</i>, <i>On Upgrade</i>, <i>On Rename</i> och <i>On Retag</i>) med adressen nedan, så skannas musikbiblioteket direkt efter nedladdning. Sökvägar som skiljer sig anges i fältet ovan, t.ex. <code>/music=/media/Musik</code>.')}</p>
  <div class="row"><input id="lidwh" readonly aria-label="${t('Webhook-adress för Lidarr')}" value="${esc(base + L.webhookPath)}" style="flex:1"><button type="button" class="ghost small" id="lidwhc">${t('Kopiera')}</button></div>
  <div class="row"><div style="flex:2;min-width:200px"><label for="lidu">${t('Adress')}</label><input id="lidu" value="${esc(L.url)}" placeholder="http://192.168.1.10:8686"></div>
  <div style="flex:1;min-width:160px"><label for="lidk">${t('API-nyckel')}</label><input id="lidk" type="password" autocomplete="off" placeholder="${L.keySet ? t('•••••• (sparad)') : 'Settings → General'}"></div></div>
  <div class="row"><div style="flex:1;min-width:140px"><label for="lidp">${t('Kvalitetsprofil')}</label><select id="lidp"><option value="0">${t('Rotmappens')}</option>${L.profile ? `<option value="${+L.profile}" selected>${t('Profil {prof}', { prof: +L.profile })}</option>` : ''}</select></div>
  <div style="flex:1;min-width:140px"><label for="lidm">${t('Metadataprofil')}</label><select id="lidm"><option value="0">${t('Rotmappens')}</option>${L.metaProfile ? `<option value="${+L.metaProfile}" selected>${t('Profil {prof}', { prof: +L.metaProfile })}</option>` : ''}</select></div>
  <div style="flex:1;min-width:140px"><label for="lidr">${t('Rotmapp')}</label><select id="lidr"><option value="">${t('Första')}</option>${L.root ? `<option value="${esc(L.root)}" selected>${esc(L.root)}</option>` : ''}</select></div>
  <button type="button" class="ghost small" id="lidload">${t('Testa och hämta från Lidarr')}</button></div>`;

/** Värdena att spara (anropas när panelens formulär sparas) */
export function lidarrBody() {
  const b = { url: $('#lidu').value, profile: $('#lidp').value, metaProfile: $('#lidm').value, root: $('#lidr').value };
  if ($('#lidk').value) b.key = $('#lidk').value;
  return b;
}
export const saveLidarr = () => api('/integrations/lidarr', { method: 'PUT', body: lidarrBody() });

export function bindLidarr(L) {
  $('#lidwhc').onclick = () => navigator.clipboard?.writeText($('#lidwh').value).then(() => toast(t('Kopierat')));
  $('#lidload').onclick = async () => {
    try {
      await api('/integrations/lidarr', { method: 'PUT', body: { url: $('#lidu').value, ...($('#lidk').value ? { key: $('#lidk').value } : {}) } });
      const o = await api('/integrations/lidarr/options');
      const opt = (list, cur) => `<option value="0">${t('Rotmappens')}</option>` + list.map(p => `<option value="${+p.id}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
      $('#lidp').innerHTML = opt(o.profiles, L.profile);
      $('#lidm').innerHTML = opt(o.metaProfiles, L.metaProfile);
      $('#lidr').innerHTML = o.roots.map(r => `<option value="${esc(r.path)}" ${r.path === L.root ? 'selected' : ''}>${r.free != null ? t('{path} ({v} GB ledigt)', { path: esc(r.path), v: Math.round(r.free / 1e9) }) : esc(r.path)}</option>`).join('');
      $('#lidk').value = '';
      toast(o.version ? t('Ansluten till Lidarr {v}', { v: o.version }) : t('Ansluten'));
    } catch (e) { toastErr(e); }
  };
}
