import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      'rpc/index': 'src/rpc/index.ts',
      'utils/index': 'src/utils/index.ts',
      'extension/index': 'src/extension/index.ts',
      'tabs/index': 'src/tabs/index.ts',
      'tabs/one-shot': 'src/tabs/entries/one-shot.ts',
      'tabs/connect': 'src/tabs/entries/connect.ts',
      'tabs/watch': 'src/tabs/entries/watch.ts',
      'tabs/sites': 'src/tabs/entries/sites.ts',
      'tabs/background': 'src/tabs/entries/background.ts',
      'tabs/debug': 'src/tabs/entries/debug.ts',
    },
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    dts: true,
  },
  {
    entry: { 'webmcp-consumer': 'src/iife.ts' },
    format: 'iife',
    globalName: 'WebMCPConsumer',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
  },
  {
    // The ready-made content script of `/tabs`.
    entry: { 'webmcp-consumer.content': 'src/tabs/content.ts' },
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    outputOptions: { entryFileNames: '[name].js' },
  },
]);
