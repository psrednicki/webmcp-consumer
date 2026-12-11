// /utils on real descriptors: same-name tools in two frames get distinct definitions, and a call by id runs each one.
import { expect, ORIGIN, pageReady, test } from './fixtures.ts';
import { injectLibrary } from './library.ts';

// The built library, like every e2e test. A computed path, so `pnpm typecheck` does not need a build.
const UTILS_URL = new URL('../dist/utils/index.js', import.meta.url).href;

test('definitions map back to the tools of every frame', async ({ page }) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(
    () => (document.getElementById('child') as HTMLIFrameElement | null)?.contentWindow?.spike?.ready === true,
  );
  await injectLibrary(page);
  const tools = await page.evaluate(async () => {
    window.webmcp = window.WebMCPConsumer.createWebMCP();
    await window.webmcp.ready;
    return window.webmcp.tools;
  });
  const { toToolDefinitions }: typeof import('../src/utils/index') = await import(UTILS_URL);
  const { definitions, idByName } = toToolDefinitions(tools, 'openai');
  expect(definitions).toHaveLength(tools.length);
  expect(Object.keys(idByName)).toHaveLength(tools.length);

  const run = (name: string) =>
    page.evaluate((id) => window.webmcp?.execute(id).result, idByName[name] ?? `no tool named ${name}`);
  expect(await run('shared_name')).toMatchObject({ status: 'success', data: { from: 'top' } });
  expect(await run('shared_name_2')).toMatchObject({
    status: 'success',
    data: { from: expect.stringContaining('/frame-tools.html') },
  });
});
