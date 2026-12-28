---
"webmcp-consumer": minor
---

Importing the library no longer changes the global type of `document.modelContext`. `getNativeTool()` returns the new
type `NativeTool`, which is interchangeable with `WebMCP.Tool`, and `webmcp-types` is no longer a dependency. If your
code relied on the global type, install `webmcp-types` and add it to `types` in your `tsconfig.json`. The subpaths now
also compile without the DOM types, e.g. in a service worker.
