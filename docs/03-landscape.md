# 03 — Existing solutions and the niche

## Closest to us

### GoogleChromeLabs/webmcp-extension — an example, not a library (Apache-2.0)
[repo](https://github.com/GoogleChromeLabs/webmcp-extension) · "not an officially supported Google product"

**The best technical reference.** Read its code before implementing.
- Manifest: `sidePanel, scripting, webNavigation, favicon`, `<all_urls>`, content script with `all_frames`, `match_about_blank`, `document_start`, **ISOLATED world**.
- Content script: `getTools({ fromOrigins })`, `ontoolchange` with a 100 ms debounce, execution via `executeTool(tool, obj)`.
- Frames: the panel only asks `frameId: 0`; for tools from other frames it resolves the `frameId` via `postMessage GET_FRAME_ID`;
  execution is routed to the owner frame (`tabs.sendMessage(..., { frameId })`), which calls `getTools()` itself and picks the tool with `source === window`.
- Navigation: `null` from `executeTool` → waits for `contentScriptReady` / `status: complete` and fetches the result (a JSON-LD convention of their own).
- Security: `readOnlyHint:false` → ask (Allow / Don't allow / Allow on site for this chat); `consequentialHint` → always ask;
  `untrustedContentHint` → Base64 or a random marker; result limit 8000 chars; limit of 100 rounds (asks after 10).
- LLM: Vercel AI SDK `streamText` on a **server** that never executes tools — only the panel does. On-device option (Prompt API).

### @mcp-b/webmcp-extension (MIT, v7.0.0, 2026-12-03, ~270 downloads/week)
[registry](https://registry.npmjs.org/@mcp-b/webmcp-extension) · [docs](https://docs.mcp-b.ai/packages/webmcp-extension/reference)
- `connectWebMCPClient()` → official MCP `Client` (`listTools`, `callTool`) in an ISOLATED content script.
- Requires injecting `@mcp-b/global` (polyfill) in the **MAIN world**; `TabClientTransport`.
- Change sync via `listChanged.tools`.
- **Missing:** native `getTools`/`executeTool`, normalized errors and integration diagnostics, multi-frame handling, serializable descriptors.

## The rest of the ecosystem (context)
- **Page (provider):** `@w3c/webmcp-polyfill`, `@mcp-b/global`, `@mcp-b/react-webmcp`, `usewebmcp`, `use-webmcp-tool` (Google), `webmcp-react`, `@absolutejs/webmcp`.
- **Types:** `webmcp-types` (official) — our dependency.
- **Bridges to desktop MCP clients:** `@mcp-b/webmcp-local-relay`, `webmcp-extension-relay`.
- **CLIs/servers outside the browser:** `chrome-devtools-mcp` (`list_webmcp_tools`, `execute_webmcp_tool`, flag `--categoryExperimentalWebmcp`,
  Chrome started with `--enable-features=WebMCP`; 1.16.0 released 2026-12-09),
  `@falldownthesystem/webmcp`, `@orkestrate/agent-webmcp`, `@opentiny/webmcp-cli`.
- **Evals:** `webmcp-evals` (Google).
- **Extension APIs as MCP tools:** `@mcp-b/extension-tools` (a different problem).
- Older/experimental: AJLoveChina/webmcp-extension (old `navigator.modelContextTesting` API).

## The niche
There is no small, **native, framework- and transport-agnostic** library wrapping WebMCP consumption on the page:
tool list as serializable objects, change tracking with diffs, execution with timeout/cancellation,
normalized results, navigations and errors, actionable integration diagnostics, compat across Chrome versions.
Google shows *how* (code woven into one specific extension); MCP-B provides an *MCP client on its own polyfill*.
We provide a **thin layer over the native API** and leave the rest (extension, UI, LLM) to the client.

## npm names (checked 2026-12-10)
Taken: `webmcp-client`, `webmcp-kit`, `webmcp-bridge`.
Free: `webmcp-extension-kit`, `webmcp-host`, `webmcp-agent-kit`, `webmcp-consumer`, `webmcp-runtime`.
A personal/org scope (`@scope/...`) is always available.
Re-checked 2026-12-11: `webmcp-consumer` and `webmcp-runtime` still free, `webmcp-bridge` taken.

**Chosen:** `webmcp-consumer` (decision P11 in [05-decisions-and-questions.md](05-decisions-and-questions.md));
re-check right before the first publish.
