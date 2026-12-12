import { describe, expect, it } from 'vitest';
import docs06 from '../../docs/06-errors-and-diagnostics.md?raw';
import {
  CALL_ISSUES,
  type CoreIssueCode,
  createIssue,
  errorResult,
  ISSUES_DOCS,
  mapExecuteError,
  mapGetToolsError,
  PAGE_ISSUES,
  toCause,
} from '../../src/core/issues';
import type { IssueCode } from '../../src/core/types';
import {
  ACCESS_ISSUES,
  createExtensionIssue,
  DIAGNOSIS_ISSUES,
  type ExtensionIssueCode,
} from '../../src/extension/issues';
import { createRpcIssue, RPC_ISSUES, type RpcIssueCode, resultOf } from '../../src/rpc/issues';

const CORE_ISSUES = { ...CALL_ISSUES, ...PAGE_ISSUES };
const EXTENSION_ISSUES = { ...ACCESS_ISSUES, ...DIAGNOSIS_ISSUES };

/** Every IssueCode with the layer whose hint table owns it. The Record type makes the list exhaustive. */
const ALL_CODES: Record<IssueCode, 'core' | 'rpc' | 'extension'> = {
  'wrong-context': 'core',
  'insecure-context': 'core',
  'legacy-api': 'core',
  'browser-unsupported': 'core',
  'api-disabled': 'core',
  'permissions-policy': 'core',
  'invalid-option': 'core',
  'no-tools': 'core',
  'cross-origin-hidden': 'core',
  'multiple-instances': 'core',
  'not-found': 'core',
  'ambiguous-name': 'core',
  'invalid-input': 'core',
  'tool-failed': 'core',
  timeout: 'core',
  cancelled: 'core',
  'invalid-state': 'core',
  'opaque-origin': 'core',
  'unknown-error': 'core',
  'no-receiver': 'rpc',
  'channel-timeout': 'rpc',
  'channel-closed': 'rpc',
  'protocol-mismatch': 'rpc',
  'missing-host-permission': 'extension',
  'restricted-url': 'extension',
  'file-access-disabled': 'extension',
  'missing-permission': 'extension',
  'content-script-not-matching': 'extension',
  'min-chrome-version': 'extension',
  'host-permission-not-granted': 'extension',
  'library-not-loaded': 'extension',
  'content-script-too-early': 'extension',
  'result-not-sent': 'rpc',
  'extension-reloaded': 'extension',
  'tab-closed': 'extension',
  'tab-discarded': 'extension',
  'tab-frozen': 'extension',
  'page-changed': 'extension',
  'library-file-missing': 'extension',
  'debugger-busy': 'extension',
};

/** The exact hint of every core code (docs/06 core and execution catalogs). */
const EXPECTED_HINTS: Record<CoreIssueCode, string> = {
  'wrong-context': 'WebMCP only works in a page context. Run the library in a content script or use `/rpc`.',
  'insecure-context': 'WebMCP requires HTTPS or localhost.',
  'legacy-api':
    'Found `navigator.modelContext`: an old Chrome API or a page polyfill (e.g. MCP-B in the main world). This library uses only the native `document.modelContext` (Chrome ≥ 157).',
  'browser-unsupported': 'Chrome ≥ 157 is required.',
  'api-disabled':
    'Enable `chrome://flags/#enable-webmcp-testing` (command line: `--enable-features=WebMCP`), or the page needs an origin-trial token. With a token, run content scripts at `document_end` or later.',
  'permissions-policy': 'The page or frame blocks WebMCP (`Permissions-Policy: tools`). Iframes need `allow="tools"`.',
  'invalid-option': 'Check the `createWebMCP()` options: `fromOrigins` must list https (or localhost) origins.',
  'no-tools': 'The page exposes no tools, or is still registering them.',
  'cross-origin-hidden': 'Cross-origin tools need `fromOrigins`, `exposedTo` on the page and `allow="tools"`.',
  'multiple-instances':
    'The library was injected more than once. Reusing the existing instance; options of the second call were ignored:',
  'not-found':
    'The tool is gone or its definition changed (unregistered, re-registered or the page reloaded). Refresh the list.',
  'ambiguous-name': 'Several frames expose a tool with this name. Call it by id:',
  'invalid-input':
    "Pass a plain JSON object or array that matches the tool's `inputSchema`. For a form tool, `format` can be a regular expression the value must match (e.g. `14:30` for a time field).",
  'tool-failed':
    "The page's tool threw or returned a non-serializable result. Check the input against the tool's `inputSchema`. Chrome logs the tool's own error in the page's console.",
  timeout: 'The tool did not respond within `timeoutMs`. It may still have run; check before retrying.',
  cancelled: 'The call was cancelled by the caller.',
  'invalid-state': 'The document is not active (e.g. in the bfcache). Retry when the page is active again.',
  'opaque-origin': 'Tools from an opaque origin (sandboxed iframe) cannot be executed.',
  'unknown-error': 'Unexpected error from WebMCP. See `cause` and report it with your Chrome version.',
};

