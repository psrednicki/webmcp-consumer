/** `explainChromeError()`: maps `chrome.*` errors (message fragments recorded by spike S8) to issues. */
import { createCallIssue, toCause } from '../core/issues';
import type { WebMCPIssue } from '../core/types';
import { createRpcIssue } from '../rpc/issues';
import { createAccessIssue } from './issues';
import { originPattern } from './match';

function messageOf(err: unknown): string {
  if (typeof err === 'string') return err;
  if (typeof err === 'object' && err !== null) {
    const { message } = err as { message?: unknown };
    if (typeof message === 'string') return message;
  }
  return String(err);
}

/** The manifest entry that would cover the URL quoted in a Chrome message, if there is one. */
function hostDetail(message: string): string | undefined {
  const quoted = /url "([^"]+)"/i.exec(message)?.[1];
  if (quoted === undefined) return undefined;
  try {
    return `Add to manifest: \`"host_permissions": ["${originPattern(new URL(quoted))}"]\`.`;
  } catch {
    return undefined;
  }
}

/**
 * Explains an error thrown by a `chrome.*` call (or a `chrome.runtime.lastError`) as a {@link WebMCPIssue} with a hint
 * that says what to fix. Unrecognized errors become `unknown-error`. The original error is kept in `cause`.
 *
 * | Chrome message (fragment) | Code |
 * |---|---|
 * | `Receiving end does not exist` | `no-receiver` |
 * | `Cannot access a chrome:// URL`, `cannot be scripted`, `Cannot access contents of url "chrome://…"` | `restricted-url` |
 * | `is showing error page` | `restricted-url`, the hint says that the site did not load |
 * | `Cannot access contents of url`, `must request permission to access`, `Missing host permission for the tab` | `missing-host-permission` |
 * | `Extension context invalidated` | `extension-reloaded` |
 * | `No tab with id`, `No tab with given id`, `The tab was closed` | `tab-closed` |
 * | `No document with id` | `page-changed` |
 * | `Could not load file` | `library-file-missing` |
 * | `Another debugger is already attached` | `debugger-busy` |
 *
 * @param err - Whatever the `chrome.*` call threw or rejected with.
 * @returns A plain, serializable issue.
 *
 * @example
 * ```ts
 * import { explainChromeError } from 'webmcp-consumer/extension';
 *
 * try {
 *   await chrome.tabs.sendMessage(tabId, { type: 'list-tools' });
 * } catch (err) {
 *   const issue = explainChromeError(err);
 *   console.warn(issue.code, issue.hint); // e.g. 'no-receiver', '`exposeWebMCP()` is not running on the other side…'
 * }
 * ```
 */
export function explainChromeError(err: unknown): WebMCPIssue {
  const message = messageOf(err);
  return /Receiving end does not exist/i.test(message)
    ? { ...createRpcIssue('no-receiver', message), cause: toCause(err) }
    : explainTabError(err);
}

/**
 * {@link explainChromeError} without the errors of messaging, which `/tabs` does not get: it does not bring the hints
 * of `/rpc` into the bundle.
 */
export function explainTabError(err: unknown): WebMCPIssue {
  const message = messageOf(err);
  const extra = { message, cause: err };

  if (
    /Cannot access a (chrome|chrome-extension|devtools|edge):\/\/ URL/i.test(message) ||
    /cannot be scripted/i.test(message) ||
    /Cannot access contents of url "(chrome|chrome-extension|chrome-untrusted|devtools|edge|view-source|about|data):/i.test(
      message,
    )
  ) {
    return createAccessIssue('restricted-url', extra);
  }
  if (
    /Cannot access contents of (url|the page)/i.test(message) ||
    /must request permission to access/i.test(message) ||
    /Missing host permission for the tab/i.test(message)
  ) {
    // Chrome says "contents of the page" also when the tab has no page at all (spike S15).
    const unloaded = /contents of the page/i.test(message)
      ? 'If the permission is there, the tab may be unloaded: check `tab.discarded`.'
      : undefined;
    const detail = hostDetail(message) ?? unloaded;
    return createAccessIssue('missing-host-permission', detail === undefined ? extra : { ...extra, detail });
  }
  if (/showing error page/i.test(message)) {
    const detail = 'The tab shows an error page: the site did not load. Reload the tab and try again.';
    return createAccessIssue('restricted-url', { ...extra, detail });
  }
  if (/Extension context invalidated/i.test(message)) return createAccessIssue('extension-reloaded', extra);
  // Before `tab-closed`: the whole message is "No document with id … in tab with id …".
  if (/No document with id/i.test(message)) return createAccessIssue('page-changed', extra);
  if (/No tab with (given )?id|The tab was closed/i.test(message)) return createAccessIssue('tab-closed', extra);
  if (/Could not load file/i.test(message)) return createAccessIssue('library-file-missing', extra);
  if (/Another debugger is already attached/i.test(message)) return createAccessIssue('debugger-busy', extra);
  return createCallIssue('unknown-error', {
    message: `Unrecognized error from a chrome.* call: ${message}`,
    cause: err,
  });
}
