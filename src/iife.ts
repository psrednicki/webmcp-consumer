// IIFE build: sets `globalThis.WebMCPConsumer` to the core plus `exposeWebMCP` (the page side of `/rpc`).
export * from './index';
export { exposeWebMCP } from './rpc/expose';
