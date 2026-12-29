# 09 — Plan: the new WebMCP API (`ToolSource`)

Status: **plan, approved by the owner on 2026-12-29**. Nothing in `src/` has changed yet.

Chrome is replacing `document.modelContext` with `window.toolManager` (pages register), `ToolSource` (consumers list),
`Tool.execute()` and `ToolExecutionError`. This document records what the new API does today (spike S15) and how the
library can support both. The changes of Chrome 162 to the old API are in S14
([PR 46](https://github.com/psrednicki/webmcp-consumer/pull/46)).

## Why now

| Date | Event | Source |
|---|---|---|
| 2026-12-23 | **Intent to Ship**: on desktop, Android and WebView from **Chrome 162**, "enabled for all users". No approval (LGTM) in the thread yet | [blink-dev](https://groups.google.com/a/chromium.org/g/blink-dev/c/2EcldxQtHjE/m/6usSpTVQAQAJ) |
| 2027-01-11 | 162 branches | [schedule](https://chromiumdash.appspot.com/schedule) |
| 2027-02-02 | 162 stable | same |
| 2027-03-30 | 166 stable. The origin trial of the old API is meant to end with 166 (extension requested) | [chromestatus](https://chromestatus.com/feature/5117755740913664) |

If this holds, from February an ordinary Chrome has only the new API on every page without an origin-trial token. The
library would report `api-disabled` there and tell the user to turn on a flag, which is wrong. In canary 162.0.8246.0
the feature is still off by default, so the date can slip.

## Spike S15

`e2e/spikes/s15-tool-source.spec.ts` with `e2e/pages/v2.html`, on Chrome for Testing **162.0.8246.0**, headless,
Windows 11, with `--enable-features=WebMCPv2` ("new only") and `WebMCP,WebMCPv2` ("both"). Every question ran in the page
and in an extension's ISOLATED world; the results were the same unless noted.
Spec read at [33c77fa](https://github.com/webmachinelearning/webmcp/commit/33c77fa7), Chromium at
[ca2a7079](https://github.com/chromium/chromium/commit/ca2a7079).

| | Question | Result |
|---|---|---|
| a | What exists? | New only: `toolManager`, `ToolSource`, `Tool.prototype.execute`, `ToolExecutionError`, no `document.modelContext`. Old only: `Tool` exists, but without `execute`. `--enable-experimental-web-platform-features` turns on both. The ISOLATED world sees the same as the page |
| b | When is `tools` filled first? | Always empty after the constructor. One `change` then brings the full list (50 of 50 tools), typically within 2 ms, at worst 25 ms. **A source without tools never fires**, so "none" and "not yet" look the same |
| b | Is a timer enough to tell? | **No.** With the main thread blocked for 300 ms, timers of 0, 10, 50 and 100 ms all fired before `change`. Five timers of 20 ms in a chain ended after it, in every run |
| c | Which frames? | A source lists one window only. `window.frames`, walked recursively, reaches same-origin and cross-origin frames, frames nested in cross-origin ones, and `<object>`. It **misses iframes in shadow roots**, which `getTools()` lists. A `ToolSource` on such a window works, but only the DOM leads to it, and only for open roots |
| c | Cross-origin | Needs `exposedToOrigins` on the page and `fromOrigins` here. No `allow` attribute is needed; `allow="tool-composition 'none'"` hides nothing from us |
| d | Navigation of the frame | The same `ToolSource` follows it, also across origins: one `change` to empty, one with the new tools |
| d | Removal of the frame | `tools` is empty at once, then one `change`. `new ToolSource()` on that window throws `InvalidStateError` |
| d | New frames | No event of the API. A capturing `load` listener on `document` sees iframes of the light DOM, not frames nested in other documents |
| d | Bad `fromOrigins` | The constructor throws `SecurityError` synchronously |
| e | Object identity | `tools` stays the same frozen array until a change. Then **every `Tool` is a new object**, also for unchanged tools; two sources never share objects |
| e | Old objects | An old `Tool` still runs while its registration lives. After a re-registration: `NotFoundError` |
| e | Bursts | 50 registrations gave 50 `change` events with 1, 2, 3… more tools: partial lists are visible |
| f | Results | A parsed value in the caller's realm. A returned string stays a string (`'{"a":1}'` is not parsed). `undefined`, `NaN` and `null` all give `null`. Functions, symbols, BigInt and cycles: `OperationError`. 32 MB took about 0.2 s |
| f | Tools without `naturalLanguageProperties` | Listed with `description: ''`, `inputSchema: null` and `annotations: null`. They use structured clone: results can be a `Map`, `Blob`, BigInt, cyclic or `undefined`, which are not JSON |
| g | A tool that throws | `ToolExecutionError`, always, also when it throws an `AbortError` or `NotFoundError` itself. So those names still come from Chrome only. `message` is the page's text and `cause` a clone of the reason, **also across origins** |
| g | Invalid input | Primitive, `null`, cyclic, BigInt: `TypeError`, the tool does not run. Arrays are accepted, omitted input is `{}`. As before |
| g | Abort | Rejects with the same `reason` object. The tool sees a generic `AbortError`. As before |
| h | Tool's document navigates, reloads or is removed | `AbortError` "Tool execution aborted.", as before (P31). A hash change does not matter |
| h | Own document navigates | `pagehide` fires with the call in flight and a Port message still gets out (as S12). In the back/forward cache the source keeps its tools and works after the return |
| h | Old `Tool` of a frame that navigated | `source` is `null`; `execute()` rejects with `InvalidStateError` |
| i | Both APIs on | **Both list the same tools of a document**, old, new and form tools, whichever API registered them. `executeTool()` accepts a `Tool` of a `ToolSource`. Tools without `naturalLanguageProperties` run only through `Tool.execute()` |
| i | Activity events | `document.modelContext` fires `toolactivated` for calls of both APIs. The new API has no such events; they were [removed from the spec](https://github.com/webmachinelearning/webmcp/pull/438) |
| j | Form tools | New only: **not listed at all**; they stay with the old API and its origin trial. Both: a form that navigates gives `null` in both. Through `Tool.execute()` that looks like a tool returning nothing. `executeTool()` keeps them apart (`null` and `"null"`) |

The timings come from one machine and small pages. Not tested: Android, prerendering, sandboxed (opaque) frames, popups.

### Still open upstream

- [`ToolSource.ready`](https://github.com/webmachinelearning/webmcp/pull/440) (open): true when the page has finished
  registering. It stays false for a frame that shows us no tools, and can be true after a timeout with a partial list.
  It could end the wait early, but not replace it.
- [Executions and the back/forward cache](https://github.com/webmachinelearning/webmcp/issues/443) (open). We abort on
  `pagehide` ourselves, so the outcome matters little.
- `webmcp-types` 0.2.1 lacks the new API; two pull requests
  ([22](https://github.com/webmachinelearning/webmcp-types/pull/22), [23](https://github.com/webmachinelearning/webmcp-types/pull/23)) are open.

## Design

`createWebMCP()` keeps its signature. One internal adapter hides which API is in use; ids, diffing, debounce, timeout,
cancellation, `/rpc`, `/utils` and `/validate` stay as they are.

```ts
// src/core/native.ts (internal)
type NativeApi = {
  /** All tools of all frames in scope. Rejects like getTools(). */
  list(): Promise<readonly WebMCP.Tool[]>;
  /** The result as text, or null when a form navigated. */
  run(tool: WebMCP.Tool, input: object | undefined, signal: AbortSignal): Promise<string | null>;
  /** Starts listening. Returns a function that stops it. */
  listen(onChange: () => void, onActivity: (event: ActivityEvent) => void): () => void;
};
```

**Choice (D-B).** `document.modelContext` if it exists, else `ToolSource` with `Tool.prototype.execute`, else unsupported.
While both exist, the old API does more: it lists frames in shadow roots, tells a navigated form from an empty result,
and reports activity. It also sees the tools registered with the new API, so nothing is lost. When Chrome removes it,
the fallback takes over without a new release.

**Listing with `ToolSource`**
- One source per window: only `window` for `scope: 'local'`, else the recursive walk of `window.frames`.
- The walk repeats at start, on every `change`, on a captured `load` in `document`, and once a second while the page has
  frames. The timer covers frames nested in other documents, for which there is no event. A walk of 7 frames took under 0.5 ms.
- Each source gets a `signal`, so `destroy()` stops all of them. Sources of removed frames are dropped.
- The first list is complete when every source fired `change` or a chain of five short timers has passed, 100 ms in
  total. One 100 ms timer is not enough (S15b). Use `ready` to stop earlier once Chrome has it.
- `list()` joins the arrays. The registry already ignores object identity and numbers frames by window, which a
  navigation keeps, so ids behave as today. The debounce absorbs the partial lists of a burst.

**Running with `Tool.execute()`**
- `raw` is the value itself for a string, else `JSON.stringify(value)`. Then the existing `parseResult(raw)` (D-D).
- `null` is a success with `data: null`: without the old API there are no form tools.
- Errors go through the existing table. PR 46 adds `ToolExecutionError` → `tool-failed`. Its `cause.message` is text
  written by the page, possibly of another origin: document it as untrusted. `/utils` does not put it in a model's text.
- `InvalidStateError` for a tool with `source === null` means that its document is gone: re-read the list and answer
  `not-found`, instead of "retry when the page is active again".

**Annotations.** The mapping of PR 46 applies. With the new API alone, `annotations: null` means that the page gave none,
because nothing is dropped. So `annotationsUnknown` is set only when the list came from the old API, or for a tool that
an origin-trial frame registered with it. The two cannot be told apart in a `ToolSource`, so the safe choice is to keep
the flag on every tool without annotations, as P47 does now.

**Support and hints**
- `support` accepts either API. `api-disabled` and `browser-unsupported` name both.
- `cross-origin-hidden` mentions `exposedToOrigins`, the new name of `exposedTo`, and drops `allow="tools"` for 162+.
- `/extension`: the page probe behind `content-script-too-early` also checks `ToolSource`. That issue matters less: when
  a script hides the old API from the extension, the new one is still there.

## What changes for clients

| | Today | With the new API only |
|---|---|---|
| Signatures, ids, `/rpc` protocol, issue codes | | no change |
| `getNativeTool()` | run it with `document.modelContext.executeTool()` | run it with `tool.execute()`; `NativeTool` gets an optional `execute` |
| Form tools | listed | not listed by Chrome |
| Tools in iframes inside shadow roots | listed | missing; inject the library into that frame |
| `onActivity` | any caller | never fires (D-F) |
| `undefined` from a tool | `"undefined"` before 162 | `null`, as in 162 with the old API |
| `cause.message` of `tool-failed` | generic | the page's own error text |

A minor release with a changeset (P26: still 0.x). The minimum stays Chrome 157; 157–161 have only the old API.

## Steps

1. Merge PR 46 first: this plan builds on its annotations and error mapping.
2. `refactor(core)`: move the calls to `document.modelContext` behind `NativeApi`. No change in behaviour; the existing tests prove it.
3. `feat(core)`: the `ToolSource` adapter, detection, hints, own internal types until `webmcp-types` has them. Unit tests
   with a fake `ToolSource`: busy start, partial lists, frames that come and go, `destroy()`.
4. `feat(extension)`: the probe.
5. E2E: run the core, rpc and example specs on canary also with `WebMCPv2` alone. The pages register through
   `toolManager` when the old API is missing. Add 162 beta in January and the nightly run.
6. Docs: README (requirements, limits above), docs 01, 04, 06 and 07, and move S15 and the decisions to docs 05.

✔ Done when the same e2e assertions pass on 157, stable, beta and canary in both modes, apart from the differences listed above.

Size: the core is 5.59 kB of 5.7 kB and the IIFE 6.27 kB of 6.5 kB. The limits have to grow; my estimate, not measured, is
about 0.7 kB each.

**Risks.** The API can still change before the 162 branch, and the ship date can slip: with the old API first, neither
affects today's users. If Chrome renames something, detection fails safely to "unsupported".

## Owner decisions (2026-12-29)

The owner took the recommendation in every row. They get P numbers when they move to docs 05 (step 6).

| # | Question | Decision | Not chosen |
|---|---|---|---|
| D-A | Allow the new native API next to `document.modelContext`? This changes **P1** | **Yes**, both native APIs; still no polyfill and no bridge | Stay with `document.modelContext`; the library stops working when Chrome drops it |
| D-B | Which API when a page has both? | **The old one first**, `ToolSource` when it is missing | The new one first: one behaviour on 162+, but no activity, shadow-root frames or navigated forms |
| D-C | When? | **Now**, released before 162 is stable (2027-02-02) | Only correct the hints now, adapter after the ship approval; or wait for `ToolSource.ready` |
| D-D | `data` and `raw` with the new API | **As today**: `raw` is text, `data` is `raw` parsed if possible. A tool gives the same result on every Chrome | Exact value in `data`: a returned string `'{"a":1}'` stays a string, but only on new Chrome |
| D-E | Tools without `naturalLanguageProperties` | **Hide them**: no description or schema, meant for page code, results may not be JSON | List them and fail with an error when the result is not JSON |
| D-F | `onActivity` without native events | **Keep it, documented as never firing** with the new API, marked deprecated | Report only our own calls; or remove it in this release |
| D-G | Iframes in shadow roots | **Document the gap** | Search open shadow roots through the DOM: slower on large pages, closed roots still missing |
