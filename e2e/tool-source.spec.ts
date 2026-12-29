// The library with the new API alone (`ToolSource`, no `document.modelContext`): Chrome 162+ with `WebMCPv2` only.
import type { Browser, Page } from '@playwright/test';
import { ENABLE_NEW_API, expect, inContentScript, isChrome162, ORIGIN, OTHER_ORIGIN, test } from './fixtures.ts';
import { injectLibrary, prepareCoreExtension } from './library.ts';

const V2_ONLY = { flag: false, args: [ENABLE_NEW_API] };

type V2Window = {
  v2: {
    ready: boolean;
    register(name: string, execute?: (input: unknown) => unknown, nlp?: object | null): Promise<void>;
    unregister(name: string): void;
  };
};

test.beforeEach(({ cft }) => {
  test.skip(!isChrome162(cft), 'Chrome 162 adds ToolSource');
});

/** Opens the provider page and creates an instance in it. */
async function open(browser: Browser, query: string, options: object = {}): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`${ORIGIN}/v2.html?${query}`);
  await page.waitForFunction(() => (window as unknown as V2Window).v2.ready);
  expect(await page.evaluate(() => 'modelContext' in document)).toBe(false);
  await injectLibrary(page);
  await page.evaluate(async (options) => {
    window.webmcp = window.WebMCPConsumer.createWebMCP(options);
    await window.webmcp.ready;
  }, options);
  return page;
}

const names = (page: Page): Promise<string[]> => page.evaluate(() => window.webmcp.tools.map((t) => t.name));

const addFrame = (page: Page, id: string, src: string): Promise<void> =>
  page.evaluate(
    ([id, src]) =>
      new Promise<void>((resolve) => {
        const frame = Object.assign(document.createElement('iframe'), { id, src });
        frame.onload = () => resolve();
        document.body.append(frame);
      }),
    [id, src] as const,
  );

test('lists, runs and follows the tools of a page', async ({ launchChrome }) => {
  const page = await open(await launchChrome(V2_ONLY), 'tools=beta,alpha');
  const listed = await page.evaluate(() => ({ support: window.webmcp.support, tools: window.webmcp.tools }));
  expect(listed.support).toEqual({ supported: true });
  expect(listed.tools).toMatchObject([
    { name: 'alpha', description: 'alpha tool', local: true, origin: ORIGIN },
    { name: 'beta', local: true },
  ]);

  const out = await page.evaluate(async () => {
    const { v2 } = window as unknown as V2Window;
    await v2.register('text', () => 'plain');
    await v2.register('nothing', () => undefined);
    await v2.register('throws', () => {
      throw new Error('boom');
    });
    await v2.register('slow', () => new Promise(() => {}));
    await v2.register('page_code', () => 1, null);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const { webmcp } = window;
    const run = (name: string, input?: Record<string, string>) => webmcp.execute(name, input).result;
    return {
      names: webmcp.tools.map((t) => t.name),
      echo: await run('alpha', { q: 'shoes' }),
      text: await run('text'),
      nothing: await run('nothing'),
      throws: await run('throws'),
      slow: await webmcp.execute('slow', {}, { timeoutMs: 100 }).result,
    };
  });
  expect(out.names).toEqual(['alpha', 'beta', 'nothing', 'slow', 'text', 'throws']);
  expect(out.echo).toMatchObject({ status: 'success', data: { echo: { q: 'shoes' } } });
  expect(out.text).toEqual({ status: 'success', data: 'plain', raw: 'plain' });
  expect(out.nothing).toMatchObject({ status: 'success', data: null });
  expect(out.throws).toMatchObject({ error: { code: 'tool-failed', cause: { name: 'ToolExecutionError' } } });
  expect(out.slow).toMatchObject({ error: { code: 'timeout' } });

  await page.evaluate(() => (window as unknown as V2Window).v2.unregister('beta'));
  await expect.poll(() => names(page)).not.toContain('beta');
});

test('is ready with the tools although the main thread is busy', async ({ launchChrome }) => {
  const page = await open(await launchChrome(V2_ONLY), 'tools=a');
  const found = await page.evaluate(async () => {
    window.webmcp.destroy();
    const webmcp = window.WebMCPConsumer.createWebMCP({ debounceMs: 0 });
    await Promise.resolve();
    const end = performance.now() + 500;
    while (performance.now() < end);
    await webmcp.ready;
    return webmcp.tools.map((t) => t.name);
  });
  expect(found).toEqual(['a']);
});

