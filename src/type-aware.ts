import { type Checker, type Program, type Type, API, TypeFlags } from 'typescript/sync';

import {
  type SubrootDirsTree,
  findClosestSubrootDir,
  genSubrootDirsTree
} from './subroot-dirs-tree.ts';
import type { FileAndErrs, LintError } from './types.ts';

interface FileAndErrsAndConfig extends FileAndErrs {
  tsconfig?: string;
}

// returns `{ err, keep, tscType }`
// `err` - modified error
// `keep` - boolean flag (false if error should be dropped)
// `tscType` - actual type found at `startPos` according to TS compiler (returned only for debug)
const resolveErrNodeTypeRequirement = (
  err: LintError,
  file: string,
  checker: Checker
): { err: LintError; keep: boolean; tscType?: Type } => {
  const { nodeTypeRequired } = err;
  if (!nodeTypeRequired) {
    return { err, keep: true };
  }
  const tscType = checker.getTypeAtPosition(file, nodeTypeRequired.startPos);
  if (!tscType || tscType.isErrorType() || tscType.flags & TypeFlags.AnyOrUnknown) {
    return {
      err: { ...err, msg: `If callee type is Array, ${err.msg}` },
      keep: true,
      tscType
    };
  }
  switch (nodeTypeRequired.typeReq) {
    case 'Array':
      const isArrayType = tscType.isUnionType()
        ? tscType.getTypes().some((tConstituent) => checker.isArrayType(tConstituent))
        : checker.isArrayType(tscType);
      return { err, keep: isArrayType, tscType };
    case '=> Array':
      const signatures = tscType.isUnionType()
        ? tscType.getTypes().flatMap((tConstituent) => tConstituent.getCallSignatures())
        : tscType.getCallSignatures();
      const checks = signatures.map((signature) => {
        const returnType = signature.getReturnType();
        const isCertainType =
          !!returnType && !returnType.isErrorType() && !(returnType.flags & TypeFlags.AnyOrUnknown);
        return {
          isCertainType,
          isArrayType: isCertainType && checker.isArrayType(returnType)
        };
      });
      if (checks.some((check) => check.isArrayType)) {
        return { err, keep: true, tscType };
      } else if (checks.every((check) => check.isCertainType)) {
        return { err, keep: false, tscType };
      } else {
        // uncertain return type
        return { err: { ...err, msg: `If callee type is Array, ${err.msg}` }, keep: true, tscType };
      }
  }
  return { err, keep: true, tscType };
};

export const filterTypeAware = (
  filesErrs: FileAndErrs[],
  tsconfigs: string[],
  { debug }: { debug: boolean }
): FileAndErrs[] => {
  const dirsTree: SubrootDirsTree = genSubrootDirsTree(tsconfigs);
  const filesErrsWithConfig: FileAndErrsAndConfig[] = filesErrs.map((entry) => {
    const { file, errs } = entry;
    if (errs.some((err) => !!err.nodeTypeRequired)) {
      const tsconfigDir = findClosestSubrootDir(file, dirsTree);
      return { file, errs, tsconfig: tsconfigDir ? `${tsconfigDir}/tsconfig.json` : undefined };
    } else {
      return entry;
    }
  });

  const tsconfigToTypeCheckFiles = new Map<string, string[]>();
  for (const { file, tsconfig } of filesErrsWithConfig) {
    if (tsconfig) {
      const typeCheckFiles = tsconfigToTypeCheckFiles.get(tsconfig) || [];
      tsconfigToTypeCheckFiles.set(tsconfig, [...typeCheckFiles, file]);
    }
  }

  const api = new API();
  const tsconfigToChecker = new Map<string, Checker>();
  for (const [tsconfig, typeCheckFiles] of tsconfigToTypeCheckFiles.entries()) {
    const parsedConfig = api.parseConfigFile(tsconfig);
    // using `typeCheckFiles` instead of `parsedConfig.fileNames` to compile less files
    // TODO: maybe exclude from `typeCheckFiles` elements that are not present in `parsedConfig.fileNames`
    const program: Program = api.createProgram(typeCheckFiles, parsedConfig.options);
    const checker = program.getProject().checker;
    tsconfigToChecker.set(tsconfig, checker);
  }

  return filesErrsWithConfig.map((entry) => {
    const { file, errs, tsconfig } = entry;
    if (!tsconfig) {
      return { file, errs };
    }

    const checker = tsconfigToChecker.get(tsconfig);
    if (!checker) {
      return { file, errs };
    }

    return {
      file,
      errs: errs
        .map((err) => resolveErrNodeTypeRequirement(err, file, checker))
        .filter(({ keep }) => keep || debug)
        .map(({ err, keep, tscType }) => {
          if (debug && err.nodeTypeRequired) {
            return { ...err, tscType: tscType && checker.typeToString(tscType), keep };
          }
          return err;
        })
    };
  });
};
