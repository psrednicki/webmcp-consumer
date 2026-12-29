# 07 — Types

## Official WebMCP types: `webmcp-types`

Checked 2026-12-11 (read `index.d.ts` from the tarball; 0.2.1 is still the latest version).

| | |
|---|---|
| Package | [`webmcp-types`](https://github.com/webmachinelearning/webmcp-types) **0.2.1** (2026-11-28), MIT |
| Maintained by | the `webmachinelearning` repo (W3C CG), maintainer from Google; released via Release Please + trusted publishing |
| Requires | TypeScript ≥ 5.0 |
| Shape | ambient: augments the global `Document` with `modelContext?` and adds the `WebMCP` namespace; also `export type { WebMCP }` |
| Alternatives | `@mcp-b/webmcp-types` is **deprecated** and only forwards to `webmcp-types` |

### What it covers (everything a consumer needs)
- `Document.modelContext?: WebMCP.ModelContext` — optional, so TypeScript forces a support check.
- `ModelContext`: `getTools(options?) → Promise<Tool[]>`, `executeTool(tool, inputObject?, options?) → Promise<string>`,
  `waitForToolsUntil`, `ontoolchange` / `ontoolactivated` / `ontoolcancel`, typed `addEventListener` via `ModelContextEventMap`.
- `Tool`: `name`, `title`, `description`, `inputSchema: object | null`, `outputSchema: object | null`,
  `source: WindowProxy | null` (null when the document is no longer active), `window?` (deprecated, < Chrome 160), `origin`, `annotations: ToolAnnotations | null`.
- `ToolAnnotations` (four flags), `ModelContextGetToolOptions`, `ModelContextExecuteToolOptions`,
  global `ToolActivatedEvent` and `ToolCancelEvent` (`toolName` field).
- Provider side (`registerTool` with schema-based inference) — **not relevant to us** (the library never registers tools).

### Gaps (types vs reality)

| Item | Official types | Reality | What we do |
|---|---|---|---|
| `executeTool` result | `Promise<string>` | Chrome docs: **`null` on navigation** | treat internally as `string \| null`; report upstream |
| `Tool.source` | `WindowProxy \| null` | `window` field before Chrome 160 | `tool.source ?? tool.window ?? null` |
| `inputSchema` / `outputSchema` / `annotations` | `… \| null` | `undefined` before Chrome 160 (stable is 159 until 2027-01-05) | `== null` checks in the compat layer |
| `Tool` identity | — | `getTools()` creates new objects on every call | ids from instance + frame + name + definition version ([04-architecture.md](04-architecture.md)) |
| `ToolSource`, `Tool.execute()` | missing in 0.2.1 | Chrome 162+ | own internal types in `src/core/tool-source.ts`; `NativeTool` has an optional `execute` |
| `navigator.modelContext` (old API) | missing | needed to detect `legacy-api` | narrow local type, diagnostics only |
| `executeTool` with JSON-string input | missing | deprecated since Chrome 155 | not supported (min. Chrome 157) |
| Schema-based type inference (`InferJsonSchema`) | exists but **not exported** | — | do not rely on it; own generics for `execute` |
| `SubmitEvent.agentInvoked` / `respondWith` | missing | page-side declarative API | not relevant to us |

## How we use the official types

1. **`webmcp-types` is a `devDependency`**, range `~0.2.1` (P42). It declares `document.modelContext` globally, so our
   emitted `.d.ts` must not refer to it. A client with its own typing in `test/compat/own-types.ts` checks this.
2. Import explicitly: `import type { WebMCP } from 'webmcp-types'`; never rely on the client's `compilerOptions.types`.
3. **The public API does not expose `WebMCP.*` types directly.** Clients get our serializable types
   (`ToolDescriptor`, `ToolResult`, `WebMCPIssue`). Official types are used internally only. The explicit escape hatch is
   `webmcp.getNativeTool(id): NativeTool | undefined`, our copy of the shape of `WebMCP.Tool`. It also has the new API's
   `execute`. A type test keeps the two assignable to each other. Upstream changes therefore rarely become breaking changes for us.
   None of our types is called `WebMCP`: the instance type is `WebMCPConsumer`, so it never shadows the official namespace.
4. `ToolDescriptor.annotations` keeps the official names (`readOnlyHint`, `untrustedContentHint`, `consequentialHint`,
   `debugging`) and is checked with `satisfies Record<keyof WebMCP.ToolAnnotations, boolean>`, so a new upstream flag
   fails compilation. Chrome 162 replaces them with `effectHint`, `outputTrustHint` and `audienceHint` for tools of
   `window.toolManager`; the compat layer maps these to the names above, because `webmcp-types` 0.2.1 lacks them.
5. `/extension`: `@types/chrome` is a **devDependency** only. Public signatures take `tabId: number` and `err: unknown`,
   so clients do not need `@types/chrome`.

## Our public types — rules

- **Discriminated unions** wherever there is a status:
  ```ts
  type ToolResult<T = unknown> =
    | { status: 'success'; data: T; raw: string }
    | { status: 'navigated' }
    | { status: 'error'; error: WebMCPIssue & { retriable: boolean; execution: 'not-started' | 'unknown' } };

  type Support = { supported: true } | { supported: false; issue: WebMCPIssue };
  ```
- **Error codes as one literal union, hint texts per subpath** (decision P16). Docs, types and messages share a single
  list of codes, but the core bundle carries only core hints:
  ```ts
  // src/core/types.ts — the single list of codes (type-only, no runtime cost)
  export type IssueCode = 'wrong-context' | 'insecure-context' | /* … every core, rpc and extension code … */;

  // src/core/issues.ts — core hints only; /rpc and /extension keep their own tables the same way
  export const CORE_ISSUES = { 'api-disabled': { severity: 'error', hint: '…' }, /* … */ } as const satisfies Partial<Record<IssueCode, IssueSpec>>;
  ```
  A unit test checks that the tables together cover every `IssueCode` exactly once.
- **Generics for `execute`**: `execute<TData = unknown>(idOrName: string, input?: JsonObject | JsonValue[], options?: ExecuteOptions): ToolCall<TData>` (arrays: P34) —
  the client may supply the result type. Runtime inference from `inputSchema` is impossible (schemas come from the page), so we do not promise it.
- The `Channel` type for `/rpc` (with optional `onClose`) and the protocol message types are exported and versioned (`v: 1`)
  as a union discriminated by `type`.
- Everything that crosses a channel is `JsonValue`-compatible: schemas are typed `JsonObject` (not `object`, which also
  admits functions), and `WebMCPIssue.cause` is `{ name, message }`. A type test ensures `ToolDescriptor`, `ToolResult`
  and `WebMCPIssue` contain no functions, `Window` or `Tool`.
- Public types: `WebMCPConsumer`, `NativeTool`, `CreateWebMCPOptions`, `ToolDescriptor`, `ToolsChangeEvent`, `ExecuteOptions`,
  `ToolCall`, `ToolResult`, `ActivityEvent`, `Support`, `WebMCPIssue`, `IssueCode`, `IssueSeverity`, `JsonValue`,
  `JsonObject`; `/rpc`: `Channel`, `RemoteWebMCPConsumer`, `RemoteWebMCPOptions`, `RpcMessage`; `/extension`: `DiagnoseReport`; `/utils`: `ToolDefinitionFormat`,
  `ToolDefinitions`, `ToolDefinitionByFormat`, `JsonSchemaToolDefinition`, `AnthropicToolDefinition`, `OpenAIToolDefinition`,
  `McpToolDefinition`, `ToolInputSchema`, `ConfirmationPolicy`, `SpotlightOptions`, `SpotlightedResult`; `/validate`: `InputCheck`.
  Each one has TSDoc with an `@example` and a type test.
- The `/utils` definition types are our own plain-data types, not imports from a model SDK. A type test checks that they
  are assignable to copies of the official SDK shapes, so clients pass them on without a cast.

## Configuration and type quality

- `tsconfig`: `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedDeclarations`
  (forces explicit export types and speeds up `.d.ts` generation).
- `lib: ["ES2022", "DOM"]` for the core, plus `@types/chrome` for `/extension`. Separate tsconfigs with **explicit `types`**
  (core: `[]`, `/extension`: `["chrome"]`), so `@types/chrome` in `node_modules` can never leak into the core.
- `.d.ts` built by tsdown. **ESM only** (decision D7): one `.d.ts` per entry and `exports` with `types` + `import` for
  every subpath; `./iife` points to the IIFE file and has no types.
- **Type tests**: `vitest --typecheck` with `expectTypeOf` (as in the official repo), plus a compile test of a sample
  client with `skipLibCheck: false`.
- **Publishing**: `@arethetypeswrong/cli` (`--profile esm-only`, `./iife` excluded) and `publint` in CI.
- **TypeScript for development: 6.0.x** (decision D8). TS 7 is npm `latest`, but TypeDoc 0.28 supports TS ≤ 6.0,
  api-extractor bundles 6.0 and typescript-language-server needs the tsserver of TS ≤ 6.
  Upgrade via Renovate once the tooling supports 7.
- **Minimum TypeScript for clients: 5.0** (same as `webmcp-types`). A CI job compiles the sample client against
  `dist/*.d.ts` with TS 5.0, 6.0 and 7.x.
- **Tracking upstream**: Renovate on `webmcp-types` + CI on Chrome for Testing beta and canary. A new types version must
  compile with our code before we accept it.
