// Bin/replay against a fixture page served on 127.0.0.1 port 0. Skips when Playwright's Chromium is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { decodePng } from './png.js';
import { readBundle } from './bundle.js';
import { zipOfDir } from './zip-of-dir.mjs';

const BIN = new URL('../bin/replay', import.meta.url).pathname;
const skip = existsSync(chromium.executablePath()) ? false : 'Playwright Chromium is not installed (npx playwright install chromium)';

const pageHtml = (label) => `<!doctype html><html><body style="margin:0">
<button id="open" style="position:absolute;left:50px;top:50px;width:160px;height:40px">${label}</button>
<a id="lnk" href="#" style="position:absolute;left:50px;top:400px">Marker link</a>
<div id="menu" style="display:none;position:absolute;left:300px;top:200px;width:200px;height:100px;background:rgb(10,200,30)"></div>
<script>
document.getElementById('open').addEventListener('click', () => { document.getElementById('menu').style.display = 'block'; });
document.getElementById('lnk').addEventListener('click', (e) => { e.preventDefault(); fetch('/hit?name=link'); });
fetch('/seen?cookie=' + encodeURIComponent(document.cookie) + '&ls=' + encodeURIComponent(localStorage.getItem('k') || '') + '&ss=' + encodeURIComponent(sessionStorage.getItem('s') || ''));
</script></body></html>`;

async function fixtureServer(label) {
  const seen = { hits: [], seen: [] };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/hit') seen.hits.push(u.searchParams.get('name'));
    if (u.pathname === '/seen') seen.seen.push(Object.fromEntries(u.searchParams));
    res.setHeader('content-type', u.pathname === '/' ? 'text/html' : 'text/plain');
    res.end(u.pathname === '/' ? pageHtml(label) : 'ok');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, seen, base: `http://127.0.0.1:${server.address().port}` };
}

