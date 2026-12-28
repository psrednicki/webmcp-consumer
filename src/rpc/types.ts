/**
 * Public types of `/rpc`: the client-supplied channel, the remote consumer and the protocol messages.
 */
import type {
  ActivityEvent,
  JsonObject,
  JsonValue,
  Support,
  ToolDescriptor,
  ToolResult,
  ToolsChangeEvent,
  WebMCPConsumer,
  WebMCPIssue,
} from '../core/types';

/**
 * A two-way message channel supplied by the client, e.g. built on a `chrome.runtime.Port` or a `MessagePort`.
 * `/rpc` sends only plain JSON objects over it and never closes it.
 *
 * @example
 * ```ts
 * // A channel over a chrome.runtime.Port (content script or extension page).
 * const channel: Channel = {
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
 * };
 * ```
 */
export type Channel = {
  /** Sends one message to the other side. May throw once the channel is closed. */
  send(msg: unknown): void;
  /** Calls `cb` for every message from the other side. Returns an unsubscribe function. */
  onMessage(cb: (msg: unknown) => void): () => void;
  /**
   * Optional: calls `cb` once the channel closes (e.g. `chrome.runtime.Port.onDisconnect`). Without it, calls in
   * flight end with `channel-timeout` instead of `channel-closed`. Returns an unsubscribe function.
   */
  onClose?(cb: () => void): () => void;
};

/**
 * The consumer API on the other side of a {@link Channel}: the core {@link WebMCPConsumer} without
 * `getNativeTool` (native `Tool` objects never leave the page). `support`, `issues` and `tools` are snapshots sent
 * by the other side. After a handshake timeout, a late snapshot can restore support even with zero tools.
 * Observe recovery with `onStateChange`. Channel closure and `destroy()` clear the remote tool list.
 * Destroying the remote leaves the page-side instance running.
 *
 * @example
 * ```ts
 * const remote: RemoteWebMCPConsumer = createRemoteWebMCP(channel);
 * const off = remote.onStateChange(() => render(remote.support, remote.tools, remote.issues));
 * await remote.ready;
 * const result = await remote.execute('search', { query: 'shoes' }).result;
 * ```
 */
export type RemoteWebMCPConsumer = Omit<WebMCPConsumer, 'getNativeTool'>;

/**
 * Options of {@link createRemoteWebMCP}.
 *
 * @example
 * ```ts
 * const remote = createRemoteWebMCP(channel, { channelTimeoutMs: 2_000 });
 * ```
 */
export type RemoteWebMCPOptions = {
  /**
   * How long to wait for the other side, in milliseconds. Default 5 000. Applies to the first answer
   * (`no-receiver`), to the tool list after that (`channel-timeout`), and to a result after the call's own
   * `timeoutMs` has passed (`channel-timeout`). Capped at 2^31 - 1 ms (about 24.8 days), also for `Infinity`.
   */
  channelTimeoutMs?: number | undefined;
};

/** Fields of every protocol message. */
type Envelope = {
  /** Marks messages of this library, so a channel can carry other traffic too. */
  ns: 'webmcp-consumer';
  /** Protocol version. Different versions on the two sides report `protocol-mismatch`. */
  v: 1;
};

/**
 * One message of the `/rpc` protocol, version 1: a plain JSON object discriminated by `type`.
 * Clients do not need to build or read these; the type documents what crosses the channel.
 *
 * - remote → page: `connect`, `execute` (`timeoutMs: null` = no limit), `cancel`, `disconnect`;
 * - page → remote: `connected`, `ready`, `tools`, `issue`, `activity`, `result`, `result-failed` (the result
 *   could not be sent), `disconnect`, `mismatch`.
 *
 * @example
 * ```ts
 * channel.onMessage((msg) => {
 *   const m = msg as RpcMessage;
 *   if (m.ns === 'webmcp-consumer' && m.type === 'result') console.log(m.callId, m.result.status);
 * });
 * ```
 */
export type RpcMessage = Envelope &
  (
    | { type: 'connect' }
    | {
        type: 'execute';
        callId: number;
        idOrName: string;
        input?: JsonObject | JsonValue[];
        timeoutMs?: number | null;
      }
    | { type: 'cancel'; callId: number }
    | { type: 'disconnect' }
    | { type: 'connected' }
    | { type: 'ready'; support: Support; issues: WebMCPIssue[]; tools: ToolDescriptor[] }
    | { type: 'tools'; event: ToolsChangeEvent; issues: WebMCPIssue[] }
    | { type: 'issue'; issue: WebMCPIssue; support: Support; issues: WebMCPIssue[] }
    | { type: 'activity'; event: ActivityEvent }
    | { type: 'result'; callId: number; result: ToolResult<JsonValue> }
    | { type: 'result-failed'; callId: number; cause: { name: string; message: string } }
    | { type: 'mismatch' }
  );
