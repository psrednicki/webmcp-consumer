# 09 — Ways to reach a tab: choose your approach

How an extension gets this library into a page and talks to it from there. Each approach is a function of
`webmcp-consumer/tabs`, the optional entry for Chrome extensions. [`examples/on-demand-extension`](../examples/on-demand-extension/README.md)
shows them side by side.

Every approach takes a `tabId` and **works in inactive tabs**. You never need to activate a tab to list or run its
tools, unless Chrome has frozen it ([below](#inactive-tabs)).

## Which one?

| You want to… | Use | Keeps open |
|---|---|---|
| run one tool or read the list now; an agent loop in the service worker; a context menu item; many tabs | [1. One-shot](#1-one-shot): `listTabTools()`, `executeTabTool()` | nothing |
| show a list that updates by itself, follow a tab through reloads | [2. Live session](#2-live-session): `connectTab()` | a Port per tab |
| keep the list of some tabs current in a service worker: a badge, an agent that works while the panel is closed | [3. Watched tab](#3-watched-tab): `watchTab()`, `keepWatching()` | nothing |
| know about tools without any click: a badge, "this site has tools" | [4. Enabled sites](#4-enabled-sites): `enableSite()`, `onTabTools()` | nothing |
| use a page that is not open | [5. Background tab](#5-background-tab): `withBackgroundTab()` | a tab, for a moment |
| run on a few sites known in advance | [6. Static content script](#6-static-content-script): the ready-made file in the manifest | up to you |
| run tools that only work in a visible page, or wake a frozen tab without showing it | [7. Debugger](#7-debugger): `debugTab()` | a debugging session |

**Not sure? Start with approach 1 and `activeTab`.** It has the fewest parts and no install warning. Add approach 2 when
you build a UI that stays open, approach 3 when the service worker has to keep up with a tab, approach 4 when users ask
for "always on this site", and approach 5 when a task names a URL. Take approach 7 only when the others cannot do the
job. Approaches 1 to 6 combine freely: they share one library instance per page.

## Trade-offs

| | 1. One-shot | 2. Live session | 3. Watched tab | 4. Enabled sites | 5. Background tab | 6. Static | 7. Debugger |
|---|---|---|---|---|---|---|---|
| Permission | `scripting` | `scripting` | `scripting`, `storage` | `scripting` | `scripting` | none | `debugger` |
| Access to the page | `activeTab` or host | `activeTab` or host | `activeTab` or host | optional host, asked per site | host | `matches` | none needed |
| Warning at install | none with `activeTab` | none with `activeTab` | none with `activeTab` | none | for the hosts | for the hosts | strong, for all sites |
| The user sees | nothing | nothing | nothing | one question per site | a tab that comes and goes | nothing | a bar for as long as it runs |
| Runs from a service worker | yes | no: a stopped worker closes its Ports | yes | yes | yes | yes | for short work |
| The list updates by itself | no, list again | yes | yes | yes | no | yes | yes |
| After a navigation | the next call just works | connects again | injects again | runs on every load | does not apply | runs on every load | connects again |
| Tabs opened before the install | yes | yes | yes | yes | does not apply | after a reload | yes |
| Several users of one tab | yes | yes | yes | yes | yes | yes | no, one debugger |
| A hidden page's timers | slow | slow | slow | slow | slow | slow | full speed |
| Code runs in pages nobody asked about | no | no | no | only on enabled sites | no | on every match | no |

Measured in hidden tabs, Chrome 159, medians on one Windows PC:

| | One-shot | Live session | Debugger |
|---|---|---|---|
| First list in a page | 760 ms | 760 ms | 110 ms |
| Every later list or call | 1 ms | 1 ms | 1 ms |
| Tools are back after a reload | list again | 690 ms | 125 ms |
| A page tool with ten 30 ms timers in a row | over 5 s, timed out | over 5 s, timed out | 310 ms |
| A page tool that waits for ten animation frames | never ends, timed out | never ends, timed out | 80 ms |

The first list is slow only because Chrome slows down timers in hidden tabs. Listing and calling a tool in 20 hidden tabs
at once took 1.1 s, and `withBackgroundTab()` about 1 s from opening the tab to closing it.

## Only what you use

Each approach has an entry of its own. Sizes are minified and gzipped, with everything the approach needs:

| Entry | Functions | Size |
|---|---|---|
| `webmcp-consumer/tabs/one-shot` | `listTabTools`, `executeTabTool` | 4.2 kB |
| `webmcp-consumer/tabs/connect` | `connectTab` | 7.0 kB |
| `webmcp-consumer/tabs/watch` | `watchTab`, `unwatchTab`, `watchedTabs`, `keepWatching`, `onTabTools` | 4.4 kB |
| `webmcp-consumer/tabs/sites` | `enableSite`, `disableSite`, `enabledSites`, `syncSites`, `sitePattern`, `onTabTools` | 3.2 kB |
| `webmcp-consumer/tabs/background` | `withBackgroundTab` | 1.1 kB |
| `webmcp-consumer/tabs/debug` | `debugTab` | 7.6 kB |
| `webmcp-consumer/tabs` | all of them | 10.5 kB |

The sizes do not add up when you combine approaches, because they share code: all six are 10.5 kB, not 27 kB. The file that
goes into pages comes on top (6 kB) and is the same for every approach.

- **With a bundler**, import from either place: it drops what you do not use, also from `webmcp-consumer/tabs`.
- **Without a bundler**, import from the entry of your approach, so that Chrome loads only its code. To ship one small file
  instead of the `dist` folder, build it once with any bundler, for example:

  ```sh
  npx rolldown node_modules/webmcp-consumer/dist/tabs/one-shot.js --minify --file extension/webmcp-tabs.js
  ```

  For several approaches, write a file that exports what you need from their entries and build that one. Separate builds
  would each carry the shared code, and would not know about each other's sessions and listeners.

## Set up

1. Copy the files that go into pages from `node_modules/webmcp-consumer/dist/` into the root of your extension:
   `webmcp-consumer.iife.js` (approaches 1, 2, 5 and 7) and `webmcp-consumer.content.js` (approaches 3, 4 and 6). Chrome
   injects files, so they stay separate even when you use a bundler. If they are elsewhere, pass `libraryFile` or
   `contentFile`. A missing file gives `library-file-missing`.
2. Import the functions in your service worker, side panel or popup: `import { listTabTools } from 'webmcp-consumer/tabs'`, or
   from the [entry of one approach](#only-what-you-use).
3. Add the permissions from the table above.

Everything returned is plain JSON, nothing here rejects because of a tab, and every problem is an issue with a hint: in
`support` for lists and sessions, in the result for calls.

### Access to the page

| Access | Covers | The user sees |
|---|---|---|
| `activeTab` | the tab where the user clicked the icon (or used a shortcut or a context menu item), **also after it goes to the background** and after a reload; until it navigates to another origin or Chrome unloads it | no warning |
| `optional_host_permissions` + `enableSite()` | every tab of the sites the user allowed, until they take it back | a question per site, after a click |
| `host_permissions` | every tab of those sites, from the install | a warning at install |

- **`setPanelBehavior({ openPanelOnActionClick: true })` does not grant `activeTab`.** If you rely on `activeTab`,
  open the panel yourself: `chrome.action.onClicked` → `chrome.sidePanel.open({ windowId })`, with no `await` before it.
- Without the `tabs` permission, `tab.url` is set only for tabs you may use. That makes `chrome.tabs.query({})` a list of
  usable tabs, with no "Read your browsing history" warning.

## 1. One-shot

Injects the library, runs one function in the page and returns its result. No messaging and nothing to clean up.

```js
import { executeTabTool, listTabTools } from 'webmcp-consumer/tabs';

const { target, support, tools } = await listTabTools(tabId);
if (!support.supported) console.warn(support.issue.hint);
const result = await executeTabTool(target, tools[0].id, { query: 'shoes' }, { timeoutMs: 30_000, signal }).result;
```

- `target` is `{ tabId, documentId }`, plain JSON: keep it in `chrome.storage.session` if the worker may stop. Calls go
  only to that document. After a navigation you get `page-changed`, and nothing runs in the wrong page.
- A bare `tabId` instead of `target` means "whatever page the tab shows now". Use a tool name then, not an id.
- `waitForTool: 'search'` waits for a page that is still registering its tools.
- A pending call kept the service worker alive for as long as we measured (330 s).

## 2. Live session

Same injection, then a `chrome.runtime.Port` with [`/rpc`](../README.md#from-a-side-panel-popup-or-service-worker-rpc)
on it. You get the API of `createRemoteWebMCP()`, plus `onPageChange`.

```js
import { connectTab } from 'webmcp-consumer/tabs';

const session = connectTab(tabId);
const render = () => show(session.support, session.tools);
session.ready.then(render);
session.onToolsChange(render);
session.onPageChange(render);
// later: session.destroy();
```

- Own it from a page that stays open, such as the side panel. An idle service worker stops after 30 s, and an open Port
  does not prevent that.
- It connects again after a reload, a navigation or a return from the back/forward cache. With `activeTab`, that works
  until the tab goes to another origin. A call made while the page loads waits for it.
- `inject: false` connects to a page where approach 3, 4 or 6 already runs. It needs no `scripting` permission.

## 3. Watched tab

Injects a script on demand that stays in the page and sends the tool list to your extension, now and after every change.
No content script in the manifest, no question to the user, and no open connection: each message wakes the service worker.

```js
// service worker, at the top level
import { keepWatching, onTabTools, unwatchTab, watchTab } from 'webmcp-consumer/tabs';

keepWatching();
onTabTools(({ target, support, tools }) => {
  if (!support.supported) console.warn(support.issue.hint);
  const text = tools.length ? String(tools.length) : '';
  chrome.action.setBadgeText({ tabId: target.tabId, text }).catch(() => {});
});

chrome.action.onClicked.addListener(async ({ id }) => {
  const issue = await watchTab(id); // later: unwatchTab(id)
  if (issue) console.warn(issue.hint);
});
```

- **The script is gone after every navigation, so do not skip `keepWatching()`.** It injects the script again in each new
  page, follows a tab that gets a new id, and forgets closed tabs. Only listeners registered at the top level wake a
  stopped worker.
- `onTabTools()` hears about a page that cannot be watched too: `support` says why (`restricted-url`, or
  `missing-host-permission` when `activeTab` ended because the tab went to another origin) and `tools` is empty. The tab
  stays watched, and its next page is tried again. After `activeTab` ended, call `watchTab()` again when the user clicks.
- The watched tabs are in `chrome.storage.session` (`watchedTabs()`), because a worker forgets its variables when it stops.
  They are gone when the browser restarts or your extension updates.
- To run a tool, pass the `target` of the event to `executeTabTool()`.

| Compared with | Difference |
|---|---|
| 1. One-shot | the list stays current; a script stays in the page until it navigates |
| 2. Live session | works from a service worker; calls go through `executeTabTool()` instead of a session |
| 4. Enabled sites | single tabs instead of sites; nothing to ask, but it ends with the tab |

## 4. Enabled sites

Asks for one site at run time, then runs the ready-made content script on it: now, and on every load. Its pages report
their tools, which also wakes the service worker.

```js
// side panel: the request must be the first thing in the click handler
import { enableSite, sitePattern } from 'webmcp-consumer/tabs';

button.onclick = async () => {
  const issue = await enableSite(sitePattern(tab.url));
  if (issue) showHint(issue.hint);
};
```

```js
// service worker, at the top level
import { onTabTools, syncSites } from 'webmcp-consumer/tabs';

onTabTools(({ target, tools }) => {
  const text = tools.length ? String(tools.length) : '';
  chrome.action.setBadgeText({ tabId: target.tabId, text }).catch(() => {});
});
const sync = () => syncSites();
chrome.runtime.onInstalled.addListener(sync);
chrome.permissions.onAdded.addListener(sync);
chrome.permissions.onRemoved.addListener(sync);
```

- **Do not skip `onInstalled`.** Chrome removes scripts registered at run time when your extension updates, but keeps
  the permissions, so the sites would stop working without any error.
- The granted permissions are the list of sites (`enabledSites()`). There is no second list to keep in step when the
  user changes access in Chrome's settings.
- The manifest needs `optional_host_permissions` that cover the sites. List only what you need.

## 5. Background tab

Opens the URL in an inactive tab, runs your function and closes the tab, also when the function fails.

```js
import { executeTabTool, listTabTools, withBackgroundTab } from 'webmcp-consumer/tabs';

const result = await withBackgroundTab('https://shop.example/cart', async (tabId) => {
  const { target, tools } = await listTabTools(tabId, { waitForTool: 'read_cart' });
  const tool = tools.find(({ name }) => name === 'read_cart');
  return tool && executeTabTool(target, tool.id).result;
});
```

- `activeTab` is not enough: you need a host permission for the URL.
- The page has the user's cookies, so its tools act as the user, who does not see it. Ask before you run anything that is
  not read-only.

## 6. Static content script

The simplest choice when you know the sites, and the only one that needs no `scripting` permission. The ready-made
content script serves `connectTab(tabId, { inject: false })` and reports to `onTabTools()`:

```json
{ "content_scripts": [{ "matches": ["https://shop.example/*"], "js": ["webmcp-consumer.content.js"] }] }
```

It does not run in tabs that were open before the install. To run your own code in the page, use the
[README recipe](../README.md#static-content-script) instead.

## 7. Debugger

`debugTab()` returns the same kind of session as `connectTab()`, over `chrome.debugger`.

```js
import { debugTab } from 'webmcp-consumer/tabs';

const session = debugTab(tabId);
try {
  const result = await session.execute('render_chart').result;
} finally {
  session.destroy(); // Chrome hides the bar a few seconds later
}
```

- What only this one can do: the page believes it is visible (`keepAwake`), so timers and animation frames run at full
  speed in an inactive tab, and a frozen tab wakes up without being activated. It also needs no host permission.
- What it costs: the `debugger` permission cannot be optional, its install warning covers all sites, and a bar tells the
  user that your extension is debugging the browser. They can close it at any time, which ends the session with
  `channel-closed`. A tab takes one such session (`debugger-busy`).
- It suits developer tools, test automation and internal extensions better than a store extension for everyone.

## The page's own world: `world: 'MAIN'`

The library runs in your extension's isolated world, where the page cannot touch it. `listTabTools(tabId, { world: 'MAIN' })`
puts it into the page's world. The page can then read and change the library, the inputs and the results. Use it only
when the page has WebMCP but your isolated world does not (`content-script-too-early`), and fix the cause.

## Inactive tabs

| State | How to tell | What happens | What `/tabs` does |
|---|---|---|---|
| Inactive | `!tab.active` | Tools run. Timers are slowed down (listing took up to 1 s instead of 0.1 s) and `requestAnimationFrame` does not fire, so a page tool that waits for a frame hangs until `timeoutMs`. | Nothing special. Allow a longer timeout, or use `debugTab()`. |
| Frozen (Energy Saver) | `tab.frozen` | A plain `executeScript` **stays pending, then runs when the user opens the tab**, maybe hours later. | Reports `tab-frozen` and runs nothing. `wake: true` activates the tab for a moment and goes back. `debugTab()` wakes it without showing it. |
| Unloaded (Memory Saver, restored session) | `tab.discarded` | There is no page. A plain `executeScript` fails with a misleading "must request permission" error. | Loads the page again in the background. `load: false` reports `tab-discarded` instead: use it when you go through all tabs. |

- **Unloading gives a tab a new id.** Sessions follow it (`session.tabId`). If you keep ids yourself, listen to
  `chrome.tabs.onReplaced`. An `activeTab` grant is lost too.
- A tab can freeze during a call. `timeoutMs` still holds then, and a call that could not start in time never starts later.
- To keep Chrome from unloading a tab during a long task, set `chrome.tabs.update(tabId, { autoDiscardable: false })`,
  and set it back afterwards.
- The user does not see what happens in an inactive tab. Name the site and the tool when you ask for a confirmation, and
  use `needsConfirmation()` from `/utils` to decide when to ask.

## After your extension updates

Pages that were open keep the old scripts, which can no longer reach your extension. New injections get a fresh, empty
isolated world. Approaches 1, 2, 5 and 7 inject again every time, so they just work. Approach 3 starts again with the
next `watchTab()`, approach 4 works again after `syncSites()`, approach 6 after the page reloads.

## Considered and left out

| Idea | Why not |
|---|---|
| Load the site in an iframe of an offscreen document or the side panel | Most sites forbid framing. Getting around it means removing their security headers, and cookies of a third-party frame are restricted. Use approach 5. |
| `chrome.userScripts` | For code the user writes. It needs an extra switch in Chrome's settings and gives nothing that `scripting` lacks here. |
| The DevTools protocol's own `WebMCP` domain | Experimental. Through `chrome.debugger` it drops `null` properties of the input and misses tools of iframes that registered before it was enabled (spike S21). `debugTab()` runs this library over the stable domains instead. |
| Click or activate every tab | Not needed: see [Inactive tabs](#inactive-tabs). |

## How this was checked

Spikes S14–S22 in [docs/05](05-decisions-and-questions.md#spikes-for-programmatic-injection-2026-12-12), and
`e2e/tabs.spec.ts` and `e2e/on-demand.spec.ts` on Chrome for Testing 157, 159 and 160. Frozen tabs were checked by hand,
frozen over the DevTools protocol, not by Energy Saver itself.