const el = (id, parent, tag, extra = {}) => ({ id, parent, tag, role: null, ariaLabel: null, text: '', section: null, path: tag, idAttr: null, idGenerated: false, position: 'static', ...extra });
function writeBundle(base, { withType = false, withComment = false, audioNull = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-replay-'));
  const w = (n, v) => writeFileSync(join(dir, n), typeof v === 'string' ? v : v.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const hit = (id, r) => ({ id, r });
  const events = [
    { t: 0, page: 1, k: 'nav', url: `${base}/`, title: '', tab: 1 },
    { t: 0, page: 1, k: 'env', vw: 800, vh: 600, dpr: 1, scheme: 'light', reducedMotion: false },
    { t: 300, page: 1, k: 'down', button: 0, vx: 100, vy: 70, hit: { id: 'e1-3', tag: 'button', text: 'Open menu', role: null, ariaLabel: null } },
    { t: 380, page: 1, k: 'up', button: 0, vx: 100, vy: 70, hit: { id: 'e1-3', tag: 'button', text: 'Open menu', role: null, ariaLabel: null } },
    { t: 600, page: 1, k: 'marker', n: 1, vx: 80, vy: 410, button: 0, stack: [hit('e1-4', [50, 400, 90, 20])] },
    ...(withComment ? [{ t: 650, page: 1, k: 'comment', n: 1, vx: 80, vy: 410, stack: [hit('e1-4', [50, 400, 90, 20])], text: 'Do not click link', submittedT: 750 }] : []),
    ...(withType ? [{ t: 700, page: 1, k: 'type', el: 'e1-3', inputType: 'text', name: 'q', chars: 3 }] : []),
  ];
  w('session.json', JSON.stringify({
    version: 1, id: 'replay-fixture', startedAt: '2026-11-26T10:00:00.000Z', audioStartEpochMs: 1, durationMs: 1000,
    audio: audioNull ? null : { file: 'audio.webm', mimeType: 'audio/webm;codecs=opus', bitsPerSecond: 48000, channelCount: 1 },
    lang: 'pl', userAgent: 'x', startUrl: `${base}/`, markerModifier: 'Ctrl+Shift', extensionVersion: '0.1.0',
  }));
  w('elements.jsonl', [el('e1-1', null, 'body'), el('e1-2', 'e1-1', 'div'), el('e1-3', 'e1-1', 'button', { text: 'Open menu' }), el('e1-4', 'e1-1', 'a', { text: 'Marker link' })]);
  w('samples.jsonl', [{ t: 100, page: 1, vx: 100, vy: 70, px: 100, py: 70, stack: [hit('e1-3', [50, 50, 160, 40]), hit('e1-1', [0, 0, 800, 600])], near: [], why: 'move' }]);
  w('events.jsonl', events);
  w('storage.jsonl', [{
    t: 0, page: 1, origin: base, cookies: [{ name: 'theme', value: 'dark' }, { name: 'tok', value: '', masked: true }],
    local: [{ name: 'k', value: 'local-value' }], session: [{ name: 's', value: 'session-value' }],
  }]);
  assert.deepEqual(readBundle(dir).errors, []);
  return dir;
}
// Asynchronous on purpose: the fixture server runs in this process, a blocking spawn would starve it.
function run(dir, ...args) {
  return new Promise((resolve) => {
    const p = spawn(BIN, [dir, ...args], { env: { ...process.env, NITPICKER_NO_SANDBOX: '1' }, timeout: 60000 });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
const parse = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };

test('replay: click opens the menu (known colour), no warnings, marker never reaches the page, storage restored', { skip, timeout: 90000 }, async () => {
  const { server, seen, base } = await fixtureServer('Open menu');
  try {
    const dir = writeBundle(base);
    const out = parse(await run(dir, '00:01.0'));
    assert.deepEqual(out.warnings, []);
    assert.equal(out.finalUrl, `${base}/`);
    assert.equal(out.screenshot, join(dir, 'replay-00-01.0.png'));
    const png = decodePng(readFileSync(out.screenshot));
    const at = (250 * png.width + 400) * png.channels;
    assert.deepEqual(Array.from(png.data.subarray(at, at + 3)), [10, 200, 30]);
    assert.deepEqual(seen.hits, [], 'the marker click did not reach the page');
    const first = seen.seen[0];
    assert.match(first.cookie, /theme=dark/);
    assert.doesNotMatch(first.cookie, /tok=/);
    assert.equal(first.ls, 'local-value');
    assert.equal(first.ss, 'session-value');
  } finally { server.close(); }
});

test('replay: a changed page gives one drift warning with t, recorded and live text', { skip, timeout: 90000 }, async () => {
  const { server, base } = await fixtureServer('Open the menu now');
  try {
    const out = parse(await run(writeBundle(base), '00:01.0'));
    const drift = out.warnings.filter((w) => w.kind === 'drift');
    assert.equal(drift.length, 1);
    assert.equal(drift[0].t, 300);
    assert.equal(drift[0].recorded.text, 'Open menu');
    assert.equal(drift[0].live.text, 'Open the menu now');
  } finally { server.close(); }
});

test('replay: a type event is not replayed and prints a warning', { skip, timeout: 90000 }, async () => {
  const { server, base } = await fixtureServer('Open menu');
  try {
    const out = parse(await run(writeBundle(base, { withType: true }), '00:01.0'));
    assert.deepEqual(out.warnings.map((w) => [w.kind, w.t]), [['type', 700]]);
  } finally { server.close(); }
});

test('replay: --from and --to replay input before --from without waits', { skip, timeout: 90000 }, async () => {
  const { server, base } = await fixtureServer('Open menu');
  try {
    const dir = writeBundle(base);
    const started = Date.now();
    const out = parse(await run(dir, '--from', '00:00.5', '--to', '00:01.0'));
    assert.deepEqual(out.warnings, []);
    assert.ok(out.screenshot.endsWith('replay-00-01.0.png'));
    assert.ok(Date.now() - started < 30000);
  } finally { server.close(); }
});

test('no time argument exits 2 with usage', () => {
  const r = spawnSync(BIN, [], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^usage: bin\/replay/);
});

test('bin/replay <zip> unpacks it first (stderr names the directory; stdout stays JSON or empty)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nitpicker-root-'));
  const zip = join(root, 'b1.zip');
  writeFileSync(zip, await zipOfDir(new URL('../fixtures/bundle-ok', import.meta.url).pathname, 'b1'));
  const r = spawnSync(BIN, [zip, '00:01.0'], { encoding: 'utf8', env: { ...process.env, NITPICKER_ROOT: root, NITPICKER_NO_SANDBOX: '1' }, timeout: 60000 });
  assert.ok(r.stderr.startsWith(`unpacked to ${join(root, '.feedback', 'b1')}\n`), r.stderr);
  if (r.stdout) JSON.parse(r.stdout);
  rmSync(root, { recursive: true });
});

test('replay: comment events and audio: null produce zero warnings and never click the page', { skip, timeout: 90000 }, async () => {
  const { server, seen, base } = await fixtureServer('Open menu');
  try {
    const dir = writeBundle(base, { withComment: true, audioNull: true });
    const out = parse(await run(dir, '00:01.0'));
    assert.deepEqual(out.warnings, []);
    assert.deepEqual(seen.hits, []);
    rmSync(dir, { recursive: true });
  } finally { server.close(); }
});
