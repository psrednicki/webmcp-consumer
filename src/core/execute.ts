/**
 * One tool call: waits for `ready` (P22), resolves the id or name, runs the tool with timeout and cancellation,
 * and normalizes the outcome. Timeout and cancel abort the signal with reasons this module recognizes, so any other
 * `AbortError` is a navigation of the tool's document (P31).
 */
import type { WebMCP } from 'webmcp-types';
import { parseResult, toolFrame } from './compat';
import { errorResult, issueResult, mapExecuteError, toCause } from './issues';
import type { NativeApi } from './native';
import type { ToolRegistry } from './tools';
import type { ExecuteOptions, JsonObject, JsonValue, Support, ToolCall, ToolDescriptor, ToolResult } from './types';

/** Default `timeoutMs` (P21). */
const DEFAULT_TIMEOUT_MS = 60_000;

/** The longest delay `setTimeout` can hold (about 24.8 days). A longer one overflows and fires early. */
export const MAX_DELAY_MS = 2_147_483_647;

/** The `timeoutMs` of a call: the default for a missing one or `NaN`, `Infinity` as is, else what a timer can hold. */
export function timeoutOf(options: ExecuteOptions): number {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (Number.isNaN(timeoutMs)) return DEFAULT_TIMEOUT_MS;
  return timeoutMs === Number.POSITIVE_INFINITY ? timeoutMs : Math.min(Math.max(0, timeoutMs), MAX_DELAY_MS);
}

/** A call still in flight, as the instance sees it. */
export type InflightCall = {
  /** Settles the call with this result (e.g. `navigated` on `pagehide`). */
  settle(result: ToolResult): void;
  /** Cancels the call (e.g. on `destroy()`). */
  cancel(message?: string): void;
  /** This document is going away: settles the call as `navigated` and aborts it. */
  leave(): void;
};

/** What a call needs from its instance. */
export type ExecuteContext = {
  readonly api: NativeApi | undefined;
  readonly ready: Promise<void>;
  readonly registry: ToolRegistry;
  readonly inflight: Set<InflightCall>;
  support(): Support;
  isDestroyed(): boolean;
  /** Applies a pending (debounced) list read now, so a call never runs a definition the page already replaced. */
  sync(): Promise<void>;
  /** Re-reads the list now. Never rejects. */
  refresh(): Promise<void>;
};

type Entry = { descriptor: ToolDescriptor; native: WebMCP.Tool };

function resolveTarget(registry: ToolRegistry, idOrName: string): Entry | ToolResult<never> {
  // Tool names cannot contain ':' ([A-Za-z0-9_.-]), ids always do.
  if (idOrName.includes(':')) {
    return (
      registry.byId(idOrName) ??
      errorResult('not-found', { message: `No current tool has the id "${idOrName}" (it may be a stale version).` })
    );
  }
  const match = registry.byName(idOrName);
  if (!match) return errorResult('not-found', { message: `No tool is named "${idOrName}".` });
  if ('ambiguous' in match) {
    return errorResult('ambiguous-name', {
      message: `Several tools are named "${idOrName}" and none of them is local.`,
      detail: match.ambiguous.join(', '),
    });
  }
  return match;
}

/** Starts a call. The returned `result` never rejects. */
export function executeTool<T>(
  ctx: ExecuteContext,
  idOrName: string,
  input: JsonObject | JsonValue[] | undefined,
  options: ExecuteOptions = {},
): ToolCall<T> {
  const controller = new AbortController();
  const cancelReason = new DOMException('The call was cancelled by the caller.', 'AbortError');
  const timeoutReason = new DOMException('The call timed out.', 'TimeoutError');
  const timeoutMs = timeoutOf(options);
  const { signal } = options;
  const deadline = Date.now() + timeoutMs;
  let dispatched = false;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveResult!: (result: ToolResult<T>) => void;
  const result = new Promise<ToolResult<T>>((resolve) => {
    resolveResult = resolve;
  });

  const settle = (outcome: ToolResult): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onSignal);
    ctx.inflight.delete(call);
    resolveResult(outcome as ToolResult<T>);
  };
  const cancel = (message?: string): void => {
    if (done) return;
    settle(errorResult('cancelled', message === undefined ? {} : { message }, dispatched));
    controller.abort(cancelReason);
  };
  const onSignal = (): void => cancel();
  const leave = (): void => {
    if (done) return;
    settle({ status: 'navigated' });
    controller.abort(cancelReason);
  };
  const call: InflightCall = { settle, cancel, leave };

  const timeout = (): void => {
    settle(errorResult('timeout', { message: `The tool did not respond within ${timeoutMs} ms.` }, dispatched));
    controller.abort(timeoutReason);
  };

  const run = async (): Promise<void> => {
    if (input !== undefined && (typeof input !== 'object' || input === null)) {
      settle(
        errorResult('invalid-input', {
          message: `The input must be a JSON object or array, not ${input === null ? 'null' : typeof input}.`,
        }),
      );
      return;
    }
    await ctx.ready;
    if (done) return;
    if (ctx.isDestroyed()) return cancel('The instance was destroyed.');
    const support = ctx.support();
    const { api } = ctx;
    if (!support.supported || !api) {
      if (!support.supported) settle(issueResult(support.issue));
      return;
    }
    await ctx.sync();
    if (done) return;
    const resolved = resolveTarget(ctx.registry, idOrName);
    if ('status' in resolved) return settle(resolved);
    let target = resolved;

    for (let attempt = 0; ; attempt++) {
      let raw: string | null;
      try {
        if (Date.now() >= deadline) return timeout();
        dispatched = true;
        raw = await api.run(target.native, input, controller.signal);
      } catch (error) {
        // Our own timeout and cancel settle the call before aborting the signal.
        if (done || error === cancelReason || error === timeoutReason) return;
        const { name } = toCause(error);
        // The tool's document is gone for good, unlike one in the bfcache.
        const gone = name === 'InvalidStateError' && toolFrame(target.native) === null;
        if (attempt === 0 && (name === 'NotFoundError' || gone)) {
          // A re-registration may have raced the call. The tool did not run, so retry once if the
          // definition is unchanged (same id after a fresh read).
          dispatched = false; // Both rule out invocation.
          await ctx.refresh();
          if (done) return;
          const again = ctx.registry.byId(target.descriptor.id);
          if (again) {
            target = again;
            continue;
          }
          return settle(errorResult('not-found', { cause: error }));
        }
        return settle(mapExecuteError(error));
      }
      if (done) return;
      // `null` only when a declarative form's submit navigated (spike S3, S5).
      if (raw === null) return settle({ status: 'navigated' });
      return settle({ status: 'success', ...parseResult(String(raw)) });
    }
  };

  if (signal?.aborted) {
    cancel();
  } else {
    signal?.addEventListener('abort', onSignal, { once: true });
    ctx.inflight.add(call);
    if (Number.isFinite(timeoutMs)) {
      timer = setTimeout(timeout, timeoutMs);
    }
    void run();
  }
  return { result, cancel: () => cancel() };
}
