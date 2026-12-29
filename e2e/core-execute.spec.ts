// Core: execution results, errors, timeout, cancellation and navigation, with the IIFE injected into the e2e pages.
import { expect, isChrome162, ORIGIN, pageReady, test } from './fixtures.ts';
import { injectLibrary } from './library.ts';

test.beforeEach(async ({ page }) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  await injectLibrary(page);
  await page.evaluate(async () => {
    window.webmcp = window.WebMCPConsumer.createWebMCP();
    await window.webmcp.ready;
  });
});

test('returns parsed data and the raw string', async ({ page, cft }) => {
  const out = await page.evaluate(async () => {
    const run = (name: string, input?: object) => window.webmcp.execute(name, input as never).result;
    return {
      add: await run('add', { a: 2, b: 3 }),
      array: await run('echo', [1, 'two']),
      plain: await run('result_of', { kind: 'string' }),
      jsonString: await run('result_of', { kind: 'json-string' }),
      undef: await run('result_of', { kind: 'undefined' }),
      nan: await run('result_of', { kind: 'nan' }),
      bare: await run('bare'),
    };
  });
  expect(out.add).toEqual({ status: 'success', data: { sum: 5 }, raw: '{"sum":5}' });
  expect(out.array).toMatchObject({ status: 'success', data: { echo: [1, 'two'] } });
  expect(out.plain).toEqual({ status: 'success', data: 'plain string', raw: 'plain string' });
  expect(out.jsonString).toEqual({ status: 'success', data: { a: 1 }, raw: '{"a":1}' });
  // Values without a JSON form: their string before 162, `null` since.
  const none = { status: 'success', data: null, raw: 'null' };
  expect(out.undef).toEqual(isChrome162(cft) ? none : { status: 'success', data: 'undefined', raw: 'undefined' });
  expect(out.nan).toEqual(isChrome162(cft) ? none : { status: 'success', data: 'NaN', raw: 'NaN' });
  expect(out.bare).toEqual({ status: 'success', data: 'ok', raw: 'ok' });
});

test('maps errors to issue codes', async ({ page, cft }, testInfo) => {
  const out = await page.evaluate(async () => {
    const run = (name: string, input?: unknown) => window.webmcp.execute(name, input as never).result;
    return {
      throws: await run('throws'),
      rejected: await run('result_of', { kind: 'rejected' }),
      bigint: await run('echo', { n: 1n } as never),
      primitive: await run('echo', 'text'),
      missing: await run('no_such_tool'),
      staleId: await run('0:echo:99'),
    };
  });
  const oldCause = testInfo.project.name === 'cft-157' ? 'UnknownError' : 'OperationError';
  const failedCause = cft.newApi ? 'ToolExecutionError' : oldCause;
  expect(out.throws).toMatchObject({
    status: 'error',
    error: { code: 'tool-failed', retriable: false, cause: { name: failedCause } },
  });
  expect(out.rejected).toMatchObject({ error: { code: 'tool-failed', cause: { name: failedCause } } });
  expect(out.bigint).toMatchObject({ error: { code: 'invalid-input', cause: { name: 'TypeError' } } });
  expect(out.primitive).toMatchObject({ error: { code: 'invalid-input' } });
  expect(out.missing).toMatchObject({ error: { code: 'not-found' } });
  expect(out.staleId).toMatchObject({ error: { code: 'not-found' } });
});

test('times out, and the page tool sees the abort', async ({ page }) => {
  const out = await page.evaluate(async () => {
    const started = performance.now();
    const result = await window.webmcp.execute('slow', { ms: 30_000 }, { timeoutMs: 300 }).result;
    await new Promise((r) => setTimeout(r, 100));
    return { result, ms: performance.now() - started, log: window.spike.log.map((e) => e.event) };
  });
  expect(out.result).toMatchObject({ status: 'error', error: { code: 'timeout', retriable: false } });
  expect(out.ms).toBeLessThan(5_000);
  expect(out.log).toContain('slow-abort');
});

