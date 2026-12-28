/**
 * Compiles the sample clients in `test/compat` against the built `dist/` with every supported TypeScript version.
 */
import { exec } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(exec);
const cwd = resolve(import.meta.dirname, '..');
const versions = ['5.0.4', '6.0.3', '7.0.2'];
const projects = ['tsconfig.json', 'tsconfig.own-types.json', 'tsconfig.worker.json'];

await Promise.all(
  versions.map(async (version) => {
    // One project at a time per version, so that `pnpm dlx` downloads each compiler once.
    for (const project of projects) {
      try {
        await run(`pnpm --package=typescript@${version} dlx tsc -p test/compat/${project}`, { cwd });
        console.log(`✓ TypeScript ${version}, ${project}`);
      } catch (error) {
        const { stdout, stderr } = error as { stdout: string; stderr: string };
        console.error(`✗ TypeScript ${version}, ${project}\n${stdout}${stderr}`);
        process.exitCode = 1;
      }
    }
  }),
);
