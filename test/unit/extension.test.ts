import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebMCP } from '../../src/core/create';
import { ISSUES_DOCS } from '../../src/core/issues';
import { diagnoseTab, explainChromeError } from '../../src/extension/index';
import { matchesPattern, originPattern, restrictionOf } from '../../src/extension/match';
import { HEALTHY_MANIFEST, installFakeChrome } from './extension-fake-chrome';

afterEach(() => {
  vi.unstubAllGlobals();
});

const codes = (report: { issues: { code: string }[] }) => report.issues.map((issue) => issue.code);

// The /extension entry is tested here, not in entries.test.ts: the core tsconfig must never see chrome types.
describe('extension entry', () => {
  it('exports diagnoseTab and explainChromeError, without side effects', async () => {
    const extension = await import('../../src/extension/index');
    expect(Object.keys(extension).sort()).toEqual(['diagnoseTab', 'explainChromeError']);
  });
});

describe('explainChromeError', () => {
  // Messages recorded by spike S8 (Chrome for Testing 157 / 159 / 160).
  it.each([
    ['Could not establish connection. Receiving end does not exist.', 'no-receiver'],
    [
      'Cannot access contents of url "http://127.0.0.1:4317/a.html". Extension manifest must request permission to access this host.',
      'missing-host-permission',
    ],
    ['Missing host permission for the tab', 'missing-host-permission'],
    ['Cannot access a chrome:// URL', 'restricted-url'],
    ['The extensions gallery cannot be scripted.', 'restricted-url'],
    ['Cannot access contents of url "chrome-extension://abc/page.html".', 'restricted-url'],
    ['Extension context invalidated.', 'extension-reloaded'],
    ['No tab with id: 999999.', 'tab-closed'],
    ['No tab with id: 999999', 'tab-closed'],
    ['No document with id 6A8A878776E48258960A964330527CDA in tab with id 1284079874', 'page-changed'],
    // Recorded by spike S21.
    ['Frame with ID 0 is showing error page', 'restricted-url'],
    ['No tab with given id 999999.', 'tab-closed'],
    ["Could not load file: 'missing.js'.", 'library-file-missing'],
    ['Another debugger is already attached to the tab with id: 1284079874.', 'debugger-busy'],
    ['Something else entirely', 'unknown-error'],
  ])('%s → %s', (message, code) => {
    const issue = explainChromeError(new Error(message));
    expect(issue.code).toBe(code);
    expect(issue.cause).toEqual({ name: 'Error', message });
    expect(issue.docs).toBe(ISSUES_DOCS);
    expect(JSON.parse(JSON.stringify(issue))).toEqual(issue);
  });

  it('accepts chrome.runtime.lastError objects and strings', () => {
    expect(explainChromeError({ message: 'Extension context invalidated.' }).code).toBe('extension-reloaded');
    expect(explainChromeError('No tab with id: 3.').code).toBe('tab-closed');
    expect(explainChromeError(undefined).code).toBe('unknown-error');
  });

  it('names the host permission for the URL in the message', () => {
    const issue = explainChromeError(
      new Error(
        'Cannot access contents of url "https://shop.example/cart". Extension manifest must request permission to access this host.',
      ),
    );
    expect(issue.hint).toContain('"host_permissions": ["https://shop.example/*"]');
  });
});

describe('explainChromeError on an unloaded tab', () => {
  it('a permission error without a URL also points at tab.discarded (S15)', () => {
    const issue = explainChromeError(
      new Error(
        'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
      ),
    );
    expect(issue.code).toBe('missing-host-permission');
    expect(issue.hint).toContain('`tab.discarded`');
  });
});