/** The exact hint of every `/rpc` code (docs/06 `/rpc` catalog). */
const EXPECTED_RPC_HINTS: Record<RpcIssueCode, string> = {
  'no-receiver':
    '`exposeWebMCP()` is not running on the other side. Usually: no content script in this tab (tab opened before the extension was installed, `matches` does not cover the URL, `run_at` too late).',
  'channel-timeout':
    'The channel is not responding. Check whether the port was closed (navigation, service worker suspended).',
  'channel-closed':
    'The other side went away (navigation, tab closed, extension reloaded). The tool may have run; refresh the list before retrying.',
  'result-not-sent':
    'The result is probably too large: Chrome limits an extension message to 64 MiB. The tool has run, so check before retrying. Ask it for less data, or use the result in the content script.',
  'protocol-mismatch': 'Different library versions in the content script and the panel. Rebuild the extension.',
};

/** The exact hint of every `/extension` code (docs/06 `/extension` catalog). */
const EXPECTED_EXTENSION_HINTS: Record<ExtensionIssueCode, string> = {
  'missing-host-permission': 'Add a matching `host_permissions` entry to the manifest or use `activeTab`.',
  'restricted-url':
    'Extensions cannot access this page (`chrome://` and other browser pages, other extensions, the Chrome Web Store, `view-source:`, the PDF viewer). Use a regular web page.',
  'file-access-disabled': "Enable 'Allow access to file URLs' in the extension details (`chrome://extensions`).",
  'missing-permission':
    'Add to manifest: `"permissions": ["scripting"]` (needed for programmatic injection and for the `diagnoseTab()` probe).',
  'content-script-not-matching':
    'Add the URL to `content_scripts[].matches` (and check `exclude_matches`), or inject the library with `chrome.scripting.executeScript`.',
  'min-chrome-version': 'Add to manifest: `"minimum_chrome_version": "157"` (WebMCP needs Chrome ≥ 157).',
  'host-permission-not-granted':
    'The permission is optional and the user has not granted it. Call `chrome.permissions.request` in response to a user gesture.',
  'library-not-loaded':
    'The content script is not running in this tab, or it has not called `createWebMCP()`. Tabs opened before installation need a reload or manual injection.',
  'content-script-too-early':
    'A content script of this extension ran before Chrome read the page\'s origin-trial token. If any of them touches `document` that early, WebMCP stays hidden from the whole extension until the page reloads. Use `"run_at": "document_idle"` (or `document_end`) for every content script on this page, then reload the tab.',
  'extension-reloaded': 'The extension was reloaded. Refresh the tab.',
  'tab-closed': 'The tab was closed (or the id is wrong). Stop using this tab id.',
  'tab-discarded':
    'There is no page to run in. Load it with `chrome.tabs.reload(tabId)`, which keeps the tab in the background, and wait for `status: "complete"`. Discarding gives the tab a new id: follow `chrome.tabs.onReplaced`.',
  'tab-frozen':
    'Nothing runs in a frozen tab: `executeScript` stays pending and runs later, when the tab wakes up. Check `tab.frozen` before you inject, and activate the tab with `chrome.tabs.update(tabId, { active: true })`, or reload it if you can lose its state.',
  'page-changed':
    'The page navigated or reloaded, so this `documentId` is gone and nothing ran. Inject the library again and refresh the list.',
  'library-file-missing':
    'Copy the library build into your extension (`webmcp-consumer.iife.js` or `webmcp-consumer.content.js` from `node_modules/webmcp-consumer/dist/`), and give its path from the root of the extension if it is elsewhere.',
  'debugger-busy':
    'A tab takes one `chrome.debugger` session. If it is yours, reuse it or `destroy()` it first. If it belongs to another extension, use an approach without the debugger.',
};

