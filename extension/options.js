// Options page: grant the microphone once (needs a visible extension page), choose the marker modifier, save the last recording again.
import { KEYS, MSG, COMMAND_TOGGLE, MODIFIER_CANDIDATES, DEFAULT_MARKER_MODIFIER } from './lib/config.js';
import { setupProblem, ALLOWED_MESSAGE } from './lib/start-guard.js';

const $ = (id) => document.getElementById(id);
const say = (s) => { $('status').textContent = s; };

const NO_SHORTCUT = 'not set (set it at chrome://extensions/shortcuts)';

function banner(text, { ok = false } = {}) {
  $('banner').hidden = !text;
  $('banner').classList.toggle('ok', ok);
  $('banner-text').textContent = text ?? '';
}

// Re-reads the state (also on focus) and updates the banner of a refused start: still the same problem, or gone ("Allowed...").
async function render() {
  const granted = (await chrome.storage.local.get(KEYS.MIC_GRANTED))[KEYS.MIC_GRANTED];
  $('mic').textContent = granted ? 'granted' : 'not granted';
  const shown = (await chrome.storage.session.get(KEYS.START_PROBLEM))[KEYS.START_PROBLEM];
  if (!shown) return;
  const now = setupProblem({ micGranted: Boolean(granted) });
  if (now) return banner(now.message);
  await chrome.storage.session.remove(KEYS.START_PROBLEM);
  banner(ALLOWED_MESSAGE, { ok: true });
}
window.addEventListener('focus', render);
chrome.storage.session.onChanged.addListener((changes) => { if (KEYS.START_PROBLEM in changes) render(); });

$('allow-mic').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    stream.getTracks().forEach((t) => t.stop());
    await chrome.storage.local.set({ [KEYS.MIC_GRANTED]: true });
    say('microphone granted');
  } catch (e) { say(`microphone denied: ${e.name}: ${e.message}`); }
  render();
};

$('save-again').onclick = async () => {
  say('saving...');
  const reply = await chrome.runtime.sendMessage({ type: MSG.SAVE_AGAIN }).catch((e) => ({ ok: false, error: String(e) }));
  say(reply?.ok ? `saved ${reply.name}.zip to Downloads` : `not saved: ${reply?.error}`);
};

(async () => {
  const current = (await chrome.storage.local.get(KEYS.MARKER_MODIFIER))[KEYS.MARKER_MODIFIER] || DEFAULT_MARKER_MODIFIER;
  for (const m of MODIFIER_CANDIDATES) {
    const o = new Option(`${m} + click`, m, false, m === current);
    $('modifier').add(o);
  }
  const [command] = (await chrome.commands.getAll()).filter((c) => c.name === COMMAND_TOGGLE);
  $('shortcut').textContent = command?.shortcut || NO_SHORTCUT;
  $('modifier').onchange = () => chrome.storage.local.set({ [KEYS.MARKER_MODIFIER]: $('modifier').value });
  render();
})();
