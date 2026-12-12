import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      'rpc/index': 'src/rpc/index.ts',
      'utils/index': 'src/utils/index.ts',
      'validate/index': 'src/validate/index.ts',
      'extension/index': 'src/extension/index.ts',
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
]);
