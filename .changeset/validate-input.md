---
'webmcp-consumer': minor
---

Add `/validate`: `validateInput(tool, input)` checks input against the tool's `inputSchema` before a call, which the
browser does not do. It returns an `invalid-input` issue whose message lists every problem with its path, ready to send
back to a model, or `null`. It needs the optional peer dependency `@cfworker/json-schema`, which works under the MV3
content security policy.