describe('match patterns', () => {
  const url = (href: string) => new URL(href);
  it.each([
    ['<all_urls>', 'http://localhost:4317/a', true],
    ['<all_urls>', 'file:///C:/a.html', true],
    ['<all_urls>', 'chrome://version/', false],
    ['http://localhost/*', 'http://localhost:4317/a.html', true],
    ['http://localhost/*', 'http://127.0.0.1:4317/a.html', false],
    ['http://localhost:4317/*', 'http://localhost:4317/a.html', true],
    ['http://localhost:9999/*', 'http://localhost:4317/a.html', false],
    ['*://*.example.com/*', 'https://shop.example.com/x', true],
    ['*://*.example.com/*', 'https://example.com/x', true],
    ['*://*.example.com/*', 'https://notexample.com/x', false],
    ['*://example.com/*', 'ftp://example.com/x', false],
    ['https://example.com/shop/*', 'https://example.com/shop/cart?a=1', true],
    ['https://example.com/shop/*', 'https://example.com/blog', false],
    ['file:///*', 'file:///C:/a.html', true],
    ['not a pattern', 'https://example.com/', false],
  ])('%s matches %s: %s', (pattern, href, expected) => {
    expect(matchesPattern(pattern, url(href))).toBe(expected);
  });

  it.each([
    ['chrome://extensions/', true],
    ['chrome-extension://abc/panel.html', true],
    ['view-source:https://example.com/', true],
    ['about:blank', true],
    ['https://chromewebstore.google.com/detail/x', true],
    ['https://chrome.google.com/webstore/detail/x', true],
    ['https://example.com/report.PDF', true],
    ['https://example.com/', false],
    ['file:///C:/a.html', false],
  ])('%s is restricted: %s', (href, expected) => {
    expect(restrictionOf(url(href)) !== undefined).toBe(expected);
  });

  it('builds the origin pattern a manifest needs', () => {
    expect(originPattern(url('https://shop.example:8443/a'))).toBe('https://shop.example/*');
    expect(originPattern(url('file:///C:/a.html'))).toBe('file:///*');
  });
});

