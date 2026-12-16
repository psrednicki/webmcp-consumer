/**
 * `/extension` issue table (hints for the codes `diagnoseTab` and `explainChromeError` raise). Kept out of the core so
 * the core bundle carries only core hints (decision P16). `diagnoseTab` and `explainChromeError` also report
 * `no-receiver` and `protocol-mismatch` from the `/rpc` table and `unknown-error` from the core table.
 */
import { ISSUES_DOCS, type IssueSpec, toCause } from '../core/issues';
import type { IssueCode, IssueSeverity, WebMCPIssue } from '../core/types';

/** A code `/extension` raises. */
export type ExtensionIssueCode = Extract<
  IssueCode,
  | 'tab-url-unavailable'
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
>;

/** Hints for every code `/extension` raises. */
export const EXTENSION_ISSUES: Readonly<Record<ExtensionIssueCode, IssueSpec>> = {
  'tab-url-unavailable': {
    severity: 'error',
    message: "Cannot read this tab's URL.",
    hint: 'Check site access and retry on a regular web page after it loads. Browser pages can remain inaccessible even with broad host permissions.',
  },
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
  'host-permission-not-granted': {
    severity: 'error',
    message: 'The host permission for this tab is not granted.',
    hint:
      'The permission is optional and the user has not granted it. Call `chrome.permissions.request` in response ' +
      'to a user gesture.',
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
};

/**
 * Builds an issue from the `/extension` table. `detail` is appended to the hint (e.g. a manifest snippet);
 * `severity` overrides the table's default where a case is milder (e.g. a host reached only by a content script).
 */
export function createExtensionIssue(
  code: ExtensionIssueCode,
  extra: { message?: string; detail?: string; cause?: unknown; severity?: IssueSeverity } = {},
): WebMCPIssue {
  const spec = EXTENSION_ISSUES[code];
  const issue: WebMCPIssue = {
    code,
    severity: extra.severity ?? spec.severity,
    message: extra.message ?? spec.message,
    hint: extra.detail === undefined ? spec.hint : `${spec.hint} ${extra.detail}`,
    docs: ISSUES_DOCS,
  };
  if (extra.cause !== undefined) issue.cause = toCause(extra.cause);
  return issue;
}
