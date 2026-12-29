// S15: the new WebMCP API (`window.toolManager`, `ToolSource`, `Tool.execute()`) as a consumer sees it, from the page
// and from an extension's ISOLATED world. Raw API, no library. Results: docs/09.
// Chrome 162+ with `--enable-features=WebMCPv2`; the API is still changing, so most observations are only recorded.
import type { Page, Worker } from '@playwright/test';
import { expect, ORIGIN, OTHER_ORIGIN, record, test } from '../fixtures.ts';

type AnyTool = {
  name: string;
  title: string;
  description: string;
  source: Window | null;
  origin: string;
  inputSchema: object | null;
  annotations: object | null;
  execute(input?: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
};
type AnyToolSource = EventTarget & { source: Window; tools: readonly AnyTool[] };
type V2Page = {
  register(name: string, execute?: (input: never, client: never) => unknown, nlp?: object | null): Promise<void>;
  unregister(name: string): void;
  sleep(ms: number): Promise<void>;
  log: unknown[];
  ready: boolean;
};
declare global {
  var ToolSource: new (source: Window, options?: { fromOrigins?: string[]; signal?: AbortSignal }) => AnyToolSource;
  var v2: V2Page;
}

const V2 = 'WebMCPv2';
const BOTH = 'WebMCP,WebMCPv2';

test.beforeEach(({ cft }) => {
  test.skip(Number.parseInt(cft.buildId, 10) < 162, 'Chrome 162 adds the new API');
});

type Run = <A, T>(fn: (arg: A) => T | Promise<T>, arg?: A) => Promise<T>;

/** Runs `fn` in the ISOLATED world of the tab showing `page`, through `scripting.executeScript`. */
function isolated(page: Page, serviceWorker: Worker): Run {
  return async (fn, arg) => {
    const code = `(async () => {
      const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === ${JSON.stringify(page.url())});
      const [out] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: ${fn.toString()}, args: [${JSON.stringify(arg ?? null)}],
      });
      return out.result;
    })()`;
    return serviceWorker.evaluate(code) as never;
  };
}

/** Opens `path` with the given features; `run.page` and `run.isolated` evaluate in the two worlds. */
type Launch = (options: { flag: boolean; args: string[]; bfcache?: boolean }) => Promise<{
  context: { newPage(): Promise<Page> };
  serviceWorker: Worker;
}>;
async function open(launch: Launch, features: string, path: string, bfcache = false) {
  const { context, serviceWorker } = await launch({ flag: false, args: [`--enable-features=${features}`], bfcache });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}${path}`);
  await page.waitForLoadState();
  const inPage: Run = (fn, arg) => page.evaluate(fn as never, arg as never) as never;
  return { page, serviceWorker, worlds: { page: inPage, isolated: isolated(page, serviceWorker) } };
}
const loaded = (page: Page) => page.waitForFunction(() => globalThis.v2?.ready === true);

for (const features of ['WebMCP', V2, BOTH, 'experimental-web-platform-features']) {
  test(`S15a surface with ${features}`, async ({ launchWithExtension }, info) => {
    const experimental = features.startsWith('experimental') ? ['--enable-experimental-web-platform-features'] : [];
    const { worlds } = await open(
      (options) => launchWithExtension({ ...options, args: experimental.length ? experimental : options.args }),
      features,
      '/landing.html',
    );
    const probe = () => ({
      modelContext: 'modelContext' in document,
      toolManager: 'toolManager' in window,
      ToolSource: 'ToolSource' in window,
      Tool: 'Tool' in window,
      execute: 'Tool' in window && 'execute' in (window as never as { Tool: { prototype: object } }).Tool.prototype,
      ToolExecutionError: 'ToolExecutionError' in window,
      ToolActivatedEvent: 'ToolActivatedEvent' in window,
      managerIsEventTarget: (window as never as { toolManager?: unknown }).toolManager instanceof EventTarget,
      sourceMembers: 'ToolSource' in window ? Object.getOwnPropertyNames(ToolSource.prototype) : [],
      policies: (document as never as { featurePolicy: { features(): string[] } }).featurePolicy
        .features()
        .filter((f) => f.startsWith('tool')),
    });
    const out = { page: await worlds.page(probe), isolated: await worlds.isolated(probe) };
    await record(info, `s15a-surface-${features}`, out);
    expect(out.isolated).toEqual(out.page);
    expect(out.page.ToolSource).toBe(features !== 'WebMCP');
  });
}

test('S15b first fill: delay, completeness, empty pages, busy main thread', async ({ launchWithExtension }, info) => {
  const names = Array.from({ length: 50 }, (_, i) => `t${String(i).padStart(2, '0')}`).join();
  const { page, worlds } = await open(launchWithExtension, V2, `/v2.html?tools=${names}`);
  await loaded(page);
  await page.evaluate(
    async ([same, cross]) => {
      for (const [id, src] of [
        ['same', `${same}/v2.html?tools=a,b`],
        ['cross', `${cross}/v2.html?tools=a,b&expose=${same}`],
        ['empty', `${same}/v2.html`],
      ]) {
        const iframe = Object.assign(document.createElement('iframe'), { id, src });
        document.body.append(iframe);
        await new Promise((resolve) => iframe.addEventListener('load', resolve));
      }
    },
    [ORIGIN, OTHER_ORIGIN],
  );
  await page.waitForTimeout(300);
  const measure = async (other: string) => {
    const child = (id: string) => (document.getElementById(id) as HTMLIFrameElement).contentWindow as Window;
    const wait = async (target: Window, ms: number, busy = 0) => {
      const signal = new AbortController();
      const t0 = performance.now();
      const source = new ToolSource(target, { fromOrigins: [other], signal: signal.signal });
      const atStart = source.tools.length;
      const order: string[] = [];
      let changes = 0;
      let first: { ms: number; tools: number } | null = null;
      source.addEventListener('change', () => {
        changes++;
        order.push('change');
        first ??= { ms: Math.round((performance.now() - t0) * 10) / 10, tools: source.tools.length };
      });
      if (busy) {
        for (const d of [0, 10, 50, 100]) setTimeout(() => order.push(`timer ${d}`), d);
        // The same 100 ms as a chain: the blocked time counts for one link only.
        let chain = Promise.resolve();
        for (let i = 0; i < 5; i++) chain = chain.then(() => new Promise((resolve) => setTimeout(resolve, 20)));
        void chain.then(() => order.push('chain 5x20'));
        const end = performance.now() + busy;
        while (performance.now() < end);
      }
      await new Promise((resolve) => setTimeout(resolve, ms));
      signal.abort();
      // Chrome keeps the tools of a tracked frame: let it forget them, or the next source starts from that copy.
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { atStart, first: first as { ms: number; tools: number } | null, changes, order };
    };
    const summary = async (target: Window) => {
      const runs = [];
      for (let i = 0; i < 15; i++) runs.push(await wait(target, 60));
      const times = runs.map((r) => r.first?.ms ?? -1).sort((a, b) => a - b);
      return {
        atStart: [...new Set(runs.map((r) => r.atStart))],
        firstTools: [...new Set(runs.map((r) => r.first?.tools ?? null))],
        changes: [...new Set(runs.map((r) => r.changes))],
        ms: { min: times[0], median: times[7], max: times[14] },
      };
    };
    return {
      own: await summary(window),
      same: await summary(child('same')),
      cross: await summary(child('cross')),
      empty: await summary(child('empty')),
      busyOwn: (await wait(window, 300, 300)).order,
      busyCross: (await wait(child('cross'), 300, 300)).order,
    };
  };
  const out = {
    page: await worlds.page(measure, OTHER_ORIGIN),
    isolated: await worlds.isolated(measure, OTHER_ORIGIN),
  };
  await record(info, 's15b-first-fill', out);
  expect(out.isolated.own).toMatchObject({ atStart: [0], firstTools: [50] });
  expect(out.isolated.empty).toMatchObject({ changes: [0] });
});

test('S15b a source created at document start, on a page that registers while it loads', async ({
  launchWithExtension,
}, info) => {
  const { page } = await open(launchWithExtension, V2, '/landing.html');
  await page.addInitScript(() => {
    if (!('ToolSource' in window)) return;
    const t0 = performance.now();
    const source = new ToolSource(window);
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    source.addEventListener('change', () => {
      seen.push(`${Math.round(performance.now() - t0)} ms ${document.readyState}: ${source.tools.map((t) => t.name)}`);
    });
  });
  await page.goto(`${ORIGIN}/v2.html?tools=a,b`);
  await loaded(page);
  await page.evaluate(async () => {
    await v2.sleep(150);
    await v2.register('late');
    await v2.sleep(50);
  });
  await record(
    info,
    's15b-document-start',
    await page.evaluate(() => (globalThis as never as { seen: string[] }).seen),
  );
});

test('S15c frame coverage: ToolSource per window.frames against getTools()', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, BOTH, '/v2.html?tools=top');
  await loaded(page);
  await page.evaluate(
    async ([same, cross]) => {
      const url = (origin: string, name: string, extra = '') => `${origin}/v2.html?tools=${name}${extra}`;
      const add = async (parent: Node, tag: string, props: Record<string, string>) => {
        const el = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
        const done = new Promise((resolve) => el.addEventListener('load', resolve));
        parent.appendChild(el);
        await done;
        return el;
      };
      const host = (mode: ShadowRootMode) =>
        document.body.appendChild(document.createElement('div')).attachShadow({ mode });
      const expose = `&expose=${same}`;
      await add(document.body, 'iframe', { src: url(same!, 'same') });
      await add(document.body, 'iframe', { src: url(cross!, 'cross', expose) });
      await add(document.body, 'iframe', { src: url(cross!, 'cross_not_exposed') });
      await add(document.body, 'iframe', {
        src: url(cross!, 'no_composition', expose),
        allow: "tool-composition 'none'",
      });
      await add(host('open'), 'iframe', { src: url(same!, 'shadow_open') });
      await add(host('closed'), 'iframe', { src: url(same!, 'shadow_closed') });
      await add(document.body, 'object', { data: url(same!, 'object'), type: 'text/html' });
    },
    [ORIGIN, OTHER_ORIGIN],
  );
  // A nested frame inside the cross-origin one, which the top frame cannot reach through the DOM.
  const crossFrame = page.frames().find((f) => f.url().includes('tools=cross&'))!;
  await crossFrame.evaluate(async (same) => {
    const iframe = Object.assign(document.createElement('iframe'), { src: `${same}/v2.html?tools=nested_in_cross` });
    document.body.append(iframe);
    await new Promise((resolve) => iframe.addEventListener('load', resolve));
  }, ORIGIN);
  await page.waitForTimeout(300);
  const list = async (other: string) => {
    const windows: Window[] = [];
    const walk = (w: Window) => {
      windows.push(w);
      for (let i = 0; i < w.length; i++) walk(w[i] as Window);
    };
    walk(window);
    const read = async (fromOrigins: string[]) => {
      const sources = windows.map((w) => new ToolSource(w, { fromOrigins }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      return sources.flatMap((s) => s.tools.map((t) => t.name)).sort();
    };
    const old = async (fromOrigins: string[]) =>
      (await document.modelContext!.getTools({ fromOrigins })).map((t) => t.name).sort();
    // Iframes in open shadow roots, through the DOM.
    const shadow: Window[] = [];
    const roots = (root: Document | ShadowRoot) => {
      for (const el of root.querySelectorAll('*')) {
        if (el instanceof HTMLIFrameElement && root !== document) shadow.push(el.contentWindow as Window);
        if (el.shadowRoot) roots(el.shadowRoot);
      }
    };
    roots(document);
    const inShadow = shadow.map((w) => new ToolSource(w));
    const crossWindow = windows.find((w) => w !== window && w.length === 1) as Window;
    const crossSource = new ToolSource(crossWindow, { fromOrigins: [other] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      windows.length = 0;
      walk(window);
    }
    const walkMicroseconds = Math.round(performance.now() - t0);
    console.debug('walk of the frame tree, µs', walkMicroseconds);
    return {
      openShadowRoots: inShadow.map((s) => s.tools.map((t) => t.name)),
      crossToolSourceIsWindow: crossSource.tools[0]?.source === crossWindow,
      fastWalk: walkMicroseconds < 500,
      windows: windows.length,
      toolSource: await read([]),
      toolSourceFrom: await read([other]),
      getTools: await old([]),
      getToolsFrom: await old([other]),
    };
  };
  const out = { page: await worlds.page(list, OTHER_ORIGIN), isolated: await worlds.isolated(list, OTHER_ORIGIN) };
  await record(info, 's15c-frames', out);
  expect(out.isolated).toEqual(out.page);
});

test('S15d a source follows navigation and removal of its frame', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=top');
  await loaded(page);
  const follow = async ([same, cross]: string[]) => {
    const iframe = document.createElement('iframe');
    const go = async (src: string) => {
      const done = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
      iframe.src = src;
      if (!iframe.isConnected) document.body.append(iframe);
      await done;
    };
    await go(`${same}/v2.html?tools=one`);
    const child = iframe.contentWindow as Window;
    const source = new ToolSource(child, { fromOrigins: [cross!] });
    let changes: string[] = [];
    source.addEventListener('change', () => changes.push(source.tools.map((t) => t.name).join() || '(empty)'));
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const seen = changes;
      changes = [];
      return seen;
    };
    const out: Record<string, unknown> = { first: await settle() };
    const old = source.tools[0]!;
    const steps: [string, string][] = [
      ['same to same', `${same}/v2.html?tools=two`],
      ['same to cross', `${cross}/v2.html?tools=three&expose=${same}`],
      ['cross to cross', `${cross}/v2.html?tools=four&expose=${same}`],
      ['cross to same', `${same}/v2.html?tools=five`],
      ['to a page without tools', `${same}/landing.html`],
      ['back to tools', `${same}/v2.html?tools=six`],
    ];
    for (const [step, url] of steps) {
      await go(url);
      out[step] = await settle();
    }
    out.sameWindow = iframe.contentWindow === child;
    out.oldToolSource = old.source === null ? 'null' : 'window';
    out.oldToolExecute = await old.execute({}).then(String, (e: Error) => `${e.name}: ${e.message}`);
    iframe.remove();
    out.syncAfterRemove = source.tools.length;
    out.removed = await settle();
    try {
      new ToolSource(child);
      out.newOnRemoved = 'ok';
    } catch (e) {
      out.newOnRemoved = `${(e as Error).name}: ${(e as Error).message}`;
    }
    try {
      new ToolSource(window, { fromOrigins: ['http://example.com'] });
      out.badOrigin = 'ok';
    } catch (e) {
      out.badOrigin = `${(e as Error).name}: ${(e as Error).message}`;
    }
    return out;
  };
  const origins = [ORIGIN, OTHER_ORIGIN];
  const out = { page: await worlds.page(follow, origins), isolated: await worlds.isolated(follow, origins) };
  await record(info, 's15d-follow', out);
});

test('S15d which DOM signals announce a new or removed frame', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=top');
  await loaded(page);
  // Watch in the ISOLATED world, change the page in the main world.
  await worlds.isolated(() => {
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    document.addEventListener(
      'load',
      (e) => seen.push(`load ${(e.target as Element).tagName} frames=${window.length}`),
      true,
    );
    new MutationObserver(() => seen.push(`mutation frames=${window.length}`)).observe(document, {
      childList: true,
      subtree: true,
    });
  });
  await page.evaluate(async (same) => {
    const add = async (parent: Node, name: string) => {
      const iframe = Object.assign(document.createElement('iframe'), { src: `${same}/v2.html?tools=${name}` });
      const done = new Promise((resolve) => iframe.addEventListener('load', resolve));
      parent.appendChild(iframe);
      await done;
      return iframe;
    };
    const light = await add(document.body, 'light');
    const host = document.body.appendChild(document.createElement('div'));
    await v2.sleep(20);
    await add(host.attachShadow({ mode: 'open' }), 'shadow');
    light.remove();
    await v2.sleep(20);
  }, ORIGIN);
  const out = await worlds.isolated(() => (globalThis as never as { seen: string[] }).seen);
  await record(info, 's15d-dom-signals', out);
});

test('S15e identity of Tool objects, re-registration and bursts', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=a,b');
  await loaded(page);
  await worlds.isolated(async () => {
    const source = new ToolSource(window);
    const other = new ToolSource(window);
    const lists: (readonly AnyTool[])[] = [];
    source.addEventListener('change', () => lists.push(source.tools));
    Object.assign(globalThis, { s: { source, other, lists } });
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  const step = async (act: () => unknown) => {
    await page.evaluate(act);
    await page.waitForTimeout(100);
  };
  await step(() => v2.register('c'));
  await step(async () => {
    v2.unregister('a');
    await v2.register('a');
  });
  const identity = await worlds.isolated(async () => {
    type State = { source: AnyToolSource; other: AnyToolSource; lists: (readonly AnyTool[])[] };
    const { source, other, lists } = (globalThis as never as { s: State }).s;
    const find = (list: readonly AnyTool[] | undefined, name: string) => list?.find((t) => t.name === name);
    const run = (tool: AnyTool | undefined) =>
      tool?.execute({}).then(
        () => 'ok',
        (e: Error) => `${e.name}: ${e.message}`,
      );
    const [first] = lists;
    return {
      changes: lists.map((l) => l.map((t) => t.name).join()),
      stableBetweenChanges: source.tools === lists.at(-1),
      unchangedToolIsSameObject: find(first, 'b') === find(source.tools, 'b'),
      sameObjectInOtherSource: find(source.tools, 'b') === find(other.tools, 'b'),
      sourceIsWindow: source.tools[0]?.source === window,
      frozen: Object.isFrozen(source.tools),
      stringify: JSON.stringify(source.tools[0]),
      oldObjectOfLiveTool: await run(find(first, 'b')),
      oldObjectOfReRegistered: await run(find(first, 'a')),
      currentObject: await run(find(source.tools, 'a')),
    };
  });
  await step(() => Promise.all(Array.from({ length: 50 }, (_, i) => v2.register(`burst${i}`))));
  const burst = await worlds.isolated(() => {
    const { lists } = (globalThis as never as { s: { lists: (readonly AnyTool[])[] } }).s;
    return lists.slice(3).map((l) => l.length);
  });
  await record(info, 's15e-identity', { identity, burst });
  expect(identity.unchangedToolIsSameObject).toBe(false);
});

test('S15f results of Tool.execute()', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html');
  await loaded(page);
  const kinds = await page.evaluate(async () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const values: Record<string, () => unknown> = {
      undefined: () => undefined,
      null: () => null,
      string: () => 'plain',
      json_string: () => '{"a":1}',
      number: () => 42,
      nan: () => Number.NaN,
      object: () => ({ a: 1, skip: undefined }),
      array: () => [1, 'two'],
      date: () => new Date(0),
      map: () => new Map([['a', 1]]),
      function: () => () => 1,
      symbol: () => Symbol('s'),
      bigint: () => 10n,
      nested_bigint: () => ({ a: 10n }),
      cyclic: () => cyclic,
      to_json: () => ({ toJSON: () => 'from toJSON' }),
    };
    for (const [kind, make] of Object.entries(values)) {
      await v2.register(kind, make);
      await v2.register(`raw_${kind}`, make, null);
    }
    await v2.register('raw_blob', () => new Blob(['x']), null);
    await v2.register(
      'raw_input',
      (input: Record<string, unknown>) => Object.values(input).map((v) => String(v)),
      null,
    );
    await v2.register('big', () => 'x'.repeat(32 * 1024 * 1024));
    return Object.keys(values);
  });
  const run = async (names: string[]) => {
    const source = new ToolSource(window);
    await new Promise((resolve) => source.addEventListener('change', resolve, { once: true }));
    const describe = (v: unknown) => {
      const type = Object.prototype.toString.call(v).slice(8, -1);
      let value: string;
      try {
        value = JSON.stringify(v, (_key, x) => (typeof x === 'bigint' ? `${x}n` : x)) ?? String(v);
      } catch {
        value = '(cyclic)';
      }
      return { type, value, own: v instanceof Object };
    };
    const call = async (name: string, input?: object) => {
      const tool = source.tools.find((t) => t.name === name);
      if (!tool) return 'not listed';
      return tool.execute(input).then(describe, (e: Error) => `${e.name}: ${e.message}`);
    };
    const out: Record<string, unknown> = {};
    for (const name of names) out[name] = { nlp: await call(name), raw: await call(`raw_${name}`) };
    const bare = source.tools.find((t) => t.name === 'raw_null')!;
    const t0 = performance.now();
    const big = (await source.tools.find((t) => t.name === 'big')!.execute()) as string;
    return {
      ...out,
      raw_blob: await call('raw_blob'),
      raw_input_date: await call('raw_input', { date: new Date(0), map: new Map() }),
      raw_input_function: await call('raw_input', { f: () => 1 }),
      withoutNlp: {
        title: bare.title,
        description: bare.description,
        schema: bare.inputSchema,
        annotations: bare.annotations,
      },
      big: { length: big.length, ms: Math.round(performance.now() - t0) },
    };
  };
  const out = { page: await worlds.page(run, kinds), isolated: await worlds.isolated(run, kinds) };
  await record(info, 's15f-results', out);
});

test('S15g errors, invalid input and aborts', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=ok,gone');
  await loaded(page);
  await page.evaluate(async (other) => {
    await v2.register('throws_error', () => {
      throw new RangeError('boom');
    });
    await v2.register('throws_abort', () => {
      throw new DOMException('fake abort', 'AbortError');
    });
    await v2.register('throws_not_found', () => {
      throw new DOMException('fake', 'NotFoundError');
    });
    await v2.register('throws_string', () => Promise.reject('just a string'));
    await v2.register('throws_object', () => Promise.reject({ code: 7 }));
    await v2.register('throws_function', () => Promise.reject(() => 1));
    await v2.register('slow', async (_input: unknown, client: { signal?: AbortSignal }) => {
      v2.log.push(`start ${Object.keys(client ?? {})}`);
      client?.signal?.addEventListener('abort', () => v2.log.push(`abort ${client.signal?.reason}`));
      await v2.sleep(5000);
    });
    const iframe = document.createElement('iframe');
    iframe.src = `${other}/v2.html?expose=${location.origin}`;
    document.body.append(iframe);
    await new Promise((resolve) => iframe.addEventListener('load', resolve));
  }, OTHER_ORIGIN);
  await page.frames()[1]!.evaluate(() =>
    v2.register('cross_throws', () => {
      throw new Error('cross boom');
    }),
  );
  await page.waitForTimeout(100);
  const run = async (other: string) => {
    const own = new ToolSource(window);
    const cross = new ToolSource(window[0] as Window, { fromOrigins: [other] });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const tool = (name: string) => [...own.tools, ...cross.tools].find((t) => t.name === name)!;
    const describe = (e: unknown) => {
      if (!(e instanceof Error)) return { thrown: String(e) };
      const cause = (e as { cause?: unknown }).cause;
      return {
        name: e.name,
        class: Object.prototype.toString.call(e).slice(8, -1),
        isDOMException: e instanceof DOMException,
        message: e.message,
        cause: cause instanceof Error ? `${cause.name}: ${cause.message}` : (JSON.stringify(cause) ?? 'undefined'),
      };
    };
    const call = async (name: string, ...args: unknown[]) => {
      try {
        return { ok: (await tool(name).execute(...(args as [unknown]))) ?? null };
      } catch (e) {
        return describe(e);
      }
    };
    const out: Record<string, unknown> = {};
    for (const name of ['error', 'abort', 'not_found', 'string', 'object', 'function']) {
      out[name] = await call(`throws_${name}`);
    }
    out.cross = await call('cross_throws');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    out.input = {
      string: await call('ok', 'text'),
      null: await call('ok', null),
      array: await call('ok', [1]),
      cyclic: await call('ok', cyclic),
      bigint: await call('ok', { a: 1n }),
      omitted: await call('ok'),
    };
    const reason = { mine: true };
    const controller = new AbortController();
    const pending = tool('slow').execute({}, { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 50);
    out.abortSameReason = await pending.then(String, (e) => e === reason);
    out.alreadyAborted = await call('ok', {}, { signal: AbortSignal.abort('early') });
    const plain = new AbortController();
    const second = tool('slow').execute({}, { signal: plain.signal });
    setTimeout(() => plain.abort(), 50);
    out.abortPlain = await second.catch(describe);
    return out;
  };
  const out = {
    page: await worlds.page(run, OTHER_ORIGIN),
    isolated: await worlds.isolated(run, OTHER_ORIGIN),
    toolLog: await page.evaluate(() => v2.log),
  };
  await record(info, 's15g-errors', out);
});

test('S15h navigation, reload and removal during a call', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=top');
  await loaded(page);
  const modes = ['navigate', 'reload', 'hash', 'remove', 'cross_navigate'];
  const observe = async (world: 'page' | 'isolated') => {
    const out: Record<string, unknown> = {};
    for (const mode of modes) {
      const origin = mode === 'cross_navigate' ? OTHER_ORIGIN : ORIGIN;
      await page.evaluate(async (src) => {
        document.querySelector('iframe')?.remove();
        const iframe = Object.assign(document.createElement('iframe'), { src });
        document.body.append(iframe);
        await new Promise((resolve) => iframe.addEventListener('load', resolve));
      }, `${origin}/v2.html?expose=${ORIGIN}`);
      await page.frames()[1]!.evaluate(
        (mode) =>
          v2.register('leave', async () => {
            if (mode.endsWith('navigate')) location.href = '/landing.html';
            if (mode === 'reload') location.reload();
            if (mode === 'hash') location.hash = 'x';
            if (mode === 'remove') parent.document.querySelector('iframe')!.remove();
            await v2.sleep(500);
            return 'finished';
          }),
        mode,
      );
      out[mode] = await worlds[world](async (other: string) => {
        const source = new ToolSource(window[0] as Window, { fromOrigins: [other] });
        const t0 = performance.now();
        const events: string[] = [];
        await new Promise((resolve) => source.addEventListener('change', resolve, { once: true }));
        source.addEventListener('change', () => events.push(`change ${source.tools.length}`));
        const result = await Promise.race([
          source.tools[0]!.execute({}).then(
            (v) => `resolved ${v}`,
            (e: Error) => `${e.name}: ${e.message}`,
          ),
          new Promise((resolve) => setTimeout(() => resolve('still pending after 3 s'), 3000)),
        ]);
        events.push('settled');
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { result, events, ms: Math.round(performance.now() - t0) };
      }, OTHER_ORIGIN);
    }
    return out;
  };
  const out = { page: await observe('page'), isolated: await observe('isolated') };
  await record(info, 's15h-navigation', out);
});

test("S15h the caller's own document navigates; back/forward cache", async ({ launchWithExtension }, info) => {
  const { page, serviceWorker, worlds } = await open(launchWithExtension, V2, '/v2.html?tools=keep', true);
  await loaded(page);
  await page.evaluate(() =>
    v2.register('leave', async () => {
      location.href = '/landing.html';
      await v2.sleep(500);
    }),
  );
  await worlds.isolated(async () => {
    const source = new ToolSource(window);
    const events: string[] = [];
    Object.assign(globalThis, { bf: { source, events } });
    const port = chrome.runtime.connect({ name: 's15' });
    source.addEventListener('change', () => events.push(`change ${source.tools.length}`));
    addEventListener('pagehide', (e) => {
      events.push(`pagehide persisted=${e.persisted} tools=${source.tools.length}`);
      port.postMessage({ event: 's15-pagehide', events });
    });
    addEventListener('pageshow', (e) => events.push(`pageshow persisted=${e.persisted} tools=${source.tools.length}`));
    await new Promise((resolve) => source.addEventListener('change', resolve, { once: true }));
    source.tools
      .find((t) => t.name === 'leave')!
      .execute({})
      .then(
        (v) => events.push(`resolved ${v}`),
        (e: Error) => events.push(`${e.name}: ${e.message}`),
      );
  });
  await page.waitForURL('**/landing.html');
  await page.waitForTimeout(200);
  const viaPort = await serviceWorker.evaluate(() =>
    (globalThis as never as { spikeEvents: { event: string }[] }).spikeEvents.filter((e) => e.event === 's15-pagehide'),
  );
  await page.goBack({ waitUntil: 'commit' });
  await page.waitForTimeout(300);
  await page.evaluate(() => v2.register('after_restore'));
  await page.waitForTimeout(100);
  const restored = await isolated(
    page,
    serviceWorker,
  )(() => {
    const state = (globalThis as never as { bf?: { source: AnyToolSource; events: string[] } }).bf;
    return state ? { events: state.events, tools: state.source.tools.map((t) => t.name) } : 'not restored';
  });
  await record(info, 's15h-own-document', { viaPort, restored });
});

test('S15i both APIs on: what each side lists, runs and reports', async ({ launchWithExtension }, info) => {
  const { page, worlds } = await open(launchWithExtension, BOTH, '/v2.html');
  await loaded(page);
  await page.evaluate(async () => {
    const annotations = { effectHint: 'consequential', outputTrustHint: 'untrusted' };
    await v2.register('new_tool', () => 'new', { annotations });
    await v2.register('new_null', () => null);
    await v2.register('new_bare', () => 'bare', null);
    await document.modelContext!.registerTool({
      name: 'old_tool',
      description: 'd',
      annotations: { consequentialHint: true },
      execute: () => 'old',
    });
    document.body.insertAdjacentHTML(
      'beforeend',
      `<form toolname="form_nav" tooldescription="d" toolautosubmit action="/landing.html" target="sink"><input name="q"></form>
       <form toolname="form_self" tooldescription="d" toolautosubmit action="/landing.html"><input name="q"></form>
       <iframe name="sink"></iframe>`,
    );
    await v2.sleep(100);
  });
  const run = async () => {
    const mc = document.modelContext!;
    const source = new ToolSource(window);
    const events: string[] = [];
    source.addEventListener('change', () => events.push('change'));
    for (const type of ['toolchange', 'toolactivated', 'toolcancel']) {
      mc.addEventListener(type as 'toolchange', (e) =>
        events.push(`${type} ${(e as { toolName?: string }).toolName ?? ''}`),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    const old = await mc.getTools();
    const list = (tools: readonly unknown[]) =>
      (tools as AnyTool[]).map((t) => `${t.name} ${JSON.stringify(t.annotations)} ${JSON.stringify(t.description)}`);
    const text = (e: Error) => `${e.name}: ${e.message}`;
    const viaNew: Record<string, unknown> = {};
    const viaOld: Record<string, unknown> = {};
    for (const name of ['new_tool', 'new_null', 'new_bare', 'old_tool', 'form_nav']) {
      const a = source.tools.find((t) => t.name === name);
      const b = old.find((t) => t.name === name);
      viaNew[name] = a ? await a.execute({}).then((v) => JSON.stringify(v), text) : 'not listed';
      viaOld[name] = b ? await mc.executeTool(b, {}).then((v) => JSON.stringify(v), text) : 'not listed';
    }
    // A Tool of one API passed to the other.
    const swapped = await mc.executeTool(source.tools[0] as never, {}).then((v) => JSON.stringify(v), text);
    return { toolSource: list(source.tools), getTools: list(old), viaNew, viaOld, swapped, events };
  };
  const out = { page: await worlds.page(run), isolated: await worlds.isolated(run) };
  await record(info, 's15i-both', out);
});

for (const features of [V2, BOTH]) {
  test(`S15j a form tool that navigates, with ${features}`, async ({ launchWithExtension }, info) => {
    const { page, worlds } = await open(launchWithExtension, features, '/v2.html?tools=top');
    await loaded(page);
    const out: Record<string, unknown> = {};
    for (const api of features === BOTH ? ['new', 'old'] : ['new']) {
      await page.evaluate(async () => {
        document.querySelector('iframe')?.remove();
        const iframe = Object.assign(document.createElement('iframe'), { src: '/v2.html?tools=in_frame' });
        document.body.append(iframe);
        await new Promise((resolve) => iframe.addEventListener('load', resolve));
        iframe.contentDocument!.body.insertAdjacentHTML(
          'beforeend',
          '<form toolname="form_nav" tooldescription="d" toolautosubmit action="/landing.html"><input name="q"></form>',
        );
        await v2.sleep(100);
      });
      out[api] = await worlds.isolated(async (api: string) => {
        const source = new ToolSource(window[0] as Window);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const listed = source.tools.map((t) => t.name);
        const mc = document.modelContext;
        const old = (await mc?.getTools())?.find((t) => t.name === 'form_nav');
        const tool = source.tools.find((t) => t.name === 'form_nav');
        const state = () => (tool?.source === null ? 'source null' : 'source alive');
        if (!tool) return { listed };
        const result = await (api === 'new' ? tool.execute({}) : mc!.executeTool(old!, {})).then(
          (v) => `${typeof v} ${JSON.stringify(v)}`,
          (e: Error) => `${e.name}: ${e.message}`,
        );
        const atOnce = state();
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { listed, result, atOnce, later: state() };
      }, api);
    }
    await record(info, `s15j-form-${features}`, out);
  });
}
