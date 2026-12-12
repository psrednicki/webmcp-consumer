// A fake, read-only `chrome.*` for the `/extension` unit tests. Error messages are the ones spike S8 recorded.

import { type Mock, vi } from 'vitest';
import { matchesPattern } from '../../src/extension/match';

export type FakeManifest = {
  permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: { matches?: string[]; exclude_matches?: string[] }[];
  minimum_chrome_version?: string;
};

export type FakeChromeOptions = {
  /** The tab `tabs.get` returns, or an error it rejects with. */
  tab?: { url?: string; pendingUrl?: string; discarded?: boolean; frozen?: boolean } | Error;
  manifest?: FakeManifest;
  fileAccess?: boolean;
  /** Origins `permissions.contains` reports as granted. */
  granted?: string[];
  /** The value the probe returns in the tab, or an error `executeScript` rejects with. */
  probe?: unknown;
  /** What the MAIN-world probe returns (does the page have WebMCP), or an error it rejects with. Default `false`. */
  page?: boolean | Error;
  /** `false` removes `chrome.scripting` (no `scripting` permission). */
  scripting?: boolean;
};

/** A healthy manifest: scripting, host permission and content script for localhost, Chrome 157+. */
export const HEALTHY_MANIFEST: FakeManifest = {
  permissions: ['scripting', 'tabs'],
  host_permissions: ['http://localhost/*'],
  content_scripts: [{ matches: ['http://localhost/*'] }],
  minimum_chrome_version: '157',
};

/** The marker a loaded library exposes to the probe. */
const LOADED = { loaded: true, v: 1, support: { supported: true } };

type Injection = { target: unknown; world?: string; func: (...args: unknown[]) => unknown; args?: unknown[] };

/** The spies of the fake. */
export type FakeChrome = {
  tabs: { get: Mock<(tabId: number) => Promise<object>> };
  runtime: { getManifest: Mock<() => FakeManifest> };
  extension: { isAllowedFileSchemeAccess: Mock<() => Promise<boolean>> };
  permissions: { contains: Mock<(query: { origins?: string[] }) => Promise<boolean>> };
  scripting:
    | { executeScript: Mock<(injection: Injection) => Promise<{ frameId: number; result: unknown }[]>> }
    | undefined;
};

/** Installs `globalThis.chrome` with spies; returns them. */
export function installFakeChrome(options: FakeChromeOptions = {}): FakeChrome {
  const tab = options.tab ?? { url: 'http://localhost:4317/page.html' };
  const granted = options.granted ?? ['http://localhost/*'];
  const fake: FakeChrome = {
    tabs: {
      get: vi.fn(async (tabId: number) => {
        if (tab instanceof Error) throw tab;
        return { id: tabId, ...tab };
      }),
    },
    runtime: { getManifest: vi.fn(() => options.manifest ?? HEALTHY_MANIFEST) },
    extension: { isAllowedFileSchemeAccess: vi.fn(async () => options.fileAccess ?? false) },
    permissions: {
      contains: vi.fn(async ({ origins = [] }: { origins?: string[] }) =>
        // A queried pattern is contained when a granted pattern matches it (any port = port 0 never matches a port).
        origins.every((origin) => {
          const sample = new URL(origin.replace('/*', '/'));
          if (/^[a-z]+:\/\/[^/:]+\/\*$/.test(origin) && sample.protocol !== 'file:') sample.port = '1';
          return granted.some((pattern) => pattern === origin || matchesPattern(pattern, sample));
        }),
      ),
    },
    scripting:
      options.scripting === false
        ? undefined
        : {
            executeScript: vi.fn(async (injection: Injection) => {
              if (injection.world === 'MAIN') {
                if (options.page instanceof Error) throw options.page;
                return [{ frameId: 0, documentId: 'doc', result: options.page ?? false }];
              }
              if (options.probe instanceof Error) throw options.probe;
              return [{ frameId: 0, documentId: 'doc', result: 'probe' in options ? options.probe : LOADED }];
            }),
          },
  };
  vi.stubGlobal('chrome', fake);
  return fake;
}
