# Minimal extension example

A Chrome extension that shows the WebMCP tools of the current tab in a side panel, runs them, and explains what is
wrong when it cannot reach them. Plain JavaScript and HTML: no framework, no bundler.

- `extension/content.js`: content script. Creates one `createWebMCP()` instance per page and serves it over a
  `chrome.runtime.Port` with `exposeWebMCP()`.
- `extension/sidepanel.js`: side panel. Connects to the tab with `createRemoteWebMCP()`, lists the tools, runs them
  (asking first when a tool has `consequentialHint` or `annotationsUnknown`), and calls `diagnoseTab()` from
  `webmcp-consumer/extension`.
- `extension/sw.js`: service worker. Only opens the side panel when you click the toolbar icon.
- `demo/`: a page that registers three tools (a to-do list), served on `http://localhost:8080`. It uses
  `window.toolManager` (Chrome 162+) when there is one, else `document.modelContext`.

## Run it

You need Node.js 22.18+ or 24.11+, [pnpm](https://pnpm.io/installation) and Chrome 157 or newer.

1. Build the library (from the repository root):

   ```sh
   pnpm install
   pnpm build
   ```

2. Install the example and start the demo page:

   ```sh
   cd examples/minimal-extension
   pnpm install
   pnpm start
   ```

   `pnpm start` copies the library's browser files into `extension/vendor/` and serves `demo/` on
   <http://localhost:8080> (set `PORT` to change it).

3. Turn on WebMCP in Chrome: open `chrome://flags/#enable-webmcp-testing`, set it to **Enabled** and relaunch.
   Or start Chrome with `--enable-features=WebMCP` (Chrome 162+: `--enable-features=WebMCPv2` for the new API alone).

4. Load the extension: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select
   `examples/minimal-extension/extension`.

5. Open <http://localhost:8080> and click the extension's toolbar icon. The side panel lists `add_todo`,
   `clear_todos` and `list_todos`.

## What to try

- Run `add_todo` with `{ "text": "Buy milk" }`: the item appears on the page and the result in the panel.
- Run `add_todo` with `{}`: the page's tool throws, the panel shows `tool-failed` with a hint.
- Run `clear_todos`: it has `consequentialHint`, so the panel asks first. Chrome 162 and newer drop the annotations of tools
  registered with `document.modelContext`; the panel then asks before every tool of such a page.
- Reload the page: the new content script tells the panel, which reconnects. The same happens when you leave the page
  and come back with the back button.
- Open a page the extension does not cover, for example <https://example.com>. The panel reports `no-receiver`;
  **Diagnose this tab** explains why (`missing-host-permission`, `content-script-not-matching`) and shows the
  manifest entry to add.
- Open a tab that was already open before you loaded the extension: **Diagnose this tab** reports
  `library-not-loaded` until you reload it.

## Try a checkout in two local shops

With the extension loaded, run `node e2e/server.ts` from the repository root.
Open [Shop A](http://localhost:4317/shop.html?shop=a) and the side panel.
Both shops expose the same `checkout` definition. Orders are simulated in memory.

1. Click **Run** and decline confirmation. The order count stays at zero.
2. Select **Save the order but hold the reply**, then run and confirm. Wait for the count to reach one.
3. Click **Cancel** in the panel. Check that the warning appears and the count stays at one.
4. Choose **Switch shops**. Shop B starts at zero. Confirm a fresh checkout and verify that the count reaches one.

The RPC tests also submit Shop A's saved ID to Shop B and verify that no order is placed.
Run `pnpm test:e2e e2e/rpc.spec.ts e2e/example.spec.ts` after installing the test browsers.

## Use it in your own extension

The extension loads the library from `extension/vendor/webmcp-consumer/`, copied from the installed package by
`scripts/vendor.js`, because an extension cannot load files from `node_modules`. In your own project you can do the
same, or import from `webmcp-consumer`, `webmcp-consumer/rpc` and `webmcp-consumer/extension` and let your bundler
handle it.

Here the package comes from this repository (`"webmcp-consumer": "file:../.."`). After you change and rebuild the
library, run `pnpm install` and `pnpm vendor` here again, then reload the extension in `chrome://extensions`.

The manifest asks for:

- `host_permissions` and `content_scripts.matches` for `http://localhost/*`: where the content script runs. To try
  the panel on other sites, add their patterns to both lists, for example `"https://shop.example/*"` (or
  `"https://*/*"` for every https site, which Chrome shows as a broad warning at install), and reload the extension.
- `tabs`: to read the tab's URL (the panel and `diagnoseTab()` use it).
- `scripting`: for the `diagnoseTab()` probe, which checks that the library is running in the tab.
- `sidePanel`: for the panel.
