// The parts of `/tabs` that need no real page. What Chrome itself does is covered by e2e/tabs.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDescriptor, ToolsChangeEvent } from '../../src/core/types';
import { SessionState } from '../../src/tabs/state';

type Listener = (...args: never[]) => void;

/** A `chrome.*` event that tests can fire. */
function fakeEvent() {
  const listeners = new Set<Listener>();
  return {
    listeners,
    addListener: (listener: Listener) => void listeners.add(listener),
    removeListener: (listener: Listener) => void listeners.delete(listener),
    fire: (...args: unknown[]) => {
      for (const listener of [...listeners]) listener(...(args as never[]));
    },
  };
}

type Tab = { id: number; status?: string; discarded?: boolean; frozen?: boolean; windowId?: number };

function install({ tab = {}, files = true }: { tab?: Partial<Tab> | Error; files?: boolean } = {}) {
  const current = { id: 7, windowId: 1, status: 'complete', discarded: false, frozen: false };
  if (!(tab instanceof Error)) Object.assign(current, tab);
  const chrome = {
    runtime: {
      getURL: (path: string) => `chrome-extension://id/${path}`,
      getManifest: vi.fn(() => ({ host_permissions: ['https://fixed.example/*'] }) as object),
      onMessage: fakeEvent(),
      sendMessage: vi.fn(async (_: object): Promise<void> => Promise.reject(new Error('nobody listens'))),
    },
    tabs: {
      get: vi.fn(async () => {
        if (tab instanceof Error) throw tab;
        return { ...current };
      }),
      query: vi.fn(async (): Promise<{ id?: number }[]> => [{ id: 7 }, {}]),
      update: vi.fn(async () => ({})),
      reload: vi.fn(async () => undefined),
      create: vi.fn(async () => ({ id: 7 })),
      remove: vi.fn(async () => undefined),
      onUpdated: fakeEvent(),
      onRemoved: fakeEvent(),
      onReplaced: fakeEvent(),
    },
    permissions: {
      getAll: vi.fn(async () => ({ origins: ['https://shop.example/*', 'https://fixed.example/*'] })),
      request: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    },
    scripting: {
      executeScript: vi.fn(async (_: object): Promise<object[]> => [{ documentId: 'doc', result: null }]),
      registerContentScripts: vi.fn(async () => undefined),
      updateContentScripts: vi.fn(async () => undefined),
      unregisterContentScripts: vi.fn(async () => undefined),
      getRegisteredContentScripts: vi.fn(async (): Promise<object[]> => []),
    },
    storage: {
      session: {
        data: {} as Record<string, unknown>,
        async get(key: string | null) {
          return key === null ? { ...this.data } : key in this.data ? { [key]: this.data[key] } : {};
        },
        async set(items: object) {
          Object.assign(this.data, items);
        },
        async remove(key: string) {
          delete this.data[key];
        },
      },
    },
  };
  vi.stubGlobal('chrome', chrome);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (!files) throw new TypeError('Failed to fetch');
      return new Response('');
    }),
  );
  return Object.assign(chrome, { current });
}

const load = () => import('../../src/tabs/index');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('exports every approach, without side effects', async () => {
  expect(Object.keys(await load()).sort()).toEqual([
    'connectTab',
    'debugTab',
    'disableSite',
    'enableSite',
    'enabledSites',
    'executeTabTool',
    'keepWatching',
    'listTabTools',
    'onTabTools',
    'sitePattern',
    'syncSites',
    'unwatchTab',
    'watchTab',
    'watchedTabs',
    'withBackgroundTab',
  ]);
});

it('each approach has an entry of its own', async () => {
  const entries = {
    background: await import('../../src/tabs/entries/background'),
    connect: await import('../../src/tabs/entries/connect'),
    debug: await import('../../src/tabs/entries/debug'),
    'one-shot': await import('../../src/tabs/entries/one-shot'),
    sites: await import('../../src/tabs/entries/sites'),
    watch: await import('../../src/tabs/entries/watch'),
  };
  const names = Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, Object.keys(entry).sort()]));
  expect(names).toEqual({
    background: ['withBackgroundTab'],
    connect: ['connectTab'],
    debug: ['debugTab'],
    'one-shot': ['executeTabTool', 'listTabTools'],
    sites: ['disableSite', 'enableSite', 'enabledSites', 'onTabTools', 'sitePattern', 'syncSites'],
    watch: ['keepWatching', 'onTabTools', 'unwatchTab', 'watchTab', 'watchedTabs'],
  });
});