test('cancels with call.cancel() and with a caller signal', async ({ page }) => {
  const out = await page.evaluate(async () => {
    const call = window.webmcp.execute('slow', { ms: 30_000 });
    setTimeout(() => call.cancel(), 100);
    const cancelled = await call.result;
    const controller = new AbortController();
    const withSignal = window.webmcp.execute('slow', { ms: 30_000 }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    const aborted = await withSignal.result;
    await new Promise((r) => setTimeout(r, 100));
    const events = window.spike.log.map((e) => e.event);
    return { cancelled, aborted, aborts: events.filter((e) => e === 'slow-abort').length };
  });
  expect(out.cancelled).toMatchObject({ status: 'error', error: { code: 'cancelled' } });
  expect(out.aborted).toMatchObject({ status: 'error', error: { code: 'cancelled' } });
  expect(out.aborts).toBe(2);
});

test('reports onActivity for tools of this document', async ({ page, cft }) => {
  test.skip(cft.newApi === true, 'The new API has no activity events (P52)');
  const out = await page.evaluate(async () => {
    const events: unknown[] = [];
    window.webmcp.onActivity((e) => events.push(e));
    const call = window.webmcp.execute('slow', { ms: 30_000 });
    await new Promise((r) => setTimeout(r, 100));
    call.cancel();
    await call.result;
    await new Promise((r) => setTimeout(r, 100));
    return events;
  });
  expect(out).toEqual([
    { type: 'activated', toolName: 'slow' },
    { type: 'cancelled', toolName: 'slow' },
  ]);
});

test('settles a call as navigated when this document unloads (pagehide)', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.removeItem('e2e-result');
    void window.webmcp.execute('navigate', { mode: 'cross', returnAfterMs: 3000 }).result.then((result) => {
      localStorage.setItem('e2e-result', JSON.stringify(result));
    });
  });
  await page.waitForURL('**/landing.html');
  const stored = await page.evaluate(() => localStorage.getItem('e2e-result'));
  expect(JSON.parse(stored ?? 'null')).toEqual({ status: 'navigated' });
});

test("reports navigated when the tool's iframe navigates (157: tool-failed, P33)", async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(
    () => (document.getElementById('child') as HTMLIFrameElement | null)?.contentWindow?.spike?.ready === true,
  );
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const cross = await webmcp.execute('frame_navigate', { mode: 'cross', returnAfterMs: 3000 }).result;
    return { cross };
  });
  if (testInfo.project.name === 'cft-157') {
    expect(out.cross).toMatchObject({
      status: 'error',
      error: { code: 'tool-failed', cause: { name: 'UnknownError' } },
    });
  } else {
    expect(out.cross).toEqual({ status: 'navigated' });
  }
});

test('reports invalid-input when a form refuses a value (157: tool-failed, P33)', async ({ page, cft }, testInfo) => {
  test.skip(cft.newApi === true, 'The new API alone lists no form tools');
  await page.goto(`${ORIGIN}/declarative-fields.html`);
  await pageReady(page);
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const form = document.querySelector('form') as HTMLFormElement;
    const state = () => ({
      values: Object.fromEntries(new FormData(form)),
      submits: window.spike.log.filter((e) => e.event === 'submit').length,
    });
    const run = (input: Record<string, string>) => webmcp.execute('probe', input).result;
    const refused = await run({ note: 'hi', time: '14:30:00Z', 'datetime-local': '2026-12-24T14:30:00Z' });
    const afterRefused = state();
    const accepted = await run({ note: 'hi', time: '14:30', 'datetime-local': '2026-12-24T14:30' });
    return { refused, afterRefused, accepted, afterAccepted: state() };
  });
  expect(out.refused).toMatchObject({
    status: 'error',
    error:
      testInfo.project.name === 'cft-157'
        ? { code: 'tool-failed', retriable: false, cause: { name: 'UnknownError' } }
        : { code: 'invalid-input', retriable: false, cause: { name: 'DataError' } },
  });
  // The tool did not run: nothing was submitted, and not even the valid value was filled in.
  expect(out.afterRefused).toEqual({ values: { note: '', time: '', 'datetime-local': '' }, submits: 0 });
  const values = { note: 'hi', time: '14:30', 'datetime-local': '2026-12-24T14:30' };
  expect(out.accepted).toMatchObject({ status: 'success', data: values });
  expect(out.afterAccepted).toEqual({ values, submits: 1 });
});

test('declarative tools: respondWith result, and navigated when the submit navigates', async ({ page, cft }) => {
  test.skip(cft.newApi === true, 'The new API alone lists no form tools');
  await page.goto(`${ORIGIN}/landing.html`);
  await page.evaluate(async () => {
    const iframe = document.createElement('iframe');
    iframe.id = 'decl';
    iframe.src = 'declarative.html';
    document.body.append(iframe);
    await new Promise((r) => iframe.addEventListener('load', r));
  });
  await page.waitForFunction(
    () => (document.getElementById('decl') as HTMLIFrameElement | null)?.contentWindow?.spike?.ready === true,
  );
  await injectLibrary(page);
  const out = await page.evaluate(async () => {
    const webmcp = window.WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    const book = await webmcp.execute('book_table', { guests: 2, date: '2026-12-24' }).result;
    const search = await webmcp.execute('search_site', { q: 'shoes' }, { timeoutMs: 10_000 }).result;
    return { names: webmcp.tools.map((t) => t.name), book, search };
  });
  expect(out.names).toEqual(['book_table', 'contact_us', 'search_site']);
  expect(out.book).toMatchObject({ status: 'success', data: { booked: true, data: { guests: '2' } } });
  expect(out.search).toEqual({ status: 'navigated' });
});
