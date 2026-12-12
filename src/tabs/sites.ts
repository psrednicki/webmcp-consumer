/**
 * Enabled sites: content scripts registered at run time for the sites the user allowed. The granted optional host
 * permissions are the list of enabled sites, so there is nothing else to store or to keep in step.
 */
import type { WebMCPIssue } from '../core/types';
import { createExtensionIssue } from '../extension/issues';
import { isTabToolsMessage } from './protocol';
import { missingPermission, TabProblem, toIssue } from './tab';
import type { SiteOptions, TabToolsEvent } from './types';

/** Default `contentFile`. */
const CONTENT_FILE = 'webmcp-consumer.content.js';

/** Id of the registered script. One script covers every enabled site. */
const SCRIPT_ID = 'webmcp-consumer';

/**
 * The match pattern that covers the whole site of a URL, on any port. Pass it to {@link enableSite}.
 *
 * @throws TypeError when the URL is invalid or not http(s).
 *
 * @example
 * ```ts
 * sitePattern('https://shop.example/cart?id=1'); // the scheme and host of the URL, with any path
 * ```
 */
export function sitePattern(url: string): string {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:') throw new TypeError(`Not a web page: ${url}`);
  return `${protocol}//${hostname}/*`;
}

/**
 * The sites the user enabled: every host permission granted at run time, also in Chrome's own settings.
 *
 * @example
 * ```ts
 * for (const pattern of await enabledSites()) addRow(pattern, () => disableSite(pattern));
 * ```
 */
export async function enabledSites(): Promise<string[]> {
  const manifest = chrome.runtime.getManifest() as {
    host_permissions?: string[];
    content_scripts?: { matches?: string[] }[];
  };
  const { origins = [] } = await chrome.permissions.getAll();
  const fixed = new Set([
    ...(manifest.host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap(({ matches = [] }) => matches),
  ]);
  return origins.filter((origin) => !fixed.has(origin)).sort();
}

/**
 * Makes the registered content scripts match the enabled sites, and starts them in tabs that are already open.
 *
 * Call it in your service worker on `chrome.runtime.onInstalled`, because **Chrome removes registered scripts when the
 * extension updates**, and on `chrome.permissions.onAdded` and `onRemoved`, because the user can change access in
 * Chrome's own settings. {@link enableSite} and {@link disableSite} call it for you.
 *
 * @returns The problem, if there is one (e.g. `library-file-missing`).
 *
 * @example
 * ```ts
 * // service worker, at the top level
 * const sync = async () => {
 *   const issue = await syncSites();
 *   if (issue) console.error(issue.hint);
 * };
 * chrome.runtime.onInstalled.addListener(sync);
 * chrome.permissions.onAdded.addListener(sync);
 * chrome.permissions.onRemoved.addListener(sync);
 * ```
 */
export async function syncSites(options: SiteOptions = {}): Promise<WebMCPIssue | undefined> {
  const file = options.contentFile ?? CONTENT_FILE;
  try {
    if (chrome.scripting === undefined) throw missingPermission('scripting');
    const matches = await enabledSites();
    if (matches.length === 0) {
      // Rejects when nothing is registered.
      await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => undefined);
      return undefined;
    }
    // Chrome's own error about a missing file is translated into the browser's language, so check first.
    const found = await fetch(chrome.runtime.getURL(file)).then(
      (response) => response.ok,
      () => false,
    );
    if (!found) {
      const message = `The extension has no file "${file}".`;
      throw new TabProblem(createExtensionIssue('library-file-missing', { message }));
    }
    // Keep `document_idle`: a script that runs earlier can hide WebMCP on pages with an origin-trial token.
    const script = { id: SCRIPT_ID, matches, js: [file], runAt: 'document_idle' as const };
    // Two contexts may do this at once (a panel and the worker), so let Chrome say whether the script exists.
    await chrome.scripting
      .updateContentScripts([script])
      .catch(() => chrome.scripting.registerContentScripts([script]))
      .catch(() => chrome.scripting.updateContentScripts([script]));
    // Registered scripts start with the next load. An unloaded tab gets them when it loads, and in a frozen one they
    // wait until it wakes up, which is fine: they run no tools.
    const tabs = await chrome.tabs.query({ url: matches, discarded: false });
    for (const { id } of tabs) {
      if (id === undefined) continue;
      chrome.scripting.executeScript({ target: { tabId: id }, files: [file] }).catch(() => undefined);
    }
    return undefined;
  } catch (error) {
    return toIssue(error);
  }
}

/**
 * Asks the user for access to a site, then runs the ready-made content script on it: now, and on every load from then
 * on. The pages report their tools to {@link onTabTools} by themselves, and {@link connectTab} works there with
 * `inject: false`.
 *
 * Pick it when the extension has to know about tools before the user asks: a badge, "this site has tools". The pattern
 * must be covered by `optional_host_permissions` in the manifest.
 *
 * **Call it first thing in a click handler**, before any `await`: Chrome asks only in response to a user gesture.
 *
 * @returns The problem, if there is one: `host-permission-not-granted` when the user said no.
 *
 * @example
 * ```ts
 * button.onclick = async () => {
 *   const issue = await enableSite(sitePattern(tabUrl));
 *   if (issue) showHint(issue.hint);
 * };
 * ```
 */
export async function enableSite(pattern: string, options: SiteOptions = {}): Promise<WebMCPIssue | undefined> {
  try {
    if (!(await chrome.permissions.request({ origins: [pattern] }))) {
      return createExtensionIssue('host-permission-not-granted', { message: 'The user did not allow this site.' });
    }
  } catch (error) {
    return toIssue(error);
  }
  return syncSites(options);
}

/**
 * Gives the permission for a site back and stops its content script. Open pages keep the script until they reload.
 *
 * @returns The problem, if there is one.
 *
 * @example
 * ```ts
 * await disableSite(pattern);
 * ```
 */
export async function disableSite(pattern: string, options: SiteOptions = {}): Promise<WebMCPIssue | undefined> {
  try {
    await chrome.permissions.remove({ origins: [pattern] });
  } catch (error) {
    return toIssue(error);
  }
  return syncSites(options);
}

/**
 * Calls `listener` when a page with the ready-made content script has its tool list, and after every change. The
 * message wakes the service worker, so nothing has to stay connected: register the listener at its top level.
 * Returns an unsubscribe function.
 *
 * @example
 * ```ts
 * // service worker, at the top level
 * onTabTools(({ target, tools }) => {
 *   const text = tools.length > 0 ? String(tools.length) : '';
 *   chrome.action.setBadgeText({ tabId: target.tabId, text }).catch(() => {}); // the tab may be gone by now
 * });
 * ```
 */
export function onTabTools(listener: (event: TabToolsEvent) => void): () => void {
  const onMessage = (msg: unknown, sender: chrome.runtime.MessageSender): void => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.frameId !== 0 || !isTabToolsMessage(msg)) return;
    const { documentId, url = '' } = sender;
    listener({ target: { tabId, documentId }, url, support: msg.support, tools: msg.tools });
  };
  chrome.runtime.onMessage.addListener(onMessage);
  return () => chrome.runtime.onMessage.removeListener(onMessage);
}
