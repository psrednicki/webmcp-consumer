/** Tool reports: from pages with the ready-made content script, and from {@link keepWatching} when a page has none. */
import { emit, subscribe } from '../core/listeners';
import { isTabProblemMessage, isTabToolsMessage, type TabProblemMessage } from './protocol';
import type { TabToolsEvent } from './types';

/** The listeners of this context: `chrome.runtime.sendMessage` reaches only the other ones. */
const listeners = new Set<(event: TabToolsEvent) => void>();

/** Tells every {@link onTabTools} listener of the extension, here and in its other pages. */
export function tellTabTools(event: TabToolsEvent): void {
  emit(listeners, event);
  const msg: TabProblemMessage = { ns: 'webmcp-consumer', type: 'tab-problem', event };
  // Rejects when no other page is open.
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

/**
 * Calls `listener` when a page with the ready-made content script has its tool list, and after every change: the tabs
 * of {@link watchTab}, the sites of {@link enableSite}, and the content script in your manifest. The message wakes the
 * service worker, so nothing has to stay connected: register the listener at its top level. The same list may come more
 * than once. Returns an unsubscribe function.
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
    const { documentId, frameId, tab, url = '' } = sender;
    if (isTabProblemMessage(msg)) {
      // Only from the extension itself, not from a script in a page.
      if (url.startsWith(chrome.runtime.getURL(''))) listener(msg.event);
    } else if (isTabToolsMessage(msg) && tab?.id !== undefined && frameId === 0) {
      listener({ target: { tabId: tab.id, documentId }, url, support: msg.support, tools: msg.tools });
    }
  };
  chrome.runtime.onMessage.addListener(onMessage);
  const off = subscribe(listeners, listener);
  return () => {
    off();
    chrome.runtime.onMessage.removeListener(onMessage);
  };
}
