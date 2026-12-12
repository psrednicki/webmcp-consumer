/** `webmcp-consumer/tabs/watch`: single tabs that keep a service worker up to date. Part of `/tabs`, which has every approach. */
export { onTabTools } from '../report';
export type { PrepareTabOptions, SiteOptions, TabTarget, TabToolsEvent, WatchTabOptions } from '../types';
export { keepWatching, unwatchTab, watchedTabs, watchTab } from '../watch';
