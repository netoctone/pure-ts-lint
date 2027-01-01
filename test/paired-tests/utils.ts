import { describe, expect, it, Mock, vi } from 'vitest';

import { FileAndErrs } from '../../src/types.ts';

declare const process: { argv: string[]; exit: Mock<(arg: unknown) => void>; cwd: () => string };
declare const console: { log: Mock<(...args: unknown[]) => void> };

const cwdPathLen = process.cwd().length;

export const testOkFixture = (fixtureDir: string): void => {
  const pathParts = fixtureDir.split('/');
  const testName = pathParts[pathParts.length - 2];
  describe(`${testName} ok`, () => {
    it('should work', async () => {
      // ptsl-disable-fn immutable
      process.exit = vi.fn();
      process.cwd = () => fixtureDir;
      console.log = vi.fn();
      const { formattedFilesErrs } = await import('../../src/lint.ts');

      expect(formattedFilesErrs).toEqual([]);

      const consoleLogCalls = console.log.mock.calls;
      expect(consoleLogCalls.length).toEqual(1);
      expect(consoleLogCalls[0]?.[0]).toMatch(/^0 errors. Took \d+ms/);

      expect(process.exit.mock.calls).toEqual([[0]]);
    });
  });
};

export const testErrFixture = (fixtureDir: string, { argv }: { argv?: string[] } = {}): void => {
  const pathParts = fixtureDir.split('/');
  const testName = pathParts[pathParts.length - 2];
  describe(`${testName} err`, () => {
    it('should work', async () => {
      // ptsl-disable-fn immutable
      process.exit = vi.fn();
      process.cwd = () => fixtureDir;
      if (argv) {
        process.argv = argv;
      }
      console.log = vi.fn();
      const { formattedFilesErrs }: { formattedFilesErrs: FileAndErrs[] } =
        await import('../../src/lint.ts');

      expect(
        formattedFilesErrs.map(({ errs, file }) => ({ errs, file: file.substring(cwdPathLen + 1) }))
      ).toMatchSnapshot();

      const consoleLogCalls = console.log.mock.calls;
      const consoleLogCallLast = consoleLogCalls[consoleLogCalls.length - 1];
      expect(consoleLogCallLast?.[0]).toMatch(/^x \d+ errors. Took \d+ms/);

      expect(process.exit.mock.calls).toEqual([[1]]);
    });
  });
};
