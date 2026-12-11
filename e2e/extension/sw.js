// Service worker (module) of the core test extension. The e2e helper copies the built library to `dist/`.
// Exposes `globalThis.e2e` for `serviceWorker.evaluate()`: the `/rpc` remote over a Port to a tab, and the
// `/extension` diagnostics.
import { diagnoseTab, explainChromeError } from './dist/extension/index.js';
import { createRemoteWebMCP } from './dist/rpc/index.js';

const portChannel = (port) => ({
  send: (msg) => port.postMessage(msg),
  onMessage(cb) {
    port.onMessage.addListener(cb);
    return () => port.onMessage.removeListener(cb);
  },
  onClose(cb) {
    const listener = () => cb();
    port.onDisconnect.addListener(listener);
    return () => port.onDisconnect.removeListener(listener);
  },
});

globalThis.e2e = {
  /** Connects a remote consumer to the top frame of the tab showing `url`; records its issues and messages. */
  async remote(url, options) {
    const [tab] = await chrome.tabs.query({ url });
    if (!tab?.id) throw new Error(`no tab shows ${url}`);
    const port = chrome.tabs.connect(tab.id, { name: 'webmcp', frameId: 0 });
    const log = [];
    port.onMessage.addListener((msg) => log.push(msg.type));
    port.onDisconnect.addListener(() => log.push('(disconnect)'));
    const remote = createRemoteWebMCP(portChannel(port), options);
    const issues = [];
    remote.onIssue((issue) => issues.push(issue.code));
    return { remote, issues, log };
  },

  diagnoseTab,
  explainChromeError,

  /** The id of the tab showing `url`, or of the newest tab when the URL is unreadable (no `tabs` permission). */
  async tabId(url) {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === url) ?? tabs.sort((a, b) => b.id - a.id)[0];
    if (!tab?.id) throw new Error(`no tab shows ${url}`);
    return tab.id;
  },

  /** What a client's content script would do: keep one consumer instance alive in the tab. */
  async hold(tabId) {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => {
        globalThis.held = WebMCPConsumer.createWebMCP();
      },
    });
  },

  /** Registers the content script now, as installing the extension would: open tabs do not get it. */
  async registerContentScript() {
    await chrome.scripting.registerContentScripts([
      {
        id: 'late',
        matches: ['http://localhost/*'],
        js: ['webmcp-consumer.iife.js', 'content.js'],
        runAt: 'document_idle',
      },
    ]);
  },

  /** Runs `call` and explains what it throws, or returns `null`. */
  async explain(call) {
    try {
      await call();
      return null;
    } catch (error) {
      return explainChromeError(error);
    }
  },
};
