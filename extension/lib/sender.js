// Who sent a runtime message. The manifest has no externally_connectable, so the only senders are extension contexts
// and our content script; a content script has sender.tab and the web page's URL, an extension page open in a tab has
// sender.tab and a chrome-extension:// URL. `extensionBase` is chrome.runtime.getURL('').
export const fromContentScript = (sender, extensionBase) => Boolean(sender?.tab) && !String(sender.url ?? '').startsWith(extensionBase);

// What a refused control message answers.
export const REFUSED = { ok: false, error: 'refused: control messages come from extension pages only' };
