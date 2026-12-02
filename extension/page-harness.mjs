// Plain-page harness for the in-page tests (recorder-page.test.mjs): runs content.js and lib/recorder.js of this tree in a
// normal page with chrome.runtime stubbed; sendMessage goes to a Playwright binding that survives navigations.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

export const EXT = new URL('./', import.meta.url).pathname;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE_A = `<!doctype html><html><head><title>A</title></head><body style="margin:0;height:1500px">
<button id="b" style="position:absolute;left:20px;top:20px">B</button>
<form id="f" action="/next" method="get" style="position:absolute;left:20px;top:60px"><input id="q" name="q"><button id="go">Go</button></form>
<input id="chat" style="position:absolute;left:20px;top:100px">
<div id="modal" style="position:absolute;left:300px;top:20px"><input id="mi"></div>
<div id="ce" contenteditable="true" autocomplete="current-password" style="position:absolute;left:20px;top:140px;width:200px;height:30px">s3cret</div>
<a id="lnk" href="/b" style="position:absolute;left:20px;top:200px">to B</a>
<div id="target" style="position:absolute;left:400px;top:300px;width:100px;height:100px">target</div>
<script>
window.__clicks = 0;
document.getElementById('b').addEventListener('click', () => { window.__clicks++; });
document.getElementById('chat').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.value = ''; });
document.getElementById('mi').addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('modal').remove(); });
addEventListener('pageshow', (e) => window.__nitSend({ type: 'harness-pageshow', persisted: e.persisted, url: location.href }));
</script></body></html>`;
const PAGE_B = `<!doctype html><html><head><title>B</title></head><body style="margin:0"><p id="pb" style="position:absolute;left:400px;top:300px;width:100px;height:100px">page B</p>
<script>addEventListener('pageshow', (e) => window.__nitSend({ type: 'harness-pageshow', persisted: e.persisted, url: location.href }));</script></body></html>`;

// A Playwright binding call made while the page is unloading is lost, so after `pagehide` the stub sends with
// sendBeacon to the test server, which puts the message into the log of the harness in use.
let beaconSink = null;

export async function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__beacon') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { beaconSink?.push({ url: req.headers.referer ?? '', msg: JSON.parse(body), at: Date.now(), beacon: true }); res.statusCode = 204; res.end(); });
      return;
    }
    if (u.pathname.startsWith('/ext/')) {
      const p = join(EXT, u.pathname.slice(5));
      if (!existsSync(p)) { res.statusCode = 404; return res.end(); }
      res.setHeader('content-type', extname(p) === '.js' ? 'text/javascript' : 'text/plain');
      return res.end(readFileSync(p));
    }
    res.setHeader('content-type', 'text/html');
    res.end(u.pathname === '/b' ? PAGE_B : u.pathname === '/next' ? '<title>next</title>next' : PAGE_A);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

const STUB = `(() => {
  const listeners = [];
  window.chrome = window.chrome || {};
  window.chrome.runtime = {
    getURL: (p) => location.origin + '/ext/' + p,
    sendMessage: (msg) => (window.__gone ? Promise.resolve(navigator.sendBeacon('/__beacon', JSON.stringify(msg))) : window.__nitSend(msg)),
    onMessage: { addListener: (fn) => listeners.push(fn) },
  };
  addEventListener('pagehide', () => { window.__gone = true; }, true);
  addEventListener('pageshow', () => { window.__gone = false; }, true);
  window.__nitDispatch = (msg) => new Promise((r) => { for (const l of listeners) if (l(msg, {}, r)) return; r(undefined); });
})();`;

// session: { epoch, nextPage } mutable; log collects every message with the sending page's URL.
export async function openHarness({ bfcache = false } = {}) {
  const browser = await chromium.launch({
    headless: true, chromiumSandbox: false, channel: 'chromium',
    ignoreDefaultArgs: bfcache ? ['--disable-back-forward-cache'] : [],
  });
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const log = [];
  beaconSink = log;
  const session = { epoch: Date.now(), nextPage: 1, armed: true, modifier: 'Ctrl+Shift' };
  const handed = []; // page indexes given to documents by HELLO, in order
  await context.exposeBinding('__nitSend', (source, msg) => {
    log.push({ url: source.frame.url(), msg, at: Date.now() });
    if (msg.type === 'nitpicker-hello') {
      if (!session.armed) return { armed: false };
      handed.push(session.nextPage);
      return { armed: true, page: session.nextPage++, tabId: 1, audioStartEpochMs: session.epoch, modifier: session.modifier };
    }
    return true;
  });
  await context.addInitScript(STUB);
  await context.addInitScript({ content: readFileSync(join(EXT, 'content.js'), 'utf8') });
  const page = await context.newPage();
  return { browser, context, page, log, session, handed };
}

export const records = (log, file) => log.filter((l) => l.msg.type === 'nitpicker-record' && (!file || l.msg.file === file));
export async function armed(page) {
  for (let i = 0; i < 50; i++) {
    if (await page.evaluate(() => typeof window.__nitDispatch === 'function')) {
      await sleep(400); // recorder module import + HELLO
      return;
    }
    await sleep(100);
  }
  throw new Error('harness not armed');
}
