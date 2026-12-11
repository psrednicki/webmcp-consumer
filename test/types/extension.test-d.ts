import { describe, expectTypeOf, test } from 'vitest';
import type { DiagnoseReport } from '../../src/extension/index';
import * as extension from '../../src/extension/index';
import type { JsonValue, WebMCPIssue } from '../../src/index';

type IsSerializable<T> = [T] extends [JsonValue] ? true : false;

describe('extension entry', () => {
  test('exports diagnoseTab and explainChromeError at runtime', () => {
    expectTypeOf<keyof typeof extension>().toEqualTypeOf<'diagnoseTab' | 'explainChromeError'>();
  });

  test('diagnoseTab takes a tab id and resolves to a DiagnoseReport', () => {
    expectTypeOf(extension.diagnoseTab).parameters.toEqualTypeOf<[tabId: number]>();
    expectTypeOf(extension.diagnoseTab).returns.toEqualTypeOf<Promise<DiagnoseReport>>();
    // @ts-expect-error a tab object is not a tab id
    extension.diagnoseTab({ id: 1 });
  });

  test('explainChromeError takes anything and returns a WebMCPIssue', () => {
    expectTypeOf(extension.explainChromeError).parameters.toEqualTypeOf<[err: unknown]>();
    expectTypeOf(extension.explainChromeError).returns.toEqualTypeOf<WebMCPIssue>();
  });
});

describe('DiagnoseReport', () => {
  test('has ok, issues, an optional url and chromeVersion', () => {
    expectTypeOf<DiagnoseReport>().toEqualTypeOf<{
      ok: boolean;
      issues: WebMCPIssue[];
      url?: string;
      chromeVersion: number;
    }>();
  });

  test('is serializable', () => {
    expectTypeOf<IsSerializable<DiagnoseReport>>().toEqualTypeOf<true>();
  });
});
