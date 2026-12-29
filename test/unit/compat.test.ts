import { afterEach, describe, expect, it, vi } from 'vitest';
import { getModelContext, parseResult, readTool, toolFrame } from '../../src/core/compat';
import { FakeModelContext, type Shape, uninstallFake } from './fake';

const shapes: Shape[] = [157, 159, 160];

async function nativeTools(shape: Shape) {
  const fake = new FakeModelContext(shape);
  fake.register({
    name: 'full',
    title: 'Full',
    description: 'Everything.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    outputSchema: { type: 'object' },
    annotations: { readOnlyHint: true },
  });
  fake.register({ name: 'bare', description: 'Nothing optional.' });
  return fake.getTools();
}

afterEach(uninstallFake);

describe.each(shapes)('readTool on Chrome %i shapes', (shape) => {
  it('reads every field explicitly and fills defaults', async () => {
    const [bare, full] = await nativeTools(shape);
    expect(readTool(full!)).toEqual({
      name: 'full',
      title: 'Full',
      description: 'Everything.',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      outputSchema: { type: 'object' },
      annotations: { readOnlyHint: true, untrustedContentHint: false, consequentialHint: false, debugging: false },
      origin: location.origin,
    });
    // '' title, null (159+) or missing (157) schemas and annotations are omitted or defaulted.
    expect(readTool(bare!)).toEqual({
      name: 'bare',
      description: 'Nothing optional.',
      annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false, debugging: false },
      origin: location.origin,
    });
  });

  it('never leaks the frame window and stays JSON-serializable', async () => {
    const [bare, full] = await nativeTools(shape);
    for (const tool of [bare!, full!]) {
      const definition = readTool(tool);
      expect(Object.keys(definition)).not.toContain('window');
      expect(Object.keys(definition)).not.toContain('source');
      expect(JSON.parse(JSON.stringify(definition))).toEqual(definition);
    }
  });

  it('finds the frame in source (160) or window (157, 159)', async () => {
    const [bare] = await nativeTools(shape);
    expect(toolFrame(bare!)).toBe(window);
  });
});

describe('annotations on Chrome 162', () => {
  const NONE = { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false, debugging: false };
  const read = (annotations: object | null) =>
    readTool({ name: 't', description: 'd', title: '', origin: 'https://a.example', annotations } as never);
  const onChrome = (brand: string, version: string) =>
    vi.stubGlobal('navigator', { userAgentData: { brands: [{ brand, version }] } });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [{ effectHint: 'none' }, { readOnlyHint: true }],
    [{ effectHint: 'modifies' }, {}],
    [{ effectHint: 'consequential' }, { consequentialHint: true }],
    [{ outputTrustHint: 'untrusted' }, { untrustedContentHint: true }],
    [{ outputTrustHint: 'trusted' }, {}],
    [{ audienceHint: 'developer' }, { debugging: true }],
    [{ audienceHint: 'user' }, {}],
    [{ effectHint: 'unknown', outputTrustHint: 'unknown', audienceHint: 'unknown' }, {}],
  ])('maps %j to %j', (native, hints) => {
    onChrome('Chromium', '162');
    const tool = read(native);
    expect(tool.annotations).toEqual({ ...NONE, ...hints });
    expect(tool).not.toHaveProperty('annotationsUnknown');
  });

  it.each([
    ['Google Chrome', '162'],
    ['Chromium', '163'],
  ])('are unknown when %s %s gives none', (brand, version) => {
    onChrome(brand, version);
    expect(read(null)).toMatchObject({ annotations: NONE, annotationsUnknown: true });
  });

  it('are known to be absent before 162, and when the version is not known', () => {
    onChrome('Google Chrome', '161');
    expect(read(null)).not.toHaveProperty('annotationsUnknown');
    vi.stubGlobal('navigator', {});
    expect(read(null)).not.toHaveProperty('annotationsUnknown');
  });
});

describe('parseResult', () => {
  it.each([
    ['{"a":1}', { a: 1 }],
    ['[1,2]', [1, 2]],
    ['42', 42],
    ['"quoted"', 'quoted'],
    ['null', null],
    ['plain string', 'plain string'],
    ['undefined', 'undefined'],
    ['NaN', 'NaN'],
    ['', ''],
  ])('%j → %j', (raw, data) => {
    expect(parseResult(raw)).toEqual({ data, raw });
  });
});

describe('getModelContext', () => {
  it('is undefined without the API', () => {
    expect(getModelContext()).toBeUndefined();
  });
});
