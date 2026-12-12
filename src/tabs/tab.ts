/** Shared by every approach: is there a running page in the tab, and how to put the library into it. */
import { createCallIssue, ISSUES_DOCS } from '../core/issues';
import type { WebMCPIssue } from '../core/types';
import { explainTabError } from '../extension/explain';
import { createAccessIssue } from '../extension/issues';
import type { InjectOptions, PrepareTabOptions, TabTarget } from './types';

/** Default `libraryFile`. */
export const LIBRARY_FILE = 'webmcp-consumer.iife.js';

/** Default `contentFile`. */
export const CONTENT_FILE = 'webmcp-consumer.content.js';

/** How long a page may take to load. */
const LOAD_TIMEOUT_MS = 30_000;

/** A page that returns from the back/forward cache counts as frozen for a few milliseconds. */
const THAW_MS = 250;

/** A problem that already is an issue. Never leaves `/tabs`. */
export class TabProblem extends Error {
  constructor(readonly issue: WebMCPIssue) {
    super(issue.message);
  }
}

/** Turns anything thrown here or by `chrome.*` into an issue. */
export function toIssue(error: unknown): WebMCPIssue {
  return error instanceof TabProblem ? error.issue : explainTabError(error);
}

/** The manifest lacks a permission, so its `chrome.*` namespace does not exist. */
export function missingPermission(permission: 'scripting' | 'debugger' | 'storage'): TabProblem {
  return new TabProblem({
    code: 'missing-permission',
    severity: 'error',
    message: `The manifest does not request the \`${permission}\` permission.`,
    hint: `Add to manifest: \`"permissions": ["${permission}"]\`, then reload the extension.`,
    docs: ISSUES_DOCS,
  });
}

/** Waits until `check(tab)` is true. Rejects when the tab closes or after `timeoutMs`. */
export function waitForTab(
  tabId: number,
  check: (tab: chrome.tabs.Tab) => boolean,
  timeoutMs: number = LOAD_TIMEOUT_MS,
): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onEvent);
      chrome.tabs.onRemoved.removeListener(onEvent);
    };
    const look = (): void => {
      chrome.tabs.get(tabId).then(
        (tab) => {
          if (!check(tab)) return;
          stop();
          resolve(tab);
        },
        (error) => {
          stop();
          reject(error);
        },
      );
    };
    const onEvent = (id: number): void => {
      if (id === tabId) look();
    };
    const timer = setTimeout(() => {
      stop();
      const message = `The tab was not ready within ${timeoutMs} ms.`;
      const hint = 'The page loads slowly or hangs. Nothing ran in it.';
      reject(new TabProblem({ ...createCallIssue('timeout', { message }), hint }));
    }, timeoutMs);
    chrome.tabs.onUpdated.addListener(onEvent);
    chrome.tabs.onRemoved.addListener(onEvent);
    look();
  });
}

/** The tab shows a page that has finished loading. */
export function isLoaded(tab: chrome.tabs.Tab): boolean {
  return tab.status === 'complete' && !tab.pendingUrl;
}

/** Loads the tab again if Chrome unloaded it. The tab stays in the background. */
export async function loadTab(tabId: number, load = true): Promise<chrome.tabs.Tab> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.discarded) return tab;
  if (!load) throw new TabProblem(createAccessIssue('tab-discarded'));
  await chrome.tabs.reload(tabId);
  return waitForTab(tabId, isLoaded);
}

/** Makes sure a page is running in the tab, see {@link PrepareTabOptions}. */
export async function prepareTab(tabId: number, { load, wake }: PrepareTabOptions): Promise<void> {
  let tab = await loadTab(tabId, load);
  const awake = ({ frozen }: chrome.tabs.Tab): boolean => !frozen;
  if (tab.frozen) tab = await waitForTab(tabId, awake, THAW_MS).catch(() => tab);
  if (!tab.frozen) return;
  // Never inject here: the script would stay queued and run whenever the user opens the tab, maybe hours later.
  if (!wake) throw new TabProblem(createAccessIssue('tab-frozen'));
  const [current] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  await chrome.tabs.update(tabId, { active: true });
  try {
    await waitForTab(tabId, awake, 5_000);
  } finally {
    if (current?.id !== undefined) await chrome.tabs.update(current.id, { active: true }).catch(() => undefined);
  }
}

/** Where `executeScript` runs: one exact document, or the top frame of whatever the tab shows. */
function injectionTarget({ tabId, documentId }: TabTarget): chrome.scripting.InjectionTarget {
  return documentId === undefined ? { tabId, frameIds: [0] } : { tabId, documentIds: [documentId] };
}

/**
 * Injects the library into the target and returns the exact document it went to, so that nothing runs in another page
 * if the tab navigates meanwhile. Injecting it again is harmless, and needed after the extension was reloaded or
 * updated: it then gets a new, empty isolated world in pages that are already open.
 */
export async function inject(target: TabTarget, options: InjectOptions): Promise<TabTarget> {
  if (chrome.scripting === undefined) throw missingPermission('scripting');
  const { tabId, documentId, world } = target;
  // Loading an unloaded tab would give another document anyway.
  await prepareTab(tabId, documentId === undefined ? options : { ...options, load: false });
  const [frame] = await chrome.scripting.executeScript({
    target: injectionTarget(target),
    files: [options.libraryFile ?? LIBRARY_FILE],
    ...(world && { world }),
  });
  const injected: TabTarget = { tabId };
  if (frame?.documentId !== undefined) injected.documentId = frame.documentId;
  if (world === 'MAIN') injected.world = world;
  return injected;
}

/**
 * Runs a self-contained function in the target. It gets its arguments as JSON text and returns JSON text, because
 * Chrome drops object properties that are `null` from `args` (spike S21). Resolves with `null` when the page navigated
 * before it was done. Chrome does the same when the function throws, so it must not throw.
 */
export async function runIn<A, R>(
  target: TabTarget,
  func: (json: string) => string | Promise<string>,
  args: A,
): Promise<R | null> {
  const [frame] = await chrome.scripting.executeScript({
    target: injectionTarget(target),
    ...(target.world && { world: target.world }),
    func,
    args: [JSON.stringify(args)],
  });
  return typeof frame?.result === 'string' ? (JSON.parse(frame.result) as R) : null;
}

/** The `createWebMCP()` options among ours. */
export function consumerOptions({ scope, fromOrigins }: InjectOptions): Pick<InjectOptions, 'scope' | 'fromOrigins'> {
  return { scope, fromOrigins };
}
