// S3: executeTool from another document while the tool navigates its own document.
// S12: a navigating tool called from its own document (main world and content script); pagehide timing.
import { expect, inContentScript, ORIGIN, pageReady, record, test } from '../fixtures.ts';

const cases = [
  { mode: 'cross', returnAfterMs: 3000 },
  { mode: 'cross', returnAfterMs: 0 },
  { mode: 'hash', returnAfterMs: 3000 },
  { mode: 'push', returnAfterMs: 3000 },
  { mode: 'newtab', returnAfterMs: 3000 },
  { mode: 'reload', returnAfterMs: 3000 },
];

for (const { mode, returnAfterMs } of cases) {
  test(`S3: top frame calls iframe tool that navigates (${mode}, returns after ${returnAfterMs} ms)`, async ({
    page,
  }, testInfo) => {
    await page.goto(`${ORIGIN}/iframe-same.html`);
    await pageReady(page);
    await page.waitForFunction(
      () => (document.getElementById('child') as HTMLIFrameElement).contentWindow?.spike?.ready,
    );
    const out = await page.evaluate(
      async ([mode, returnAfterMs]) => {
        const mc = document.modelContext!;
        const tool = (await mc.getTools()).find((t) => t.name === 'frame_navigate')!;
        const started = performance.now();
        const outcome = await Promise.race([
          mc.executeTool(tool, { mode, returnAfterMs }).then(
            (value) => ({ settled: 'resolved', value, type: value === null ? 'null' : typeof value }),
            (e: Error) => ({ settled: 'rejected', name: e.name, message: e.message }),
          ),
          new Promise((r) => setTimeout(() => r({ settled: 'pending after 10 s' }), 10_000)),
        ]);
        return { mode, returnAfterMs, ms: Math.round(performance.now() - started), outcome, log: window.spike.log };
      },
      [mode, returnAfterMs] as const,
    );
    await record(testInfo, `s03-${mode}-${returnAfterMs}`, out);
  });
}

test('S12: main-world caller in the navigating document', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  const error = await page
    .evaluate(async () => {
      const mc = document.modelContext!;
      const tool = (await mc.getTools()).find((t) => t.name === 'navigate')!;
      const value = await mc.executeTool(tool, { mode: 'cross', returnAfterMs: 3000 });
      return { value };
    })
    .then(
      (v) => ({ resolved: v }),
      (e: Error) => ({ rejected: e.message.split('\n')[0] }),
    );
  await page.waitForURL('**/landing.html');
  await record(testInfo, 's12-main-world', error);
  expect(error).toHaveProperty('rejected');
});

test('S12: content-script caller in the navigating document reports pagehide over a Port', async ({
  launchWithExtension,
}, testInfo) => {
  const { context, serviceWorker } = await launchWithExtension();
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  const read = () => serviceWorker.evaluate(() => (self as unknown as { spikeEvents: unknown[] }).spikeEvents);
  const pagehide = expect.objectContaining({ event: 'pagehide' });
  // Connect the Port first: the navigation can win a race against a Port that is still connecting.
  await inContentScript(page, 'execute', { name: 'echo', input: {} });
  await expect.poll(read).toContainEqual(expect.objectContaining({ event: 'execute-settled' }));
  const call = inContentScript(page, 'execute', {
    name: 'navigate',
    input: { mode: 'cross', returnAfterMs: 3000 },
  }).then(
    (v) => ({ resolved: v }),
    (e: Error) => ({ rejected: e.message.split('\n')[0] }),
  );
  await page.waitForURL('**/landing.html');
  const caller = await call;
  await expect.poll(read).toContainEqual(pagehide);
  const events = await read();
  await record(testInfo, 's12-content-script', { caller, events });
});
