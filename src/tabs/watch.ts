/**
 * Watched tabs: the ready-made content script, injected on demand into single tabs. The pages push their tools with
 * `chrome.runtime.sendMessage`, which wakes a stopped service worker, so nothing stays connected. Which tabs are watched
 * is kept in `chrome.storage.session`: a service worker forgets its variables when it stops.
 */
import type { WebMCPIssue } from '../core/types';
import { createExtensionIssue } from '../extension/issues';
import { matchesAny } from '../extension/match';
import { REPORTING_KEY_NAME } from './protocol';
import { tellTabTools } from './report';
import { siteScriptMatches } from './sites';
import { CONTENT_FILE, inject, missingPermission, runIn, toIssue } from './tab';
import type { PrepareTabOptions, SiteOptions, WatchTabOptions } from './types';

/** One storage key per tab, so that two contexts never overwrite each other's list. */
const KEY_PREFIX = 'webmcp-consumer.watch.';

const keyOf = (tabId: number): string => KEY_PREFIX + tabId;

/** Runs in the page. Self-contained, and must not throw. */
function stopInPage(json: string): string {
  const reporting = (globalThis as unknown as Record<symbol, { on: boolean } | undefined>)[
    Symbol.for(JSON.parse(json))
  ];
  if (reporting) reporting.on = false;
  return 'null';
}

async function start(tabId: number, { contentFile, load, wake }: PrepareTabOptions & SiteOptions): Promise<void> {
  await inject({ tabId }, { libraryFile: contentFile ?? CONTENT_FILE, load, wake });
}

/** The options of a watched tab, or `undefined` when it is not watched. */
async function read(tabId: number): Promise<SiteOptions | undefined> {
  const key = keyOf(tabId);
  return chrome.storage === undefined
    ? undefined
    : ((await chrome.storage.session.get(key))[key] as SiteOptions | undefined);
}

const write = (tabId: number, options: SiteOptions): Promise<void> =>
  chrome.storage.session.set({ [keyOf(tabId)]: options });

const forget = (tabId: number): Promise<void> => chrome.storage.session.remove(keyOf(tabId));

/**
 * Starts listening to the tools of a tab, active or not: injects a script that reports them to {@link onTabTools}, now
 * and after every change. Nothing stays connected, and a report wakes a stopped service worker.
 *
 * Pick it when a service worker has to keep up with some tabs: a badge, an agent that works while your panel is closed.
 * Unlike {@link enableSite} it asks the user nothing and works with `activeTab`, but it covers only this tab.
 *
 * The script is gone after every navigation, so call {@link keepWatching} in your service worker: it injects the script
 * again. The watch ends when the tab closes, the browser restarts or your extension updates.
 *
 * Needs the `scripting` and `storage` permissions, access to the page (`activeTab` or a host permission) and the content
 * script build in your extension (`contentFile`).
 *
 * @returns The problem, if the tab cannot be watched now. A tab that was not watched before is not watched then either.
 *
 * @example
 * ```ts
 * chrome.action.onClicked.addListener(async ({ id }) => {
 *   const issue = await watchTab(id!);
 *   if (issue) console.warn(issue.hint);
 * });
 * ```
 */
export async function watchTab(tabId: number, options: WatchTabOptions = {}): Promise<WebMCPIssue | undefined> {
  if (chrome.storage === undefined) return missingPermission('storage').issue;
  const before = await read(tabId);
  // First, so that a navigation during the injection is followed too.
  await write(tabId, options.contentFile === undefined ? {} : { contentFile: options.contentFile });
  try {
    await start(tabId, options);
    return undefined;
  } catch (error) {
    if (!before) await forget(tabId);
    return toIssue(error);
  }
}

/**
 * Stops watching a tab. Its page stops reporting, unless the user enabled its site with {@link enableSite}. An earlier
 * page that comes back from the back/forward cache may still report a change.
 *
 * @example
 * ```ts
 * await unwatchTab(tabId);
 * await chrome.action.setBadgeText({ tabId, text: '' });
 * ```
 */
export async function unwatchTab(tabId: number): Promise<void> {
  const watch = await read(tabId);
  if (!watch) return;
  await forget(tabId);
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.discarded) return;
  if (tab.url && matchesAny(await siteScriptMatches(watch.contentFile ?? CONTENT_FILE), new URL(tab.url))) return;
  const stopped = runIn<string, null>({ tabId }, stopInPage, REPORTING_KEY_NAME).catch(() => undefined);
  // A frozen page does this when it wakes up, before it can report anything.
  if (!tab.frozen) await stopped;
}

/**
 * The ids of the watched tabs.
 *
 * @example
 * ```ts
 * const watching = (await watchedTabs()).includes(tabId);
 * ```
 */
export async function watchedTabs(): Promise<number[]> {
  if (chrome.storage === undefined) return [];
  return Object.keys(await chrome.storage.session.get(null))
    .filter((key) => key.startsWith(KEY_PREFIX))
    .map((key) => Number(key.slice(KEY_PREFIX.length)));
}

/**
 * Keeps the watches of {@link watchTab} alive: starts again in every new page of a watched tab, follows a tab whose id
 * changed, and forgets closed tabs. When a new page cannot be watched, {@link onTabTools} hears why in `support`, with
 * no tools; the tab stays watched, and the next page is tried again.
 *
 * **Call it at the top level of your service worker**, not after an `await`: only listeners registered there wake the
 * worker. Returns a function that stops it.
 *
 * @example
 * ```ts
 * // service worker, at the top level
 * keepWatching();
 * onTabTools(({ target, support, tools }) => {
 *   console.log(target.tabId, support.supported ? tools.length : support.issue.hint);
 * });
 * ```
 */
export function keepWatching(): () => void {
  const onUpdated = async (tabId: number, change: { status?: string | undefined }): Promise<void> => {
    if (change.status !== 'complete') return;
    const watch = await read(tabId);
    if (!watch) return;
    try {
      await start(tabId, { ...watch, load: false });
    } catch (error) {
      await tellProblem(tabId, toIssue(error));
    }
  };
  // Chrome gives a tab a new id when it unloads it. The next page comes when the tab is loaded again.
  const onReplaced = async (added: number, removed: number): Promise<void> => {
    const watch = await read(removed);
    if (!watch) return;
    await Promise.all([forget(removed), write(added, watch)]);
    await tellProblem(added, createExtensionIssue('tab-discarded'));
  };
  const onRemoved = async (tabId: number): Promise<void> => {
    if (await read(tabId)) await forget(tabId);
  };
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onReplaced.addListener(onReplaced);
  chrome.tabs.onRemoved.addListener(onRemoved);
  return () => {
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.tabs.onReplaced.removeListener(onReplaced);
    chrome.tabs.onRemoved.removeListener(onRemoved);
  };
}

/** Tells {@link onTabTools} that the tools of the previous page are gone, unless the tab is gone too. */
async function tellProblem(tabId: number, issue: WebMCPIssue): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (tab) tellTabTools({ target: { tabId }, url: tab.url ?? '', support: { supported: false, issue }, tools: [] });
}
