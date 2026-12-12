// S14-S20: programmatic injection by tab id, without a content script in the manifest. What happens to
// `scripting.executeScript` when the tab is in the background, discarded or navigating, and what does `activeTab` cover?
// S16 (frozen tabs) and S19 (service worker lifetime) are not here: Playwright keeps every page visible and every
// worker attached to a debugger. They were measured by hand in a plain Chrome, see docs/05.
import type { BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { expect, ORIGIN, OTHER_ORIGIN, pageReady, record, test } from '../fixtures.ts';
import { prepareCoreExtension } from '../library.ts';

const url = `${ORIGIN}/imperative.html`;

/** Runs in the service worker: settles as the call does, or as `pending` after `ms`. */
const HELPERS = `
  self.outcome = async (promise, ms = 3000) => {
    const started = Date.now();
    const settled = await Promise.race([
      Promise.resolve(promise).then((value) => ({ value: value ?? null }), (e) => ({ error: e?.message ?? String(e) })),
      new Promise((r) => setTimeout(() => r({ pending: true }), ms)),
    ]);
    return { ...settled, ms: Date.now() - started };
  };
  self.run = (target, func, args = []) => chrome.scripting.executeScript({ target, func, args });
`;
type Outcome = { value?: unknown; error?: string; pending?: true; ms: number };
type Sw = {
  outcome(promise: unknown, ms?: number): Promise<Outcome>;
  run(
    target: chrome.scripting.InjectionTarget,
    func: (...args: never[]) => unknown,
    args?: unknown[],
  ): Promise<unknown>;
};
declare const WebMCPConsumer: typeof import('../../src/iife');

async function setup(
  launch: (o: { path: string }) => Promise<{
    context: BrowserContext;
    serviceWorker: Worker;
  }>,
): Promise<{ page: Page; front: Page; serviceWorker: Worker; tabId: number }> {
  const path = await prepareCoreExtension(({ content_scripts: _, ...manifest }) => manifest);
  const { context, serviceWorker } = await launch({ path });
  await serviceWorker.evaluate(HELPERS);
  const page = await context.newPage();
  await page.goto(url);
  await pageReady(page);
  const tabId = await serviceWorker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]!.id!, url);
  const front = await context.newPage();
  await front.goto(`${ORIGIN}/landing.html`);
  await serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await chrome.tabs.update(tab!.id!, { active: true });
  }, `${ORIGIN}/landing.html`);
  return { page, front, serviceWorker, tabId };
}

test('S14: a background tab runs tools by tab id', async ({ launchWithExtension }, testInfo) => {
  const { serviceWorker, tabId } = await setup(launchWithExtension);
  const out = await serviceWorker.evaluate(async (tabId) => {
    const sw = self as unknown as Sw;
    const tab = await chrome.tabs.get(tabId);
    await chrome.scripting.executeScript({ target: { tabId }, files: ['webmcp-consumer.iife.js'] });
    const call = await sw.outcome(
      sw.run({ tabId }, async () => {
        const started = performance.now();
        const webmcp = WebMCPConsumer.createWebMCP();
        await webmcp.ready;
        const ready = Math.round(performance.now() - started);
        const result = await webmcp.execute('add', { a: 1, b: 2 }).result;
        const raf = await Promise.race([
          new Promise((r) => requestAnimationFrame(() => r('fired'))),
          new Promise((r) => setTimeout(() => r('did not fire in 1 s'), 1000)),
        ]);
        return { visibility: document.visibilityState, hasFocus: document.hasFocus(), ready, result, raf };
      }),
      10_000,
    );
    const after = await chrome.tabs.get(tabId);
    return { active: tab.active, frozen: tab.frozen, call, activeAfter: after.active };
  }, tabId);
  await record(testInfo, 's14-background', out);
  expect(out.activeAfter).toBe(false);
  expect(out.call.value).toMatchObject([{ frameId: 0, result: { result: { status: 'success' } } }]);
});

