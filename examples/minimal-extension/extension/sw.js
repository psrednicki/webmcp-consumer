// Service worker: only opens the side panel when the toolbar icon is clicked.
// The panel talks to the tab itself; nothing WebMCP-related runs here.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
