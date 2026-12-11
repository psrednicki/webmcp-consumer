// S6: what executeTool returns for unusual and very large results.
import { ORIGIN, pageReady, record, test } from '../fixtures.ts';

const kinds = [
  'undefined',
  'null',
  'string',
  'json-string',
  'number',
  'boolean',
  'array',
  'object',
  'date',
  'map',
  'function',
  'object-with-function',
  'bigint',
  'symbol',
  'cyclic',
  'nan',
  'error',
  'rejected',
  'big-1mb',
  'big-16mb',
  'big-64mb',
];

test('S6: executeTool results for unusual return values', async ({ context }, testInfo) => {
  test.setTimeout(180_000);
  const results: Record<string, unknown> = {};
  // One page per kind: some values crash the renderer on some versions.
  for (const kind of kinds) {
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/imperative.html`);
    await pageReady(page);
    results[kind] = await page
      .evaluate(async (kind) => {
        const mc = document.modelContext!;
        const tool = (await mc.getTools()).find((t) => t.name === 'result_of')!;
        const started = performance.now();
        try {
          const value = await mc.executeTool(tool, { kind });
          return {
            type: value === null ? 'null' : typeof value,
            length: typeof value === 'string' ? value.length : undefined,
            head: typeof value === 'string' ? value.slice(0, 80) : value,
            ms: Math.round(performance.now() - started),
          };
        } catch (e) {
          return { error: `${(e as Error).name}: ${(e as Error).message}` };
        }
      }, kind)
      .catch((e: Error) => ({ crashed: e.message.split('\n')[0] }));
    await page.close().catch(() => {});
  }
  await record(testInfo, 's06-results', results);
});
