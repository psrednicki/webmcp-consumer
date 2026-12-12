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
 * Each approach also has an entry of its own with the same functions, e.g. `webmcp-consumer/tabs/one-shot`. With a bundler
 * it makes no difference; without one, only the code of that approach is loaded.
 *
 * Not sure? Start with {@link listTabTools} and `activeTab`. Trade-offs: `docs/09-injection-approaches.md`.
 *
 * @packageDocumentation
 */

export * from './entries/background';
export * from './entries/connect';
export * from './entries/debug';
export * from './entries/one-shot';
export * from './entries/sites';
export * from './entries/watch';
