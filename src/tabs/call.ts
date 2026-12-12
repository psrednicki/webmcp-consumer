/** A tool call that may have to wait before it can start. */
import { DEFAULT_TIMEOUT_MS } from '../core/execute';
import { errorResult } from '../core/issues';
import type { ExecuteOptions, ToolCall, ToolResult } from '../core/types';

/** A call that is over before it began. */
export function settled<T>(result: ToolResult<T>): ToolCall<T> {
  return { result: Promise.resolve(result), cancel: () => undefined };
}

/**
 * Starts a call once `ready` resolves. The timeout counts from now, as everywhere in the library (P22): `start` gets
 * what is left of it. Cancelling works before and after the start. `start` must not throw.
 */
export function deferCall<T>(
  ready: Promise<void>,
  start: (timeoutMs: number) => ToolCall<T>,
  { timeoutMs: wanted, signal }: ExecuteOptions,
): ToolCall<T> {
  const timeoutMs = wanted === undefined || Number.isNaN(wanted) ? DEFAULT_TIMEOUT_MS : wanted;
  const startedAt = Date.now();
  let running: ToolCall<T> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  let resolveResult!: (result: ToolResult<T>) => void;
  const result = new Promise<ToolResult<T>>((resolve) => {
    resolveResult = resolve;
  });
  const settle = (outcome: ToolResult<T>): void => {
    done = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    resolveResult(outcome);
  };
  const cancel = (): void => {
    if (done) return;
    if (running) running.cancel();
    else settle(errorResult('cancelled'));
  };

  if (signal?.aborted) {
    cancel();
    return { result, cancel };
  }
  signal?.addEventListener('abort', cancel);
  if (Number.isFinite(timeoutMs)) {
    timer = setTimeout(
      () => settle(errorResult('timeout', { message: `The tab was not ready within ${timeoutMs} ms. Nothing ran.` })),
      Math.max(0, timeoutMs),
    );
  }
  void ready.then(() => {
    if (done) return;
    clearTimeout(timer);
    running = start(Math.max(0, timeoutMs - (Date.now() - startedAt)));
    void running.result.then(settle);
  });
  return { result, cancel };
}
