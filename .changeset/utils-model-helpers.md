---
'webmcp-consumer': minor
---

Add `/utils`, pure helpers for a model loop. `toToolDefinitions(tools, format)` turns the tool list into definitions
for `'anthropic'`, `'openai'` (Responses API), `'mcp'` or neutral `'json-schema'`, with allowed and unique names, and
returns `idByName` to run a call by tool id. `needsConfirmation(tool, policy?)` says when to ask the user,
`truncate(result, maxChars)` gives the result as text of a limited length, and `spotlight(result, { mode })` marks it
as untrusted data.
