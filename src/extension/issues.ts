/**
 * `/extension` issue table (hints for the codes `diagnoseTab` and `explainChromeError` raise). Kept out of the core so
 * the core bundle carries only core hints (decision P16). `diagnoseTab` and `explainChromeError` also report
 * `no-receiver` and `protocol-mismatch` from the `/rpc` table and `unknown-error` from the core table.
 */
import { buildIssue, type IssueExtra, type IssueSpec } from '../core/issues';
import type { IssueCode, WebMCPIssue } from '../core/types';

/** A code `/extension` raises. */
export type ExtensionIssueCode = Extract<
  IssueCode,
  | 'missing-host-permission'
  | 'restricted-url'
  | 'file-access-disabled'
  | 'missing-permission'
  | 'content-script-not-matching'
  | 'min-chrome-version'
  | 'host-permission-not-granted'
  | 'library-not-loaded'
  | 'content-script-too-early'
  | 'extension-reloaded'
  | 'tab-closed'
  | 'tab-discarded'
  | 'tab-frozen'
  | 'page-changed'
  | 'library-file-missing'
  | 'debugger-busy'
>;

/** A code that only `diagnoseTab()` raises. */
type DiagnosisIssueCode = Extract<
  ExtensionIssueCode,
  | 'file-access-disabled'
  | 'missing-permission'
  | 'content-script-not-matching'
  | 'min-chrome-version'
  | 'library-not-loaded'
  | 'content-script-too-early'
>;

/** A code for a tab that cannot be used: raised by `explainChromeError()` and `/tabs` too. */
export type AccessIssueCode = Exclude<ExtensionIssueCode, DiagnosisIssueCode>;

/** Hints for {@link AccessIssueCode}. Separate, so that `/tabs` does not carry the hints of `diagnoseTab()`. */
export const ACCESS_ISSUES: Readonly<Record<AccessIssueCode, IssueSpec>> = {
  'missing-host-permission': {
    severity: 'error',
    message: 'The extension has no host permission for this tab.',
    hint: 'Add a matching `host_permissions` entry to the manifest or use `activeTab`.',
  },
  'restricted-url': {
    severity: 'error',
    message: 'This page is off limits to extensions.',
    hint:
      'Extensions cannot access this page (`chrome://` and other browser pages, other extensions, the Chrome Web ' +
      'Store, `view-source:`, the PDF viewer). Use a regular web page.',
  },
  'host-permission-not-granted': {
    severity: 'error',
    message: 'The host permission for this tab is not granted.',
    hint:
      'The permission is optional and the user has not granted it. Call `chrome.permissions.request` in response ' +
      'to a user gesture.',
  },
  'extension-reloaded': {
    severity: 'error',
    message: 'The extension context was invalidated.',
    hint: 'The extension was reloaded. Refresh the tab.',
  },
  'tab-closed': {
    severity: 'error',
    message: 'The tab does not exist.',
    hint: 'The tab was closed (or the id is wrong). Stop using this tab id.',
  },
  'tab-discarded': {
    severity: 'error',
    message: 'Chrome unloaded this tab to save memory.',
    hint:
      'There is no page to run in. Load it with `chrome.tabs.reload(tabId)`, which keeps the tab in the background, ' +
      'and wait for `status: "complete"`. Discarding gives the tab a new id: follow `chrome.tabs.onReplaced`.',
  },
  'tab-frozen': {
    severity: 'error',
    message: 'Chrome froze this background tab.',
    hint:
      'Nothing runs in a frozen tab: `executeScript` stays pending and runs later, when the tab wakes up. Check ' +
      '`tab.frozen` before you inject, and activate the tab with `chrome.tabs.update(tabId, { active: true })`, or ' +
      'reload it if you can lose its state.',
  },
  'page-changed': {
    severity: 'error',
    message: 'The tab shows another document now.',
    hint:
      'The page navigated or reloaded, so this `documentId` is gone and nothing ran. Inject the library again and ' +
      'refresh the list.',
  },
  'library-file-missing': {
    severity: 'error',
    message: 'The file to inject is not in the extension.',
    hint:
      'Copy the library build into your extension (`webmcp-consumer.iife.js` or `webmcp-consumer.content.js` from ' +
      '`node_modules/webmcp-consumer/dist/`), and give its path from the root of the extension if it is elsewhere.',
  },
  'debugger-busy': {
    severity: 'error',
    message: 'Another debugger is attached to this tab.',
    hint:
      'A tab takes one `chrome.debugger` session. If it is yours, reuse it or `destroy()` it first. If it belongs to ' +
      'another extension, use an approach without the debugger.',
  },
};

/** Hints for the codes that only `diagnoseTab()` raises. */
export const DIAGNOSIS_ISSUES: Readonly<Record<DiagnosisIssueCode, IssueSpec>> = {
  'file-access-disabled': {
    severity: 'error',
    message: 'The extension may not access `file://` URLs.',
    hint: "Enable 'Allow access to file URLs' in the extension details (`chrome://extensions`).",
  },
  'missing-permission': {
    severity: 'warning',
    message: 'The manifest does not request the `scripting` permission.',
    hint:
      'Add to manifest: `"permissions": ["scripting"]` (needed for programmatic injection and for the ' +
      '`diagnoseTab()` probe).',
  },
  'content-script-not-matching': {
    severity: 'warning',
    message: 'No `content_scripts` entry of the manifest matches this URL.',
    hint:
      'Add the URL to `content_scripts[].matches` (and check `exclude_matches`), or inject the library with ' +
      '`chrome.scripting.executeScript`.',
  },
  'min-chrome-version': {
    severity: 'warning',
    message: 'The manifest allows Chrome versions without WebMCP.',
    hint: 'Add to manifest: `"minimum_chrome_version": "157"` (WebMCP needs Chrome ≥ 157).',
  },
  'library-not-loaded': {
    severity: 'error',
    message: 'The library is not running in this tab.',
    hint:
      'The content script is not running in this tab, or it has not called `createWebMCP()`. Tabs opened before ' +
      'installation need a reload or manual injection.',
  },
  'content-script-too-early': {
    severity: 'error',
    message: 'The page has WebMCP, but a content script that ran too early hid it from the extension.',
    hint:
      "A content script of this extension ran before Chrome read the page's origin-trial token. If any of them touches " +
      '`document` that early, WebMCP stays hidden from the whole extension until the page reloads. Use ' +
      '`"run_at": "document_idle"` (or `document_end`) for every content script on this page, then reload the tab.',
  },
};

/** Builds an issue about a tab that cannot be used. */
export const createAccessIssue = (code: AccessIssueCode, extra?: IssueExtra): WebMCPIssue =>
  buildIssue(code, ACCESS_ISSUES[code], extra);

/**
 * Builds an issue with any `/extension` code. `detail` is appended to the hint (e.g. a manifest snippet); `severity`
 * overrides the table's default where a case is milder (e.g. a host reached only by a content script).
 */
export const createExtensionIssue = (code: ExtensionIssueCode, extra?: IssueExtra): WebMCPIssue =>
  buildIssue(
    code,
    (ACCESS_ISSUES as Partial<Record<ExtensionIssueCode, IssueSpec>>)[code] ??
      DIAGNOSIS_ISSUES[code as DiagnosisIssueCode],
    extra,
  );
