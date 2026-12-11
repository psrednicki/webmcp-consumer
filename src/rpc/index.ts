/**
 * Optional `/rpc` entry: `exposeWebMCP()` on the page side and `createRemoteWebMCP()` on the other side of a
 * client-supplied channel (e.g. a `chrome.runtime.Port`). No `chrome.*` inside.
 *
 * @packageDocumentation
 */
export { exposeWebMCP } from './expose';
export { createRemoteWebMCP } from './remote';
export type { Channel, RemoteWebMCPConsumer, RemoteWebMCPOptions, RpcMessage } from './types';
