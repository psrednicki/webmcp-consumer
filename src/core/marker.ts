/**
 * The global marker of the shared consumer instance in a frame. Kept in its own module so `/extension` can read the
 * key and version without pulling in the core.
 */

/** Description of the `Symbol.for()` key under which a frame's shared instance lives. */
export const INSTANCE_KEY_NAME = 'webmcp-consumer.instance';

/**
 * Version of the marker's shape (`{ v, instance, ... }`). The `/extension` probe reports `protocol-mismatch` when the
 * library in the tab carries another one. Bump it only when the marker or the `/rpc` protocol changes incompatibly.
 */
export const MARKER_VERSION = 1;
