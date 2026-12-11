// Service worker of the spike extension. Collects reports from content scripts and offers helpers
// that tests call with `serviceWorker.evaluate()`.

self.spikeEvents = [];

chrome.runtime.onConnect.addListener((port) => {
  port.onMessage.addListener((msg) => self.spikeEvents.push({ ...msg, port: port.name }));
  port.onDisconnect.addListener(() =>
    self.spikeEvents.push({ event: 'disconnect', error: chrome.runtime.lastError?.message ?? null, t: Date.now() }),
  );
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.ping) sendResponse({ pong: true });
});

/** Runs `fn` and returns the error message it produced, or null. */
self.capture = async (fn) => {
  try {
    const value = await fn();
    return { ok: true, value: value ?? null, lastError: chrome.runtime.lastError?.message ?? null };
  } catch (e) {
    return { ok: false, name: e?.name ?? null, message: e?.message ?? String(e) };
  }
};
