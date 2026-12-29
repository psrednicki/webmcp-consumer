// /validate on the schemas real pages give: valid input passes, and a mismatch that Chrome lets through is caught.
import type { JsonObject } from '../src/index';
import { expect, ORIGIN, pageReady, test } from './fixtures.ts';
import { injectLibrary } from './library.ts';

// The built library, like every e2e test. A computed path, so `pnpm typecheck` does not need a build.
const VALIDATE_URL = new URL('../dist/validate/index.js', import.meta.url).href;

for (const { path, name, valid, invalid, problem } of [
  { path: 'imperative', name: 'add', valid: { a: 1, b: 2 }, invalid: { a: '1', b: 2 }, problem: '- /a: ' },
  {
    path: 'declarative-fields',
    name: 'probe',
    valid: { note: 'hi', time: '14:30', 'datetime-local': '2026-12-24T14:30' },
    invalid: { note: ['hi'], time: '14:30' },
    problem: '- /note: ',
  },
]) {
  test(`validateInput agrees with the tool ${name} (${path})`, async ({ page, cft }) => {
    test.skip(cft.newApi === true && path === 'declarative-fields', 'The new API alone lists no form tools');
    const { validateInput }: typeof import('../src/validate/index') = await import(VALIDATE_URL);
    await page.goto(`${ORIGIN}/${path}.html`);
    await pageReady(page);
    await injectLibrary(page);
    const tools = await page.evaluate(async () => {
      window.webmcp = window.WebMCPConsumer.createWebMCP();
      await window.webmcp.ready;
      return window.webmcp.tools;
    });
    const tool = tools.find((candidate) => candidate.name === name)!;
    expect(tool.inputSchema).toBeDefined();
    // `unknown`: Playwright's types cannot unwrap the recursive `JsonObject`.
    const run = (input: unknown) =>
      page.evaluate(([id, value]) => window.webmcp?.execute(id, value as JsonObject).result, [tool.id, input] as const);

    expect(validateInput(tool, valid)).toBeNull();
    expect(await run(valid)).toMatchObject({ status: 'success' });
    expect(validateInput(tool, invalid)).toMatchObject({
      code: 'invalid-input',
      message: expect.stringContaining(problem),
    });
    // A script tool gets the bad input anyway: the browser does not check it.
    if (name === 'add') expect(await run(invalid)).toMatchObject({ status: 'success', data: { sum: '12' } });
  });
}
