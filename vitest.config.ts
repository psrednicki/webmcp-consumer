import { defineConfig } from 'vitest/config';

// Two projects only so the type tests of `/extension` run against tsconfig.extension.json (`types: ["chrome"]`),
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
          exclude: ['test/unit/**/extension*'],
          typecheck: {
            enabled: typesOnly,
            only: typesOnly,
            include: ['test/types/**/*.test-d.ts'],
            exclude: ['test/types/**/extension*'],
            tsconfig: './tsconfig.json',
          },
        },
      },
      {
        test: {
          name: 'extension',
          environment: 'happy-dom',
          include: ['test/unit/**/extension*.test.ts'],
          typecheck: {
            enabled: typesOnly,
            only: typesOnly,
            include: ['test/types/**/extension*.test-d.ts'],
            tsconfig: './tsconfig.extension.json',
          },
        },
      },
    ],
  },
});
