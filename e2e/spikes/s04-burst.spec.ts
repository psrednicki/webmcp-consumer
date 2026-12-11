// S4: toolchange bursts, waitForToolsUntil, and whether consumers can see readiness.
import { ORIGIN, pageReady, record, test } from '../fixtures.ts';

test('S4: 50 registrations at once inside waitForToolsUntil', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const mc = document.modelContext;
    const w = window as unknown as { s4: { events: number[]; snapshots: { t: number; n: number }[] } };
    w.s4 = { events: [], snapshots: [] };
    if (!mc) return;
    mc.addEventListener('toolchange', () => w.s4.events.push(Math.round(performance.now())));
    let last = -1;
    const poll = async () => {
      const n = (await mc.getTools()).length;
      if (n !== last) w.s4.snapshots.push({ t: Math.round(performance.now()), n });
      last = n;
      if (performance.now() < 6000) setTimeout(poll, 10);
    };
    poll();
  });
  await page.goto(`${ORIGIN}/burst.html?count=50&delay=1500`);
  await pageReady(page);
  await page.waitForTimeout(1000);
  const out = await page.evaluate(() => {
    const w = window as unknown as { s4: { events: number[]; snapshots: { t: number; n: number }[] } };
    const mc = document.modelContext!;
    const proto = Object.getPrototypeOf(mc);
    return {
      hasWaitForToolsUntil: window.hasWaitForToolsUntil,
      toolchangeCount: w.s4.events.length,
      firstEvent: w.s4.events[0],
      lastEvent: w.s4.events.at(-1),
      snapshots: w.s4.snapshots,
      pageLog: window.spike.log.filter((e) => !e.event.startsWith('event:') && e.event !== 'registered'),
      modelContextMembers: Object.getOwnPropertyNames(proto),
    };
  });
  await record(testInfo, 's04-burst', out);
});
