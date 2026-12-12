// Side panel: lists the tabs the extension may use, active or not, and runs their tools with the approach you pick.
// `webmcp-consumer/tabs` does the work; this file is only UI.
// Everything a page provides (titles, names, descriptions, results) is untrusted: it is only ever set as text.
import { files } from './files.js';
import {
  connectTab,
  debugTab,
  disableSite,
  enabledSites,
  enableSite,
  executeTabTool,
  listTabTools,
  sitePattern,
  unwatchTab,
  watchedTabs,
  watchTab,
  withBackgroundTab,
} from './vendor/webmcp-consumer/tabs/index.js';
import { needsConfirmation } from './vendor/webmcp-consumer/utils/index.js';

const $ = (id) => document.getElementById(id);

/** Creates an element; strings in `children` become text nodes, never HTML. */
function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function button(label, onclick) {
  const node = el('button', { type: 'button' }, [label]);
  node.addEventListener('click', () => onclick(node));
  return node;
}

let selected;
/** Ends what the current selection keeps open (a live session). */
let stop = () => {};
/** Grows with every selection: an answer for an older one is dropped. */
let turn = 0;
const approach = () => document.querySelector('input[name="approach"]:checked').value;

// ---- Tabs ----

async function renderTabs() {
  // Without the `tabs` permission, Chrome gives the URL only for tabs the extension may use: those where the user
  // clicked the icon (`activeTab`) and those of enabled sites.
  const [all, watched] = await Promise.all([chrome.tabs.query({}), watchedTabs()]);
  const tabs = all.filter((tab) => /^https?:/.test(tab.url ?? ''));
  $('tabs').replaceChildren(...tabs.map((tab) => tabItem(tab, watched.includes(tab.id))));
  $('no-tabs').hidden = tabs.length > 0;
}

function tabItem(tab, watched) {
  const state = tab.discarded ? 'unloaded' : tab.frozen ? 'frozen' : tab.active ? 'active' : 'inactive';
  const item = el('li', { className: 'tab' }, [
    el('strong', {}, [tab.title || 'Untitled']),
    el('span', { className: 'badge' }, [state]),
    el('div', { className: 'muted' }, [tab.url]),
    button('Use this tab', () => select(tab.id)),
    ' ',
    // The service worker hears from a watched tab and shows the number of its tools on the icon.
    button(watched ? 'Stop watching' : 'Watch', async () => {
      if (watched) {
        await unwatchTab(tab.id);
        await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
      } else showProblem(await watchTab(tab.id, files));
      await renderTabs();
    }),
    ' ',
    button('Enable this site', async () => {
      // `enableSite` asks first thing: an `await` before it would lose the click.
      showProblem(await enableSite(sitePattern(tab.url), files));
      await Promise.all([renderSites(), renderTabs()]);
    }),
  ]);
  if (tab.id === selected) item.setAttribute('aria-current', 'true');
  return item;
}

// ---- Tools of the selected tab ----

function select(tabId, options) {
  stop();
  stop = () => {};
  selected = tabId;
  const mine = ++turn;
  show({ status: 'Connecting…' });
  renderTabs();
  if (approach() !== 'one-shot') {
    // Both return the same kind of session, so nothing else here depends on the choice.
    const session = (approach() === 'debugger' ? debugTab : connectTab)(tabId, { ...files, ...options });
    const render = () => mine === turn && show({ ...view(session), run: session.execute });
    session.ready.then(render);
    session.onToolsChange(render);
    session.onIssue(render);
    session.onPageChange(render);
    stop = () => session.destroy();
    return;
  }
  listTabTools(tabId, { ...files, ...options }).then((page) => {
    if (mine !== turn) return;
    show({ ...page, run: (id, input) => executeTabTool(page.target, id, input, files) });
  });
}

const view = ({ support, issues, tools }) => ({ support, issues, tools });

function show({ status, support, issues = [], tools = [], run }) {
  $('status').textContent =
    status ??
    (support.supported
      ? `${tools.length} tool${tools.length === 1 ? '' : 's'} in this tab.`
      : `WebMCP is not usable here (${support.issue.code}).`);
  $('refresh').hidden = status !== undefined || approach() !== 'one-shot';
  $('wake').hidden = support?.issue?.code !== 'tab-frozen';
  $('issues').replaceChildren(
    ...issues.map(({ code, severity, message, hint }) =>
      el('li', { className: `issue ${severity}` }, [el('strong', {}, [code]), `: ${message}`, el('pre', {}, [hint])]),
    ),
  );
  $('tools').replaceChildren(...(support?.supported ? tools : []).map((tool) => toolItem(tool, run)));
}

