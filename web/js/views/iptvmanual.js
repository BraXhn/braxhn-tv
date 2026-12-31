// Mina kanaler i administrationen: lägga till, ändra och ta bort en enskild kanal med namn och strömadress
// (server/iptv/manual.js, /api/iptv/manual). Används av views/admin.js (Live-TV och inspelning) och views/iptvadmin.js
// (Källor). Går strömmen inte att läsa vid kontrollen (422, code 'stream_check') får administratören välja att spara ändå.
import { $$, api, esc, toast, toastErr, t } from '../core.js';
import { boot, route } from '../router.js';
import { openDialog, confirmDialog, fieldHtml } from '../ui/dialog.js';

/** Dialogen för en ny kanal (ch saknas) eller för att ändra en kanal ur listManual(). Ritar om sidan efteråt. */
export function manualDialog(ch = null) {
  const isNew = !ch;
  let n = 0;
  const f = (o) => fieldHtml(o, 'mc' + (++n));
  const body = `<p class="muted small">${t('En kanal med en egen strömadress, till exempel en .m3u8-adress från en kanals webbplats. Kanalen hamnar under Mina kanaler och fungerar som andra kanaler: Live-TV, TV-guiden, inspelning och favoriter.')}</p>`
    + f({ name: 'name', label: t('Namn'), value: ch?.name || '', required: true, placeholder: t('Till exempel Discgolf Network'), maxlength: 120 })
    + f({ name: 'url', label: t('Strömadress'), type: 'url', inputmode: 'url', required: isNew, value: ch && !ch.masked ? ch.url : '', placeholder: ch?.masked ? ch.url : 'https://…/live/index.m3u8',
      hint: ch?.masked ? t('Adressen innehåller en inloggning och visas inte. Tomt = behåll.') : t('Adressen till själva strömmen (http eller https), inte till en webbsida.') })
    + f({ name: 'logo', label: t('Logga (valfri)'), type: 'url', inputmode: 'url', value: ch?.logo || '', placeholder: 'https://…/logga.png' })
    + `<div class="row">${f({ name: 'group', label: t('Grupp (valfri)'), value: ch?.group || '', placeholder: t('Till exempel Sport'), maxlength: 120 })}
      ${f({ name: 'number', label: t('Nummer (valfritt)'), value: ch?.number || '', inputmode: 'numeric', maxlength: 12 })}</div>`
    + f({ name: 'epgId', label: t('EPG-id (valfritt)'), value: ch?.epgId || '', placeholder: 'kanal.se', maxlength: 200,
      hint: t('Kanalens id i en TV-guide (tvg-id), om du har lagt till en guide som har kanalen. Då visas programmen i TV-guiden. Tomt = ingen guide, eller koppling på namnet.') });
  openDialog({ title: isNew ? t('Lägg till en kanal') : t('Ändra {name}', { name: ch.name }), form: true, size: 'wide', body,
    actions: [{ label: t('Avbryt') }, { label: isNew ? t('Lägg till') : t('Spara'), kind: 'primary', submit: true, onClick: async (h) => {
      const v = Object.fromEntries([...h.el.querySelectorAll('[name]')].map(i => [i.name, i.value.trim()]));
      const body = { name: v.name, logo: v.logo, group: v.group, number: v.number, epgId: v.epgId };
      if (v.url || isNew) body.url = v.url;
      const send = (force) => api(isNew ? '/iptv/manual' : '/iptv/manual/' + ch.id, { method: isNew ? 'POST' : 'PUT', body: { ...body, force }, bg: true });
      toast(t('Provar strömmen…'));
      try { await send(false); }
      catch (e) {
        if (e.code !== 'stream_check') throw e;
        if (!(await confirmDialog(t('{error} Du kan spara kanalen ändå, till exempel om den bara sänder ibland.', { error: e.message }), { title: t('Strömmen gick inte att spela'), okLabel: t('Spara ändå') }))) return false;
        await send(true);
      }
      toast(isNew ? t('{name} är tillagd', { name: v.name }) : t('Sparat'));
      h.close();
      await boot(); // sidomenyn får Live-TV direkt (byggs annars bara när sidan laddas)
      route();
      return true;
    } }] });
}

/** Listan över kanalerna i Mina kanaler (M = listManual() från servern) med Ändra och Ta bort */
export const manualListHtml = (M) => M?.channels?.length ? `<table class="small" style="margin-top:6px;width:100%">${M.channels.map(c => `<tr>
    <td>${esc(c.number || '')}</td><td><b>${esc(c.name)}</b>${c.hidden ? ` <span class="muted">${t('(dold)')}</span>` : ''}<div class="muted">${esc(c.url)}${c.group ? ' · ' + esc(c.group) : ''}${c.epgId ? ' · ' + t('guide: {id}', { id: esc(c.epgId) }) : ''}${c.epgId || c.programs ? ` · ${t('{n} program', { n: c.programs })}` : ''}</div></td>
    <td class="r"><button type="button" class="ghost small" data-mced="${c.id}" aria-label="${t('Ändra {name}', { name: esc(c.name) })}">${t('Ändra…')}</button><button type="button" class="danger small" data-mcdel="${c.id}" aria-label="${t('Ta bort {name}', { name: esc(c.name) })}">${t('Ta bort')}</button></td></tr>`).join('')}</table>` : '';

/** Knapparna i listan (root: elementet som listan ritats i) */
export function bindManual(root, M) {
  for (const b of $$('[data-mced]', root)) b.onclick = () => manualDialog(M.channels.find(c => c.id === +b.dataset.mced));
  for (const b of $$('[data-mcdel]', root)) b.onclick = async () => {
    const c = M.channels.find(x => x.id === +b.dataset.mcdel); if (!c) return;
    const last = M.channels.length === 1;
    if (!(await confirmDialog(last ? t('Det är den sista kanalen i Mina kanaler, så källan tas också bort.') : t('Kanalen försvinner från Live-TV och TV-guiden. Inspelningar som redan är klara finns kvar.'),
      { title: t('Ta bort {name}?', { name: c.name }), okLabel: t('Ta bort'), danger: true }))) return;
    try { await api('/iptv/manual/' + c.id, { method: 'DELETE' }); toast(t('{name} är borttagen', { name: c.name })); await boot(); route(); }
    catch (e) { toastErr(e); }
  };
}
