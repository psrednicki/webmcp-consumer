// `/rpc` over a chrome.runtime.Port: `exposeWebMCP` in the content script (IIFE), `createRemoteWebMCP` in the
// extension's service worker (ESM build). Covers listing, execution, a tool that navigates its own document
// (navigated arrives before channel-closed, spike S12) and a tab without the content script (no-receiver).
import { expect, ORIGIN, OTHER_ORIGIN, pageReady, test } from './fixtures.ts';
import { prepareCoreExtension } from './library.ts';

type Remote = import('../src/rpc/index').RemoteWebMCPConsumer;
type E2E = {
  remote(
    url: string,
    options?: { channelTimeoutMs?: number },
  ): Promise<{ remote: Remote; issues: string[]; log: string[] }>;
};
declare const e2e: E2E;

test('lists and executes tools over a Port', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const out = await serviceWorker.evaluate(async (url) => {
    const { remote, issues } = await e2e.remote(url);
    await remote.ready;
    const add = await remote.execute('add', { a: 2, b: 3 }).result;
    const thrown = await remote.execute('throws', {}).result;
    const call = remote.execute('slow', { ms: 10_000 });
    setTimeout(() => call.cancel(), 50);
    const cancelled = await call.result;
    const timedOut = await remote.execute('slow', { ms: 10_000 }, { timeoutMs: 100 }).result;
    const snapshot = { support: remote.support, names: remote.tools.map((t) => t.name), issues };
    remote.destroy();
    return { snapshot, add, thrown, cancelled, timedOut };
  }, url);

  expect(out.snapshot.support).toEqual({ supported: true });
  expect(out.snapshot.names).toEqual(
    expect.arrayContaining(['add', 'bare', 'debug_dump', 'echo', 'navigate', 'result_of', 'slow', 'throws']),
  );
  expect(out.snapshot.issues).toEqual([]);
  expect(out.add).toMatchObject({ status: 'success' });
  expect(out.thrown).toMatchObject({ status: 'error', error: { code: 'tool-failed' } });
  expect(out.cancelled).toMatchObject({ status: 'error', error: { code: 'cancelled' } });
  expect(out.timedOut).toMatchObject({ status: 'error', error: { code: 'timeout' } });
});

test('a result over the 64 MiB message limit → result-not-sent, and the Port keeps working', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const out = await serviceWorker.evaluate(async (url) => {
    const { remote, issues } = await e2e.remote(url);
    const tooBig = await remote.execute('result_of', { kind: 'big-64mb' }).result;
    const next = await remote.execute('add', { a: 2, b: 3 }).result;
    remote.destroy();
    return { tooBig, next, issues };
  }, url);

  expect(out.tooBig).toMatchObject({
    status: 'error',
    error: { code: 'result-not-sent', retriable: false, cause: { message: expect.stringContaining('64') } },
  });
  expect(out.next).toMatchObject({ status: 'success' });
  expect(out.issues).toEqual([]);
});

test('a tool that navigates its own document: navigated arrives before channel-closed (S12)', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const out = await serviceWorker.evaluate(async (url) => {
    const { remote, issues, log } = await e2e.remote(url);
    await remote.ready;
    const result = await remote.execute('navigate', { mode: 'cross', returnAfterMs: 3000 }).result;
    // Wait for the Port to close after the navigation.
    for (let i = 0; i < 100 && !log.includes('(disconnect)'); i++) await new Promise((r) => setTimeout(r, 20));
    const after = await remote.execute('echo', {}).result;
    return { result, issues, log, support: remote.support, after };
  }, url);

  expect(out.result).toEqual({ status: 'navigated' });
  expect(out.log.indexOf('result')).toBeGreaterThan(-1);
  expect(out.log.indexOf('result')).toBeLessThan(out.log.indexOf('(disconnect)'));
  expect(out.issues).toEqual(['channel-closed']);
  expect(out.support).toMatchObject({ supported: false, issue: { code: 'channel-closed' } });
  expect(out.after).toMatchObject({ status: 'error', error: { code: 'channel-closed', retriable: false } });
  await page.waitForURL('**/landing.html');
});

test('a tab without the content script reports no-receiver', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  // The content script matches only http://localhost/*.
  const url = `${OTHER_ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const out = await serviceWorker.evaluate(async (url) => {
    const { remote, issues } = await e2e.remote(url, { channelTimeoutMs: 2_000 });
    const started = Date.now();
    await remote.ready;
    const result = await remote.execute('echo', {}).result;
    return { support: remote.support, issues, result, ms: Date.now() - started };
  }, url);

  expect(out.support).toMatchObject({ supported: false, issue: { code: 'no-receiver' } });
  expect(out.issues).toEqual(['no-receiver']);
  expect(out.result).toMatchObject({ status: 'error', error: { code: 'no-receiver' } });
  // The Port closes at once ("Receiving end does not exist"); no need to wait for the timeout.
  expect(out.ms).toBeLessThan(2_000);
});
