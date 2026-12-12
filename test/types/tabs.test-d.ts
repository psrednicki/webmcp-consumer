import { describe, expectTypeOf, test } from 'vitest';
import type { JsonValue, ToolCall, WebMCPIssue } from '../../src/index';
import type { RemoteWebMCPConsumer } from '../../src/rpc/index';
import type { TabSession, TabTarget, TabTools, TabToolsEvent } from '../../src/tabs/index';
import * as tabs from '../../src/tabs/index';

type IsSerializable<T> = [T] extends [JsonValue] ? true : false;

declare const target: TabTarget;

describe('tabs entry', () => {
  test('exports every approach at runtime', () => {
    expectTypeOf<keyof typeof tabs>().toEqualTypeOf<
      | 'connectTab'
      | 'debugTab'
      | 'disableSite'
      | 'enableSite'
      | 'enabledSites'
      | 'executeTabTool'
      | 'keepWatching'
      | 'listTabTools'
      | 'onTabTools'
      | 'sitePattern'
      | 'syncSites'
      | 'unwatchTab'
      | 'watchTab'
      | 'watchedTabs'
      | 'withBackgroundTab'
    >();
  });
});

describe('one-shot', () => {
  test('listTabTools takes a tab id and its options', () => {
    expectTypeOf(tabs.listTabTools(1)).toEqualTypeOf<Promise<TabTools>>();
    tabs.listTabTools(1, { waitForTool: undefined, world: 'MAIN', load: false, scope: 'local', libraryFile: 'a.js' });
    // @ts-expect-error unknown world
    tabs.listTabTools(1, { world: 'USER_SCRIPT' });
  });

  test('executeTabTool takes a target or a tab id, and the result type of the tool', () => {
    expectTypeOf(tabs.executeTabTool<{ sum: number }>(target, 'add', { a: 1 })).toEqualTypeOf<
      ToolCall<{ sum: number }>
    >();
    tabs.executeTabTool(1, 'add', undefined, { timeoutMs: 1, signal: undefined, wake: true });
    // @ts-expect-error primitives are not tool input
    tabs.executeTabTool(1, 'add', 'text');
  });

  test('a target can be stored', () => {
    expectTypeOf<IsSerializable<{ [K in keyof TabTarget]-?: NonNullable<TabTarget[K]> }>>().toEqualTypeOf<true>();
  });
});

describe('sessions', () => {
  test('both are the same kind, and fit where a remote consumer does', () => {
    expectTypeOf(tabs.connectTab(1)).toEqualTypeOf<TabSession>();
    expectTypeOf(tabs.debugTab(1)).toEqualTypeOf<TabSession>();
    expectTypeOf<TabSession>().toExtend<RemoteWebMCPConsumer>();
    // @ts-expect-error native tools never leave the page
    tabs.connectTab(1).getNativeTool;
  });

  test('each takes only its own options', () => {
    tabs.connectTab(1, { inject: false, wake: undefined });
    tabs.debugTab(1, { keepAwake: false });
    // @ts-expect-error `keepAwake` wakes a frozen tab without activating it
    tabs.debugTab(1, { wake: true });
    // @ts-expect-error only for the debugger
    tabs.connectTab(1, { keepAwake: true });
  });
});

describe('watched tabs', () => {
  test('watchTab returns the problem, and takes the options of a one-shot and of a site', () => {
    expectTypeOf(tabs.watchTab(1)).toEqualTypeOf<Promise<WebMCPIssue | undefined>>();
    tabs.watchTab(1, { contentFile: 'a.js', wake: true, load: undefined });
    // @ts-expect-error the content script is another file than the library
    tabs.watchTab(1, { libraryFile: 'a.js' });
    expectTypeOf(tabs.watchedTabs()).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(tabs.keepWatching()).toEqualTypeOf<() => void>();
  });
});

describe('sites and background tabs', () => {
  test('sites return the problem, if there is one', () => {
    expectTypeOf(tabs.enableSite('https://a.example/*')).toEqualTypeOf<Promise<WebMCPIssue | undefined>>();
    expectTypeOf(tabs.syncSites({ contentFile: undefined })).toEqualTypeOf<Promise<WebMCPIssue | undefined>>();
    tabs.onTabTools((event) => expectTypeOf(event).toEqualTypeOf<TabToolsEvent>());
  });

  test('withBackgroundTab resolves with what the work returns', () => {
    expectTypeOf(tabs.withBackgroundTab('https://a.example/', async (id) => id)).toEqualTypeOf<Promise<number>>();
  });
});
