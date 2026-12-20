// Raspberry Pi-skärmen (apps/pi): webben känner igen skärmen och lämnar över till mpv via agenten
// (web/js/player/nativeplan.js), skärmens egna förmågor styr serverns beslut (stream.js vmax) och
// agentens filer för självuppdatering (server/routes/pi.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-pi-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
const st = await import('../server/stream.js');
const { NATIVE_CAPS, piPort, nativeHost, hostCaps, nativeQuery } = await import('../web/js/player/nativeplan.js');
const { agentFiles, AGENT_DIR } = await import('../server/routes/pi.js');

const PI_UA = 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 BraXhnTV-Pi/1.0.0 (8771)';
// Det agenten svarar i native-ready (braxhn_pi.py pi_caps)
const PI_CAPS = { c: 'mp4,mkv,webm', v: 'hevc,h264,av1,vp9,vp8,mpeg2video,mpeg4,vc1,wmv3,msmpeg4v3', a: NATIVE_CAPS.a, hdr: '0', dv: '0',
  vmax: 'h264:1080,av1:1080,vp9:1080,vp8:1080,mpeg2video:1080,mpeg4:1080,vc1:1080,wmv3:1080,msmpeg4v3:1080' };

test('Pi-skärmen känns igen på user agent, med agentens port', () => {
  assert.equal(piPort(PI_UA), 8771);
  assert.equal(piPort(PI_UA.replace('(8771)', '(9000)')), 9000);
  assert.equal(piPort(PI_UA.replace(' (8771)', '')), 8771, 'utan port: standardporten');
  assert.equal(piPort(PI_UA.replace('(8771)', '(1000)')), 0, 'låga portar godtas inte');
  assert.equal(piPort('Mozilla/5.0 Chrome/156'), 0);
  assert.equal(nativeHost(PI_UA, {}), 'pi');
  assert.equal(nativeHost('Mozilla/5.0 Chrome/156', {}), null);
  assert.equal(nativeHost('x BraXhnTV-Windows/1.4.0', { chrome: { webview: { postMessage() {} } } }), 'windows');
});

test('skärmens förmågor ovanpå standardvärdena – konstiga värden hoppas över', () => {
  const c = hostCaps(PI_CAPS);
  assert.equal(c.hdr, '0');
  assert.equal(c.vmax, PI_CAPS.vmax);
  assert.equal(c.cast, '1', 'token i länken behålls');
  assert.equal(c.atrack, '1');
  const bad = hostCaps({ hdr: 'ja', v: 'hevc;rm -rf', cast: '0', okänd: 'x' });
  assert.equal(bad.hdr, NATIVE_CAPS.hdr);
  assert.equal(bad.v, NATIVE_CAPS.v);
  assert.equal(bad.cast, '1', 'cast går inte att ändra');
  assert.equal(bad.okänd, undefined);
  assert.deepEqual(hostCaps(null), { ...NATIVE_CAPS });
  assert.equal(new URLSearchParams(nativeQuery({}, PI_CAPS)).get('vmax'), PI_CAPS.vmax);
});

test('vmax tolkas: format och höjd, skräp hoppas över', () => {
  const m = st.parseVmax('h264:1080, VP9:1080,hevc:abc,x:1,av1:99999');
  assert.deepEqual([...m], [['h264', 1080], ['vp9', 1080]]);
  assert.equal(st.parseVmax('').size, 0);
  assert.equal(st.parseVmax(null).size, 0);
  const lim = st.parseVmax('h264:1080');
  assert.equal(st.overVmax({ codec: 'h264', width: 1920, height: 1080 }, lim), false);
  assert.equal(st.overVmax({ codec: 'h264', width: 1920, height: 1088 }, lim), false, '1088 rader (kodad 1080p) räknas som 1080p');
  assert.equal(st.overVmax({ codec: 'h264', width: 3840, height: 1608 }, lim), true, 'bred 4K-film räknas på bredden');
  assert.equal(st.overVmax({ codec: 'h264', width: 3840, height: 2160 }, lim), true);
  assert.equal(st.overVmax({ codec: 'hevc', width: 3840, height: 2160 }, lim), false, 'ingen gräns för HEVC');
  assert.equal(st.overVmax({ codec: 'h264', width: 3840, height: 2160 }, new Map()), false);
});

const film = (codec, width, height, hdr = null) => ({
  id: 9101, path: '/media/film/Film (2024).mkv', size: 20e9, duration: 7200, hdr, mtime: 1,
  streams: JSON.stringify([
    { type: 'video', index: 0, codec, width, height, pix: hdr ? 'yuv420p10le' : 'yuv420p' },
    { type: 'audio', index: 1, codec: 'dts', channels: 6, lang: 'swe', default: true }
  ])
});
const piOpts = (extra = {}) => ({ ...st.parseCaps(new URLSearchParams(nativeQuery(extra, PI_CAPS))), assumeKf: true });

test('serverns beslut på Pi-skärmen: 4K HEVC direkt, 4K H.264 kodas om till 1080p', () => {
  const hevc = st.decide(film('hevc', 3840, 2160), piOpts());
  assert.equal(hevc.mode, 'direct', hevc.reasons.join(', '));
  const h264 = st.decide(film('h264', 1920, 1080), piOpts());
  assert.equal(h264.mode, 'direct', h264.reasons.join(', '));
  const big = st.decide(film('h264', 3840, 2160), piOpts());
  assert.notEqual(big.mode, 'direct');
  assert.ok(big.reasons.some(r => /1080p/.test(r)), big.reasons.join(', '));
  const hdr = st.decide(film('hevc', 3840, 2160, 'hdr10'), piOpts());
  assert.notEqual(hdr.mode, 'direct', 'HDR visas inte – servern tonmappar');
});

test('serverns beslut utan vmax: som förut (Windows-appen spelar 4K H.264 direkt)', () => {
  const d = st.decide(film('h264', 3840, 2160), { ...st.parseCaps(new URLSearchParams(nativeQuery({}))), assumeKf: true });
  assert.equal(d.mode, 'direct', d.reasons.join(', '));
});

test('agentens filer: kontrollsummor, version och aldrig startaren', () => {
  const a = agentFiles();
  assert.ok(a, AGENT_DIR);
  assert.match(a.version, /^\d+\.\d+\.\d+$/);
  const names = a.list.map(f => f.name);
  for (const n of ['braxhn_pi.py', 'braxhn.lua', 'input.conf', 'setup.html', 'setup.js', 'setup.css']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('launcher.py'), 'startaren byts bara med en ny avbild');
  for (const f of a.list) {
    const b = fs.readFileSync(path.join(AGENT_DIR, f.name));
    assert.equal(f.size, b.length);
    assert.equal(f.sha256, crypto.createHash('sha256').update(b).digest('hex'));
  }
  assert.equal(agentFiles(path.join(process.env.CONFIG_DIR, 'finns-inte')), null);
});
