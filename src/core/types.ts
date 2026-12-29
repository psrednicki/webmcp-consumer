/**
 * Public types shared by every entry. Everything here is plain JSON (decision D4) and needs no DOM window types, so
 * the subpaths also compile in a service worker. The page-only part is in `consumer.ts`.
 *
 * Never import `webmcp-types` in a file whose types are public: it declares `document.modelContext` globally, and
 * the import would reach the client's whole program (P42).
 */

/**
 * A JSON value: what can cross `postMessage`, `chrome.runtime` messaging or `JSON.stringify` unchanged.
 *
 * @example
 * ```ts
 * const value: JsonValue = { query: 'shoes', sizes: [42, 43], inStock: true, note: null };
 * ```
 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * A JSON object, e.g. a tool's input or a parsed JSON Schema.
 *
 * @example
 * ```ts
 * const input: JsonObject = { query: 'shoes' };
 * ```
 */
export type JsonObject = { [key: string]: JsonValue };

/**
 * Every issue code of every layer (core, `/rpc`, `/extension`). Hint texts live with the subpath that raises the
 * code, so the core bundle carries only core hints. Catalog: `docs/06-errors-and-diagnostics.md`.
 *
 * @example
 * ```ts
 * if (!webmcp.support.supported && webmcp.support.issue.code === 'api-disabled') showFlagHelp();
 * ```
 */
export type IssueCode =
  // core: support and list
  | 'wrong-context'
  | 'insecure-context'
  | 'legacy-api'
  | 'browser-unsupported'
  | 'api-disabled'
  | 'permissions-policy'
  | 'invalid-option'
  | 'no-tools'
  | 'cross-origin-hidden'
  | 'multiple-instances'
  // core: execution
  | 'not-found'
  | 'ambiguous-name'
  | 'invalid-input'
  | 'tool-failed'
  | 'timeout'
  | 'cancelled'
  | 'invalid-state'
  | 'opaque-origin'
  | 'unknown-error'
  // /rpc
  | 'no-receiver'
  | 'channel-timeout'
  | 'channel-closed'
  | 'protocol-mismatch'
  | 'result-not-sent'
  // /extension
  | 'tab-url-unavailable'
  | 'missing-host-permission'
  | 'restricted-url'
  | 'file-access-disabled'
  | 'missing-permission'
  | 'content-script-not-matching'
  | 'min-chrome-version'
  | 'host-permission-not-granted'
  | 'library-not-loaded'
  | 'content-script-too-early'
  | 'extension-reloaded'
  | 'tab-closed';

/**
 * How serious an issue is. `info` issues (e.g. `no-tools`) describe the page, not a failure.
 *
 * @example
 * ```ts
 * const errors = webmcp.issues.filter((issue) => issue.severity === 'error');
 * ```
 */
export type IssueSeverity = 'error' | 'warning' | 'info';

/**
 * A problem or notice with an actionable hint. Plain JSON: safe to send over any channel.
 *
 * @example
 * ```ts
 * webmcp.onIssue((issue) => console.warn(`[${issue.code}] ${issue.message}\n${issue.hint}`));
 * ```
 */
export type WebMCPIssue = {
  /** Stable code, for handling in code. */
  code: IssueCode;
  severity: IssueSeverity;
  /** What happened. */
  message: string;
  /** Exactly what to do about it. */
  hint: string;
  /** Link to the documentation of this code. */
  docs?: string;
  /** The original error (e.g. a `DOMException`) as plain JSON. */
  cause?: { name: string; message: string };
};

/**
 * Result of the synchronous support checks, updated when the first `getTools()` reveals a problem.
 *
 * @example
 * ```ts
 * if (!webmcp.support.supported) console.warn(webmcp.support.issue.hint);
 * ```
 */
export type Support = { supported: true } | { supported: false; issue: WebMCPIssue };

/**
 * A tool exposed by the page, as plain JSON. Frozen: copy it before changing it.
 *
 * @example
 * ```ts
 * for (const tool of webmcp.tools) {
 *   if (tool.annotations.readOnlyHint) console.log(tool.id, tool.name, tool.description);
 * }
 * ```
 */
export type ToolDescriptor = {
  /** Instance + frame + name + definition version. Opaque: do not parse it. */
  id: string;
  name: string;
  /** Omitted when the page gave none. */
  title?: string;
  description: string;
  /** Parsed JSON Schema of the input; omitted when the page gave none. */
  inputSchema?: JsonObject;
  /** Parsed JSON Schema of the output; omitted when the page gave none. */
  outputSchema?: JsonObject;
  /** Hints from the page, not guarantees. Absent flags are `false`. */
  annotations: {
    readOnlyHint: boolean;
    untrustedContentHint: boolean;
    consequentialHint: boolean;
    debugging: boolean;
  };
  /**
   * `true` when the browser gave no annotations and may have dropped the page's. Then `false` flags say nothing: a
   * dangerous tool looks like any other, so ask the user before running it. Chrome 162 and newer do this to every
   * tool registered with `document.modelContext`.
   */
  annotationsUnknown?: true;
  /** Origin of the document that registered the tool. */
  origin: string;
  /** `true` when the tool was registered by this frame. */
  local: boolean;
};

/**
 * What changed in the tool list since the previous read.
 *
 * @example
 * ```ts
 * webmcp.onToolsChange(({ added, removed, changed }) => {
 *   console.log(`+${added.length} -${removed.length} ~${changed.length}`);
 * });
 * ```
 */
