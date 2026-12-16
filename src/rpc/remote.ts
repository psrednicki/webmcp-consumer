/**
 * `createRemoteWebMCP()`: the consumer API over a channel to a page that runs {@link exposeWebMCP}.
 */
import { DEFAULT_TIMEOUT_MS } from '../core/execute';
import { createIssue, errorResult } from '../core/issues';
import { emit, stateEvents, subscribe } from '../core/listeners';
import type {
  ActivityEvent,
  ExecuteOptions,
  JsonObject,
  JsonValue,
  Support,
  ToolCall,
  ToolDescriptor,
  ToolResult,
  ToolsChangeEvent,
  WebMCPIssue,
} from '../core/types';
import { createRpcIssue, type RpcIssueCode, resultOf } from './issues';
import { classify, message, type RpcBody } from './protocol';
import type { Channel, RemoteWebMCPConsumer, RemoteWebMCPOptions, RpcMessage } from './types';

/** Default `channelTimeoutMs`. */
const DEFAULT_CHANNEL_TIMEOUT_MS = 5_000;

/** Descriptors are frozen, as in the core: a client that edits one must copy it first. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Why an input cannot cross the channel, if it cannot. Checked here, so that a bad input fails only its own call
 * (as in the core) and is not taken for a closed channel when `send` throws.
 */
