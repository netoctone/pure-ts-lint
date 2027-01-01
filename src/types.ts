export type LintRule = 'pure-ts/immutable' | 'pure-ts/mutator-fn' | 'pure-ts/typecast';

export type ArrayType = 'Array';
export type FnReturnsArrayType = '=> Array';
export type TypeRequired = ArrayType | FnReturnsArrayType;

export interface NodeTypeRequired {
  startPos: number;
  typeReq: TypeRequired;
}

export interface LintErrorBase {
  rule: LintRule;
  msg: string;
  nodeTypeRequired?: NodeTypeRequired;
}

export interface LintError extends LintErrorBase {
  line: string;
}

export interface FileAndErrs {
  file: string;
  errs: LintError[];
}
