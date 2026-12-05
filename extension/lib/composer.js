// Floating Shadow DOM comment composer ported from the approved prototype.
// Loaded by recorder.js; isolated from host CSS via open Shadow DOM + `:host { all: initial; }`.

const COMPOSER_CSS = `
  :host {
    all: initial;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color-scheme: light dark;
    --np-bg: #ffffff;
    --np-bg-subtle: #f6f7f9;
    --np-border: rgba(15, 23, 42, 0.14);
    --np-text: #111827;
    --np-text-muted: #6b7280;
    --np-accent: #dc2626;
    --np-input-bg: #ffffff;
    --np-input-border: rgba(15, 23, 42, 0.22);
    --np-input-focus: #2563eb;
    --np-primary-bg: #2563eb;
    --np-primary-hover: #1d4ed8;
    --np-primary-text: #ffffff;
    --np-btn-bg: #ffffff;
    --np-btn-border: rgba(15, 23, 42, 0.18);
    --np-btn-hover: #f3f4f6;
    --np-kbd-bg: #f1f5f9;
    --np-kbd-border: rgba(15, 23, 42, 0.16);
    --np-warn-bg: #fef3c7;
    --np-warn-border: #eab308;
    --np-warn-text: #713f12;
    --np-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.08);
  }

  @media (prefers-color-scheme: dark) {
    :host(:not([data-theme="light"])) {
      --np-bg: #1c1e24;
      --np-bg-subtle: #242730;
      --np-border: rgba(255, 255, 255, 0.14);
      --np-text: #f3f4f6;
      --np-text-muted: #9ca3af;
      --np-accent: #ef4444;
      --np-input-bg: #13151a;
      --np-input-border: rgba(255, 255, 255, 0.18);
      --np-input-focus: #60a5fa;
      --np-primary-bg: #2563eb;
      --np-primary-hover: #3b82f6;
      --np-primary-text: #ffffff;
      --np-btn-bg: #272a33;
      --np-btn-border: rgba(255, 255, 255, 0.16);
      --np-btn-hover: #323642;
      --np-kbd-bg: #2a2e39;
      --np-kbd-border: rgba(255, 255, 255, 0.16);
      --np-warn-bg: #422006;
      --np-warn-border: #ca8a04;
      --np-warn-text: #fef08a;
      --np-shadow: 0 16px 40px rgba(0, 0, 0, 0.65), 0 4px 12px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.14);
    }
  }

  :host([data-theme="dark"]) {
    --np-bg: #1c1e24;
    --np-bg-subtle: #242730;
    --np-border: rgba(255, 255, 255, 0.14);
    --np-text: #f3f4f6;
    --np-text-muted: #9ca3af;
    --np-accent: #ef4444;
    --np-input-bg: #13151a;
    --np-input-border: rgba(255, 255, 255, 0.18);
    --np-input-focus: #60a5fa;
    --np-primary-bg: #2563eb;
    --np-primary-hover: #3b82f6;
    --np-primary-text: #ffffff;
    --np-btn-bg: #272a33;
    --np-btn-border: rgba(255, 255, 255, 0.16);
    --np-btn-hover: #323642;
    --np-kbd-bg: #2a2e39;
    --np-kbd-border: rgba(255, 255, 255, 0.16);
    --np-warn-bg: #422006;
    --np-warn-border: #ca8a04;
    --np-warn-text: #fef08a;
    --np-shadow: 0 16px 40px rgba(0, 0, 0, 0.65), 0 4px 12px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.14);
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  .np-pin {
    position: fixed;
    width: 14px;
    height: 14px;
    margin: -7px 0 0 -7px;
    border-radius: 50%;
    background: var(--np-accent);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.2);
    pointer-events: none;
    z-index: 2147483647;
  }

  .np-card {
    position: fixed;
    width: 320px;
    max-width: calc(100% - 16px);
    background: var(--np-bg);
    color: var(--np-text);
    border-radius: 10px;
    box-shadow: var(--np-shadow);
    overflow: hidden;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13px;
    line-height: 1.4;
    z-index: 2147483647;
  }

  .np-header {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 7px 10px;
    background: var(--np-bg-subtle);
    border-bottom: 1px solid var(--np-border);
  }

  .np-dot {
    flex: 0 0 auto;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--np-accent);
  }

  .np-target {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--np-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .np-warning {
    padding: 6px 10px;
    background: var(--np-warn-bg);
    color: var(--np-warn-text);
    border-bottom: 1px solid var(--np-warn-border);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.35;
  }

  .np-warning[hidden] {
    display: none;
  }

  .np-warning.pulse {
    animation: np-flash 260ms ease;
  }

  @keyframes np-flash {
    0% { filter: brightness(1.12); }
    100% { filter: brightness(1); }
  }

  .np-body {
    padding: 9px 10px 8px;
  }

  .np-textarea {
    display: block;
    width: 100%;
    min-height: 64px;
    max-height: 160px;
    padding: 7px 9px;
    border-radius: 7px;
    border: 1px solid var(--np-input-border);
    background: var(--np-input-bg);
    color: var(--np-text);
    font-family: inherit;
    font-size: 13px;
    line-height: 1.45;
    resize: vertical;
    outline: none;
  }

  .np-textarea::placeholder {
    color: var(--np-text-muted);
  }

  .np-textarea:focus {
    border-color: var(--np-input-focus);
    box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.22);
  }

  .np-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 10px 9px;
  }

  .np-hints {
    font-size: 11px;
    color: var(--np-text-muted);
    white-space: nowrap;
  }

  .np-hints kbd {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10.5px;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--np-kbd-bg);
    border: 1px solid var(--np-kbd-border);
    color: var(--np-text);
  }

  .np-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
  }

  .np-btn {
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.2;
    padding: 5px 11px;
    border-radius: 6px;
    border: 1px solid var(--np-btn-border);
    background: var(--np-btn-bg);
    color: var(--np-text);
    cursor: pointer;
  }

  .np-btn:hover {
    background: var(--np-btn-hover);
  }

  .np-save {
    background: var(--np-primary-bg);
    border-color: var(--np-primary-bg);
    color: var(--np-primary-text);
    font-weight: 600;
  }

  .np-save:hover:not(:disabled) {
    background: var(--np-primary-hover);
    border-color: var(--np-primary-hover);
  }

  .np-save:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;

const MARGIN = 8;
const OFFSET = 12;

export function createComposer({ onSave, onCancel, signal } = {}) {
  const host = document.createElement('div');
  host.dataset.nitpickerUi = 'composer';

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = COMPOSER_CSS;

  const pin = document.createElement('div');
  pin.className = 'np-pin';

  const card = document.createElement('div');
  card.className = 'np-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Typed feedback comment');

  const header = document.createElement('div');
  header.className = 'np-header';
  const dot = document.createElement('span');
  dot.className = 'np-dot';
  const targetEl = document.createElement('div');
  targetEl.className = 'np-target';
  header.append(dot, targetEl);

  const warningEl = document.createElement('div');
  warningEl.className = 'np-warning';
  warningEl.hidden = true;
  warningEl.textContent = 'Save or cancel this comment first';

  const body = document.createElement('div');
  body.className = 'np-body';
  const textarea = document.createElement('textarea');
  textarea.className = 'np-textarea';
  textarea.rows = 3;
  textarea.placeholder = 'Write feedback comment\u2026';
  body.append(textarea);

  const footer = document.createElement('div');
  footer.className = 'np-footer';
  const hints = document.createElement('div');
  hints.className = 'np-hints';
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform);
  const kbdSave = document.createElement('kbd');
  kbdSave.textContent = isMac ? 'Cmd+Enter' : 'Ctrl+Enter';
  const kbdCancel = document.createElement('kbd');
  kbdCancel.textContent = 'Esc';
  hints.append(kbdSave, ' save \u00b7 ', kbdCancel, ' cancel');

  const actions = document.createElement('div');
  actions.className = 'np-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'np-btn np-cancel';
  cancelBtn.textContent = 'Cancel';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'np-btn np-save';
  saveBtn.textContent = 'Save';
  saveBtn.disabled = true;

  actions.append(cancelBtn, saveBtn);
  footer.append(hints, actions);
  card.append(header, warningEl, body, footer);
  shadow.append(style, pin, card);

  const state = { open: false, vx: 0, vy: 0, targetHint: '', meta: null };
  const handledKeys = new WeakSet();

  function place(vx, vy) {
    state.vx = vx;
    state.vy = vy;
    pin.style.left = `${vx}px`;
    pin.style.top = `${vy}px`;

    const vw = window.innerWidth || 640;
    const vh = window.innerHeight || 360;
    const cw = card.offsetWidth || 320;
    const ch = card.offsetHeight || 168;

    let x = vx + OFFSET;
    let y = vy + OFFSET;
    if (x + cw > vw - MARGIN) x = vx - OFFSET - cw;
    if (y + ch > vh - MARGIN) y = vy - OFFSET - ch;
    x = Math.max(MARGIN, Math.min(x, vw - cw - MARGIN));
    y = Math.max(MARGIN, Math.min(y, vh - ch - MARGIN));

    card.style.left = `${Math.round(x)}px`;
    card.style.top = `${Math.round(y)}px`;
  }

  function syncSaveState() {
    const hasText = textarea.value.trim().length > 0;
    saveBtn.disabled = !hasText;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 64), 160)}px`;
    if (!hasText && !warningEl.hidden) warningEl.hidden = true;
    if (state.open) place(state.vx, state.vy);
  }

  function open({ vx, vy, targetHint, meta = null }) {
    const mount = document.documentElement ?? document.body;
    if (!host.isConnected) mount.appendChild(host);
    state.open = true;
    state.vx = vx;
    state.vy = vy;
    state.targetHint = targetHint;
    state.meta = meta;
    targetEl.textContent = targetHint;
    targetEl.title = targetHint;
    textarea.value = '';
    warningEl.hidden = true;
    syncSaveState();
    place(vx, vy);
    textarea.focus();
  }

  function close() {
    state.open = false;
    state.meta = null;
    textarea.value = '';
    warningEl.hidden = true;
    saveBtn.disabled = true;
    if (host.isConnected) host.remove();
  }

  function showAlreadyOpenWarning() {
    warningEl.hidden = false;
    warningEl.classList.remove('pulse');
    void warningEl.offsetWidth;
    warningEl.classList.add('pulse');
    place(state.vx, state.vy);
    textarea.focus();
  }

  function trigger({ vx, vy, targetHint, meta = null }) {
    if (!state.open) {
      open({ vx, vy, targetHint, meta });
      return 'opened';
    }
    if (textarea.value.trim() !== '') {
      showAlreadyOpenWarning();
      return 'warned';
    }
    warningEl.hidden = true;
    state.vx = vx;
    state.vy = vy;
    state.targetHint = targetHint;
    state.meta = meta;
    targetEl.textContent = targetHint;
    targetEl.title = targetHint;
    textarea.value = '';
    syncSaveState();
    place(vx, vy);
    textarea.focus();
    return 'moved';
  }

  function save() {
    const text = textarea.value.trim();
    if (!text) return false;
    const payload = { vx: state.vx, vy: state.vy, targetHint: state.targetHint, meta: state.meta, text };
    close();
    onSave?.(payload);
    return true;
  }

  function cancel() {
    const payload = { vx: state.vx, vy: state.vy, targetHint: state.targetHint, meta: state.meta };
    close();
    onCancel?.(payload);
  }

  function commitAndClose() {
    if (!state.open) return null;
    const text = textarea.value.trim();
    const payload = text ? { vx: state.vx, vy: state.vy, targetHint: state.targetHint, meta: state.meta, text } : null;
    close();
    return payload;
  }

  function handleKey(e) {
    if (!state.open || handledKeys.has(e)) return false;
    if (e.key === 'Escape') {
      handledKeys.add(e);
      e.preventDefault();
      cancel();
      return true;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      handledKeys.add(e);
      e.preventDefault();
      return save();
    }
    return false;
  }

  textarea.addEventListener('input', syncSaveState);
  textarea.addEventListener('keydown', handleKey);
  saveBtn.addEventListener('click', save);
  cancelBtn.addEventListener('click', cancel);
  window.addEventListener('resize', () => { if (state.open) place(state.vx, state.vy); }, { passive: true, signal });

  return {
    host,
    trigger,
    showAlreadyOpenWarning,
    commitAndClose,
    handleKey,
    isOpen: () => state.open,
    hasText: () => textarea.value.trim().length > 0,
    isInside: (e) => Boolean(host && (e.target === host || e.composedPath?.().includes(host))),
  };
}
