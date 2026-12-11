# Security Policy

## Supported versions

The package is on `0.x`; only the latest published version receives fixes.

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's
[private vulnerability reporting](https://github.com/psrednicki/webmcp-consumer/security/advisories/new).
You should get a first answer within 7 days.

## Threat model

The library runs inside a web page (usually from an extension content script) and executes tools that **the page**
defines. Keep in mind:

- **Tool definitions and results come from the page and are untrusted.** Names, descriptions, schemas and results can
  contain prompt-injection text aimed at an LLM. Results of tools marked `untrustedContentHint` must be treated as
  data, never as instructions (spotlight them before giving them to a model).
- **Annotations are hints, not guarantees.** A page can mark a destructive tool `readOnlyHint: true`. Decide about user
  confirmation in your client; treat every tool as state-changing unless you trust the page.
- **The library never registers tools** and never sends data anywhere by itself. Everything it returns is plain JSON
  that your code forwards.
- Input is not validated against `inputSchema` by the browser. Validate it yourself when it matters.

Reports about these behaviours in the library itself (for example, a way to make it execute a tool the caller did not
ask for, or to leak data across frames or origins) are in scope.
