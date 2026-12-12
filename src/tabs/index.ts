/**
 * Optional `/tabs` entry, for Chrome extensions: ways to reach WebMCP in a tab, active or not, by its id. Pick one by
 * what you need; they can be combined. All of them run in your service worker, side panel or popup.
 *
 * | You need | Use |
 * |---|---|
 * | the list or one call now; an agent loop in a service worker; many tabs | {@link listTabTools}, {@link executeTabTool} |
 * | a list that updates by itself, a session that follows the tab | {@link connectTab} |
 * | a list that stays current in a service worker, for single tabs | {@link watchTab}, {@link keepWatching}, {@link onTabTools} |
 * | to know about tools without any click | {@link enableSite}, {@link onTabTools} |
 * | a page that is not open | {@link withBackgroundTab} |
 * | tools that run only in a visible page, or a frozen tab | {@link debugTab} |
 *
 * Not sure? Start with {@link listTabTools} and `activeTab`. Trade-offs: `docs/09-injection-approaches.md`.
 *
 * @packageDocumentation
 */
export { withBackgroundTab } from './background-tab';
export { debugTab } from './debugger';
export { executeTabTool, listTabTools } from './one-shot';
export { onTabTools } from './report';
export { connectTab } from './session';
export { disableSite, enabledSites, enableSite, sitePattern, syncSites } from './sites';
export type {
  ConnectTabOptions,
  DebugTabOptions,
  ExecuteTabToolOptions,
  InjectOptions,
  ListTabToolsOptions,
  PrepareTabOptions,
  SiteOptions,
  TabSession,
  TabTarget,
  TabTools,
  TabToolsEvent,
  WatchTabOptions,
} from './types';
export { keepWatching, unwatchTab, watchedTabs, watchTab } from './watch';
