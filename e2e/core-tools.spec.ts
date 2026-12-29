// Core: support, listing, frames, scope and change tracking, with the IIFE injected into the e2e pages.
import { dropsAnnotations, ENABLE_WEBMCP, expect, isChrome162, ORIGIN, pageReady, test } from './fixtures.ts';
import { injectLibrary } from './library.ts';

const childReady = () =>
  (document.getElementById('child') as HTMLIFrameElement | null)?.contentWindow?.spike?.ready === true;

test('lists the tools of a page as plain JSON', async ({ page, cft }, testInfo) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    window.webmcp = window.WebMCPConsumer.createWebMCP();
    await window.webmcp.ready;
    const { support, issues, tools } = window.webmcp;
    return { support, issues, tools, roundTrip: JSON.parse(JSON.stringify(tools)) };
  });
  expect(out.support).toEqual({ supported: true });
  expect(out.issues).toEqual([]);
  expect(out.roundTrip).toEqual(out.tools);
  expect(out.tools.map((t) => t.id)).toEqual([
    expect.stringMatching(/:0:add:1$/),
    expect.stringMatching(/:0:bare:1$/),
    expect.stringMatching(/:0:debug_dump:1$/),
    expect.stringMatching(/:0:echo:1$/),
    expect.stringMatching(/:0:navigate:1$/),
    expect.stringMatching(/:0:result_of:1$/),
    expect.stringMatching(/:0:slow:1$/),
    expect.stringMatching(/:0:throws:1$/),
  ]);
  const byName = Object.fromEntries(out.tools.map((t) => [t.name, t]));
  const dropped = dropsAnnotations(cft);
  const unknown = { annotationsUnknown: true };
  expect(byName.add).toEqual({
    id: expect.stringMatching(/:0:add:1$/),
    name: 'add',
    title: 'Add numbers',
    description: 'Adds a and b.',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
    // `outputSchema` exists since Chrome 159.
    ...(testInfo.project.name === 'cft-157'
      ? {}
      : { outputSchema: { type: 'object', properties: { sum: { type: 'number' } } } }),
    annotations: {
      readOnlyHint: false,
      untrustedContentHint: !dropped,
      consequentialHint: !dropped,
      debugging: false,
    },
    ...(dropped && unknown),
    origin: ORIGIN,
    local: true,
  });
  // No title, schema or annotations: omitted or defaulted on every Chrome version. The new API requires schemas.
  expect(byName.bare).toEqual({
    id: expect.stringMatching(/:0:bare:1$/),
    name: 'bare',
    description: 'No title, no schema, no annotations.',
    ...(cft.newApi && { inputSchema: { type: 'object' }, outputSchema: {} }),
    annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false, debugging: false },
    ...(isChrome162(cft) && unknown),
    origin: ORIGIN,
    local: true,
  });
  expect(byName.debug_dump?.annotations.debugging).toBe(!dropped);
  expect(byName.echo?.annotations.readOnlyHint).toBe(!dropped);
});

test('reads the annotations of tools from window.toolManager (162+)', async ({ launchChrome, cft }) => {
  test.skip(!isChrome162(cft), 'Chrome 162 adds window.toolManager');
  const browser = await launchChrome({ flag: false, args: [`${ENABLE_WEBMCP},WebMCPv2`] });
  const page = await browser.newPage();
  await page.goto(`${ORIGIN}/landing.html`);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    type Manager = { registerTool(tool: object): Promise<void> };
    const { toolManager } = window as unknown as { toolManager: Manager };
    const register = (name: string, annotations: object | undefined, execute: () => unknown) => {
      const schema = { type: 'object', properties: {} };
      const naturalLanguageProperties = { description: 'd', inputSchema: schema, outputSchema: schema, annotations };
      return toolManager.registerTool({ name, naturalLanguageProperties, execute });
    };
    await register('buy', { effectHint: 'consequential', outputTrustHint: 'untrusted' }, () => ({ ok: true }));
    await register('look', { effectHint: 'none', audienceHint: 'developer' }, () => {
      throw new Error('boom');
    });
    await register('plain', undefined, () => 'ok');
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const tools = webmcp.tools.map(({ name, annotations, annotationsUnknown }) => {
      const hints = Object.entries(annotations).filter(([, on]) => on);
      return { name, hints: hints.map(([hint]) => hint).sort(), unknown: annotationsUnknown === true };
    });
    return { tools, buy: await webmcp.execute('buy').result, look: await webmcp.execute('look').result };
  });
  expect(out.tools).toEqual([
    { name: 'buy', hints: ['consequentialHint', 'untrustedContentHint'], unknown: false },
    { name: 'look', hints: ['debugging', 'readOnlyHint'], unknown: false },
    { name: 'plain', hints: [], unknown: true },
  ]);
  expect(out.buy).toMatchObject({ status: 'success', data: { ok: true } });
  expect(out.look).toMatchObject({
    status: 'error',
    error: { code: 'tool-failed', cause: { name: 'ToolExecutionError' } },
  });
});