function invalidInput(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== 'object' || input === null) {
    return `The input must be a JSON object or array, not ${input === null ? 'null' : typeof input}.`;
  }
  try {
    JSON.stringify(input);
    return undefined;
  } catch (error) {
    return `The input is not serializable as JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
}

type RemoteCall = {
  settle(result: ToolResult): void;
  fail(issue: WebMCPIssue): void;
  /** Sends the call once the other side has answered `ready`. */
  start(): void;
};

/**
 * Creates a consumer that talks to {@link exposeWebMCP} on the other side of a channel, e.g. in an extension's
 * side panel or service worker. Same API as the core, without `getNativeTool`.
 *
 * `ready` resolves once the other side sent its tool list, or with `support.supported === false` and the issue
 * `no-receiver` (nothing answered) or `channel-timeout` (it answered, but sent no list) after `channelTimeoutMs`.
 * It never rejects. When the channel closes, calls in flight end with `channel-closed`.
 *
 * @example
 * ```ts
 * // side panel
 * import { createRemoteWebMCP } from 'webmcp-consumer/rpc';
 *
 * const port = chrome.tabs.connect(tabId);
 * const remote = createRemoteWebMCP({
 *   send: (msg) => port.postMessage(msg),
 *   onMessage(cb) {
 *     port.onMessage.addListener(cb);
 *     return () => port.onMessage.removeListener(cb);
 *   },
 *   onClose(cb) {
 *     const listener = () => cb();
 *     port.onDisconnect.addListener(listener);
 *     return () => port.onDisconnect.removeListener(listener);
 *   },
 * });
 * await remote.ready;
 * if (!remote.support.supported) console.warn(remote.support.issue.hint);
 * const result = await remote.execute('search', { query: 'shoes' }).result;
 * ```
 */
export function createRemoteWebMCP(channel: Channel, options: RemoteWebMCPOptions = {}): RemoteWebMCPConsumer {
  const channelTimeoutMs =
    typeof options.channelTimeoutMs === 'number' && options.channelTimeoutMs >= 0
      ? options.channelTimeoutMs
      : DEFAULT_CHANNEL_TIMEOUT_MS;

  let support: Support = { supported: true };
  let issues: WebMCPIssue[] = [];
  let tools: ToolDescriptor[] = [];
  const toolListeners = new Set<(event: ToolsChangeEvent) => void>();
  const issueListeners = new Set<(issue: WebMCPIssue) => void>();
  const activityListeners = new Set<(event: ActivityEvent) => void>();
  const calls = new Map<number, RemoteCall>();
  /** Calls made before `ready`, sent once it arrives. */
  const waiting = new Set<RemoteCall>();
  let nextCallId = 1;

  const state = stateEvents(() => [!!ended, gotReady, support, issues, tools.map((t) => t.id)]);
  let connected = false;
  let gotReady = false;
  let isReady = false;
  /** The issue that ended the channel (closed, protocol mismatch), or `cancelled` after `destroy()`. */
  let ended: WebMCPIssue | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const send = (body: RpcBody): boolean => {
    try {
      channel.send(message(body));
      return true;
    } catch {
      return false;
    }
  };

  const markReady = (): void => {
    if (isReady) return;
    isReady = true;
    clearTimeout(timer);
    resolveReady();
  };

  /** Makes the channel unusable: support, issues, calls in flight and waiting calls all report `issue`. */
  const fail = (issue: WebMCPIssue): void => {
    // A close after a failed connect is still `no-receiver`: report it once.
    const repeated = !support.supported && support.issue.code === issue.code;
    support = { supported: false, issue };
    if (!issues.some((i) => i.code === issue.code)) issues = [...issues, issue];
    const pending = [...calls.values(), ...waiting];
    calls.clear();
    waiting.clear();
    for (const call of pending) call.fail(issue);
    markReady();
    if (!repeated && issue.code !== 'cancelled') emit(issueListeners, issue);
    state.notify();
  };

  const end = (code: RpcIssueCode | 'cancelled', text?: string): void => {
    if (ended) return;
    const issue =
      code === 'cancelled'
        ? createIssue(code, { message: 'The remote instance was destroyed.' })
        : createRpcIssue(code, text);
    ended = issue;
    clearTimeout(timer);
    for (const off of offs) off();
    tools = [];
    fail(issue);
    state.clear();
    toolListeners.clear();
    issueListeners.clear();
    activityListeners.clear();
  };

  // No answer at all: nothing runs on the other side. An answer but no list: the other side is stuck.
  const onTimeout = (): void => {
    if (ended || gotReady) return;
    if (connected) {
      fail(createRpcIssue('channel-timeout', `The other side sent no tool list within ${channelTimeoutMs} ms.`));
    } else {
      fail(createRpcIssue('no-receiver', `Nothing answered within ${channelTimeoutMs} ms.`));
    }
  };
  const armTimer = (): void => {
    clearTimeout(timer);
    timer = setTimeout(onTimeout, channelTimeoutMs);
  };

  const onMessage = (raw: unknown): void => {
    if (ended) return;
    const incoming = classify(raw);
    if (incoming.kind === 'foreign') return;
    if (incoming.kind === 'mismatch') {
      end('protocol-mismatch');
      return;
    }
    const msg: RpcMessage = incoming.msg;
    switch (msg.type) {
      case 'connected':
        if (!connected && !gotReady) {
          connected = true;
          if (!isReady) armTimer();
        }
        return;
      case 'ready': {
        connected = true;
        gotReady = true;
        support = msg.support;
        issues = [...msg.issues];
        tools = deepFreeze([...msg.tools]);
        markReady();
        const pending = [...waiting];
        waiting.clear();
        for (const call of pending) call.start();
        state.notify();
        return;
      }
      case 'tools':
        tools = deepFreeze([...msg.event.tools]);
        issues = [...msg.issues];
        emit(toolListeners, deepFreeze({ ...msg.event, tools }));
        if (gotReady) state.notify();
        return;
      case 'issue':
        // A late issue alone cannot complete a timed-out handshake.
        if (isReady && !gotReady) return;
        support = msg.support;
        issues = [...msg.issues];
        emit(issueListeners, msg.issue);
        if (gotReady) state.notify();
        return;
      case 'activity':
        emit(activityListeners, msg.event);
        return;
      case 'result':
        // Protocol v1 peers before 0.3 did not report execution certainty.
        calls
          .get(msg.callId)
          ?.settle(
            msg.result.status === 'error' && !msg.result.error.execution
              ? { status: 'error', error: { ...msg.result.error, execution: 'unknown', retriable: false } }
              : msg.result,
          );
        return;
      case 'result-failed':
        calls.get(msg.callId)?.settle(resultOf({ ...createRpcIssue('result-not-sent'), cause: msg.cause }, true));
        return;
      case 'disconnect':
        end('channel-closed', 'The other side stopped serving.');
        return;
      case 'mismatch':
        end('protocol-mismatch');
        return;
      default:
        return;
    }
  };

  // A channel that closes before any answer (e.g. a Port to a tab without the content script) has no receiver.
  const onClose = (): void => (connected || gotReady ? end('channel-closed') : end('no-receiver'));

  const offs: (() => void)[] = [channel.onMessage(onMessage)];
  const offClose = channel.onClose?.(onClose);
  if (offClose) offs.push(offClose);

  armTimer();
  if (!send({ type: 'connect' })) end('no-receiver');

  const execute = <T>(
    idOrName: string,
    input?: JsonObject | JsonValue[],
    executeOptions: ExecuteOptions = {},
  ): ToolCall<T> => {
    const startedAt = Date.now();
    const timeoutMs = Number.isNaN(executeOptions.timeoutMs)
      ? DEFAULT_TIMEOUT_MS
      : (executeOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const { signal } = executeOptions;
    let callId: number | undefined;
    let done = false;
    let backstop: ReturnType<typeof setTimeout> | undefined;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    let resolveResult!: (result: ToolResult<T>) => void;
    const result = new Promise<ToolResult<T>>((resolve) => {
      resolveResult = resolve;
    });

    const settle = (outcome: ToolResult): void => {
      if (done) return;
      done = true;
      clearTimeout(backstop);
      clearTimeout(waitTimer);
      signal?.removeEventListener('abort', onSignal);
      waiting.delete(call);
      if (callId !== undefined) calls.delete(callId);
      resolveResult(outcome as ToolResult<T>);
    };
    const cancel = (): void => {
      if (done) return;
      const id = callId;
      settle(errorResult('cancelled', {}, id !== undefined));
      if (id !== undefined && !ended) send({ type: 'cancel', callId: id });
    };
    const onSignal = (): void => cancel();

    const start = (): void => {
      if (done) return;
      clearTimeout(waitTimer);
      if (!support.supported) {
        settle(resultOf(support.issue));
        return;
      }
      const remaining = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs - (Date.now() - startedAt)) : null;
      if (remaining === 0) {
        settle(errorResult('timeout'));
        return;
      }
      const id = nextCallId++;
      callId = id;
      calls.set(id, call);
      const body: RpcBody = { type: 'execute', callId: id, idOrName, timeoutMs: remaining };
      if (input !== undefined) body.input = input;
      if (!send(body)) {
        end('channel-closed');
        return;
      }
      if (!done && remaining !== null) {
        backstop = setTimeout(
          () =>
            settle(
              resultOf(
                createRpcIssue('channel-timeout', `No result arrived within ${channelTimeoutMs} ms after the timeout.`),
                true,
              ),
            ),
          remaining + channelTimeoutMs,
        );
      }
    };
    const call: RemoteCall = { settle, start, fail: (issue) => settle(resultOf(issue, callId !== undefined)) };

    const badInput = invalidInput(input);
    if (signal?.aborted) {
      cancel();
    } else if (badInput) {
      settle(errorResult('invalid-input', { message: badInput }));
    } else if (ended) {
      settle(resultOf(ended));
    } else {
      signal?.addEventListener('abort', onSignal, { once: true });
      // After a failed connect (`ready` resolved without a list), `start` reports the support issue.
      if (isReady) start();
      else {
        waiting.add(call);
        // The timeout counts from the call (P22), also while the other side has not sent its list yet.
        if (Number.isFinite(timeoutMs)) {
          waitTimer = setTimeout(
            () => settle(errorResult('timeout', { message: `The tool did not respond within ${timeoutMs} ms.` })),
            Math.max(0, timeoutMs),
          );
        }
      }
    }
    return { result, cancel };
  };

  return {
    get support() {
      return support;
    },
    get issues() {
      return [...issues];
    },
    ready,
    get tools() {
      return tools;
    },
    onStateChange: state.onStateChange,
    onToolsChange: (listener) => subscribe(toolListeners, listener),
    onIssue: (listener) => subscribe(issueListeners, listener),
    onActivity: (listener) => subscribe(activityListeners, listener),
    execute,
    destroy() {
      if (ended) return;
      end('cancelled');
      send({ type: 'disconnect' });
    },
  };
}
