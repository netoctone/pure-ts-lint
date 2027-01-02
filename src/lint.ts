#!/usr/bin/env node
import { existsSync, globSync, readFileSync } from 'node:fs';

import { arrayMutators, parseAndLint } from './parser.ts';
import { suppress } from './suppress.ts';
import type { FileAndErrs } from './types.ts';

const startAt = new Date().getTime();

// ptsl-disable-next-line typecast
const [versionMajor, versionMinor] = process.versions.node
  .split('.')
  .map((v) => parseInt(v, 10)) as [number, number, number];
if (
  versionMajor < 22 ||
  (versionMajor === 22 && versionMinor < 14) ||
  (versionMajor === 23 && versionMinor < 7)
) {
  console.log('minimum supported node version is 22.14.0 or 23.7.0');
  process.exit(1);
}

if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log(`Bulk suppressions:
  --suppress-init   Generate/overwrite ptsl-suppressions.json files
                    (one in each folder that has package.json and one in root folder),
                    containing numbers of linter errors per source code file.
  --suppress        Fails if errors numbers exceed the max values in ptsl-suppressions.json
  --suppress-prune  Fails if errors numbers exceed the max values in ptsl-suppressions.json,
                    otherwise reduces max values in ptsl-suppressions.json to actual errors numbers.

Available options:
  -h, --help        Display help information
  -v, --version     Display version
  --js              Process js files (*.js, *.mjs, *.jsx)`);
  process.exit(0);
}
if (process.argv.includes('-v') || process.argv.includes('--version')) {
  const pkg = JSON.parse(readFileSync(`${import.meta.dirname}/../package.json`).toString());
  console.log(pkg.version);
  process.exit(0);
}

const debug = process.argv.includes('--debug');
const lintJS = process.argv.includes('--js');

const configFile = `${process.cwd()}/purelint.config.json`;
const defaultConfig = {};
const config = {
  ...defaultConfig,
  ...(existsSync(configFile) ? JSON.parse(readFileSync(configFile).toString()) : {})
};

const globConfig = {
  exclude: Array.from(new Set(['**/node_modules', '**/dist', ...(config.exclude || [])]))
};
const packages = [
  // ensure cwd() will get ptsl-suppressions.json file even if cwd() doesn't contain package.json file:
  `${process.cwd()}/package.json`,
  ...globSync(`${process.cwd()}/**/package.json`, globConfig)
];
const files = globSync(
  `${process.cwd()}/**/*.{ts,mts,tsx${lintJS ? ',js,mjs,jsx' : ''}}`,
  globConfig
);

const rulesConfig = config.rules ?? {};
const typeAwareMutators = !!rulesConfig['pure-ts/mutator-fn']?.typeAware;
const typeAware = typeAwareMutators;

const typeUnawareArrayMutatorsRaw = rulesConfig['pure-ts/mutator-fn']?.typeUnawareArrayMutators;
const typeUnawareArrayMutators = typeUnawareArrayMutatorsRaw ? arrayMutators : new Set<string>();
// prettier-ignore
const filesErrs0: FileAndErrs[] = files
  .map((file) => ({ file, errs: parseAndLint(file, { rulesConfig, typeAwareMutators, typeUnawareArrayMutators }) }))
  .filter(({ errs }) => errs.length > 0);

const startTypeAwareAt = new Date().getTime();
const tsconfigs = typeAware ? globSync(`${process.cwd()}/**/tsconfig.json`, globConfig) : [];
const filesErrs = typeAware
  ? // using dynamic import() as a way to avoid static import of optional `typescript` peer dependency
    await import('./type-aware.ts').then(({ filterTypeAware }) =>
      filterTypeAware(filesErrs0, tsconfigs, { debug })
    )
  : filesErrs0;

// prettier-ignore
const remainingFilesErrs: FileAndErrs[] = suppress(process.argv, packages, filesErrs, process.cwd());
export const formattedFilesErrs = remainingFilesErrs
  .filter(({ errs }) => errs.length > 0)
  .map(({ file, errs }) => {
    return {
      file,
      errs: errs.map((err) => {
        const { nodeTypeRequired, ...errRest } = err;
        return debug && nodeTypeRequired ? err : errRest;
      })
    };
  });
const endAt = new Date().getTime();

let totalErrors = 0; // ptsl-disable-line immutable
for (const { file, errs } of formattedFilesErrs) {
  totalErrors += errs.length; // ptsl-disable-line immutable
  console.log('');
  console.log(file);
  for (const err of errs) {
    console.log(err);
  }
}
const timeMainMsg = `Took ${endAt - startAt}ms`;
const timeFullMsg = typeAware
  ? `${timeMainMsg} (main: ${startTypeAwareAt - startAt}ms; type checks: ${endAt - startTypeAwareAt}ms)`
  : timeMainMsg;
if (totalErrors === 0) {
  console.log(`0 errors. ${timeFullMsg}`);
  process.exit(0);
} else {
  console.log('');
  console.log(`x ${totalErrors} errors. ${timeFullMsg}`);
  process.exit(1);
}
