// Service worker: opens the panel, keeps the count on the toolbar icon, and runs one-shot calls in every tab.
// It holds no connection and no state, so Chrome may stop it at any time.
import { files } from './files.js';
import {
  executeTabTool,
  keepWatching,
  listTabTools,
  onTabTools,
  syncSites,
} from './vendor/webmcp-consumer/tabs/index.js';

// A click on the icon grants `activeTab` for this tab. Do not use `setPanelBehavior({ openPanelOnActionClick: true })`
// here: it opens the panel too, but does not grant `activeTab`.
chrome.action.onClicked.addListener((tab) => {
  // No `await` before this: the panel may be opened only in response to the click.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
  // An open panel learns that it may use one more tab. Nobody listens when it is only opening now.
  chrome.runtime.sendMessage({ type: 'tab-granted', tabId: tab.id }).catch(() => {});
});

// Watched tabs and enabled sites: their pages report their tools by themselves. Both calls belong at the top level, so
// that Chrome wakes this worker for them. `keepWatching` starts again in every new page of a watched tab.
keepWatching();
onTabTools(({ target, tools }) => {
  const text = tools.length > 0 ? String(tools.length) : '';
  // The tab may be gone by now.
  chrome.action.setBadgeText({ tabId: target.tabId, text }).catch(() => {});
});

// Chrome forgets registered scripts when the extension updates, and the user can change access in Chrome's settings.
const sync = async () => {
  const issue = await syncSites(files);
  if (issue) console.error(`${issue.message} ${issue.hint}`);
};
chrome.runtime.onInstalled.addListener(sync);
chrome.permissions.onAdded.addListener(sync);
chrome.permissions.onRemoved.addListener(sync);

/** Runs a read-only tool in one tab. Says why when it does not. */
async function runReadOnly({ id, title }, name) {
  // `load: false`: do not bring every tab that Chrome unloaded back into memory. Frozen tabs are skipped too.
  const { target, support, tools } = await listTabTools(id, { ...files, load: false });
  if (!support.supported) return { tabId: id, title, skipped: support.issue.code };
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) return { tabId: id, title, skipped: 'no such tool' };
  if (!tool.annotations.readOnlyHint) return { tabId: id, title, skipped: 'not a read-only tool' };
  const call = executeTabTool(target, tool.id, {}, { ...files, timeoutMs: 10_000 });
  return { tabId: id, title, result: await call.result };
}

// Many tabs at once. No tab is activated, and the worker stays alive while `executeScript` is pending.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only the extension's own pages may ask for this, not a script in a page.
  if (msg?.type !== 'run-in-every-tab' || !sender.url?.startsWith(`${location.origin}/`)) return;
  (async () => {
    // Tabs the extension may not use have no `url` here.
    const tabs = (await chrome.tabs.query({})).filter((tab) => /^https?:/.test(tab.url ?? ''));
    sendResponse(await Promise.all(tabs.map((tab) => runReadOnly(tab, msg.name))));
  })();
  return true; // sendResponse comes later
});
