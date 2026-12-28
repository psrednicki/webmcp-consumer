import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebMCP } from '../../src/index';
import { type FakeModelContext, flush, installFake, uninstallFake } from './fake';

let fake: FakeModelContext;

beforeEach(() => {
  vi.useFakeTimers();
  fake = installFake(160);
});

afterEach(() => {
  uninstallFake();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('createWebMCP', () => {
  it('resolves ready after the first read plus one debounce window', async () => {
    fake.register({ name: 'a', description: 'A' });
    const webmcp = createWebMCP({ debounceMs: 100 });
    let ready = false;
    void webmcp.ready.then(() => {
      ready = true;
    });
    await flush(50);
    expect(ready).toBe(false);
    await flush(60);
    expect(ready).toBe(true);
    expect(webmcp.support).toEqual({ supported: true });
    expect(webmcp.tools.map((t) => t.id)).toEqual([expect.stringMatching(/:0:a:1$/)]);
    expect(webmcp.issues).toEqual([]);
  });

  it('caps an oversized debounceMs instead of firing at once', async () => {
    const webmcp = createWebMCP({ debounceMs: 3e9 });
    let ready = false;
    void webmcp.ready.then(() => {
      ready = true;
    });
    await flush(1000);
    expect(ready).toBe(false);
    webmcp.destroy();
  });

  it('reports no-tools after ready and drops it when tools appear', async () => {
    const webmcp = createWebMCP();
    await flush();
    await webmcp.ready;
    expect(webmcp.issues.map((i) => i.code)).toEqual(['no-tools']);
    fake.register({ name: 'late', description: 'Late' });
    await flush();
    expect(webmcp.issues).toEqual([]);
  });

  it('debounces a burst of toolchange events into one read and one event', async () => {
    const webmcp = createWebMCP();
    await flush();
    const events: unknown[] = [];
    webmcp.onToolsChange((e) => events.push(e));
    const before = fake.getToolsCalls;
    for (let i = 0; i < 50; i++) fake.register({ name: `burst_${i}`, description: `#${i}` });
    await flush(99);
    expect(fake.getToolsCalls).toBe(before);
    await flush(10);
    expect(fake.getToolsCalls).toBe(before + 1);
    expect(events).toHaveLength(1);
    expect(webmcp.tools).toHaveLength(50);
  });

  it('emits added, removed and changed, but not the initial list', async () => {
    fake.register({ name: 'edit', description: 'v1' });
    fake.register({ name: 'drop', description: 'x' });
    const webmcp = createWebMCP();
    const listener = vi.fn();
    webmcp.onToolsChange(listener);
    await flush();
    expect(listener).not.toHaveBeenCalled();
    fake.register({ name: 'edit', description: 'v2' });
    fake.unregister('drop');
    fake.register({ name: 'add', description: 'new' });
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0]?.[0];
    expect(event.added.map((t: { id: string }) => t.id)).toEqual([expect.stringMatching(/:0:add:1$/)]);
    expect(event.removed.map((t: { id: string }) => t.id)).toEqual([expect.stringMatching(/:0:drop:1$/)]);
    expect(event.changed.map((c: { after: { id: string } }) => c.after.id)).toEqual([
      expect.stringMatching(/:0:edit:2$/),
    ]);
    expect(event.tools).toEqual(webmcp.tools);
  });

  it('does not emit when a re-registration is identical', async () => {
    fake.register({ name: 't', description: 'same' });
    const webmcp = createWebMCP();
    await flush();
    const listener = vi.fn();
    webmcp.onToolsChange(listener);
    fake.register({ name: 't', description: 'same' });
    await flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it('unsubscribes listeners', async () => {
    const webmcp = createWebMCP();
    await flush();
    const listener = vi.fn();
    const off = webmcp.onToolsChange(listener);
    off();
    fake.register({ name: 't', description: 't' });
    await flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it('turns permissions-policy from getTools into unsupported', async () => {
    fake.getToolsError = new DOMException('Access to the feature "tools" is disallowed.', 'NotAllowedError');
    const webmcp = createWebMCP();
    const onIssue = vi.fn();
    webmcp.onIssue(onIssue);
    await flush();
    await webmcp.ready;
    expect(webmcp.support).toMatchObject({ supported: false, issue: { code: 'permissions-policy' } });
    expect(webmcp.issues.map((i) => i.code)).toEqual(['permissions-policy']);
    expect(onIssue).toHaveBeenCalledWith(expect.objectContaining({ code: 'permissions-policy' }));
    const result = await webmcp.execute('anything').result;
    expect(result).toMatchObject({ status: 'error', error: { code: 'permissions-policy', retriable: false } });
  });

  it('clears a transient unknown-error once a read works again', async () => {
    fake.getToolsError = new DOMException('transient', 'InvalidStateError');
    const webmcp = createWebMCP();
    await flush();
    expect(webmcp.support).toEqual({ supported: true });
    expect(webmcp.issues.map((i) => i.code)).toEqual(['unknown-error']);
    fake.getToolsError = undefined;
    fake.register({ name: 't', description: 't' });
    await flush();
    expect(webmcp.issues).toEqual([]);
    expect(webmcp.tools.map((t) => t.name)).toEqual(['t']);
  });

  it('reads at the latest after ten debounce windows when changes never stop', async () => {
    const webmcp = createWebMCP({ debounceMs: 100 });
    await flush();
    const listener = vi.fn();
    webmcp.onToolsChange(listener);
    const before = fake.getToolsCalls;
    for (let i = 0; i < 40; i++) {
      fake.register({ name: `churn_${i}`, description: 'churn' });
      await flush(50);
    }
    // 2 000 ms of changes every 50 ms: a pure trailing debounce would not have read at all.
    expect(fake.getToolsCalls - before).toBeGreaterThanOrEqual(1);
    expect(fake.getToolsCalls - before).toBeLessThanOrEqual(3);
    expect(listener).toHaveBeenCalled();
  });

  it('returns frozen descriptors, so edits cannot change name resolution', async () => {
    fake.register({ name: 't', description: 't', inputSchema: { type: 'object', properties: {} } });
    const webmcp = createWebMCP();
    await flush();
    const [tool] = webmcp.tools;
    expect(Object.isFrozen(tool)).toBe(true);
    expect(Object.isFrozen(tool?.inputSchema)).toBe(true);
    expect(Object.isFrozen(tool?.annotations)).toBe(true);
    expect(() => {
      (tool as { name: string }).name = 'renamed';
    }).toThrow(TypeError);
    expect(webmcp.tools[0]?.name).toBe('t');
  });

  it('turns SecurityError from getTools into invalid-option', async () => {
    fake.getToolsError = new DOMException('Only secure origins are allowed in the fromOrigins list.', 'SecurityError');
    const webmcp = createWebMCP({ fromOrigins: ['http://example.com'] });
    await flush();
    expect(webmcp.support).toMatchObject({ supported: false, issue: { code: 'invalid-option' } });
  });

  it.each([[{ scope: 'frame' }], [{ fromOrigins: 'https://a.example' }], [{ debounceMs: -1 }]])(
    'reports invalid-option for %j',
    async (options) => {
      const webmcp = createWebMCP(options as never);
      await webmcp.ready;
      expect(webmcp.support).toMatchObject({ supported: false, issue: { code: 'invalid-option' } });
      expect(fake.getToolsCalls).toBe(0);
    },
  );

  it('resolves ready at once when unsupported', async () => {
    uninstallFake();
    vi.stubGlobal('isSecureContext', false);
    const webmcp = createWebMCP();
    await webmcp.ready;
    expect(webmcp.support).toMatchObject({ supported: false, issue: { code: 'insecure-context' } });
    expect(webmcp.issues.map((i) => i.code)).toEqual(['insecure-context']);
    expect(webmcp.tools).toEqual([]);
  });

  it('reports cross-origin-hidden when iframes on other origins exist and fromOrigins is empty', async () => {
    document.body.innerHTML =
      '<iframe src="https://other.example/frame.html"></iframe><iframe src="/same.html"></iframe>';
    fake.register({ name: 't', description: 't' });
    const webmcp = createWebMCP();
    await flush();
    expect(webmcp.issues.map((i) => i.code)).toEqual(['cross-origin-hidden']);
  });

  it('does not report cross-origin-hidden for same-origin iframes or with fromOrigins', async () => {
    document.body.innerHTML = '<iframe src="/same.html"></iframe><iframe srcdoc="x"></iframe>';
    fake.register({ name: 't', description: 't' });
    const webmcp = createWebMCP();
    await flush();
    expect(webmcp.issues).toEqual([]);
    webmcp.destroy();
    document.body.innerHTML = '<iframe src="https://other.example/frame.html"></iframe>';
    const withOrigins = createWebMCP({ fromOrigins: ['https://other.example'] });
    await flush();
    expect(withOrigins.issues).toEqual([]);
  });

  it('forwards toolactivated and toolcancel as activity', async () => {
    const webmcp = createWebMCP();
    const listener = vi.fn();
    webmcp.onActivity(listener);
    fake.activate('toolactivated', 'search');
    fake.activate('toolcancel', 'search');
    expect(listener.mock.calls.map((c) => c[0])).toEqual([
      { type: 'activated', toolName: 'search' },
      { type: 'cancelled', toolName: 'search' },
    ]);
  });

  it('a throwing listener does not break the others and is rethrown asynchronously', async () => {
    const rethrown: (() => void)[] = [];
    vi.stubGlobal('queueMicrotask', (task: () => void) => rethrown.push(task));
    const webmcp = createWebMCP();
    await flush();
    const good = vi.fn();
    webmcp.onToolsChange(() => {
      throw new Error('listener bug');
    });
    webmcp.onToolsChange(good);
    fake.register({ name: 't', description: 't' });
    await flush();
    expect(good).toHaveBeenCalledTimes(1);
    expect(rethrown).toHaveLength(1);
    expect(() => rethrown[0]?.()).toThrow('listener bug');
  });

  it('getNativeTool returns the native object for a current id only', async () => {
    fake.register({ name: 't', description: 'v1' });
    const webmcp = createWebMCP();
    await flush();
    const id = webmcp.tools[0]?.id ?? '';
    const native = webmcp.getNativeTool(id);
    expect(native?.name).toBe('t');
    fake.register({ name: 't', description: 'v2' });
    await flush();
    expect(webmcp.getNativeTool(id)).toBeUndefined();
    expect(webmcp.getNativeTool(webmcp.tools[0]?.id ?? '')?.description).toBe('v2');
  });

  it('logs each issue once in debug mode', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const webmcp = createWebMCP({ debug: true });
    await flush();
    fake.register({ name: 't', description: 't' });
    await flush();
    fake.unregister('t');
    await flush();
    expect(webmcp.issues.map((i) => i.code)).toEqual(['no-tools']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('no-tools');
    expect(warn.mock.calls[0]?.[0]).toContain('The page exposes no tools, or is still registering them.');
    warn.mockRestore();
  });

  it('does not log without debug', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createWebMCP();
    await flush();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('shared instance', () => {
  it('returns the same instance and reports the ignored options', async () => {
    const first = createWebMCP({ debounceMs: 50 });
    const second = createWebMCP({ debounceMs: 50, scope: 'local', debug: true });
    expect(second).toBe(first);
    const issue = first.issues.find((i) => i.code === 'multiple-instances');
    expect(issue?.severity).toBe('warning');
    expect(issue?.hint).toBe(
      'The library was injected more than once. Reusing the existing instance; options of the second call were ignored: `scope`, `debug`',
    );
  });

  it('reports each injection that ignores different options', () => {
    createWebMCP();
    createWebMCP({ scope: 'local' });
    const webmcp = createWebMCP({ debug: true });
    createWebMCP({ debug: true });
    expect(webmcp.issues.filter((i) => i.code === 'multiple-instances').map((i) => i.hint.split(': ').pop())).toEqual([
      '`scope`',
      '`debug`',
    ]);
  });

  it('names no options when they match', () => {
    createWebMCP();
    const webmcp = createWebMCP();
    expect(webmcp.issues.find((i) => i.code === 'multiple-instances')?.hint).toMatch(/ignored: none$/);
  });

  it('destroy ends the instance for every holder; the next call creates a fresh one', async () => {
    fake.register({ name: 't', description: 't' });
    const first = createWebMCP();
    await flush();
    const listener = vi.fn();
    first.onToolsChange(listener);
    first.destroy();
    expect(first.tools).toEqual([]);
    const before = fake.getToolsCalls;
    fake.register({ name: 'u', description: 'u' });
    await flush();
    expect(listener).not.toHaveBeenCalled();
    expect(fake.getToolsCalls).toBe(before);
    const second = createWebMCP();
    expect(second).not.toBe(first);
    await flush();
    expect(second.tools.map((t) => t.name)).toEqual(['t', 'u']);
    expect(second.issues).toEqual([]);
  });
});

it('reports readiness, issue-only recovery and destruction once', async () => {
  fake.register({ name: 't', description: 't' });
  const consumer = createWebMCP();
  const updates = vi.fn();
  const off = consumer.onStateChange(updates);
  expect(updates).not.toHaveBeenCalled();
  await flush();
  expect(updates).toHaveBeenCalledTimes(1);
  for (const error of [new Error('read'), undefined, undefined]) {
    fake.getToolsError = error;
    fake.dispatchEvent(new Event('toolchange'));
    await flush();
  }
  expect(updates).toHaveBeenCalledTimes(3);
  consumer.destroy();
  consumer.destroy();
  expect(updates).toHaveBeenCalledTimes(4);
  expect(consumer.support).toMatchObject({ supported: false, issue: { code: 'cancelled' } });
  off();
});

it('refuses to reuse a consumer from before instance-scoped ids', async () => {
  const marker = Symbol.for('webmcp-consumer.instance');
  Reflect.set(globalThis, marker, { v: 1 });
  try {
    const consumer = createWebMCP();
    await consumer.ready;
    expect(consumer.support).toMatchObject({
      supported: false,
      issue: { code: 'multiple-instances', severity: 'error' },
    });
    expect(await consumer.execute('echo').result).toMatchObject({ error: { execution: 'not-started' } });
  } finally {
    Reflect.deleteProperty(globalThis, marker);
  }
});
