// Färdiga källor för live-TV: offentliga M3U-listor som administratören kan lägga till med ett klick
// (POST /api/iptv/presets/:id). Klienten skickar bara id:t – adresserna finns bara här, så ingen godtycklig adress
// kan komma in den vägen. Källan blir en vanlig M3U-källa (sources.js addSource) med uppdatering var 24:e timme,
// vuxenkanaler borttagna och strömmarna begränsade till internet (allowLan av – listan kommer från någon annan).
//
// Adresserna kontrollerades 2026-12-29:
//  - Free-TV: projektets lista för Sverige (playlists/playlist_sweden.m3u8, 14 kanaler, gruppen "Sweden"). Dess
//    #EXTM3U-rad pekar på ~100 guider från epgshare01 (en av dem är 200 MB), så listans egen guide används inte –
//    i stället epgshare01:s svenska guide (SE1, ~1,4 MB, kopplas på kanalnamn).
//  - iptv-org: landslistan för Sverige (countries/se.m3u). Listan har ingen egen guide och iptv-org:s guideprojekt
//    lägger inte ut färdiga XMLTV-filer, så samma svenska guide används (den täcker SVT, Kunskapskanalen m.fl.).
// IPTV_PRESET_BASE (bara tester) byter ut adresserna mot <bas>/<id>.m3u och <bas>/<id>.xml.

const SE_GUIDE = 'https://epgshare01.online/epgshare01/epg_ripper_SE1.xml.gz';

export const PRESETS = Object.freeze([
  Object.freeze({
    id: 'free-tv-se', name: 'Free-TV (Sverige)', site: 'https://github.com/Free-TV/IPTV',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_sweden.m3u8',
    epgUrl: SE_GUIDE, listGuide: false,
    about: 'Svenska kanaler som är gratis att titta på, till exempel SVT1, SVT2, SVT24, Kunskapskanalen och lokala kanaler. Vissa fungerar bara i Sverige.',
    warning: null,
  }),
  Object.freeze({
    id: 'iptv-org-se', name: 'iptv-org (Sverige)', site: 'https://github.com/iptv-org/iptv',
    url: 'https://iptv-org.github.io/iptv/countries/se.m3u',
    epgUrl: SE_GUIDE, listGuide: true,
    about: 'En större lista med öppna strömmar som visas i Sverige: SVT, nyhetskanaler och många gratiskanaler med serier och filmer.',
    warning: 'Listan samlar öppna strömmar som andra har hittat på nätet. Det är inte säkert att alla kanaler får visas fritt – rättigheterna kan skilja sig mellan kanalerna. Strömmar kan också sluta fungera utan förvarning.',
  }),
]);

const testBase = () => String(process.env.IPTV_PRESET_BASE || '').replace(/\/+$/, '');

/** Presetet med adresserna som ska användas, eller null om id:t inte finns i tabellen */
export function presetById(id) {
  const p = PRESETS.find(x => x.id === String(id || ''));
  if (!p) return null;
  const b = testBase();
  return b ? { ...p, url: `${b}/${p.id}.m3u`, epgUrl: p.epgUrl ? `${b}/${p.id}.xml` : null } : { ...p };
}
/** Listan för administrationen (GET /api/iptv/presets) */
export const publicPresets = () => PRESETS.map(p => presetById(p.id)).map(({ id, name, site, url, epgUrl, about, warning }) => ({ id, name, site, url, guide: epgUrl, about, warning }));