describe('one-shot', () => {
  it.each([
    ['tab-discarded', { discarded: true }, { load: false }],
    ['tab-frozen', { frozen: true }, {}],
    ['tab-closed', new Error('No tab with id: 7.'), {}],
  ])('%s: says so and injects nothing', async (code, tab, options) => {
    const chrome = install({ tab });
    const { listTabTools, executeTabTool } = await load();
    const list = await listTabTools(7, options);
    expect(list).toMatchObject({ target: { tabId: 7 }, support: { supported: false, issue: { code } }, tools: [] });
    expect(list.issues.map((issue) => issue.code)).toEqual([code]);
    expect(await executeTabTool(7, 'search', {}, options).result).toMatchObject({ status: 'error', error: { code } });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('names the permission that the manifest lacks', async () => {
    Reflect.deleteProperty(install(), 'scripting');
    const { support } = await (await load()).listTabTools(7);
    expect(support).toMatchObject({
      issue: { code: 'missing-permission', hint: expect.stringContaining('"permissions": ["scripting"]') },
    });
  });

  it('a page that navigates meanwhile: page-changed for the list, navigated for a call', async () => {
    const chrome = install();
    const { listTabTools, executeTabTool } = await load();
    const { target, support } = await listTabTools(7);
    expect(target).toEqual({ tabId: 7, documentId: 'doc' });
    expect(support).toMatchObject({ issue: { code: 'page-changed' } });
    expect(await executeTabTool(target, 'search').result).toEqual({ status: 'navigated' });
    for (const [injection] of chrome.scripting.executeScript.mock.calls.slice(1)) {
      expect(injection).toMatchObject({ target: { tabId: 7, documentIds: ['doc'] } });
    }
  });

  it('refuses a bad input before it reaches the page', async () => {
    const chrome = install();
    const { executeTabTool } = await load();
    const result = await executeTabTool(7, 'search', 'shoes' as never).result;
    expect(result).toMatchObject({ error: { code: 'invalid-input' } });
    // Only the library went in.
    expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it('a tab that never answers: the timeout still holds, and cancel() settles at once', async () => {
    vi.useFakeTimers();
    const chrome = install();
    const { executeTabTool } = await load();
    const answer = chrome.scripting.executeScript.getMockImplementation() as (_: object) => Promise<object[]>;
    chrome.scripting.executeScript.mockImplementation((injection) =>
      'files' in injection ? answer(injection) : new Promise(() => undefined),
    );
    const hung = executeTabTool(7, 'search', {}, { timeoutMs: 1_000 }).result;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await hung).toMatchObject({ error: { code: 'timeout', hint: expect.stringContaining('frozen') } });

    const call = executeTabTool(7, 'search');
    await vi.advanceTimersByTimeAsync(0);
    call.cancel();
    expect(await call.result).toMatchObject({ error: { code: 'cancelled' } });
    const aborted = executeTabTool(7, 'search', {}, { signal: AbortSignal.abort() });
    expect(await aborted.result).toMatchObject({ error: { code: 'cancelled' } });
  });

  it('wake: activates the frozen tab, then goes back to the previous one', async () => {
    const chrome = install({ tab: { frozen: true } });
    chrome.tabs.query.mockResolvedValue([{ id: 3 }]);
    chrome.tabs.update.mockImplementation(async () => {
      chrome.current.frozen = false;
      return {};
    });
    await (await load()).listTabTools(7, { wake: true });
    expect(chrome.tabs.update.mock.calls).toEqual([
      [7, { active: true }],
      [3, { active: true }],
    ]);
    expect(chrome.scripting.executeScript).toHaveBeenCalled();
  });
});

describe('sites', () => {
  it('sitePattern covers the site on any port, and takes web pages only', async () => {
    const { sitePattern } = await load();
    expect(sitePattern('https://shop.example:8443/cart?id=1')).toBe('https://shop.example/*');
    expect(() => sitePattern('file:///C:/a.html')).toThrow(TypeError);
    expect(() => sitePattern('shop')).toThrow(TypeError);
  });

  it('syncSites registers one script for the sites granted at run time, and starts it in open tabs', async () => {
    const chrome = install();
    chrome.scripting.updateContentScripts.mockRejectedValueOnce(new Error('Nonexistent script ID'));
    const { enabledSites, syncSites } = await load();
    expect(await enabledSites()).toEqual(['https://shop.example/*']);
    expect(await syncSites({ contentFile: 'vendor/c.js' })).toBeUndefined();
    expect(chrome.scripting.registerContentScripts).toHaveBeenCalledWith([
      { id: 'webmcp-consumer', matches: ['https://shop.example/*'], js: ['vendor/c.js'], runAt: 'document_idle' },
    ]);
    expect(chrome.scripting.executeScript.mock.calls).toEqual([[{ target: { tabId: 7 }, files: ['vendor/c.js'] }]]);
  });

  it('syncSites removes the script when no site is left', async () => {
    const chrome = install();
    chrome.permissions.getAll.mockResolvedValue({ origins: [] });
    chrome.scripting.unregisterContentScripts.mockRejectedValue(new Error('Nonexistent script ID'));
    expect(await (await load()).syncSites()).toBeUndefined();
    expect(chrome.scripting.registerContentScripts).not.toHaveBeenCalled();
  });

  it('says which file is missing', async () => {
    const chrome = install({ files: false });
    const issue = await (await load()).syncSites();
    expect(issue).toMatchObject({
      code: 'library-file-missing',
      message: expect.stringContaining('webmcp-consumer.content.js'),
    });
    expect(chrome.scripting.updateContentScripts).not.toHaveBeenCalled();
  });

  it('enableSite: the user said no, or Chrome refused to ask', async () => {
    const chrome = install();
    const { enableSite } = await load();
    chrome.permissions.request.mockResolvedValueOnce(false);
    expect(await enableSite('https://shop.example/*')).toMatchObject({ code: 'host-permission-not-granted' });
    chrome.permissions.request.mockRejectedValueOnce(new Error('This function must be called during a user gesture'));
    expect(await enableSite('https://shop.example/*')).toMatchObject({ code: 'unknown-error' });
    expect(chrome.scripting.updateContentScripts).not.toHaveBeenCalled();
  });

  it('onTabTools takes only our message from a top frame', async () => {
    const chrome = install();
    const seen: unknown[] = [];
    const off = (await load()).onTabTools((event) => seen.push(event));
    const msg = { ns: 'webmcp-consumer', type: 'tab-tools', support: { supported: true }, tools: [] };
    const sender = { tab: { id: 7 }, frameId: 0, documentId: 'doc', url: 'https://shop.example/' };
    chrome.runtime.onMessage.fire(msg, { ...sender, frameId: 4 });
    chrome.runtime.onMessage.fire(msg, { url: 'chrome-extension://id/panel.html' });
    chrome.runtime.onMessage.fire({ type: 'tab-tools' }, sender);
    chrome.runtime.onMessage.fire(msg, sender);
    expect(seen).toEqual([
      { target: { tabId: 7, documentId: 'doc' }, url: sender.url, support: { supported: true }, tools: [] },
    ]);
    off();
    expect(chrome.runtime.onMessage.listeners.size).toBe(0);
  });
});

it('withBackgroundTab closes the tab, also when the work fails', async () => {
  const chrome = install();
  const { withBackgroundTab } = await load();
  expect(await withBackgroundTab('https://shop.example/', (tabId) => tabId)).toBe(7);
  await expect(withBackgroundTab('https://shop.example/', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://shop.example/', active: false });
  expect(chrome.tabs.remove).toHaveBeenCalledTimes(2);
});

describe('watched tabs', () => {
  const injected = (chrome: ReturnType<typeof install>) =>
    chrome.scripting.executeScript.mock.calls.map(([call]) => ('files' in call ? (call.files as string[])[0] : 'stop'));

  it('watches until unwatched, and injects again in every new page', async () => {
    const chrome = install();
    const { keepWatching, unwatchTab, watchedTabs, watchTab } = await load();
    const stop = keepWatching();
    chrome.storage.session.data.other = 1;
    expect(await watchTab(7, { contentFile: 'a.js' })).toBeUndefined();
    expect(await watchedTabs()).toEqual([7]);
    chrome.tabs.onUpdated.fire(7, { status: 'loading' });
    chrome.tabs.onUpdated.fire(8, { status: 'complete' });
    chrome.tabs.onUpdated.fire(7, { status: 'complete' });
    await vi.waitFor(() => expect(injected(chrome)).toEqual(['a.js', 'a.js']));

    await unwatchTab(7);
    await unwatchTab(7);
    expect(injected(chrome)).toEqual(['a.js', 'a.js', 'stop']);
    expect(await watchedTabs()).toEqual([]);
    stop();
    for (const event of [chrome.tabs.onUpdated, chrome.tabs.onReplaced, chrome.tabs.onRemoved]) {
      expect(event.listeners.size).toBe(0);
    }
  });

  it('a tab that cannot be watched is not kept, one that was watched before is', async () => {
    const chrome = install();
    const { watchedTabs, watchTab } = await load();
    const refuse = () => chrome.scripting.executeScript.mockRejectedValueOnce(new Error('No tab with id: 7.'));
    refuse();
    expect(await watchTab(7)).toMatchObject({ code: 'tab-closed' });
    expect(await watchedTabs()).toEqual([]);
    await watchTab(7);
    refuse();
    expect(await watchTab(7)).toMatchObject({ code: 'tab-closed' });
    expect(await watchedTabs()).toEqual([7]);
  });

  it('names the permission that the manifest lacks', async () => {
    Reflect.deleteProperty(install(), 'storage');
    const { unwatchTab, watchedTabs, watchTab } = await load();
    expect(await watchTab(7)).toMatchObject({ hint: expect.stringContaining('"permissions": ["storage"]') });
    expect(await watchedTabs()).toEqual([]);
    await unwatchTab(7);
  });

  it('a new page that cannot be used: listeners hear why, here and in other pages', async () => {
    const chrome = install();
    const { keepWatching, onTabTools, watchedTabs, watchTab } = await load();
    const stop = keepWatching();
    const seen = vi.fn();
    const off = onTabTools(seen);
    await watchTab(7);
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
    chrome.tabs.onUpdated.fire(7, { status: 'complete' });
    await vi.waitFor(() => expect(seen).toHaveBeenCalledOnce());
    const event = { target: { tabId: 7 }, support: { issue: { code: 'restricted-url' } }, tools: [] };
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7 }, url: '', tools: [] }));
    expect(seen.mock.calls[0]?.[0]).toMatchObject(event);
    expect(await watchedTabs()).toEqual([7]);

    // The other pages get it as a message, which only counts when it comes from the extension itself.
    const [msg] = chrome.runtime.sendMessage.mock.calls[0] as [object];
    chrome.runtime.onMessage.fire(msg, { url: 'https://evil.example/', tab: { id: 7 }, frameId: 0 });
    expect(seen).toHaveBeenCalledOnce();
    chrome.runtime.onMessage.fire(msg, { url: 'chrome-extension://id/sw.js' });
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen.mock.calls[1]?.[0]).toMatchObject(event);
    off();
    stop();
  });

  it('follows a tab that Chrome unloads, and forgets a closed one', async () => {
    const chrome = install();
    const { keepWatching, onTabTools, watchedTabs, watchTab } = await load();
    const stop = keepWatching();
    const codes: unknown[] = [];
    const off = onTabTools(({ target, support }) =>
      codes.push([target.tabId, !support.supported && support.issue.code]),
    );
    await watchTab(7, { contentFile: 'a.js' });
    chrome.tabs.onReplaced.fire(9, 7);
    chrome.tabs.onReplaced.fire(11, 10);
    await vi.waitFor(() => expect(codes).toEqual([[9, 'tab-discarded']]));
    expect(await watchedTabs()).toEqual([9]);
    expect(Object.values(chrome.storage.session.data)).toEqual([{ contentFile: 'a.js' }]);
    chrome.tabs.onRemoved.fire(9);
    await vi.waitFor(async () => expect(await watchedTabs()).toEqual([]));
    off();
    stop();
  });

  it('unwatchTab leaves a page alone that Chrome itself runs the script on, or that is not loaded', async () => {
    const chrome = install();
    const { unwatchTab, watchTab } = await load();
    const unwatch = async () => {
      chrome.scripting.executeScript.mockClear();
      await watchTab(7);
      await unwatchTab(7);
      return injected(chrome);
    };
    Object.assign(chrome.current, { url: 'https://shop.example/cart' });
    expect(await unwatch()).toEqual(['webmcp-consumer.content.js', 'stop']);
    chrome.scripting.getRegisteredContentScripts.mockResolvedValueOnce([{ matches: ['https://shop.example/*'] }]);
    expect(await unwatch()).toEqual(['webmcp-consumer.content.js']);
    chrome.runtime.getManifest.mockReturnValueOnce({
      content_scripts: [{ matches: ['https://shop.example/*'], js: ['webmcp-consumer.content.js'] }],
    });
    expect(await unwatch()).toEqual(['webmcp-consumer.content.js']);
    await watchTab(7);
    chrome.scripting.executeScript.mockClear();
    chrome.current.discarded = true;
    await unwatchTab(7);
    expect(injected(chrome)).toEqual([]);
  });
});

