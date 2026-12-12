import { defineConfig } from 'vitest/config';

// Two projects only so the type tests of `/extension` and `/tabs` run against tsconfig.extension.json (`types: ["chrome"]`),
// while every other test keeps the core tsconfig, which never sees chrome types. Projects do not inherit the
// `--typecheck.only` CLI flag of `pnpm test:types`, so it is read here.
const typesOnly = process.argv.includes('--typecheck.only');

export default defineConfig({
  test: {
    coverage: {
      include: ['src/**'],
      reporter: ['text'],
      thresholds: { 'src/core/**': { statements: 90, branches: 90, functions: 90, lines: 90 } },
    },
    projects: [
      {
        test: {
          name: 'core',
          environment: 'happy-dom',
          include: ['test/unit/**/*.test.ts'],
          exclude: ['test/unit/**/extension*', 'test/unit/**/tabs*'],
          typecheck: {
            enabled: typesOnly,
            only: typesOnly,
            include: ['test/types/**/*.test-d.ts'],
            exclude: ['test/types/**/extension*', 'test/types/**/tabs*'],
            tsconfig: './tsconfig.json',
          },
        },
      },
      {
        test: {
          name: 'extension',
          environment: 'happy-dom',
          include: ['test/unit/**/{extension,tabs}*.test.ts'],
          typecheck: {
            enabled: typesOnly,
            only: typesOnly,
            include: ['test/types/**/{extension,tabs}*.test-d.ts'],
            tsconfig: './tsconfig.extension.json',
          },
        },
      },
    ],
  },
});
