// Service worker (module) of the core test extension. The e2e helper copies the built library to `dist/`.
// Exposes `globalThis.e2e.remote()` for `serviceWorker.evaluate()`: the `/rpc` remote over a Port to a tab.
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
};
