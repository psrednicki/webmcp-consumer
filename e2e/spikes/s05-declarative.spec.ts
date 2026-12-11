// S5: can declarative tools be told apart from imperative ones? Declarative execution results.
import { ORIGIN, pageReady, record, test } from '../fixtures.ts';

test('S5: declarative vs imperative Tool objects and results', async ({ page }, testInfo) => {
  // Caller is the top document; declarative.html runs in a same-origin iframe so navigation does not tear down the caller.
  await page.goto(`${ORIGIN}/landing.html`);
  await page.evaluate(async () => {
    const iframe = document.createElement('iframe');
    iframe.id = 'decl';
    iframe.src = 'declarative.html';
    document.body.append(iframe);
    await new Promise((r) => iframe.addEventListener('load', r));
  });
  const frame = page.frame({ url: /declarative\.html/ })!;
  await pageReady(frame as unknown as import('@playwright/test').Page);
  await frame.evaluate(() =>
    window.spike.register({ name: 'imperative_one', description: 'Imperative.', execute: () => 'imp' }),
  );
  const out = await page.evaluate(async () => {
    const mc = document.modelContext!;
    const tools = await mc.getTools();
    const iframeWin = (document.getElementById('decl') as HTMLIFrameElement).contentWindow as Window;
    const describe = (iframeWin as Window).spike.describe;
    const described = Object.fromEntries(tools.map((t) => [t.name, describe(t)]));
    const run = async (name: string, input: object, ms = 5000) => {
      const tool = tools.find((t) => t.name === name)!;
      const started = performance.now();
      try {
        const value = await mc.executeTool(tool, input, { signal: AbortSignal.timeout(ms) });
        return { value, type: value === null ? 'null' : typeof value, ms: Math.round(performance.now() - started) };
      } catch (e) {
        return { error: `${(e as Error).name}: ${(e as Error).message}`, ms: Math.round(performance.now() - started) };
      }
    };
    const book = await run('book_table', { guests: 2, date: '2026-12-24' });
    const contact = await run('contact_us', { message: 'hi' }, 3000);
    const search = await run('search_site', { q: 'shoes' });
    return { described, book, contact, search, frameLog: (iframeWin as Window).spike?.log ?? 'navigated away' };
  });
  await record(testInfo, 's05-declarative', out);
});
