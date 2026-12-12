/** Background tab: use a page that is not open. */
import { isLoaded, waitForTab } from './tab';

/**
 * Opens `url` in an inactive tab, runs `work` with its id once it has loaded, and closes the tab, whatever happens.
 * The user keeps looking at their own tab, and the page has their cookies and login.
 *
 * Pick it when the task names a URL, not a tab. It needs a host permission for that URL: `activeTab` covers only tabs
 * where the user invoked the extension. Combine it with any other approach inside `work`.
 *
 * The page acts as the user, who does not see it: ask before you run a tool that is not read-only.
 *
 * Resolves with what `work` returns, and rejects only if `work` does or the tab cannot be opened. After `timeoutMs`
 * (default 30 000) `work` runs even if the page is still loading; `listTabTools()` then says what is wrong, if anything.
 *
 * @example
 * ```ts
 * import { executeTabTool, listTabTools, withBackgroundTab } from 'webmcp-consumer/tabs';
 *
 * const cart = await withBackgroundTab('https://shop.example/cart', async (tabId) => {
 *   // The page may still be registering its tools.
 *   const { target, tools } = await listTabTools(tabId, { waitForTool: 'read_cart' });
 *   const tool = tools.find(({ name }) => name === 'read_cart');
 *   return tool && (await executeTabTool(target, tool.id).result);
 * });
 * ```
 */
export async function withBackgroundTab<T>(
  url: string,
  work: (tabId: number) => T | Promise<T>,
  options: { timeoutMs?: number | undefined } = {},
): Promise<T> {
  const tab = await chrome.tabs.create({ url, active: false });
  const tabId = tab.id as number;
  try {
    await waitForTab(tabId, isLoaded, options.timeoutMs).catch(() => undefined);
    return await work(tabId);
  } finally {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}
