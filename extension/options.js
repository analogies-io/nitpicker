// Options page: choose recording mode (voice + comments or comments-only), grant the microphone once (needs a visible extension page), choose the marker/comment modifier, save the last recording again.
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

function syncModifierLabels(mod) {
  document.querySelectorAll('.mod-label').forEach((el) => { el.textContent = mod; });
}

// Re-reads the state (also on focus) and updates the banner of a refused start: still the same problem, or gone ("Allowed...").
async function render() {
  const localData = await chrome.storage.local.get([KEYS.MIC_GRANTED, KEYS.RECORD_VOICE]);
  const granted = Boolean(localData[KEYS.MIC_GRANTED]);
  const recordVoice = localData[KEYS.RECORD_VOICE] ?? true;

  document.querySelectorAll('input[name="recordVoice"]').forEach((r) => {
    r.checked = (r.value === 'true') === recordVoice;
  });
  $('mic').textContent = granted ? 'granted' : 'not granted';
  $('mic-note').hidden = recordVoice;
  $('mic-row').classList.toggle('mic-dim', !recordVoice);

  const shown = (await chrome.storage.session.get(KEYS.START_PROBLEM))[KEYS.START_PROBLEM];
  if (!shown) return;
  const now = setupProblem({ micGranted: granted, recordVoice });
  if (now) return banner(now.message);
  await chrome.storage.session.remove(KEYS.START_PROBLEM);
  banner(ALLOWED_MESSAGE, { ok: true });
}
window.addEventListener('focus', render);
chrome.storage.session.onChanged.addListener((changes) => { if (KEYS.START_PROBLEM in changes) render(); });
chrome.storage.local?.onChanged?.addListener((changes) => {
  if (KEYS.RECORD_VOICE in changes || KEYS.MIC_GRANTED in changes) render();
});

document.querySelectorAll('input[name="recordVoice"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    if (!radio.checked) return;
    const recordVoice = radio.value === 'true';
    await chrome.storage.local.set({ [KEYS.RECORD_VOICE]: recordVoice });
    say(recordVoice
      ? 'recording mode: voice + typed comments (microphone required)'
      : 'recording mode: typed comments only (no microphone)');
    render();
  });
});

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
  syncModifierLabels(current);
  const [command] = (await chrome.commands.getAll()).filter((c) => c.name === COMMAND_TOGGLE);
  $('shortcut').textContent = command?.shortcut || NO_SHORTCUT;
  $('modifier').onchange = () => {
    const mod = $('modifier').value;
    syncModifierLabels(mod);
    chrome.storage.local.set({ [KEYS.MARKER_MODIFIER]: mod });
  };
  render();
})();
