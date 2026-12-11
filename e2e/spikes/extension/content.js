// Content script (ISOLATED world). Runs raw WebMCP operations on request from the page
// (window.postMessage) and reports in-flight calls and pagehide to the service worker over a Port.

globalThis.__webmcpSpikeMarker = { loadedAt: Date.now(), world: 'isolated' };

const errorInfo = (e) => ({ name: e?.name ?? typeof e, message: e?.message ?? String(e) });

let port;
function getPort() {
  if (!port) {
    port = chrome.runtime.connect({ name: 'spike' });
    port.onDisconnect.addListener(() => (port = undefined));
  }
  return port;
}
const report = (event, data) => {
  try {
    getPort().postMessage({ event, data, url: location.href, t: Date.now() });
  } catch (e) {
    console.warn('spike: report failed', e);
  }
};

let inflight = 0;
addEventListener('pagehide', (e) => report('pagehide', { inflight, persisted: e.persisted }));

const ops = {
  async probe() {
    const mc = document.modelContext;
    const out = {
      isSecureContext,
      hasModelContext: 'modelContext' in document,
      hasNavigatorModelContext: 'modelContext' in navigator,
      allowsTools: document.featurePolicy?.allowsFeature?.('tools') ?? null,
    };
    if (mc) {
      try {
        out.tools = (await mc.getTools()).map((t) => t.name);
      } catch (e) {
        out.getToolsError = errorInfo(e);
      }
    }
    return out;
  },
  async execute({ name, input, fromOrigins }) {
    const mc = document.modelContext;
    const tools = await mc.getTools(fromOrigins ? { fromOrigins } : {});
    const tool = tools.find((t) => t.name === name);
    if (!tool) return { error: { name: 'NotFound', message: `no tool ${name}` } };
    inflight++;
    report('execute-start', { name });
    try {
      const result = await mc.executeTool(tool, input);
      report('execute-settled', { name, result });
      return { result, type: result === null ? 'null' : typeof result };
    } catch (e) {
      report('execute-rejected', { name, error: errorInfo(e) });
      return { error: errorInfo(e) };
    } finally {
      inflight--;
    }
  },
  marker() {
    return globalThis.__webmcpSpikeMarker ?? null;
  },
  connect() {
    getPort();
    return { connected: true };
  },
  portPost() {
    try {
      port.postMessage({ event: 'after-reload' });
      return { ok: true };
    } catch (e) {
      return { error: errorInfo(e) };
    }
  },
  runtimeId() {
    return { hasChrome: typeof chrome, hasRuntime: typeof chrome?.runtime, id: chrome?.runtime?.id ?? null };
  },
  async sendMessage() {
    try {
      const reply = await chrome.runtime.sendMessage({ ping: true });
      return { reply };
    } catch (e) {
      return { error: errorInfo(e) };
    }
  },
};

addEventListener('message', async (e) => {
  if (e.source !== window || e.data?.spike !== 'cs-run') return;
  const { id, op, args } = e.data;
  let result;
  try {
    result = await ops[op](args);
  } catch (err) {
    result = { thrown: errorInfo(err) };
  }
  postMessage({ spike: 'cs-result', id, result }, '*');
});
