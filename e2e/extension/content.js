// Content script (ISOLATED world) of the core test extension. `webmcp-consumer.iife.js` is copied next to this
// file by the e2e helper and loads first. Answers `cs-run` requests from the page (same protocol as the spike
// extension, see `inContentScript` in e2e/fixtures.ts).

const errorInfo = (e) => ({ name: e?.name ?? typeof e, message: e?.message ?? String(e) });

const ops = {
  async list({ scope = 'all' } = {}) {
    const webmcp = WebMCPConsumer.createWebMCP({ scope });
    await webmcp.ready;
    const out = { support: webmcp.support, tools: webmcp.tools.map(({ id, name, local }) => ({ id, name, local })) };
    webmcp.destroy();
    return out;
  },
  async execute({ name, input }) {
    const webmcp = WebMCPConsumer.createWebMCP();
    const result = await webmcp.execute(name, input).result;
    webmcp.destroy();
    return result;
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