/** The hint table of every layer. */
const TABLES: Record<'core' | 'rpc' | 'extension', Readonly<Record<string, unknown>>> = {
  core: CORE_ISSUES,
  rpc: RPC_ISSUES,
  extension: EXTENSION_ISSUES,
};

describe('issue catalog', () => {
  it.each(Object.entries(EXPECTED_HINTS))('%s has its hint', (code, hint) => {
    const issue = createIssue(code as CoreIssueCode);
    expect(issue.code).toBe(code);
    expect(issue.hint).toBe(hint);
    expect(issue.docs).toBe(ISSUES_DOCS);
    expect(issue.message.length).toBeGreaterThan(0);
  });

  it('core table covers exactly the core codes', () => {
    const core = Object.entries(ALL_CODES)
      .filter(([, layer]) => layer === 'core')
      .map(([code]) => code);
    expect(Object.keys(CORE_ISSUES).sort()).toEqual(core.sort());
  });

  it('rpc table covers exactly the rpc codes', () => {
    const rpc = Object.entries(ALL_CODES)
      .filter(([, layer]) => layer === 'rpc')
      .map(([code]) => code);
    expect(Object.keys(RPC_ISSUES).sort()).toEqual(rpc.sort());
  });

  it('the tables together cover the union, each code in exactly one table', () => {
    const owners = new Map<string, string[]>();
    for (const [layer, table] of Object.entries(TABLES)) {
      for (const code of Object.keys(table)) owners.set(code, [...(owners.get(code) ?? []), layer]);
    }
    for (const [code, layer] of Object.entries(ALL_CODES)) expect(owners.get(code), code).toEqual([layer]);
    for (const code of owners.keys()) expect(ALL_CODES, code).toHaveProperty(code);
  });

  it('every code is documented in docs/06', () => {
    for (const code of Object.keys(ALL_CODES)) expect(docs06, code).toContain(`\`${code}\``);
  });

  it('every code in a docs/06 catalog table is in the union', () => {
    const tableCodes = [...docs06.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]);
    expect(tableCodes.length).toBeGreaterThan(20);
    for (const code of tableCodes) expect(ALL_CODES, code).toHaveProperty(code as string);
  });

  it('severities and retriable flags follow docs/06', () => {
    expect(CORE_ISSUES['no-tools'].severity).toBe('info');
    expect(CORE_ISSUES['cross-origin-hidden'].severity).toBe('info');
    expect(CORE_ISSUES['multiple-instances'].severity).toBe('warning');
    const retriable = Object.entries(CORE_ISSUES)
      .filter(([, spec]) => spec.retriable)
      .map(([code]) => code);
    expect(retriable).toEqual(['invalid-state']);
  });

  it('appends detail to the hint and keeps cause as plain JSON', () => {
    const issue = createIssue('ambiguous-name', {
      detail: '0:a:1, 1:a:1',
      cause: new DOMException('m', 'NotFoundError'),
    });
    expect(issue.hint).toBe('Several frames expose a tool with this name. Call it by id: 0:a:1, 1:a:1');
    expect(issue.cause).toEqual({ name: 'NotFoundError', message: 'm' });
    expect(JSON.parse(JSON.stringify(issue))).toEqual(issue);
  });

  it('errorResult carries retriable', () => {
    expect(errorResult('invalid-state').error.retriable).toBe(true);
    expect(errorResult('timeout').error.retriable).toBe(false);
  });
});

describe('rpc issue catalog', () => {
  it.each(Object.entries(EXPECTED_RPC_HINTS))('%s has its hint', (code, hint) => {
    const issue = createRpcIssue(code as RpcIssueCode);
    expect(issue.code).toBe(code);
    expect(issue.hint).toBe(hint);
    expect(issue.severity).toBe('error');
    expect(issue.docs).toBe(ISSUES_DOCS);
    expect(issue.message.length).toBeGreaterThan(0);
  });

  it('only channel-timeout is retriable (docs/06)', () => {
    const retriable = Object.entries(RPC_ISSUES)
      .filter(([, spec]) => spec.retriable)
      .map(([code]) => code);
    expect(retriable).toEqual(['channel-timeout']);
    expect(resultOf(createRpcIssue('channel-timeout'))).toMatchObject({ error: { retriable: true } });
    expect(resultOf(createRpcIssue('channel-closed', 'm'))).toMatchObject({
      status: 'error',
      error: { code: 'channel-closed', message: 'm', retriable: false },
    });
  });

  it('the hints match docs/06', () => {
    for (const hint of Object.values(EXPECTED_RPC_HINTS)) expect(docs06).toContain(hint);
  });
});

