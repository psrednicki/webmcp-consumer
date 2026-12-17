/**
 * `exposeWebMCP()`: the page side of `/rpc`. Answers a remote consumer over a client-supplied channel. Raises no
 * issues of its own, so the IIFE (core + `exposeWebMCP`) carries no `/rpc` hints.
 */
import { toCause } from '../core/issues';
import type { ExecuteOptions, JsonValue, ToolCall, ToolResult } from '../core/types';
import { classify, message, type RpcBody } from './protocol';
import type { Channel, RemoteWebMCPConsumer } from './types';

/**
 * Serves a consumer over a channel, so {@link createRemoteWebMCP} on the other side can list and execute its tools.
 * Usually runs in a content script, with a channel built on a `chrome.runtime.Port`. One call per channel.
 *
 * When this document unloads (`pagehide`), calls in flight are reported as `navigated` before the channel closes.
 * When the channel closes, calls of that remote are cancelled. Returns a function that stops serving: it tells
 * the remote (its calls in flight end with `channel-closed`) and cancels those calls.
 *
 * @example
 * ```ts
 * // content script
 * import { createWebMCP } from 'webmcp-consumer';
 * import { exposeWebMCP } from 'webmcp-consumer/rpc';
 *
 * const webmcp = createWebMCP();
 * chrome.runtime.onConnect.addListener((port) => {
 *   exposeWebMCP(webmcp, {
 *     send: (msg) => port.postMessage(msg),
 *     onMessage(cb) {
 *       port.onMessage.addListener(cb);
 *       return () => port.onMessage.removeListener(cb);
 *     },
 *     onClose(cb) {
 *       const listener = () => cb();
 *       port.onDisconnect.addListener(listener);
 *       return () => port.onDisconnect.removeListener(listener);
 *     },
 *   });
 * });
 * ```
 */
export function exposeWebMCP(webmcp: RemoteWebMCPConsumer, channel: Channel): () => void {
  const calls = new Map<number, ToolCall>();
  let stopped = false;

  let lastIssues: string | undefined;
  const send = (body: RpcBody): void => {
    if (stopped) return;
    try {
      channel.send(message(body));
      if (body.type === 'ready' || (lastIssues !== undefined && 'issues' in body))
        lastIssues = JSON.stringify(body.issues);
    } catch {
      // The channel is gone; `onClose`, if supplied, cleans up.
    }
  };
  const sendResult = (callId: number, result: ToolResult): void => {
    if (stopped) return;
    try {
      channel.send(message({ type: 'result', callId, result: result as ToolResult<JsonValue> }));
    } catch (error) {
      // Too large for the channel, or the channel is gone. Say so, or the remote waits for its whole timeout.
      send({ type: 'result-failed', callId, cause: toCause(error) });
    }
  };
  const sendReady = (): void =>
    send({ type: 'ready', support: webmcp.support, issues: webmcp.issues, tools: webmcp.tools });
  const cancelAll = (): void => {
    const pending = [...calls.values()];
    calls.clear();
    for (const call of pending) call.cancel();
  };

  const execute = (msg: Extract<RpcBody, { type: 'execute' }>): void => {
    const { callId } = msg;
    if (typeof callId !== 'number' || typeof msg.idOrName !== 'string' || calls.has(callId)) return;
    const options: ExecuteOptions = {};
    if (msg.timeoutMs === null) options.timeoutMs = Number.POSITIVE_INFINITY;
    else if (typeof msg.timeoutMs === 'number') options.timeoutMs = msg.timeoutMs;
    const call = webmcp.execute(msg.idOrName, msg.input, options);
    calls.set(callId, call);
    void call.result.then((result) => {
      // Already reported (e.g. as navigated on pagehide) or cancelled by the remote.
      if (calls.get(callId) !== call) return;
      calls.delete(callId);
      sendResult(callId, result);
    });
  };

  const onMessage = (raw: unknown): void => {
    const incoming = classify(raw);
    if (incoming.kind === 'foreign') return;
    if (incoming.kind === 'mismatch') {
      send({ type: 'mismatch' });
      return;
    }
    const msg = incoming.msg;
    switch (msg.type) {
      case 'connect':
        send({ type: 'connected' });
        void webmcp.ready.then(sendReady);
        return;
      case 'execute':
        execute(msg);
        return;
      case 'cancel': {
        const call = calls.get(msg.callId);
        calls.delete(msg.callId);
        call?.cancel();
        return;
      }
      case 'disconnect':
        cancelAll();
        return;
      default:
        return;
    }
  };

  // Report calls in flight before the channel closes (spike S12). The core settles them as `navigated` on
  // `pagehide` too, but this does not depend on the order of the two listeners.
  const onPageHide = (): void => {
    const pending = [...calls];
    calls.clear();
    for (const [callId, call] of pending) {
      sendResult(callId, { status: 'navigated' });
      // A no-op for core calls, which settle and abort on their own `pagehide`; needed when `webmcp` is a remote.
      call.cancel();
    }
  };

  const offs = [
    channel.onMessage(onMessage),
    webmcp.onToolsChange((event) => send({ type: 'tools', event, issues: webmcp.issues })),
    webmcp.onIssue((issue) => send({ type: 'issue', issue, support: webmcp.support, issues: webmcp.issues })),
    // An issue can disappear without a tool diff or a new issue. Reuse the v1 snapshot.
    webmcp.onStateChange(() => {
      if (lastIssues !== undefined && lastIssues !== JSON.stringify(webmcp.issues)) sendReady();
    }),
    webmcp.onActivity((event) => send({ type: 'activity', event })),
  ];
  globalThis.addEventListener?.('pagehide', onPageHide);

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    for (const off of offs) off();
    globalThis.removeEventListener?.('pagehide', onPageHide);
    cancelAll();
  };
  const offClose = channel.onClose?.(stop);
  if (offClose) offs.push(offClose);

  // Announce the list to a remote that connected before this side started.
  void webmcp.ready.then(sendReady);

  return () => {
    if (stopped) return;
    send({ type: 'disconnect' });
    stop();
  };
}