test('tracks added, removed and changed tools', async ({ page }) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const events: { added: string[]; removed: string[]; changed: [string, string][] }[] = [];
    webmcp.onToolsChange(({ added, removed, changed }) =>
      events.push({
        added: added.map((t) => t.id),
        removed: removed.map((t) => t.id),
        changed: changed.map(({ before, after }) => [before.id, after.id]),
      }),
    );
    const next = () =>
      new Promise<void>((resolve) => {
        const off = webmcp.onToolsChange(() => {
          off();
          resolve();
        });
      });
    let changed = next();
    await window.spike.register({ name: 'extra', description: 'Extra v1', execute: () => 'v1' });
    await changed;
    const v1 = webmcp.tools.find((t) => t.name === 'extra')?.id ?? '';
    changed = next();
    window.spike.unregister('extra');
    await window.spike.register({ name: 'extra', description: 'Extra v2', execute: () => 'v2' });
    await changed;
    const stale = await webmcp.execute(v1).result;
    const current = await webmcp.execute('extra').result;
    changed = next();
    window.spike.unregister('extra');
    await changed;
    return { events, stale, current };
  });
  expect(out.events).toEqual([
    { added: [expect.stringMatching(/:0:extra:1$/)], removed: [], changed: [] },
    { added: [], removed: [], changed: [[expect.stringMatching(/:0:extra:1$/), expect.stringMatching(/:0:extra:2$/)]] },
    { added: [], removed: [expect.stringMatching(/:0:extra:2$/)], changed: [] },
  ]);
  expect(out.stale).toMatchObject({ status: 'error', error: { code: 'not-found' } });
  expect(out.current).toEqual({ status: 'success', data: 'v2', raw: 'v2' });
});

test('debounces a registration burst and reports no-tools until tools appear', async ({ page }) => {
  await page.goto(`${ORIGIN}/burst.html?count=50&delay=1000`);
  await injectLibrary(page);
  const early = await page.evaluate(async () => {
    window.webmcp = window.WebMCPConsumer.createWebMCP();
    const events: number[] = [];
    window.webmcp.onToolsChange(({ added }) => events.push(added.length));
    (window as unknown as { events: number[] }).events = events;
    await window.webmcp.ready;
    return { tools: window.webmcp.tools.length, issues: window.webmcp.issues.map((i) => i.code) };
  });
  expect(early).toEqual({ tools: 0, issues: ['no-tools'] });
  await pageReady(page);
  await page.waitForFunction(() => window.webmcp.tools.length === 50);
  const late = await page.evaluate(() => ({
    events: (window as unknown as { events: number[] }).events,
    issues: window.webmcp.issues.map((i) => i.code),
  }));
  expect(late.events).toEqual([50]);
  expect(late.issues).toEqual([]);
});

test('lists same-origin iframe tools with frame-scoped ids and resolves names', async ({ page }) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(childReady);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const shared = webmcp.tools.filter((t) => t.name === 'shared_name').map((t) => [t.id, t.local]);
    const byName = await webmcp.execute('shared_name').result;
    const frameId = webmcp.tools.find((t) => t.name === 'shared_name' && !t.local)?.id ?? '';
    const byId = await webmcp.execute(frameId).result;
    const frameEcho = await webmcp.execute('frame_echo', { text: 'hi' }).result;
    return { count: webmcp.tools.length, shared, byName, byId, frameEcho };
  });
  expect(out.count).toBe(18);
  expect(out.shared).toEqual([
    [expect.stringMatching(/:0:shared_name:1$/), true],
    [expect.stringMatching(/:1:shared_name:1$/), false],
  ]);
  expect(out.byName).toMatchObject({ status: 'success', data: { from: 'top' } });
  expect(out.byId).toMatchObject({ status: 'success', data: { from: `${ORIGIN}/frame-tools.html?prefix=frame_` } });
  expect(out.frameEcho).toMatchObject({ status: 'success', data: { echo: { text: 'hi' } } });
});

test("scope 'local' lists only this frame's tools", async ({ page }) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(childReady);
  await injectLibrary(page);
  const names = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP({ scope: 'local' });
    await webmcp.ready;
    return webmcp.tools.map((t) => (t.local ? t.name : `remote:${t.name}`));
  });
  expect(names).toHaveLength(9);
  expect(names.every((name) => name.startsWith('top_') || name === 'shared_name')).toBe(true);
});

