// S8: exact chrome.runtime.lastError / rejection messages for common integration mistakes.
// S9: does an executeScript probe (ISOLATED world) see a global set by the content script?
import { expect, inContentScript, ORIGIN, OTHER_ORIGIN, pageReady, record, test } from '../fixtures.ts';

type Captured = { ok: boolean; value?: unknown; message?: string; name?: string; lastError?: string | null };
type Sw = { capture(fn: () => unknown): Promise<Captured> };

test('S8: chrome error messages', async ({ launchWithExtension }, testInfo) => {
  const { context, serviceWorker } = await launchWithExtension();
  const covered = await context.newPage();
  await covered.goto(`${ORIGIN}/imperative.html`);
  await pageReady(covered);
  const uncovered = await context.newPage(); // no host permission, no content script
  await uncovered.goto(`${OTHER_ORIGIN}/landing.html`);
  const restricted = await context.newPage();
  await restricted.goto('chrome://version').catch(() => {});

  const out = await serviceWorker.evaluate(
    async ({ other }) => {
      const sw = self as unknown as Sw;
      const [tab127] = await chrome.tabs.query({ url: `${other}/*` });
      const [tabChrome] = await chrome.tabs.query({ url: 'chrome://version/*' });
      const probe = () => 1;
      return {
        sendMessageNoReceiver: await sw.capture(() => chrome.tabs.sendMessage(tab127!.id!, { hi: 1 })),
        executeScriptNoHostPermission: await sw.capture(() =>
          chrome.scripting.executeScript({ target: { tabId: tab127!.id! }, func: probe }),
        ),
        executeScriptChromeUrl: await sw.capture(() =>
          chrome.scripting.executeScript({ target: { tabId: tabChrome!.id! }, func: probe }),
        ),
        tabsGetMissing: await sw.capture(() => chrome.tabs.get(999_999)),
        sendMessageMissingTab: await sw.capture(() => chrome.tabs.sendMessage(999_999, { hi: 1 })),
        executeScriptMissingTab: await sw.capture(() =>
          chrome.scripting.executeScript({ target: { tabId: 999_999 }, func: probe }),
        ),
        tab127Url: tab127?.url ?? null,
        tabChromeUrl: tabChrome?.url ?? null,
      };
    },
    { other: OTHER_ORIGIN },
  );

  // Extension context invalidated: reload the extension, then use the orphaned content script.
  await inContentScript(covered, 'connect');
  await serviceWorker.evaluate(() => chrome.runtime.reload()).catch(() => {});
  await covered.waitForTimeout(1000);
  const afterReload = {
    runtime: await inContentScript(covered, 'runtimeId'),
    sendMessage: await inContentScript(covered, 'sendMessage'),
    openPortPostMessage: await inContentScript(covered, 'portPost'),
  };
  await record(testInfo, 's08-chrome-errors', { ...out, afterReload });
  expect(out.sendMessageNoReceiver.ok).toBe(false);
});

test('S9: executeScript probe sees the content script global (ISOLATED world)', async ({
  launchWithExtension,
}, testInfo) => {
  const { context, serviceWorker } = await launchWithExtension();
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  const fromContentScript = await inContentScript(page, 'marker');
  const out = await serviceWorker.evaluate(async (origin) => {
    const [tab] = await chrome.tabs.query({ url: `${origin}/*` });
    const read = () => (globalThis as Record<string, unknown>).__webmcpSpikeMarker ?? null;
    const [isolated] = await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: read });
    const [main] = await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: read, world: 'MAIN' });
    return { isolated: isolated?.result ?? null, main: main?.result ?? null };
  }, ORIGIN);
  const mainWorld = await page.evaluate(() => (globalThis as Record<string, unknown>).__webmcpSpikeMarker ?? null);
  await record(testInfo, 's09-marker', { fromContentScript, ...out, pageEvaluate: mainWorld });
  expect(out.isolated).not.toBeNull();
  expect(out.main).toBeNull();
});
