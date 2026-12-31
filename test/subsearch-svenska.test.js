// Svenska undertexter trängdes bort: källan svarar med en sida sorterad på nedladdningar, där engelska fyller allt.
// Språk med få träffar frågas för sig, varje språk får plats och de valda språken visas i ordning. Låtsad källa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-subsv-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.OPENSUBTITLES_API_KEY = 'osnyckel';
process.env.SUBDL_API_KEY = '';

const calls = [];
let extraFails = false;
const sub = (lang, id, n) => ({ attributes: { language: lang, release: `${lang}.${id}`, download_count: n, files: [{ file_id: id }] } });
const ALL = [...Array.from({ length: 80 }, (_, i) => sub('en', 1000 + i, 9000 - i)), sub('sv', 1, 12), sub('sv', 2, 4)];
const fake = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), langs = u.searchParams.get('languages').split(',');
  calls.push(langs.join(','));
  const bad = extraFails && calls.length > 1;
  r.writeHead(bad ? 500 : 200, { 'content-type': 'application/json' });
  r.end(JSON.stringify(bad ? { message: 'trasigt' } : { data: ALL.filter(s => langs.includes(s.attributes.language)).slice(0, 50) })); // en sida
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
fake.unref();
process.env.OPENSUBTITLES_API_URL = `http://127.0.0.1:${fake.address().port}`;

const D = await import('../server/db.js');
const chain = await import('../server/subsources.js');
D.setSetting('podnapisi_on', '0');
const it = { id: 1, kind: 'movie', title: 'Filmen', year: 2020, tmdb_id: 7, path: '/finns/inte.mkv' };

test('svenska kommer med fast engelska fyller sidan, och ryms bland de 25 som apparna visar', async () => {
  calls.length = 0;
  const r = await chain.searchAll(it, ['sv', 'en']);
  assert.deepEqual(calls, ['sv,en', 'sv'], 'bara språket som saknas frågas igen');
  assert.deepEqual(r.slice(0, 3).map(h => h.lang), ['sv', 'sv', 'en'], 'språken i ordning');
  assert.equal(r.length, 25);
  const app = [...r].sort((a, b) => b.downloads - a.downloads).slice(0, 25); // äldre appar sorterar på nedladdningar
  assert.equal(app.filter(h => h.lang === 'sv').length, 2, 'syns även i äldre appar');
});

test('ett enda språk ger ett anrop; går extrafrågan fel behålls träffarna', async () => {
  calls.length = 0;
  assert.equal((await chain.searchAll(it, ['sv'])).length, 2);
  assert.equal(calls.length, 1);
  calls.length = 0; extraFails = true;
  try { assert.equal((await chain.searchAll(it, ['sv', 'en'])).length, 25); } finally { extraFails = false; }
});

test('den automatiska hämtningen hittar svenska när två språk söks', async () => {
  const { found } = await chain.find(it, ['sv', 'en']);
  assert.equal(found.get('sv')?.hit.fileId, 1);
  assert.equal(found.get('en')?.hit.fileId, 1000);
});

test('balance: plats som ett språk inte behöver går till de andra, varianter hålls isär', () => {
  const h = (lang, n) => Array.from({ length: n }, (_, i) => ({ lang, fileId: lang + i }));
  const n = (r, l) => r.filter(x => x.lang === l).length;
  const r = chain.balance([...h('en', 40), ...h('sv', 3), ...h('pt-br', 5)], ['sv', 'pt-br', 'en']);
  assert.deepEqual([n(r, 'sv'), n(r, 'pt-br'), n(r, 'en')], [3, 5, 17]);
  assert.equal(chain.balance(h('sv', 40), ['sv']).length, 40, 'ett språk: oförändrat');
});
