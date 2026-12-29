// Side panel: connects to the content script of the tab it shows over a `chrome.runtime.Port`, mirrors the page's
// WebMCP tools with `createRemoteWebMCP()`, runs them, and explains setup problems with `diagnoseTab()`.
// Everything the page provides (names, descriptions, results) is untrusted: it is only ever set as text.
import { diagnoseTab, explainChromeError } from './vendor/webmcp-consumer/extension/index.js';
import { createRemoteWebMCP } from './vendor/webmcp-consumer/rpc/index.js';

const $ = (id) => document.getElementById(id);

/** Creates an element; strings in `children` become text nodes, never HTML. */
function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// Wraps a `chrome.runtime.Port` in the library's `Channel` shape (as in content.js).
const portChannel = (port) => ({
  send: (msg) => port.postMessage(msg),
  onMessage(cb) {
    port.onMessage.addListener(cb);
    return () => port.onMessage.removeListener(cb);
  },
  onClose(cb) {
    const listener = () => {
      // Reading lastError keeps Chrome from logging it, e.g. when the page goes into the back/forward cache.
      void chrome.runtime.lastError;
      cb();
    };
    port.onDisconnect.addListener(listener);
    return () => port.onDisconnect.removeListener(listener);
  },
});

// `?tabId=` pins the panel to one tab (useful when the panel page is opened as a normal tab);
// otherwise the panel follows the active tab of its window.
const pinnedTabId = Number(new URLSearchParams(location.search).get('tabId')) || undefined;
let tabId;
let remote;
let port;
/** The list item of each tool shown, by tool id. */
const cards = new Map();

async function connect(id) {
  remote?.destroy();
  port?.disconnect();
  remote = undefined;
  port = undefined;
  tabId = id;
  $('diagnosis').replaceChildren();
  const tab = await chrome.tabs.get(id).catch(() => undefined);
  $('url').textContent = tab?.url ?? '';
  $('status').textContent = 'Connecting…';
  renderIssues([]);
  renderTools([]);

  try {
    port = chrome.tabs.connect(id, { name: 'webmcp', frameId: 0 });
  } catch (error) {
    // explainChromeError() turns Chrome's error message into an issue with a hint.
    $('status').textContent = 'Cannot connect to this tab.';
    renderIssues([explainChromeError(error)]);
    return;
  }
  const current = createRemoteWebMCP(portChannel(port));
  remote = current;
  // A late list can recover the connection even after ready resolved with a timeout.
  current.onStateChange(() => current === remote && render());
  await current.ready;
  if (current === remote) render();
}

function render() {
  const { support, issues, tools } = remote;
  $('status').textContent = support.supported
    ? `${tools.length} tool${tools.length === 1 ? '' : 's'} on this page.`
    : `WebMCP is not usable here (${support.issue.code}). Try "Diagnose this tab".`;
  renderIssues(issues);
  renderTools(support.supported ? tools : []);
}

function issueItem(issue) {
  return el('li', { className: `issue ${issue.severity}` }, [
    el('strong', {}, [issue.code]),
    ` (${issue.severity}): ${issue.message}`,
    el('pre', {}, [issue.hint]),
  ]);
}

function renderIssues(issues) {
  $('issues').replaceChildren(...issues.map(issueItem));
}

// Adds and removes only what changed: the other tools keep their typed input, result and focus. A tool whose
// definition changed has a new id, so it gets a new item.
function renderTools(tools) {
  const ids = new Set(tools.map((tool) => tool.id));
  for (const [id, card] of cards) {
    if (ids.has(id)) continue;
    card.remove();
    cards.delete(id);
  }
  tools.forEach((tool, index) => {
    if (!cards.has(tool.id)) cards.set(tool.id, toolItem(tool));
    const card = cards.get(tool.id);
    const current = $('tools').children[index];
    if (current !== card) $('tools').insertBefore(card, current ?? null);
  });
  $('no-tools').hidden = tools.length > 0;
}

function toolItem(tool) {
  const badges = Object.entries(tool.annotations)
    .filter(([, on]) => on)
    .map(([name]) => el('span', { className: 'badge' }, [name]));
  const input = el('textarea', { rows: 3, value: '{}', ariaLabel: `Input for ${tool.name}` });
  const output = el('pre', { ariaLive: 'polite' });
  const run = el('button', { type: 'button' }, ['Run']);
  const cancel = el('button', { type: 'button', hidden: true }, ['Cancel']);
  run.addEventListener('click', () => runTool(tool, input.value, output, run, cancel));
  return el('li', { className: 'tool' }, [
    el('strong', {}, [tool.title || tool.name]),
    ...badges,
    el('div', { className: 'muted' }, [tool.local ? tool.name : `${tool.name} (in a frame)`]),
    el('div', {}, [tool.description]),
    input,
    run,
    cancel,
    output,
  ]);
}

async function runTool(tool, text, output, button, cancel) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    output.textContent = 'The input is not valid JSON.';
    return;
  }
  // The page marks irreversible tools with consequentialHint: ask before running them. Chrome 162 and newer can drop
  // the page's annotations, so ask then too.
  const ask = tool.annotations.consequentialHint || tool.annotationsUnknown;
  if (ask && !confirm(`"${tool.name}" may have irreversible effects. Run it?`)) return;
  button.disabled = true;
  output.textContent = 'Running…';
  // Execute by id: if the page re-registered the tool meanwhile, this reports `not-found`
  // instead of running a different definition.
  const call = remote.execute(tool.id, input);
  cancel.hidden = false;
  cancel.onclick = call.cancel;
  const result = await call.result;
  cancel.hidden = true;
  cancel.onclick = null;
  button.disabled = false;
  if (result.status === 'success') output.textContent = JSON.stringify(result.data, null, 2);
  else if (result.status === 'navigated') output.textContent = 'The page navigated while the tool ran.';
  else {
    const execution =
      result.error.execution === 'not-started'
        ? 'The tool did not run.'
        : 'The tool may have run. Check the page before retrying.';
    output.textContent = `${result.error.code}: ${result.error.message}\n\n${execution}\n${result.error.hint}`;
  }
}

$('diagnose').addEventListener('click', async () => {
  if (tabId === undefined) return;
  const report = await diagnoseTab(tabId);
  $('diagnosis').replaceChildren(
    ...(report.issues.length ? report.issues.map(issueItem) : [el('li', {}, ['No problems found.'])]),
  );
});

// The content script says hello when it starts (load, reload, navigation) and when its page comes back from the
// back/forward cache. Either way the old Port is closed: connect again.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'webmcp-content-ready' && sender.tab?.id === tabId && sender.frameId === 0) connect(tabId);
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === tabId && change.url) $('url').textContent = change.url;
});

if (pinnedTabId) {
  connect(pinnedTabId);
} else {
  const { id: windowId } = await chrome.windows.getCurrent();
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === windowId) connect(info.tabId);
  });
  const [active] = await chrome.tabs.query({ active: true, windowId });
  if (active?.id) connect(active.id);
}
