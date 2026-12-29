import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectSupport } from '../../src/core/support';
import { createWebMCP } from '../../src/index';
import { flush, installFake, uninstallFake } from './fake';
import { type FakeBrowser, type FakeFrame, installToolSource } from './fake-tool-source';

let browser: FakeBrowser;

const schema = { type: 'object', properties: {} };
const tool = (name: string, execute?: (input: unknown, options: { signal: AbortSignal }) => unknown) => ({
  name,
  description: `${name} tool`,
  inputSchema: schema,
  ...(execute && { execute }),
});

/** Makes `frames` the children of this window. */
function setFrames(...frames: FakeFrame[]): void {
  vi.stubGlobal('length', frames.length);
  for (const [i, frame] of frames.entries()) vi.stubGlobal(String(i), frame);
}

beforeEach(() => {
  vi.useFakeTimers();
  browser = installToolSource();
  setFrames();
});

afterEach(() => {
  uninstallFake();
  vi.useRealTimers();
});

const names = (webmcp: { tools: { name: string }[] }) => webmcp.tools.map((t) => t.name);

describe('the new API alone', () => {
  it('is supported, but not without Tool.execute()', () => {
    expect(detectSupport()).toEqual({ supported: true });
    vi.stubGlobal('Tool', class {});
    expect(detectSupport().supported).toBe(false);
  });

  it('lists tools, reports changes and keeps ids of unchanged tools', async () => {
    browser.register(tool('b'));
    browser.register(tool('a'));
    const webmcp = createWebMCP();
    await flush(400);
    await webmcp.ready;
    expect(names(webmcp)).toEqual(['a', 'b']);
    expect(webmcp.tools[0]).toMatchObject({ local: true, inputSchema: schema });
    const ids = webmcp.tools.map((t) => t.id);
    const events: { added: unknown[]; changed: unknown[]; removed: unknown[] }[] = [];
    webmcp.onToolsChange((e) => events.push(e));
    // Registered again with the same definition, plus a burst: one event, old ids stay.
    browser.register(tool('a'));
    for (let i = 0; i < 20; i++) browser.register(tool(`c${i}`));
    await flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ added: { length: 20 }, changed: [], removed: [] });
    expect(webmcp.tools.slice(0, 2).map((t) => t.id)).toEqual(ids);
  });

  it('is ready on a page without tools, and finds a late one', async () => {
    const webmcp = createWebMCP();
    await flush(400);
    await webmcp.ready;
    expect(webmcp.issues.map((i) => i.code)).toEqual(['no-tools']);
    browser.register(tool('late'));
    await flush();
    expect(names(webmcp)).toEqual(['late']);
    expect(webmcp.issues).toEqual([]);
  });

  it('waits with a chain of timers, not with one', async () => {
    // After a blocked main thread every timer that is due fires before `change`. A chain has only one due.
    const pending = vi.spyOn(globalThis, 'setTimeout');
    const webmcp = createWebMCP({ debounceMs: 0 });
    const steps = () => pending.mock.calls.filter(([, ms]) => ms === 25).length;
    await flush(0);
    expect(steps()).toBe(1);
    await flush(30);
    expect(steps()).toBe(2);
    await flush(200);
    expect(steps()).toBe(4);
    await webmcp.ready;
  });

  it('covers nested frames, new frames and removed frames', async () => {
    const nested: FakeFrame = { length: 0 };
    const child: FakeFrame = { length: 1, 0: nested };
    browser.register(tool('top'));
    browser.register(tool('child'), child);
    browser.register(tool('nested'), nested);
    setFrames(child);
    const webmcp = createWebMCP();
    await flush(400);
    expect(webmcp.tools.map((t) => [t.name, t.local])).toEqual([
      ['child', false],
      ['nested', false],
      ['top', true],
    ]);

    // A frame inside another document appears without an event.
    const deep: FakeFrame = { length: 0 };
    nested[0] = deep;
    nested.length = 1;
    browser.register(tool('deep'), deep);
    await flush(1200);
    expect(names(webmcp)).toEqual(['child', 'deep', 'nested', 'top']);

    // A new iframe of this document announces itself with `load`.
    const second: FakeFrame = { length: 0 };
    browser.register(tool('second'), second);
    setFrames(child, second);
    const iframe = document.body.appendChild(document.createElement('div'));
    iframe.dispatchEvent(new Event('load'));
    await flush(200);
    expect(names(webmcp)).toContain('second');

    const gone = webmcp.tools.find((t) => t.name === 'child');
    setFrames(second);
    browser.removed.add(child).add(nested).add(deep);
    // Before the next scan: the browser refuses the call, and a new read shows that the tool is gone.
    const result = webmcp.execute(gone?.id ?? '').result;
    await flush();
    expect(await result).toMatchObject({ status: 'error', error: { code: 'not-found', execution: 'not-started' } });
    expect(browser.sources.filter((s) => s.signal?.aborted).map((s) => s.source)).toEqual([child, nested, deep]);
    expect(names(webmcp)).toEqual(['second', 'top']);
    iframe.remove();
  });

  it('drops the tools of a removed frame by itself', async () => {
    const [child, other]: FakeFrame[] = [{ length: 0 }, { length: 0 }];
    if (!child || !other) throw new Error('unreachable');
    browser.register(tool('child'), child);
    setFrames(child, other);
    const webmcp = createWebMCP();
    await flush(400);
    expect(names(webmcp)).toEqual(['child']);
    browser.removed.add(child);
    setFrames(other);
    await flush(1200);
    expect(webmcp.tools).toEqual([]);
  });

  it('keeps ids when a frame navigates to a page with the same tools', async () => {
    const child: FakeFrame = { length: 0 };
    setFrames(child);
    browser.register(tool('t'), child);
    const webmcp = createWebMCP();
    await flush(400);
    const [before] = webmcp.tools;
    browser.navigate(child);
    await flush();
    expect(webmcp.tools).toEqual([]);
    browser.register(tool('t'), child);
    await flush();
    expect(webmcp.tools[0]?.id).toBe(before?.id);
  });

  it("scope 'local' looks at this window only", async () => {
    const child: FakeFrame = { length: 0 };
    setFrames(child);
    browser.register(tool('top'));
    browser.register(tool('child'), child);
    const webmcp = createWebMCP({ scope: 'local' });
    await flush(400);
    expect(names(webmcp)).toEqual(['top']);
    expect(browser.sources.map((s) => s.source)).toEqual([window]);
  });

  it('passes fromOrigins and reports a refused one', async () => {
    const good = createWebMCP({ fromOrigins: ['https://other.example'] });
    await flush(400);
    expect(browser.sources[0]?.fromOrigins).toEqual(['https://other.example']);
    good.destroy();
    const bad = createWebMCP({ fromOrigins: ['http://other.example'] });
    await flush(400);
    expect(bad.support).toMatchObject({ supported: false, issue: { code: 'invalid-option' } });
  });

  it('hides tools without natural language properties', async () => {
    browser.register({ name: 'page_code' });
    browser.register({ name: 'no_schema', description: 'Only a description.' });
    const webmcp = createWebMCP();
    await flush(400);
    expect(names(webmcp)).toEqual(['no_schema']);
  });

  it.each([
    ['a string', 'plain', { data: 'plain', raw: 'plain' }],
    ['a JSON string', '{"a":1}', { data: { a: 1 }, raw: '{"a":1}' }],
    ['an object', { a: [1, null] }, { data: { a: [1, null] }, raw: '{"a":[1,null]}' }],
    ['a number', 42, { data: 42, raw: '42' }],
    ['nothing', undefined, { data: null, raw: 'null' }],
  ])('gives the same data and raw as executeTool() for %s', async (_label, value, expected) => {
    browser.register(tool('t', () => value));
    const webmcp = createWebMCP();
    const { result } = webmcp.execute('t');
    await flush(400);
    expect(await result).toEqual({ status: 'success', ...expected });
  });

  it('maps errors, navigation, cancel and timeout', async () => {
    const fail = (name: string) => () => {
      throw new DOMException('boom', name);
    };
    browser.register(tool('throws', fail('ToolExecutionError')));
    browser.register(tool('leaves', fail('AbortError')));
    const seen: boolean[] = [];
    browser.register(
      tool('slow', (_input, { signal }) => {
        signal.addEventListener('abort', () => seen.push(true));
        return new Promise(() => {});
      }),
    );
    const webmcp = createWebMCP();
    await flush(400);
    const throws = webmcp.execute('throws').result;
    const leaves = webmcp.execute('leaves').result;
    const cancelled = webmcp.execute('slow');
    const timedOut = webmcp.execute('slow', {}, { timeoutMs: 50 }).result;
    await flush(10);
    cancelled.cancel();
    await flush(100);
    expect(await throws).toMatchObject({
      error: { code: 'tool-failed', execution: 'unknown', cause: { name: 'ToolExecutionError', message: 'boom' } },
    });
    expect(await leaves).toEqual({ status: 'navigated' });
    expect(await cancelled.result).toMatchObject({ error: { code: 'cancelled' } });
    expect(await timedOut).toMatchObject({ error: { code: 'timeout' } });
    expect(seen).toEqual([true, true]);
  });

  it('destroy() stops every source and timer', async () => {
    setFrames({ length: 0 });
    const webmcp = createWebMCP();
    await flush(400);
    webmcp.destroy();
    expect(browser.sources).toHaveLength(2);
    expect(browser.sources.every((s) => s.signal?.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    document.dispatchEvent(new Event('load'));
    expect(browser.sources).toHaveLength(2);
  });

  it('destroy() during the first read starts nothing new', async () => {
    setFrames({ length: 0 });
    const webmcp = createWebMCP();
    webmcp.destroy();
    await flush(2000);
    expect(browser.sources.every((s) => s.signal?.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('document.modelContext wins when both exist', async () => {
  const fake = installFake(160);
  fake.register({ name: 'old', description: 'Old' });
  const webmcp = createWebMCP();
  await flush();
  await webmcp.ready;
  expect(names(webmcp)).toEqual(['old']);
  expect(browser.sources).toEqual([]);
});
