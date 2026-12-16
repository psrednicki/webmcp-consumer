---
"webmcp-consumer": minor
---

Scope opaque tool IDs to each page-side consumer. Refresh saved IDs, upgrade both RPC peers and reload existing
pages. Reconnecting to the same consumer preserves IDs.

Observe readiness, late recovery and shutdown with `onStateChange()`. Closed remotes clear their tool lists.
Execution errors now include `execution` (`not-started` or `unknown`). Result timeouts after dispatch no longer
suggest retry. Update typed mocks to include the new method and error field.

Report hidden tab URLs as `tab-url-unavailable` and clarify navigation, validation limits and retry guidance.