test('S15: a discarded tab', async ({ launchWithExtension }, testInfo) => {
  const { serviceWorker, tabId } = await setup(launchWithExtension);
  const out = await serviceWorker.evaluate(async (tabId) => {
    const sw = self as unknown as Sw;
    const replaced: number[][] = [];
    chrome.tabs.onReplaced.addListener((added, removed) => replaced.push([added, removed]));
    const discard = await sw.outcome(chrome.tabs.discard(tabId));
    await new Promise((r) => setTimeout(r, 500));
    const tabs = (await chrome.tabs.query({})).map(({ id, discarded, status, active, url }) => ({
      id,
      discarded,
      status,
      active,
      url,
    }));
    const id = tabs.find((t) => t.discarded)?.id ?? tabId;
    const inject = await sw.outcome(sw.run({ tabId: id }, () => document.readyState));
    const afterInject = await chrome.tabs.get(id);
    const reload = await sw.outcome(chrome.tabs.reload(id));
    await new Promise((r) => setTimeout(r, 1500));
    const afterReload = await chrome.tabs.get(id);
    const again = await sw.outcome(sw.run({ tabId: id }, () => document.readyState));
    return {
      tabId,
      discard,
      replaced,
      tabs,
      inject,
      afterInject: { discarded: afterInject.discarded, status: afterInject.status },
      reload,
      afterReload: { discarded: afterReload.discarded, status: afterReload.status, active: afterReload.active },
      again,
    };
  }, tabId);
  await record(testInfo, 's15-discarded', out);
  // The tab gets a new id, and Chrome blames permissions although the host permission is there.
  expect(out.replaced).toHaveLength(1);
  expect(out.inject.error).toContain('Cannot access contents of the page');
  expect(out.afterReload).toEqual({ discarded: false, status: 'complete', active: false });
  expect(out.again.value).toMatchObject([{ result: 'complete' }]);
});

test('S17: a navigation while executeScript waits, and a stale document id', async ({
  launchWithExtension,
}, testInfo) => {
  const { page, serviceWorker, tabId } = await setup(launchWithExtension);
  const out = await serviceWorker.evaluate(async (tabId) => {
    const sw = self as unknown as Sw;
    const [first] = (await sw.run({ tabId }, () => location.href)) as { documentId: string; frameId: number }[];
    const documentId = first!.documentId;
    const waiting = sw.run({ tabId }, () => new Promise((r) => setTimeout(() => r('late'), 8000)));
    const navigated = chrome.tabs.reload(tabId);
    const during = await sw.outcome(waiting, 9000);
    await navigated;
    await new Promise((r) => setTimeout(r, 500));
    const thrown = await sw.outcome(
      sw.run({ tabId }, () => {
        throw new Error('boom');
      }),
    );
    const stale = await sw.outcome(sw.run({ tabId, documentIds: [documentId] }, () => 'ran'));
    const [next] = (await sw.run({ tabId }, () => 1)) as { documentId: string }[];
    return { first, during, thrown, stale, sameId: next!.documentId === documentId };
  }, tabId);
  await page.close();
  const closed = await serviceWorker.evaluate(
    async (tabId) => (self as unknown as Sw).outcome((self as unknown as Sw).run({ tabId }, () => 1)),
    tabId,
  );
  await record(testInfo, 's17-navigation', { ...out, closed });
  // No rejection: a navigation and a `func` that throws both give `null`.
  expect(out.during.value).toMatchObject([{ result: null }]);
  expect(out.thrown.value).toMatchObject([{ result: null }]);
  expect(out.stale.error).toMatch(/^No document with id/);
  expect(closed.error).toMatch(/^No tab with id/);
});

/** Clicks the extension's toolbar icon on the tab whose URL contains `part`. */
async function clickAction(cdp: CDPSession, extensionId: string, part: string): Promise<void> {
  // `Extensions.triggerAction` is newer than Playwright's protocol types.
  const send = cdp.send.bind(cdp) as (method: string, params: object) => Promise<unknown>;
  const { targetInfos } = (await send('Target.getTargets', { filter: [{ type: 'tab' }] })) as {
    targetInfos: { targetId: string; url: string }[];
  };
  const targetId = targetInfos.find((target) => target.url.includes(part))?.targetId;
  await send('Extensions.triggerAction', { id: extensionId, targetId });
}

