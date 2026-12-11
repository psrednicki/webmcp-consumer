---
'webmcp-consumer': minor
---

Add `/extension`: `diagnoseTab(tabId)` checks, read-only, why the library may not work in a tab (tab URL,
restricted pages, `file://` access, manifest, granted host permissions, and a probe for the library and its
`support`) and returns a plain `DiagnoseReport`. `explainChromeError(err)` turns `chrome.*` errors such as
"Receiving end does not exist" or "Extension context invalidated" into issues with hints. New issue codes:
`missing-host-permission`, `restricted-url`, `file-access-disabled`, `missing-permission`,
`content-script-not-matching`, `min-chrome-version`, `host-permission-not-granted`, `library-not-loaded`,
`extension-reloaded` and `tab-closed`.
