/**
 * Public API reports: one `etc/*.api.md` per typed entry of `package.json#exports`, read from the built `dist/`.
 * `--local` updates the reports; without it, a report that differs from the checked-in one fails the run.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Extractor, ExtractorConfig, ExtractorLogLevel } from '@microsoft/api-extractor';

const root = resolve(import.meta.dirname, '..');
const localBuild = process.argv.includes('--local');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

for (const [subpath, target] of Object.entries<string | { types: string }>(pkg.exports)) {
  if (typeof target === 'string') continue;
  const name = subpath === '.' ? 'core' : subpath.slice(2);
  const config = ExtractorConfig.prepare({
    configObject: {
      projectFolder: root,
      mainEntryPointFilePath: resolve(root, target.types),
      newlineKind: 'lf',
      compiler: { tsconfigFilePath: resolve(root, 'tsconfig.json') },
      apiReport: {
        enabled: true,
        // `ConsumerBase` holds most members of `WebMCPConsumer`: keep them in the report.
        includeForgottenExports: name === 'core',
        reportFileName: name,
        reportFolder: resolve(root, 'etc'),
        reportTempFolder: resolve(root, 'node_modules/.cache/api-extractor'),
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      messages: {
        extractorMessageReporting: {
          default: { logLevel: ExtractorLogLevel.Warning },
          // Every export is public; no release tags.
          'ae-missing-release-tag': { logLevel: ExtractorLogLevel.None },
          // The subpaths use and link to core types that only the core entry exports (`core.api.md` covers them).
          'ae-forgotten-export': { logLevel: ExtractorLogLevel.None },
          'ae-unresolved-link': { logLevel: ExtractorLogLevel.None },
        },
      },
    },
    configObjectFullPath: undefined,
    packageJsonFullPath: resolve(root, 'package.json'),
  });
  const { succeeded } = Extractor.invoke(config, { localBuild, printApiReportDiff: true });
  if (!succeeded) process.exitCode = 1;
}