for (const opens of ['onClicked', 'openPanelOnActionClick'] as const) {
  test(`S18: what activeTab covers after a click (${opens})`, async ({ launchWithExtension }, testInfo) => {
    const path = await prepareCoreExtension(({ content_scripts: _, host_permissions: __, ...manifest }) => ({
      ...manifest,
      permissions: ['scripting', 'activeTab', 'tabs', 'sidePanel'],
      action: {},
      side_panel: { default_path: 'manifest.json' },
    }));
    const { context, serviceWorker, extensionId } = await launchWithExtension({
      path,
      args: ['--enable-unsafe-extension-debugging'],
    });
    await serviceWorker.evaluate(HELPERS);
    await serviceWorker.evaluate(
      (openPanelOnActionClick) => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick }),
      opens === 'openPanelOnActionClick',
    );
    const page = await context.newPage();
    await page.goto(url);
    const tabId = await serviceWorker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]!.id!, url);
    const probe = (id = tabId) =>
      serviceWorker.evaluate(async (id) => {
        const sw = self as unknown as Sw;
        const { value } = await sw.outcome(sw.run({ tabId: id }, () => 1));
        return value !== undefined;
      }, id);

    const activate = (id: number) => serviceWorker.evaluate((id) => chrome.tabs.update(id, { active: true }), id);
    const cdp = await context.browser()!.newBrowserCDPSession();
    const before = await probe();
    await clickAction(cdp, extensionId, 'imperative');
    await page.waitForTimeout(500);
    const panels = await serviceWorker.evaluate(
      async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL' as never] })).length,
    );
    const afterClick = await probe();
    const front = await context.newPage();
    await front.goto(`${ORIGIN}/landing.html`);
    const frontId = await serviceWorker.evaluate(
      async () => (await chrome.tabs.query({})).find((tab) => tab.url?.includes('landing'))!.id!,
    );
    await activate(frontId);
    const inBackground = await probe();
    const otherTab = await probe(frontId);
    await page.reload();
    const afterReload = await probe();
    await page.goto(`${OTHER_ORIGIN}/imperative.html`);
    const otherOrigin = await probe();
    await page.goto(url);
    // The icon belongs to the active tab.
    await activate(tabId);
    await clickAction(cdp, extensionId, 'imperative');
    await page.waitForTimeout(300);
    const again = await probe();
    await activate(frontId);
    const newId = await serviceWorker.evaluate(async (tabId) => {
      const tab = await chrome.tabs.discard(tabId);
      await chrome.tabs.reload(tab!.id!);
      await new Promise((r) => setTimeout(r, 1000));
      return tab!.id!;
    }, tabId);
    const afterDiscard = await probe(newId);

    const out = {
      before,
      panels,
      afterClick,
      inBackground,
      otherTab,
      afterReload,
      otherOrigin,
      again,
      afterDiscard,
    };
    await record(testInfo, `s18-active-tab-${opens}`, out);
    const granted = opens === 'onClicked';
    expect(out).toEqual({
      before: false,
      panels: granted ? 0 : 1,
      afterClick: granted,
      inBackground: granted,
      otherTab: false,
      afterReload: granted,
      otherOrigin: false,
      again: granted,
      afterDiscard: false,
    });
  });
}

test('S20: after the extension reloads, an open page gives it a new isolated world', async ({
  launchWithExtension,
}, testInfo) => {
  const path = await prepareCoreExtension(({ content_scripts: _, ...manifest }) => manifest);
  const { context, serviceWorker } = await launchWithExtension({
    path,
    args: ['--enable-unsafe-extension-debugging'],
  });
  const page = await context.newPage();
  await page.goto(url);
  /** Reads the mark in the page, then sets it. */
  const mark = (worker: Worker, value: string) =>
    worker.evaluate(
      async ([url, value]) => {
        const [tab] = await chrome.tabs.query({ url });
        const [frame] = await chrome.scripting.executeScript({
          target: { tabId: tab!.id! },
          args: [value],
          func: (value: string) => {
            const world = globalThis as { mark?: string };
            const before = world.mark ?? 'none';
            world.mark = value;
            return before;
          },
        });
        return frame!.result;
      },
      [url, value] as const,
    );
  const first = await mark(serviceWorker, 'a');
  const second = await mark(serviceWorker, 'b');
  const cdp = await context.browser()!.newBrowserCDPSession();
  const restarted = context.waitForEvent('serviceworker');
  await (cdp.send as (method: string, params: object) => Promise<unknown>).call(cdp, 'Extensions.loadUnpacked', {
    path,
  });
  const afterReload = await mark(await restarted, 'c');
  await record(testInfo, 's20-extension-reload', { first, second, afterReload });
  expect({ first, second, afterReload }).toEqual({ first: 'none', second: 'a', afterReload: 'none' });
});