describe('extension issue catalog', () => {
  it.each(Object.entries(EXPECTED_EXTENSION_HINTS))('%s has its hint', (code, hint) => {
    const issue = createExtensionIssue(code as ExtensionIssueCode);
    expect(issue.code).toBe(code);
    expect(issue.hint).toBe(hint);
    expect(issue.docs).toBe(ISSUES_DOCS);
    expect(issue.message.length).toBeGreaterThan(0);
  });

  it('extension table covers exactly the extension codes', () => {
    const extension = Object.entries(ALL_CODES)
      .filter(([, layer]) => layer === 'extension')
      .map(([code]) => code);
    expect(Object.keys(EXTENSION_ISSUES).sort()).toEqual(extension.sort());
  });

  it('manifest advice is a warning, everything else an error', () => {
    const warnings = Object.entries(EXTENSION_ISSUES)
      .filter(([, spec]) => spec.severity === 'warning')
      .map(([code]) => code)
      .sort();
    expect(warnings).toEqual(['content-script-not-matching', 'min-chrome-version', 'missing-permission']);
  });

  it('appends detail and keeps cause as plain JSON', () => {
    const issue = createExtensionIssue('missing-host-permission', { detail: 'x', cause: new Error('m') });
    expect(issue.hint).toBe(`${EXPECTED_EXTENSION_HINTS['missing-host-permission']} x`);
    expect(issue.cause).toEqual({ name: 'Error', message: 'm' });
    expect(createExtensionIssue('missing-host-permission', { severity: 'warning' }).severity).toBe('warning');
    expect(EXTENSION_ISSUES['missing-host-permission'].severity).toBe('error');
  });

  it('the hints match docs/06', () => {
    for (const hint of Object.values(EXPECTED_EXTENSION_HINTS)) expect(docs06).toContain(hint);
  });
});

describe('toCause', () => {
  it('handles errors, DOMExceptions and other values', () => {
    expect(toCause(new TypeError('t'))).toEqual({ name: 'TypeError', message: 't' });
    expect(toCause('x')).toEqual({ name: 'string', message: 'x' });
    expect(toCause(undefined)).toEqual({ name: 'undefined', message: 'undefined' });
    expect(toCause({})).toEqual({ name: 'Error', message: '' });
  });
});

describe('mapExecuteError', () => {
  const dom = (name: string) => new DOMException(name, name);
  it.each([
    [new TypeError('bad input'), 'invalid-input'],
    [dom('DataError'), 'invalid-input'],
    [dom('OperationError'), 'tool-failed'],
    [dom('UnknownError'), 'tool-failed'],
    [dom('NotFoundError'), 'not-found'],
    [dom('NotAllowedError'), 'permissions-policy'],
    [dom('NotSupportedError'), 'opaque-origin'],
    [dom('InvalidStateError'), 'invalid-state'],
    [dom('SyntaxError'), 'unknown-error'],
    ['weird', 'unknown-error'],
  ])('%s → %s', (error, code) => {
    const result = mapExecuteError(error);
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error.code).toBe(code);
      expect(result.error.cause).toEqual(toCause(error));
    }
  });

  it('an AbortError we did not cause is a navigation (P31)', () => {
    expect(mapExecuteError(dom('AbortError'))).toEqual({ status: 'navigated' });
  });
});

describe('mapGetToolsError', () => {
  it('maps NotAllowedError, SecurityError and others', () => {
    expect(mapGetToolsError(new DOMException('x', 'NotAllowedError')).code).toBe('permissions-policy');
    expect(mapGetToolsError(new DOMException('x', 'SecurityError')).code).toBe('invalid-option');
    expect(mapGetToolsError(new Error('x')).code).toBe('unknown-error');
  });
});
