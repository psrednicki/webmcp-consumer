/** Protocol constants and guards shared by both ends of `/rpc`. */
import type { RpcMessage } from './types';

/** Marker of this library's messages. */
export const NS = 'webmcp-consumer';

/** Current protocol version. */
export const VERSION = 1;

type WithoutEnvelope<M> = M extends unknown ? Omit<M, 'ns' | 'v'> : never;

/** A message without its envelope. */
export type RpcBody = WithoutEnvelope<RpcMessage>;

/** Builds a message with the envelope. */
export function message(body: RpcBody): RpcMessage {
  return { ns: NS, v: VERSION, ...body } as RpcMessage;
}

/** What an incoming value is: a message of ours, one of another protocol version, or foreign traffic. */
export function classify(
  msg: unknown,
): { kind: 'message'; msg: RpcMessage } | { kind: 'mismatch' } | { kind: 'foreign' } {
  if (typeof msg !== 'object' || msg === null) return { kind: 'foreign' };
  const { ns, v, type } = msg as { ns?: unknown; v?: unknown; type?: unknown };
  if (ns !== NS) return { kind: 'foreign' };
  if (v !== VERSION) return { kind: 'mismatch' };
  if (typeof type !== 'string') return { kind: 'foreign' };
  return { kind: 'message', msg: msg as RpcMessage };
}
