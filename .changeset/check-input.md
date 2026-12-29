---
"webmcp-consumer": minor
---

Add `checkInput()` to `/validate`. Unlike `validateInput()`, it tells input that matches from input that could not be
checked, because the tool has no `inputSchema` or the page's schema is broken. `validateInput()` is unchanged.