export type ToolsChangeEvent = {
  /** The full current list. */
  tools: ToolDescriptor[];
  /** Tools in a new slot (frame + name). */
  added: ToolDescriptor[];
  /** Tools whose slot vanished. */
  removed: ToolDescriptor[];
  /** A slot whose definition changed: its id changes too. */
  changed: { before: ToolDescriptor; after: ToolDescriptor }[];
};

/**
 * Options of a single `execute()` call.
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 * webmcp.execute('search', { query: 'shoes' }, { timeoutMs: 10_000, signal: controller.signal });
 * ```
 */
export type ExecuteOptions = {
  /** Milliseconds from the call until `timeout`. Default 60 000; `Infinity` disables the limit; a finite value is capped at 2^31 - 1 (about 24.8 days). */
  timeoutMs?: number | undefined;
  /** Aborting it cancels the call (`cancelled`). */
  signal?: AbortSignal | undefined;
};

/**
 * The outcome of a tool call. Plain JSON.
 *
 * - `success`: `raw` is the string the browser returned; `data` is `JSON.parse(raw)`, or `raw` itself when it is
 *   not JSON (tools may return plain strings). It means that the call completed: a tool can still report its own
 *   failure in `data`, e.g. as `{ error }` or, MCP style, `{ content, isError: true }`.
 * - `navigated`: the tool's document navigated or this document unloaded. The tool may have run; refresh the list.
 * - `error`: a {@link WebMCPIssue} plus `execution` and `retriable`, which is `true` only when the tool certainly did not run.
 *
 * @example
 * ```ts
 * const result = await webmcp.execute<{ sum: number }>('add', { a: 1, b: 2 }).result;
 * if (result.status === 'success') console.log(result.data.sum);
 * else if (result.status === 'error') console.warn(result.error.hint);
 * ```
 */
export type ToolResult<T = unknown> =
  | { status: 'success'; data: T; raw: string }
  | { status: 'navigated' }
  | {
      status: 'error';
      error: WebMCPIssue & {
        retriable: boolean;
        /** Only 'not-started' rules out side effects. Cancellation cannot undo an action. */
        execution: 'not-started' | 'unknown';
      };
    };

/**
 * A running tool call.
 *
 * @example
 * ```ts
 * const call = webmcp.execute('slow_report', {});
 * setTimeout(() => call.cancel(), 5_000);
 * const result = await call.result;
 * ```
 */
export type ToolCall<T = unknown> = {
  /** Settles once; never rejects. */
  readonly result: Promise<ToolResult<T>>;
  /** Cancels the call: `result` settles with the `cancelled` error. No-op once settled. */
  cancel(): void;
};

/**
 * A tool of this document was activated or cancelled, by any caller.
 *
 * @example
 * ```ts
 * webmcp.onActivity(({ type, toolName }) => console.log(type, toolName));
 * ```
 */
export type ActivityEvent = { type: 'activated' | 'cancelled'; toolName: string };

/**
 * Options of {@link createWebMCP}.
 *
 * @example
 * ```ts
 * const webmcp = createWebMCP({ scope: 'local', debounceMs: 50, debug: true });
 * ```
 */
export type CreateWebMCPOptions = {
  /** `'all'` (default): every tool `getTools()` returns; `'local'`: only tools of this frame. */
  scope?: 'all' | 'local' | undefined;
  /** Origins of cross-origin frames whose tools to include (they must also opt in). */
  fromOrigins?: string[] | undefined;
  /** Coalesces `toolchange` bursts. Default 100 ms, capped at 2^31 - 1 ms. */
  debounceMs?: number | undefined;
  /** Logs each issue once to the console, with its hint. Default `false`. */
  debug?: boolean | undefined;
};

/** What the consumer in the page and the remote one have in common. */
export interface ConsumerBase {
  /** Synchronous support checks, updated by problems the first list read reveals. */
  readonly support: Support;
  /** Current problems and notices. */
  readonly issues: WebMCPIssue[];
  /** Resolves after the first list read plus one debounce window, or at once when unsupported. Never rejects. */
  readonly ready: Promise<void>;
  /** The current tool list. */
  readonly tools: ToolDescriptor[];
  /** Read support, issues and tools on readiness, changes and shutdown. No immediate replay.
   * @example
   * ```ts
   * const off = webmcp.onStateChange(() => console.log(webmcp.support, webmcp.tools));
   * ```
   */
  onStateChange(listener: () => void): () => void;
  /** Called when the list changes (not for the initial list). Returns an unsubscribe function. */
  onToolsChange(listener: (event: ToolsChangeEvent) => void): () => void;
  /** Called for each new issue. Returns an unsubscribe function. */
  onIssue(listener: (issue: WebMCPIssue) => void): () => void;
  /**
   * Called when a tool of this document is activated or cancelled. Returns an unsubscribe function.
   *
   * @deprecated The new WebMCP API (Chrome 162+) has no such events. Without `document.modelContext` this never fires.
   */
  onActivity(listener: (event: ActivityEvent) => void): () => void;
  /**
   * Executes a tool by id (exactly that definition) or by name (the current definition: the local tool, else the
   * only match). Waits for `ready` first.
   */
  execute<T = unknown>(idOrName: string, input?: JsonObject | JsonValue[], options?: ExecuteOptions): ToolCall<T>;
  /** Removes listeners and cancels in-flight calls, for every holder of the shared instance. */
  destroy(): void;
}