test('reports cross-origin-hidden, and lists opted-in cross-origin tools with fromOrigins', async ({ page, cft }) => {
  await page.goto(`${ORIGIN}/iframe-cross.html`);
  await pageReady(page);
  const otherOrigin = await page.evaluate(() => window.otherOrigin ?? '');
  // Only the frame with every opt-in registers its tools (the others fail with NotAllowedError or stay hidden).
  await expect.poll(() => page.frames().find((f) => f.url().includes('prefix=xo_'))).toBeTruthy();
  await pageReady(page.frames().find((f) => f.url().includes('prefix=xo_')) as never);
  await injectLibrary(page);
  const out = await page.evaluate(async (fromOrigin) => {
    const hidden = window.WebMCPConsumer.createWebMCP();
    await hidden.ready;
    const before = { issues: hidden.issues.map((i) => i.code), names: hidden.tools.map((t) => t.name) };
    hidden.destroy();
    const webmcp = window.WebMCPConsumer.createWebMCP({ fromOrigins: [fromOrigin] });
    await webmcp.ready;
    const remote = webmcp.tools.filter((t) => t.origin === fromOrigin).map((t) => t.name);
    const echo = await webmcp.execute('xo_echo', { text: 'x' }).result;
    return { before, issues: webmcp.issues.map((i) => i.code), remote, echo };
  }, otherOrigin);
  expect(out.before.issues).toEqual(['cross-origin-hidden']);
  expect(out.before.names.every((name) => name.startsWith('top_'))).toBe(true);
  expect(out.issues).toEqual([]);
  expect(out.remote).toContain('xo_echo');
  expect(out.remote.some((name) => name.startsWith('xne_'))).toBe(false);
  // Since 162 a frame needs no `allow="tools"`.
  expect(out.remote.some((name) => name.startsWith('xna_'))).toBe(isChrome162(cft));
  expect(out.echo).toMatchObject({ status: 'success', data: { echo: { text: 'x' } } });
});

test('reports permissions-policy on a page that blocks tools (before 162)', async ({ page, cft }) => {
  await page.goto(`${ORIGIN}/blocked.html`);
  await pageReady(page);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const result = await webmcp.execute('blocked_echo').result;
    return { support: webmcp.support, codes: webmcp.issues.map((i) => i.code), result };
  });
  if (isChrome162(cft)) {
    // The `tools` policy is gone: the header has no effect.
    expect(out.support).toEqual({ supported: true });
    expect(out.result).toMatchObject({ status: 'success' });
    return;
  }
  expect(out.support).toMatchObject({
    supported: false,
    issue: { code: 'permissions-policy', cause: { name: 'NotAllowedError' } },
  });
  expect(out.codes).toEqual(['permissions-policy']);
  expect(out.result).toMatchObject({ status: 'error', error: { code: 'permissions-policy', retriable: false } });
});

test('without the WebMCP flag the API is missing (browser-unsupported until proposal E)', async ({ launchChrome }) => {
  const browser = await launchChrome({ flag: false });
  const page = await browser.newPage();
  await page.goto(`${ORIGIN}/landing.html`);
  await injectLibrary(page);
  const support = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    return webmcp.support;
  });
  // Chrome for Testing reports only the `Chromium` brand; accepting it (→ api-disabled) is proposal E, still open.
  expect(support).toMatchObject({ supported: false, issue: { code: 'browser-unsupported' } });
});

test('a second injection reuses the instance and warns', async ({ page }) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  await injectLibrary(page);
  await page.evaluate(() => {
    window.webmcp = window.WebMCPConsumer.createWebMCP();
  });
  await injectLibrary(page);
  const out = await page.evaluate(() => {
    const again = window.WebMCPConsumer.createWebMCP({ scope: 'local' });
    return { same: again === window.webmcp, issue: again.issues.find((i) => i.code === 'multiple-instances') };
  });
  expect(out.same).toBe(true);
  expect(out.issue?.severity).toBe('warning');
  expect(out.issue?.hint).toMatch(/ignored: `scope`$/);
});

test('a replacement document refuses an id approved on the previous page', async ({ page }) => {
  const visit = async (shop: string) => {
    await page.goto(`${ORIGIN}/imperative.html?shop=${shop}`);
    await pageReady(page);
    await injectLibrary(page);
    return page.evaluate(async () => {
      window.webmcp = window.WebMCPConsumer.createWebMCP();
      await window.webmcp.ready;
      return window.webmcp.tools.find((t) => t.name === 'echo')?.id ?? '';
    });
  };
  const id = await visit('a');
  expect(id).toBeTruthy();
  const current = await visit('b');
  expect(current).toBeTruthy();
  expect(current).not.toBe(id);
  expect(await page.evaluate((old) => window.webmcp.execute(old).result, id)).toMatchObject({
    status: 'error',
    error: { code: 'not-found', execution: 'not-started' },
  });
});