test('covers same-origin and exposed cross-origin frames', async ({ launchChrome }) => {
  const page = await open(await launchChrome(V2_ONLY), 'tools=top', { fromOrigins: [OTHER_ORIGIN] });
  await addFrame(page, 'same', `${ORIGIN}/v2.html?tools=same`);
  await addFrame(page, 'cross', `${OTHER_ORIGIN}/v2.html?tools=cross&expose=${ORIGIN}`);
  await addFrame(page, 'hidden', `${OTHER_ORIGIN}/v2.html?tools=hidden`);
  await expect.poll(() => names(page)).toEqual(['cross', 'same', 'top']);
  const cross = await page.evaluate(() => window.webmcp.execute('cross', { a: 1 }).result);
  expect(cross).toMatchObject({ status: 'success', data: { echo: { a: 1 } } });

  // A frame that a frame adds, which no event of this document announces.
  await page.evaluate((src) => {
    const doc = (document.getElementById('same') as HTMLIFrameElement).contentDocument as Document;
    doc.body.append(Object.assign(doc.createElement('iframe'), { src }));
  }, `${ORIGIN}/v2.html?tools=nested`);
  await expect.poll(() => names(page)).toEqual(['cross', 'nested', 'same', 'top']);

  // The same frame shows another page.
  await page.evaluate((src) => {
    (document.getElementById('cross') as HTMLIFrameElement).src = src;
  }, `${OTHER_ORIGIN}/v2.html?tools=next&expose=${ORIGIN}`);
  await expect.poll(() => names(page)).toEqual(['nested', 'next', 'same', 'top']);

  const id = await page.evaluate(() => window.webmcp.tools.find((t) => t.name === 'same')?.id ?? '');
  const late = await page.evaluate((id) => {
    document.getElementById('same')?.remove();
    return window.webmcp.execute(id).result;
  }, id);
  expect(late).toMatchObject({ error: { code: 'not-found', execution: 'not-started' } });
  await expect.poll(() => names(page)).toEqual(['next', 'top']);
});

test('a frame that navigates during a call ends it as navigated', async ({ launchChrome }) => {
  const page = await open(await launchChrome(V2_ONLY), 'tools=top');
  await addFrame(page, 'child', `${ORIGIN}/v2.html?tools=child`);
  await expect.poll(() => names(page)).toContain('child');
  const result = await page.evaluate(async () => {
    const frame = document.getElementById('child') as HTMLIFrameElement;
    await (frame.contentWindow as unknown as V2Window).v2.register('slow', () => new Promise(() => {}));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const call = window.webmcp.execute('slow');
    await new Promise((resolve) => setTimeout(resolve, 200));
    frame.src = 'landing.html';
    return call.result;
  });
  expect(result).toEqual({ status: 'navigated' });
});

test('works in a content script, and diagnoseTab() finds no problem', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ ...V2_ONLY, path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = `${ORIGIN}/v2.html?tools=a`;
  await page.goto(url);
  await page.waitForFunction(() => (window as unknown as V2Window).v2.ready);
  await addFrame(page, 'child', `${ORIGIN}/v2.html?tools=b`);
  const { support, tools } = await inContentScript<{ support: unknown; tools: object[] }>(page, 'list');
  expect(support).toEqual({ supported: true });
  expect(tools).toMatchObject([
    { name: 'a', local: true },
    { name: 'b', local: false },
  ]);
  const result = await inContentScript(page, 'execute', { name: 'b', input: { x: 1 } });
  expect(result).toMatchObject({ status: 'success', data: { echo: { x: 1 } } });

  type E2E = {
    tabId(url: string): Promise<number>;
    hold(id: number): Promise<void>;
    diagnoseTab(id: number): Promise<object>;
  };
  const report = await serviceWorker.evaluate(async (url) => {
    const { e2e } = globalThis as unknown as { e2e: E2E };
    const id = await e2e.tabId(url);
    await e2e.hold(id);
    return e2e.diagnoseTab(id);
  }, url);
  expect(report).toMatchObject({ ok: true, issues: [] });
});
