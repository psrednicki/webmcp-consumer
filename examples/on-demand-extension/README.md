# On-demand extension example

A Chrome extension that puts `webmcp-consumer` into a page only when it is needed, and runs WebMCP tools in **any tab by
its id, also in tabs you are not looking at**. Plain JavaScript and HTML: no framework, no bundler.

It uses `webmcp-consumer/tabs` and shows its approaches side by side, so you can compare them.
[docs/09](../../docs/09-injection-approaches.md) helps you choose.

| In the panel | Function | File in `extension/` |
|---|---|---|
| **One-shot** (start here) | `listTabTools()`, `executeTabTool()` | `sidepanel.js` |
| **Live session** | `connectTab()` | `sidepanel.js` |
| **Debugger** (off until you add its permission) | `debugTab()` | `sidepanel.js` |
| **Watch**, the number on the icon | `watchTab()`, `keepWatching()`, `onTabTools()` | `sidepanel.js`, `sw.js` |
| **Enable this site**, the number on the icon | `enableSite()`, `syncSites()`, `onTabTools()` | `sidepanel.js`, `sw.js` |
| **Run in every tab** | `listTabTools()`, `executeTabTool()` from the service worker | `sw.js` |
| **Run without an open tab** | `withBackgroundTab()` | `sidepanel.js` |

For the simplest setup, a static content script, see [`minimal-extension`](../minimal-extension/README.md).

## Run it

You need Node.js 22.18+ or 24.11+, [pnpm](https://pnpm.io/installation) and Chrome 157 or newer.

1. Build the library (from the repository root):

   ```sh
   pnpm install
   pnpm build
   ```

2. Install the example and start the demo page:

   ```sh
   cd examples/on-demand-extension
   pnpm install
   pnpm start
   ```

   `pnpm start` copies the library's browser files into `extension/vendor/` and serves `demo/` on
   <http://localhost:8081> (set `PORT` to change it).

3. Turn on WebMCP in Chrome: open `chrome://flags/#enable-webmcp-testing`, set it to **Enabled** and relaunch.
   Or start Chrome with `--enable-features=WebMCP`.

4. Open <http://localhost:8081> and its **Work** and **Trip** links, each in its own tab.

5. Load the extension: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select
   `examples/on-demand-extension/extension`. The tabs from step 4 need no reload.

6. Go to the Work tab and click the extension's toolbar icon. The panel lists its three tools.

## What to try

- **Inactive tab.** Switch to another tab and run `list_todos` for Work from the panel. The result says
  `"visibility": "hidden"`: the tool ran in a tab you were not looking at.
- **Just that tab.** Home and Trip are not in the list: a click on the icon gives access to one tab only (`activeTab`).
- **Watch.** Click it for Work and close the panel: the icon shows the number of tools on that tab, also after a reload. No
  question is asked and nothing stays connected.
- **Enable this site.** Chrome asks once. Now every `localhost` tab is in the list, and the icon shows the number of
  tools on each page, also after a reload.
- **Run in every tab.** The service worker runs `list_todos` in all of them at once.
- **Live session.** Pick it and reload the page: the panel reconnects by itself. Run `export_todos` and cancel it.
- **Run without an open tab.** A tab opens in the background, the tool runs and the tab closes.
- **An unloaded tab.** Open `chrome://discards`, click **Urgent Discard** for Trip, then **Use this tab** in the panel:
  the page is loaded again without being activated.
- **Debugger.** Add `"debugger"` to `permissions` in `manifest.json` and reload the extension. Pick **Debugger**: Chrome shows
  a bar that the extension is debugging the browser, until you pick another approach.

## Permissions

- `activeTab`: the tab where you click the icon. No warning at install.
- `scripting`: to inject the library.
- `sidePanel`: for the panel.
- `storage`: to remember the watched tabs while the service worker is stopped. No warning at install.
- `optional_host_permissions`: the sites the extension may ask for later. It has access to none of them until you
  agree. For your own extension, list only the sites you need.

The example does not ask for `tabs`. Without it, Chrome hides the address of tabs the extension may not use, so the panel
shows only the usable ones.

## Use it in your own extension

The extension loads the library from `extension/vendor/webmcp-consumer/`, copied from the installed package by
`scripts/vendor.js`. With a bundler, import `webmcp-consumer/tabs` and `/utils` instead, and copy only the files that go into
pages: `webmcp-consumer.iife.js`, and `webmcp-consumer.content.js` for watched tabs and enabled sites. Put them in the root of your extension
and you do not need `files.js`.

Keep `keepWatching()` at the top level of `sw.js`: only listeners registered there wake the service worker. Keep the three
`sync` listeners in `sw.js`: Chrome removes registered scripts when an extension updates.