describe('sessions', () => {
  it('a tab that cannot be used: ready resolves, calls say why, destroy() leaves no listeners', async () => {
    const chrome = install({ tab: { frozen: true } });
    const session = (await load()).connectTab(7);
    await session.ready;
    expect(session.support).toMatchObject({ issue: { code: 'tab-frozen' } });
    expect(await session.execute('search').result).toMatchObject({ error: { code: 'tab-frozen' } });
    session.destroy();
    expect(await session.execute('search').result).toMatchObject({ error: { code: 'cancelled' } });
    for (const name of ['onUpdated', 'onRemoved', 'onReplaced'] as const) {
      expect(chrome.tabs[name].listeners.size).toBe(0);
    }
  });

  it('debugTab without the permission', async () => {
    install();
    const session = (await load()).debugTab(7);
    await session.ready;
    expect(session.support).toMatchObject({
      issue: { code: 'missing-permission', hint: expect.stringContaining('"permissions": ["debugger"]') },
    });
    session.destroy();
  });

  it('debugTab ends when the user closes the bar', async () => {
    const onDetach = fakeEvent();
    const onEvent = fakeEvent();
    const detach = vi.fn(async () => undefined);
    const sendCommand = vi.fn(async (_: object, method: string, params: { expression?: string }) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'F' } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 5 };
      if (params.expression?.includes('"type":"connect"')) {
        for (const msg of [
          { type: 'connected' },
          { type: 'ready', support: { supported: true }, issues: [], tools: [] },
        ]) {
          const payload = JSON.stringify({ ns: 'webmcp-consumer', v: 1, ...msg });
          const called = { name: 'webmcpConsumerSend', payload, executionContextId: 5 };
          onEvent.fire({ tabId: 7 }, 'Runtime.bindingCalled', called);
        }
      }
      return { result: { value: 'complete' } };
    });
    Object.assign(install(), {
      debugger: { attach: vi.fn(async () => undefined), detach, sendCommand, onDetach, onEvent },
    });
    const session = (await load()).debugTab(7);
    await session.ready;
    expect(session.support).toEqual({ supported: true });
    const pages = vi.fn();
    session.onPageChange(pages);
    onDetach.fire({ tabId: 7 }, 'canceled_by_user');
    expect(session.support).toMatchObject({
      issue: { code: 'channel-closed', hint: expect.stringContaining('closed the bar') },
    });
    expect(pages).toHaveBeenCalledTimes(1);
    expect(await session.execute('search').result).toMatchObject({ error: { code: 'channel-closed' } });
    expect(onEvent.listeners.size + onDetach.listeners.size).toBe(0);
    // It is no longer our session to end.
    expect(detach).not.toHaveBeenCalled();
  });

  it('change events compare tools by frame and name, across pages', () => {
    const tool = (id: string) => ({ id, name: id.split(':')[1] }) as ToolDescriptor;
    const state = new SessionState();
    const events: ToolsChangeEvent[] = [];
    state.session({ tabId: () => 7, execute: vi.fn(), destroy: vi.fn() }).onToolsChange((event) => events.push(event));
    state.setTools([tool('f:a:1'), tool('f:b:1')]);
    // No events before `ready`.
    expect(events).toEqual([]);
    state.markReady();
    state.setTools([tool('f:a:2'), tool('f:c:1')]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      added: [{ id: 'f:c:1' }],
      removed: [{ id: 'f:b:1' }],
      changed: [{ before: { id: 'f:a:1' }, after: { id: 'f:a:2' } }],
    });
    state.setTools([...state.tools]);
    expect(events).toHaveLength(1);
  });
});
