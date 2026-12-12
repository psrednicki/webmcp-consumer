---
'webmcp-consumer': minor
---

Add `/tabs` for Chrome extensions: list and run the tools of any tab by its id, also an inactive one. `listTabTools()` and
`executeTabTool()` inject the library on demand; `connectTab()` keeps a session that follows the tab through reloads;
`watchTab()` and `keepWatching()` inject a listener into single tabs that keeps a service worker up to date;
`enableSite()`, `syncSites()` and `onTabTools()` run a ready-made content script on the sites the user allowed;
`withBackgroundTab()` uses a page that is not open; `debugTab()` goes through `chrome.debugger` for tools that need a
visible page and for frozen tabs. Each approach also has its own entry, e.g. `webmcp-consumer/tabs/one-shot` (4 kB). New file `webmcp-consumer.content.js`, and new issue codes `library-file-missing` and
`debugger-busy`.
