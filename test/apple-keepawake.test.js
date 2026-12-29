// Apple TV: skärmsläckaren och viloläget väntar medan musik, ljudbok eller podd spelar i helskärm eller låttexten
// visas (apps/apple/Shared/KeepAwake.swift). Statiska kontroller: appen går inte att köra här.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL('../apps/apple/Shared/' + p, import.meta.url), 'utf8');
const ka = read('KeepAwake.swift'), music = read('Music.swift'), listen = read('Listen.swift');
const view = (src, name) => { const i = src.indexOf(`struct ${name}: View {`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf('\nstruct ', i + 10)); };

test('bara Apple TV ändrar systemets vilotid, och bara medan någon vy vill', () => {
  assert.match(ka, /#if os\(tvOS\)\s*UIApplication\.shared\.isIdleTimerDisabled = !holders\.isEmpty\s*#endif/);
  assert.match(ka, /\.onDisappear \{ visible = false; KeepAwake\.set\(id, awake: false\) \}/, 'stängd vy släpper alltid');
  assert.match(ka, /\.onChange\(of: active\) \{ a in if visible \{ KeepAwake\.set\(id, awake: a\) \} \}/, 'paus släpper');
});
test('Nu spelas, låttexten och ljudbokens Nu spelas håller skärmen vaken medan det spelar', () => {
  assert.match(view(music, 'NowPlayingView'), /\.keepAwake\(while: mp\.playing\)/);
  assert.match(view(music, 'LyricsView'), /\.keepAwake\(while: mp\.playing\)/);
  assert.match(view(listen, 'SpokenNowPlayingView'), /\.keepAwake\(while: sp\.playing\)/);
});
