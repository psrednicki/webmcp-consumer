---
'webmcp-consumer': minor
---

Add `/rpc`: `exposeWebMCP(webmcp, channel)` serves the consumer over any client-supplied channel (e.g. a
`chrome.runtime.Port`), and `createRemoteWebMCP(channel)` gives the same API on the other side, without
`getNativeTool`. Versioned plain-JSON protocol, with the issues `no-receiver`, `channel-timeout`, `channel-closed`
and `protocol-mismatch`. The IIFE build now also exposes `exposeWebMCP`.
