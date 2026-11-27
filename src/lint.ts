#!/usr/bin/env node
import { existsSync, globSync, readFileSync } from 'node:fs';

import { parseAndLint } from './parser.ts';
import { suppress, type FileAndErrs } from './suppress.ts';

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

const lintJS = process.argv.includes('--js');

const configFile = `${process.cwd()}/purelint.config.json`;
const defaultConfig = {};
const config = {
  ...defaultConfig,
  ...(existsSync(configFile) ? JSON.parse(readFileSync(configFile).toString()) : {})
};

const startAt = new Date().getTime();
const globConfig = {
  exclude: Array.from(new Set(['**/node_modules', '**/dist', ...(config.exclude || [])]))
};
const packages = [
  // ensure cwd() will get suppressions.json file even if cwd() doesn't contain package.json file:
  `${process.cwd()}/package.json`,
  ...globSync(`${process.cwd()}/**/package.json`, globConfig)
];
const files = globSync(
  `${process.cwd()}/**/*.{ts,mts,tsx${lintJS ? ',js,mjs,jsx' : ''}}`,
  globConfig
);

const filesErrs = files
  .map((file) => ({ file, errs: parseAndLint(file) }))
  .filter(({ errs }) => errs.length > 0);

// prettier-ignore
export const remainingFilesErrs: FileAndErrs[] = suppress(process.argv, packages, filesErrs, process.cwd());
const endAt = new Date().getTime();

let totalErrors = 0; // ptsl-disable-line immutable
for (const { file, errs } of remainingFilesErrs) {
  totalErrors += errs.length; // ptsl-disable-line immutable
  console.log('');
  console.log(file);
  for (const err of errs) {
    console.log(err);
  }
}
if (totalErrors === 0) {
  console.log(`0 errors. Took ${endAt - startAt}ms`);
  process.exit(0);
} else {
  console.log('');
  console.log(`x ${totalErrors} errors. Took ${endAt - startAt}ms`);
  process.exit(1);
}