describe('diagnoseTab', () => {
  it('reports a healthy tab', async () => {
    const chrome = installFakeChrome();
    const report = await diagnoseTab(7);
    expect(report).toEqual({
      ok: true,
      issues: [],
      url: 'http://localhost:4317/page.html',
      chromeVersion: expect.any(Number),
    });
    expect(chrome.scripting?.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7, frameIds: [0] }, args: ['webmcp-consumer.instance'] }),
    );
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it('only reads: no injection of files, no messaging, no permission requests', async () => {
    const chrome = installFakeChrome();
    await diagnoseTab(7);
    const injection = chrome.scripting?.executeScript.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(injection).sort()).toEqual(['args', 'func', 'target']);
  });

  it('a closed tab → tab-closed', async () => {
    installFakeChrome({ tab: new Error('No tab with id: 999999.') });
    const report = await diagnoseTab(999999);
    expect(report.ok).toBe(false);
    expect(codes(report)).toEqual(['tab-closed']);
    expect(report.url).toBeUndefined();
  });

  it('no URL → missing-host-permission, URL checks and probe skipped', async () => {
    const chrome = installFakeChrome({ tab: {} });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['missing-host-permission']);
    expect(report.issues[0]?.message).toContain("Cannot read this tab's URL");
    expect(chrome.permissions.contains).not.toHaveBeenCalled();
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('uses pendingUrl while the tab loads', async () => {
    installFakeChrome({ tab: { pendingUrl: 'http://localhost:4317/next.html' } });
    expect((await diagnoseTab(1)).url).toBe('http://localhost:4317/next.html');
  });

  it.each([
    ['discarded', 'tab-discarded'],
    ['frozen', 'tab-frozen'],
  ])('a %s tab → %s, probe skipped', async (state, code) => {
    const url = 'http://localhost:4317/page.html';
    const chrome = installFakeChrome({ tab: { url, [state]: true } });
    const report = await diagnoseTab(1);
    expect(report.ok).toBe(false);
    expect(codes(report)).toEqual([code]);
    // In a frozen tab the probe would stay pending until the tab wakes up.
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('chrome:// → restricted-url, probe skipped', async () => {
    const chrome = installFakeChrome({ tab: { url: 'chrome://version/' } });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['restricted-url']);
    expect(report.url).toBe('chrome://version/');
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('file:// without file access → file-access-disabled', async () => {
    installFakeChrome({
      tab: { url: 'file:///C:/page.html' },
      manifest: {
        ...HEALTHY_MANIFEST,
        host_permissions: ['<all_urls>'],
        content_scripts: [{ matches: ['<all_urls>'] }],
      },
      granted: ['file:///*'],
    });
    expect(codes(await diagnoseTab(1))).toEqual(['file-access-disabled']);
  });

  it('file:// with file access passes', async () => {
    installFakeChrome({
      tab: { url: 'file:///C:/page.html' },
      manifest: { ...HEALTHY_MANIFEST, host_permissions: ['file:///*'], content_scripts: [{ matches: ['file:///*'] }] },
      granted: ['file:///*'],
      fileAccess: true,
    });
    expect((await diagnoseTab(1)).ok).toBe(true);
  });

  it('manifest without scripting → warning missing-permission, probe skipped', async () => {
    installFakeChrome({ manifest: { ...HEALTHY_MANIFEST, permissions: ['tabs'] }, scripting: false });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['missing-permission']);
    expect(report.ok).toBe(true);
    expect(report.issues[0]?.hint).toContain('"permissions": ["scripting"]');
  });

  it('no host permission for the URL → missing-host-permission with a manifest snippet', async () => {
    const chrome = installFakeChrome({ tab: { url: 'https://shop.example/cart' } });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['missing-host-permission', 'content-script-not-matching']);
    expect(report.issues[0]?.hint).toContain('"host_permissions": ["https://shop.example/*"]');
    expect(report.ok).toBe(false);
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('a host reached only by a content script → warning missing-host-permission, probe skipped', async () => {
    const chrome = installFakeChrome({ manifest: { ...HEALTHY_MANIFEST, host_permissions: [] } });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['missing-host-permission']);
    expect(report.issues[0]).toMatchObject({ severity: 'warning' });
    expect(report.issues[0]?.message).toContain('The content script runs on this page');
    expect(report.issues[0]?.hint).toContain('"host_permissions": ["http://localhost/*"]');
    expect(report.ok).toBe(true);
    expect(chrome.permissions.contains).not.toHaveBeenCalled();
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('activeTab counts as a host permission; the probe decides', async () => {
    const chrome = installFakeChrome({
      tab: { url: 'https://shop.example/cart' },
      manifest: { permissions: ['scripting', 'activeTab'], minimum_chrome_version: '157' },
      probe: new Error(
        'Cannot access contents of url "https://shop.example/cart". Extension manifest must request permission to access this host.',
      ),
    });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['missing-host-permission']);
    expect(chrome.permissions.contains).not.toHaveBeenCalled();
  });

  it('content scripts that do not match (or exclude) the URL → content-script-not-matching', async () => {
    installFakeChrome({
      manifest: {
        ...HEALTHY_MANIFEST,
        content_scripts: [{ matches: ['http://localhost/*'], exclude_matches: ['http://localhost/page.html'] }],
      },
    });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['content-script-not-matching']);
    expect(report.issues[0]?.severity).toBe('warning');
  });

  it('no content_scripts at all (programmatic injection) is fine', async () => {
    installFakeChrome({ manifest: { ...HEALTHY_MANIFEST, content_scripts: [] } });
    expect(codes(await diagnoseTab(1))).toEqual([]);
  });

  it.each([
    [undefined, 'The manifest has no `minimum_chrome_version`.'],
    ['120', 'The manifest allows Chrome 120, which has no WebMCP.'],
  ])('minimum_chrome_version %s → warning min-chrome-version', async (version, message) => {
    const { minimum_chrome_version: _, ...rest } = HEALTHY_MANIFEST;
    installFakeChrome({ manifest: version === undefined ? rest : { ...rest, minimum_chrome_version: version } });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['min-chrome-version']);
    expect(report.issues[0]?.message).toBe(message);
    expect(report.ok).toBe(true);
  });

  it('optional host permission not granted → host-permission-not-granted, probe skipped', async () => {
    const chrome = installFakeChrome({
      manifest: { ...HEALTHY_MANIFEST, host_permissions: [], optional_host_permissions: ['http://localhost/*'] },
      granted: [],
    });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['host-permission-not-granted']);
    expect(chrome.permissions.contains).toHaveBeenCalledWith({ origins: ['http://localhost:4317/*'] });
    expect(chrome.scripting?.executeScript).not.toHaveBeenCalled();
  });

  it('asks for the granted origin with its port', async () => {
    const chrome = installFakeChrome({
      manifest: {
        ...HEALTHY_MANIFEST,
        host_permissions: ['http://localhost:4317/*'],
        content_scripts: [{ matches: ['http://localhost:4317/*'] }],
      },
      granted: ['http://localhost:4317/*'],
    });
    expect(codes(await diagnoseTab(1))).toEqual([]);
    expect(chrome.permissions.contains).toHaveBeenCalledWith({ origins: ['http://localhost:4317/*'] });
  });

  it('library not loaded in the tab → library-not-loaded', async () => {
    installFakeChrome({ probe: { loaded: false } });
    expect(codes(await diagnoseTab(1))).toEqual(['library-not-loaded']);
  });

  it('a probe without result (frame error) → library-not-loaded', async () => {
    installFakeChrome({ probe: undefined });
    expect(codes(await diagnoseTab(1))).toEqual(['library-not-loaded']);
  });

  it('another marker version → protocol-mismatch', async () => {
    installFakeChrome({ probe: { loaded: true, v: 2, support: { supported: true } } });
    const report = await diagnoseTab(1);
    expect(codes(report)).toEqual(['protocol-mismatch']);
    expect(report.issues[0]?.message).toContain('marker version 2');
  });

  it('the core support issue from the tab is reported as is', async () => {
    const issue = { code: 'api-disabled', severity: 'error', message: 'm', hint: 'h' };
    installFakeChrome({ probe: { loaded: true, v: 1, support: { supported: false, issue } } });
    const report = await diagnoseTab(1);
    expect(report.issues).toEqual([issue]);
    expect(report.ok).toBe(false);
  });

  describe('WebMCP missing in the extension world', () => {
    const missing = (code: string) => ({
      loaded: true,
      v: 1,
      support: { supported: false, issue: { code, severity: 'error', message: 'm', hint: 'h' } },
    });

    it.each(['api-disabled', 'browser-unsupported'])(
      '%s, but the page has it → content-script-too-early',
      async (c) => {
        const chrome = installFakeChrome({ probe: missing(c), page: true });
        const report = await diagnoseTab(1);
        expect(codes(report)).toEqual(['content-script-too-early']);
        expect(report.ok).toBe(false);
        expect(report.issues[0]?.hint).toContain('"run_at": "document_idle"');
        expect(chrome.scripting?.executeScript).toHaveBeenLastCalledWith(
          expect.objectContaining({ world: 'MAIN', target: { tabId: 1, frameIds: [0] } }),
        );
      },
    );

    it('missing in the page too, or the page cannot be probed → the core issue', async () => {
      installFakeChrome({ probe: missing('api-disabled'), page: false });
      expect(codes(await diagnoseTab(1))).toEqual(['api-disabled']);
      installFakeChrome({ probe: missing('api-disabled'), page: new Error('blocked') });
      expect(codes(await diagnoseTab(1))).toEqual(['api-disabled']);
    });

    it('other support issues and a healthy library do not probe the page', async () => {
      const policy = installFakeChrome({ probe: missing('permissions-policy'), page: true });
      expect(codes(await diagnoseTab(1))).toEqual(['permissions-policy']);
      expect(policy.scripting?.executeScript).toHaveBeenCalledTimes(1);
      const healthy = installFakeChrome({ page: true });
      expect(codes(await diagnoseTab(1))).toEqual([]);
      expect(healthy.scripting?.executeScript).toHaveBeenCalledTimes(1);
    });

    it('the page probe accepts only the native API, not a polyfill', async () => {
      const chrome = installFakeChrome({ probe: missing('api-disabled') });
      await diagnoseTab(1);
      const injection = chrome.scripting?.executeScript.mock.calls[1]?.[0] as unknown as { func: () => boolean };
      const set = (value: unknown) =>
        Object.defineProperty(document, 'modelContext', { value, configurable: true, writable: true });
      try {
        expect(injection.func()).toBe(false);
        set({ getTools: () => [] });
        expect(injection.func()).toBe(false);
        set({ getTools: Array.prototype.slice });
        expect(injection.func()).toBe(true);
      } finally {
        Reflect.deleteProperty(document, 'modelContext');
      }
    });
  });

  it('a failing probe is explained', async () => {
    installFakeChrome({ probe: new Error('No tab with id: 1') });
    expect(codes(await diagnoseTab(1))).toEqual(['tab-closed']);
  });

  it('throws outside extension contexts', async () => {
    vi.stubGlobal('chrome', undefined);
    await expect(diagnoseTab(1)).rejects.toThrow(TypeError);
  });
});

describe('the probe function', () => {
  it('reads the marker the core sets', async () => {
    const chrome = installFakeChrome();
    await diagnoseTab(1);
    const injection = chrome.scripting?.executeScript.mock.calls[0]?.[0] as unknown as {
      func: (key: string) => unknown;
      args: [string];
    };
    expect(injection.func(...injection.args)).toEqual({ loaded: false });

    const webmcp = createWebMCP();
    const outcome = injection.func(...injection.args) as { loaded: boolean; v: number; support: unknown };
    expect(outcome).toEqual({ loaded: true, v: 1, support: webmcp.support });
    expect(JSON.parse(JSON.stringify(outcome))).toEqual(outcome);
    webmcp.destroy();
    expect(injection.func(...injection.args)).toEqual({ loaded: false });
  });
});
