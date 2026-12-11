// Content script (ISOLATED world, top frame). `webmcp-consumer.iife.js` loads first and defines the global
// `WebMCPConsumer`. One consumer instance lives as long as the page: create it at load, so `diagnoseTab()` can see
// the library is there. With the default `scope: 'all'` it also lists the tools of same-origin iframes.
const webmcp = WebMCPConsumer.createWebMCP();

// Wraps a `chrome.runtime.Port` in the library's `Channel` shape.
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

// The side panel connects with `chrome.tabs.connect(tabId, { name: 'webmcp', frameId: 0 })`.
// `exposeWebMCP` serves the instance over that Port and cleans up when the Port closes.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'webmcp') return;
  WebMCPConsumer.exposeWebMCP(webmcp, portChannel(port));
});

// Tell an open side panel that this page is ready, so it reconnects after a reload or navigation.
// Nobody listens when the panel is closed: ignore that error.
const announce = () => chrome.runtime.sendMessage({ type: 'webmcp-content-ready' }).catch(() => {});
announce();

// Back or forward can restore the page from the back/forward cache. Chrome closed its Ports when the page went in,
// and this script does not run again: announce the page once more.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) announce();
});
