import { describe, expect, it } from 'vitest';
import { ToolRegistry } from '../../src/core/tools';
import { FakeModelContext } from './fake';

const otherFrame = {};
const thirdFrame = {};

function setup(scope: 'all' | 'local' = 'all') {
  const fake = new FakeModelContext(160);
  const registry = new ToolRegistry(window, scope);
  const read = async () => registry.update(await fake.getTools());
  return { fake, registry, read };
}

describe('ToolRegistry', () => {
  it('builds ids from frame, name and version, local frame first', async () => {
    const { fake, read } = setup();
    fake.register({ name: 'b', description: 'other' }, { frame: otherFrame });
    fake.register({ name: 'a', description: 'local' });
    fake.register({ name: 'c', description: 'third' }, { frame: thirdFrame });
    const change = await read();
    expect(change.tools.map((t) => [t.id, t.local])).toEqual([
      [expect.stringMatching(/:0:a:1$/), true],
      [expect.stringMatching(/:1:b:1$/), false],
      [expect.stringMatching(/:2:c:1$/), false],
    ]);
    expect(change.added).toHaveLength(3);
  });

  it('keeps the frame number stable across reads', async () => {
    const { fake, read } = setup();
    fake.register({ name: 'x', description: 'x' }, { frame: otherFrame });
    await read();
    fake.register({ name: 'y', description: 'y' }, { frame: thirdFrame });
    fake.register({ name: 'z', description: 'z' }, { frame: otherFrame });
    const change = await read();
    expect(change.tools.map((t) => t.id)).toEqual([
      expect.stringMatching(/:1:x:1$/),
      expect.stringMatching(/:2:y:1$/),
      expect.stringMatching(/:1:z:1$/),
    ]);
  });

  it('reports added, removed and changed slots', async () => {
    const { fake, read } = setup();
    fake.register({ name: 'keep', description: 'same' });
    fake.register({ name: 'edit', description: 'v1' });
    fake.register({ name: 'drop', description: 'gone soon' });
    await read();
    fake.register({ name: 'edit', description: 'v2' });
    fake.unregister('drop');
    fake.register({ name: 'new', description: 'fresh' });
    const change = await read();
    expect(change.added.map((t) => t.id)).toEqual([expect.stringMatching(/:0:new:1$/)]);
    expect(change.removed.map((t) => t.id)).toEqual([expect.stringMatching(/:0:drop:1$/)]);
    expect(change.changed.map(({ before, after }) => [before.id, after.id])).toEqual([
      [expect.stringMatching(/:0:edit:1$/), expect.stringMatching(/:0:edit:2$/)],
    ]);
  });

  it('keeps the version for an identical re-registration', async () => {
    const { fake, read } = setup();
    fake.register({ name: 't', description: 'same', annotations: { readOnlyHint: true } });
    await read();
    fake.register({ name: 't', description: 'same', annotations: { readOnlyHint: true } });
    const change = await read();
    expect(change.changed).toEqual([]);
    expect(change.tools[0]?.id).toMatch(/:0:t:1$/);
  });

  it.each([
    ['title', { title: 'New' }],
    ['description', { description: 'other' }],
    ['inputSchema', { inputSchema: { type: 'object' } }],
    ['outputSchema', { outputSchema: { type: 'object' } }],
    ['annotations', { annotations: { debugging: true } }],
  ])('bumps the version when %s changes', async (_field, patch) => {
    const { fake, read } = setup();
    fake.register({ name: 't', description: 'same' });
    await read();
    fake.register({ name: 't', description: 'same', ...patch });
    expect((await read()).tools[0]?.id).toMatch(/:0:t:2$/);
  });

  it('never reuses a version after removal', async () => {
    const { fake, read } = setup();
    fake.register({ name: 't', description: 'v1' });
    await read();
    fake.unregister('t');
    await read();
    fake.register({ name: 't', description: 'v2' });
    const change = await read();
    expect(change.added.map((t) => t.id)).toEqual([expect.stringMatching(/:0:t:2$/)]);
  });

  it('byId returns only the current version', async () => {
    const { fake, registry, read } = setup();
    fake.register({ name: 't', description: 'v1' });
    const before = await read();
    fake.register({ name: 't', description: 'v2' });
    const after = await read();
    expect(registry.byId(before.tools[0]?.id ?? '')).toBeUndefined();
    expect(registry.byId(after.tools[0]?.id ?? '')?.descriptor.description).toBe('v2');
    expect(registry.byId('stale:2')).toBeUndefined();
  });

  it('byName prefers the local tool, else the only match, else lists candidates', async () => {
    const { fake, registry, read } = setup();
    fake.register({ name: 'shared', description: 'top' });
    fake.register({ name: 'shared', description: 'frame' }, { frame: otherFrame });
    fake.register({ name: 'twin', description: 'frame 1' }, { frame: otherFrame });
    fake.register({ name: 'twin', description: 'frame 2' }, { frame: thirdFrame });
    fake.register({ name: 'solo', description: 'frame' }, { frame: otherFrame });
    await read();
    expect(registry.byName('shared')).toMatchObject({ descriptor: { id: expect.stringMatching(/:0:shared:1$/) } });
    expect(registry.byName('solo')).toMatchObject({ descriptor: { id: expect.stringMatching(/:1:solo:1$/) } });
    expect(registry.byName('twin')).toEqual({
      ambiguous: [expect.stringMatching(/:1:twin:1$/), expect.stringMatching(/:2:twin:1$/)],
    });
    expect(registry.byName('missing')).toBeUndefined();
  });

  it("scope 'local' lists only this frame's tools", async () => {
    const { fake, read } = setup('local');
    fake.register({ name: 'mine', description: 'local' });
    fake.register({ name: 'theirs', description: 'frame' }, { frame: otherFrame });
    expect((await read()).tools.map((t) => t.id)).toEqual([expect.stringMatching(/:0:mine:1$/)]);
  });

  it('skips tools whose document is gone (source null)', async () => {
    const { registry } = setup();
    const gone = {
      name: 'gone',
      title: '',
      description: '',
      origin: '',
      inputSchema: null,
      outputSchema: null,
      annotations: null,
      source: null,
    };
    expect(registry.update([gone]).tools).toEqual([]);
  });
});
