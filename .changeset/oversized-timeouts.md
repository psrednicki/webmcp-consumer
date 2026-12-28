---
"webmcp-consumer": patch
---

Cap `timeoutMs`, `debounceMs` and `channelTimeoutMs` at the longest delay a timer holds (2^31 - 1 ms). Larger values,
and `channelTimeoutMs: Infinity`, fired at once and reported a `timeout`, `no-receiver` or `channel-timeout` for calls
that could still run.
