# WebMCP consumer library — project base (research)

As of **2026-12-11**. Phase: research done, decisions confirmed; preparing to start implementation.

> This README indexes the research. It will be replaced by the public package README in step 5 of the plan.

## Goal

A small npm library, **`webmcp-consumer`**, that **handles WebMCP on the page**: detect support → list tools →
track changes → execute (timeout, cancellation) → normalized result or an actionable error.

The client is, for example, an extension author who injects the library into the page however they like and handles
the manifest, permissions, messaging, UI and LLM themselves. The library:
- never registers tools — it only uses the ones the page already exposes,
- has no UI,
- depends on no framework,
- does not use `chrome.*` in its core,
- returns only serializable data.

```ts
import { createWebMCP } from 'webmcp-consumer';

const webmcp = createWebMCP();
await webmcp.ready;
webmcp.onToolsChange(({ tools }) => send(tools));
const { result } = webmcp.execute('search', { query: 'shoes' }, { timeoutMs: 30_000 });
```

## Starting implementation

Step-by-step plan: [docs/08-implementation-plan.md](docs/08-implementation-plan.md).
Decisions confirmed on 2026-12-11: [docs/05-decisions-and-questions.md](docs/05-decisions-and-questions.md).

## Documents

| File | Contents |
|---|---|
| [docs/01-webmcp-api.md](docs/01-webmcp-api.md) | WebMCP: page and consumer API, events, errors, Chrome version matrix |
| [docs/02-chrome-extension-platform.md](docs/02-chrome-extension-platform.md) | Notes for integrators (MV3: scripting, activeTab, tabs, CSP, service worker, testing) |
| [docs/03-landscape.md](docs/03-landscape.md) | Existing solutions and the niche |
| [docs/04-architecture.md](docs/04-architecture.md) | Scope, `createWebMCP()` API, tool ids, optional `/rpc`, `/utils`, `/validate`, `/extension` |
| [docs/05-decisions-and-questions.md](docs/05-decisions-and-questions.md) | Decisions, open questions, spikes, roadmap |
| [docs/06-errors-and-diagnostics.md](docs/06-errors-and-diagnostics.md) | Error catalog with hints, integration diagnostics (`diagnoseTab`, `explainChromeError`) |
| [docs/07-types.md](docs/07-types.md) | Official `webmcp-types`: coverage, gaps, how we use them; rules for our public types |
| [docs/08-implementation-plan.md](docs/08-implementation-plan.md) | Implementation plan: skeleton, repo standard, spikes, core, add-ons, 0.1.0 |

## TL;DR

- Native WebMCP consumer = `document.modelContext.getTools()` + `executeTool(toolObj, input)` + `toolchange`.
  Works from a content script (ISOLATED world) and from the page itself.
- The library is a thin layer over that API: serialization, change diffs, execute with timeout/abort, error mapping,
  compat for Chrome 157–159 and 160+ (stable is 159 until 2027-01-05).
- `getTools()` returns new `Tool` objects on every call, so tool ids are frame + name + definition version:
  calling a stale id fails with `not-found` instead of silently running a changed tool.
- Every problem is a `WebMCPIssue` with a code and a hint (e.g. "no host_permissions for this site", "no content script in this tab", "enable the WebMCP flag").
- Optional: `/extension` (manifest and permission diagnostics, read-only `chrome.*`), `/rpc` (calls over any message channel the client provides),
  `/utils` (annotations, spotlighting, schema formats), `/validate`.
- The demo extension lives in `examples/` and is not part of the package.