function toolItem(tool, run) {
  const input = el('textarea', { rows: 2, value: '{}', ariaLabel: `Input for ${tool.name}` });
  const output = el('pre', { ariaLive: 'polite' });
  let call;
  const cancel = button('Cancel', () => call?.cancel());
  cancel.hidden = true;
  const start = button('Run', async () => {
    const value = parse(input.value, output);
    if (value === undefined || !confirmed(tool)) return;
    start.disabled = true;
    cancel.hidden = false;
    output.textContent = 'Running…';
    // By id: if the definition changed since it was listed, this reports `not-found` instead of running another tool.
    call = run(tool.id, value);
    output.textContent = describe(await call.result);
    start.disabled = false;
    cancel.hidden = true;
  });
  return el('li', { className: 'tool' }, [
    el('strong', {}, [tool.title || tool.name]),
    el('div', { className: 'muted' }, [tool.name]),
    el('div', {}, [tool.description]),
    input,
    start,
    ' ',
    cancel,
    output,
  ]);
}

function parse(text, output) {
  try {
    return JSON.parse(text);
  } catch {
    output.textContent = 'The input is not valid JSON.';
    return undefined;
  }
}

// The user does not see an inactive tab: name the site and ask before anything that is not read-only.
const confirmed = (tool) => !needsConfirmation(tool) || confirm(`Run "${tool.name}" on ${tool.origin}?`);

function describe(result) {
  if (result.status === 'success') return JSON.stringify(result.data, null, 2);
  if (result.status === 'navigated') return 'The page navigated while the tool ran. List the tools again.';
  return `${result.error.code}: ${result.error.message}\n\n${result.error.hint}`;
}

// ---- Every tab, no tab ----

$('every').addEventListener('submit', async (event) => {
  event.preventDefault();
  const output = $('every-output');
  output.textContent = 'Running…';
  const name = new FormData(event.target).get('name');
  // The service worker does this one, to show that one-shot calls need no open page of the extension.
  const answers = await chrome.runtime.sendMessage({ type: 'run-in-every-tab', name });
  output.textContent =
    answers.map(({ title, skipped, result }) => `${title}: ${skipped ?? describe(result)}`).join('\n') || 'No tabs.';
});

$('background').addEventListener('submit', async (event) => {
  event.preventDefault();
  const output = $('background-output');
  const form = new FormData(event.target);
  const input = parse(form.get('input'), output);
  if (input === undefined) return;
  const url = form.get('url');
  // First thing after the click, as in `enableSite`. Chrome does not ask again for a site it already allows. A site you
  // allow here is an enabled site from then on.
  if (!(await chrome.permissions.request({ origins: [sitePattern(url)] }).catch(() => false))) {
    output.textContent = 'The extension may not use this site.';
    return;
  }
  output.textContent = 'Running…';
  const name = form.get('name');
  try {
    output.textContent = await withBackgroundTab(url, async (tabId) => {
      // The page has just loaded and may still be registering its tools.
      const { target, support, tools } = await listTabTools(tabId, { ...files, waitForTool: name });
      if (!support.supported) return `${support.issue.code}: ${support.issue.hint}`;
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) return `The page has no tool named ${name}.`;
      if (!confirmed(tool)) return 'Not run.';
      return describe(await executeTabTool(target, tool.id, input, files).result);
    });
  } catch (error) {
    output.textContent = `The tab could not be opened: ${error.message}`;
  }
});

// ---- Enabled sites ----

function showProblem(issue) {
  $('problem').textContent = issue ? `${issue.message} ${issue.hint}` : '';
}

async function renderSites() {
  const sites = await enabledSites();
  $('sites').replaceChildren(
    ...sites.map((pattern) =>
      el('li', {}, [
        pattern,
        ' ',
        button('Disable', async () => {
          showProblem(await disableSite(pattern, files));
          await Promise.all([renderSites(), renderTabs()]);
        }),
      ]),
    ),
  );
  $('no-sites').hidden = sites.length > 0;
}

// ---- Events ----

// The `debugger` permission cannot be optional, so this example leaves it out of its manifest.
if (chrome.debugger) {
  $('debugger').disabled = false;
  $('no-debugger').hidden = true;
}

$('approach').addEventListener('change', () => selected !== undefined && select(selected));
$('refresh').addEventListener('click', () => select(selected));
$('wake').addEventListener('click', () => select(selected, { wake: true }));

// A click on the toolbar icon while the panel is open: one more tab to use.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'tab-granted') select(msg.tabId);
});
for (const event of ['onUpdated', 'onActivated', 'onRemoved', 'onCreated']) {
  chrome.tabs[event].addListener(() => renderTabs());
}
chrome.tabs.onReplaced.addListener((added, removed) => {
  if (removed === selected) selected = added;
  renderTabs();
});

await Promise.all([renderTabs(), renderSites()]);
// Opened with the toolbar icon: start with the tab it was clicked on.
const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
if (/^https?:/.test(current?.url ?? '') && selected === undefined) select(current.id);
