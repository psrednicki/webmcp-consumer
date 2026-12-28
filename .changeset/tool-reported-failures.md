---
"webmcp-consumer": patch
---

Document that `success` means the call completed, and that a tool can still report its own failure in `data`, e.g. with
`isError: true`. The model loop in the README now passes failures on as `is_error`.
