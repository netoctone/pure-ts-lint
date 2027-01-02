import { readFileSync } from 'node:fs';
import { parseSync } from 'oxc-parser';
import type * as T from 'oxc-parser';

import type { LintError, LintErrorBase, LintRule, NodeTypeRequired } from './types.ts';

export const arrayMutators = new Set([
  'copyWithin',
  'fill',
  'pop',
  'push',
  'reverse',
  'shift',
  'sort',
  'splice',
  'unshift'
]);

type DisabledLintRule = LintRule | 'all';

type MapRowToDisabledRules = Map<number, DisabledLintRule[]>; // 0-based row number to ignored rules array

// redundant object needed for typescript to do compile-time check for exhaustiveness
// (that all string literals comprising LintRule type union are present in object without exception):
const allLintRules: Record<LintRule, boolean> = {
  ['pure-ts/immutable']: true,
  ['pure-ts/mutator-fn']: true,
  ['pure-ts/typecast']: true
};

interface LinterContext {
  path: string;
  program: string;
  programLines: { code: string; start: number }[]; // 0-based row to line-of-code string and 0-based pos (line's first character's absolute offset in a whole file)
  filePosToRow: number[]; // 0-based pos to 0-based row number
  rowToDisabledRules: MapRowToDisabledRules;
  // if a file line contains comment `// ptsl-disable-fn [rule], ...`,
  // this line's 0-based line number will be mapped to a list of rules that this comment disables
  // in the following Map:
  rowToTopFnBodyComment: MapRowToDisabledRules;
  fnBodyDisabledRules: DisabledLintRule[];
  rulesConfig: Record<string, unknown>;
  typeAwareMutators: boolean;
  typeUnawareArrayMutators: Set<string>;
}

// internal
interface LintErr extends LintErrorBase {
  node: T.Span;
}

// utils:

const filterLintErr = (ctx: LinterContext, err: LintErr): LintErr[] => {
  const ruleConfig = ctx.rulesConfig[err.rule];
  if (ruleConfig === null || ruleConfig === false) {
    return [];
  }
  if (ctx.fnBodyDisabledRules.includes('all') || ctx.fnBodyDisabledRules.includes(err.rule)) {
    return [];
  }
  const row = ctx.filePosToRow[err.node.start];
  if (!!row || row === 0) {
    const disabledRules = ctx.rowToDisabledRules.get(row);
    if (disabledRules?.includes('all') || disabledRules?.includes(err.rule)) {
      return [];
    }
  }
  return [err];
};

const genFilePosToRow = (program: string): number[] => {
  // ptsl-disable-fn immutable
  const result = new Array<number>(program.length); // eslint-disable-line no-new-array
  let curRow = 0;
  for (let i = 0; i < program.length; i += 1) {
    result[i] = curRow;
    // TODO: potentially may have issues with \r\n:
    if (program.charAt(i) === '\n') {
      curRow += 1;
    }
  }
  return result;
};

const getCodeChunk = (ctx: LinterContext, node: T.Span): string => {
  return ctx.program.substring(node.start, node.end);
};

const getCodeLine = (
  ctx: LinterContext,
  node: T.Span
): { row: number; col: number; code: string } => {
  const row = ctx.filePosToRow[node.start];
  const programLine = ctx.programLines[row ?? 0];
  if ((!!row || row === 0) && programLine) {
    const col = node.start - programLine.start;
    // converting 0-based row and col to 1-based:
    return { row: row + 1, col: col + 1, code: programLine.code };
  }
  // since row and col are 1-based, 0 (and '') are good falsy values to indicate failure:
  return { row: 0, col: 0, code: '' };
};

const getCodeLineToPrint = (ctx: LinterContext, node: T.Span): string => {
  const { row, col, code } = getCodeLine(ctx, node);
  return `${row}:${col} ${code}`;
};

// print utils (most simple):

const _printCodeLine = (ctx: LinterContext, node: T.Span): void => {
  console.log(getCodeLineToPrint(ctx, node));
};

const _printCodeChunk = (ctx: LinterContext, node: T.Span): void => {
  console.log(getCodeChunk(ctx, node));
};

// parser fns utils:

const isAllowedAssignmentTarget = (ctx: LinterContext, node: T.AssignmentTarget): boolean => {
  if (getCodeChunk(ctx, node) === 'module.exports') {
    return true;
  }
  return false;
};

const isAllowedTypecast = (
  ctx: LinterContext,
  node: T.TSAsExpression | T.TSTypeAssertion
): boolean => {
  if (node.typeAnnotation.type === 'TSTypeReference') {
    const typeNameNode = node.typeAnnotation.typeName;
    if (typeNameNode.type === 'Identifier' && typeNameNode.name === 'const') {
      return true;
    }
  }
  if (node.expression.type === 'ArrayExpression' && node.expression.elements.length === 0) {
    return true;
  }
  return false;
};

const findFnBodyDisabledRules = (ctx: LinterContext, fnNode: T.Span): DisabledLintRule[] | null => {
  const rowMin = ctx.filePosToRow[fnNode.start];
  const rowMax = ctx.filePosToRow[fnNode.end];
  if ((!!rowMin || rowMin === 0) && (!!rowMax || rowMax === 0)) {
    // check that function body occupies at least one full line of code:
    if (rowMin + 1 <= rowMax - 1) {
      const disabledRules = ctx.rowToTopFnBodyComment.get(rowMin + 1);
      if (disabledRules) {
        return disabledRules;
      }
    }
  }
  return null;
};

// === parser fns for various node types start ===

// they are not arrow functions because of complex cross-dependencies that are much easier with js `function` hoisting https://developer.mozilla.org/en-US/docs/Glossary/Hoisting
// that is, `const`/`let` in most cases are better than `var`/`function`, but not always.

function parseDecorators(ctx: LinterContext, decorators: T.Decorator[]): LintErr[] {
  return decorators.flatMap((dec) => parseExpression(ctx, dec.expression));
}

function parseFunction(ctx: LinterContext, node: T.Function): LintErr[] {
  const fnBodyDisabledRules = findFnBodyDisabledRules(ctx, node);
  const newCtx = fnBodyDisabledRules ? { ...ctx, fnBodyDisabledRules } : ctx;
  // TODO: maybe parse node.params as well? (nested T.AssignmentPattern contains expression, although it's ulikely to have side effects)
  if (node.body) {
    return parseBody(newCtx, node.body.body);
  }
  return [];
}

function parseClass(ctx: LinterContext, node: T.Class): LintErr[] {
  return [
    ...parseDecorators(ctx, node.decorators),
    ...node.body.body.flatMap((itemNode) => parseClassBodyNode(ctx, itemNode))
  ];
}

function parseVariableDeclaration(ctx: LinterContext, node: T.VariableDeclaration): LintErr[] {
  // initial value(s) for var, let, const, using, await using:
  const initValueErrs = node.declarations.flatMap((itemNode) =>
    itemNode.init ? parseExpression(ctx, itemNode.init) : []
  );
  // TODO: potentially worth to also ban `using`, `await using`
  if (node.kind === 'let' || node.kind === 'var') {
    const declarationKeywordErrs = filterLintErr(ctx, {
      rule: 'pure-ts/immutable',
      node,
      msg: 'Do not use let/var - only use const (or explicit disable comment)'
    });
    return [...declarationKeywordErrs, ...initValueErrs];
  } else {
    return initValueErrs;
  }
}

function parseDeclaration(ctx: LinterContext, node: T.Declaration): LintErr[] {
  switch (node.type) {
    case 'ClassDeclaration':
    case 'ClassExpression':
      return parseClass(ctx, node);
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'TSDeclareFunction':
    case 'TSEmptyBodyFunctionExpression':
      return parseFunction(ctx, node);
    case 'VariableDeclaration':
      return parseVariableDeclaration(ctx, node);
    default:
      return [];
  }
}

// === jsx parser fns start ===

function parseJSXAttributeValueOrJSXChild(
  ctx: LinterContext,
  node: T.JSXAttributeValue | T.JSXChild
): LintErr[] {
  switch (node.type) {
    case 'JSXExpressionContainer':
      if (node.expression.type !== 'JSXEmptyExpression') {
        return parseExpression(ctx, node.expression);
      }
      return [];
    case 'JSXElement':
      return parseJSXElement(ctx, node);
    case 'JSXFragment':
      return parseJSXFragment(ctx, node);
    case 'JSXSpreadChild':
      return parseExpression(ctx, node.expression);
    default:
      return [];
  }
}

function parseJSXAttributeItem(ctx: LinterContext, node: T.JSXAttributeItem): LintErr[] {
  switch (node.type) {
    case 'JSXAttribute':
      if (node.value) {
        return parseJSXAttributeValueOrJSXChild(ctx, node.value);
      }
      return [];
    case 'JSXSpreadAttribute':
      return parseExpression(ctx, node.argument);
    default:
      return [];
  }
}

function parseJSXOpeningElement(ctx: LinterContext, node: T.JSXOpeningElement): LintErr[] {
  return node.attributes.flatMap((nodeItem) => parseJSXAttributeItem(ctx, nodeItem));
}

function parseJSXElement(ctx: LinterContext, node: T.JSXElement): LintErr[] {
  return [
    ...parseJSXOpeningElement(ctx, node.openingElement),
    ...node.children.flatMap((nodeItem) => parseJSXAttributeValueOrJSXChild(ctx, nodeItem))
  ];
}

function parseJSXFragment(ctx: LinterContext, node: T.JSXFragment): LintErr[] {
  return node.children.flatMap((nodeItem) => parseJSXAttributeValueOrJSXChild(ctx, nodeItem));
}

// === jsx parser fns end ===

function parseObjectProperty(ctx: LinterContext, node: T.ObjectPropertyKind): LintErr[] {
  switch (node.type) {
    case 'SpreadElement':
      return parseExpression(ctx, node.argument);
    case 'Property':
      return parseExpression(ctx, node.value);
    default:
      return [];
  }
}

function parseArguments(ctx: LinterContext, args: T.Argument[]): LintErr[] {
  return args.flatMap((arg) => {
    return arg.type === 'SpreadElement'
      ? parseExpression(ctx, arg.argument)
      : parseExpression(ctx, arg);
  });
}

function parseAssignmentTarget(ctx: LinterContext, node: T.AssignmentTarget): LintErr[] {
  return isAllowedAssignmentTarget(ctx, node)
    ? []
    : filterLintErr(ctx, {
        rule: 'pure-ts/immutable' as const,
        node,
        msg: "Do not reassign variable's value unless absolutely necessary."
      });
}

const getArrayMutatorErrMsgAdviceExample = (mutatorFn: string): string => {
  switch (mutatorFn) {
    case 'copyWithin':
      return ' - like via [..._arr_.slice(), ..._arr_.slice()]';
    case 'fill':
      return ' - like via _arr_.map()';
    case 'pop':
      return ' - like via _arr_.slice(0, _arr_.length - 1)';
    case 'push':
      return ' - like via [..._arr_, _newValue_]';
    case 'reverse':
      return ' via _arr_.toReversed()';
    case 'shift':
      return ' via _arr_.slice(1)';
    case 'sort':
      return ' via _arr_.toSorted()';
    case 'splice':
      return ' via _arr_.toSpliced()';
    case 'unshift':
      return ' - like via [_newValue_, ..._arr_]';
  }
  return '';
};

// returns false if other more complicated expressions are used, e.g. (v = [])
function isNewExprOrArrayExprSkipParens(ctx: LinterContext, node: T.Expression): boolean {
  switch (node.type) {
    case 'ArrayExpression':
      return true;
    case 'NewExpression':
      return true;
    case 'ParenthesizedExpression':
      return isNewExprOrArrayExprSkipParens(ctx, node.expression);
  }
  return false;
}

function genNodeTypeRequired(
  ctx: LinterContext,
  calleeObject: T.Expression
): NodeTypeRequired | undefined {
  switch (calleeObject.type) {
    // TODO: maybe handle 'AssignmentExpression' to resolve code like `(a = expr).push()`,
    // but it's a path of convoluting the code further and further, because `expr` can be any expression (of arbitrary complexity)
    // and it's not straightforward to extract it's type
    case 'CallExpression':
      if (calleeObject.callee.type === 'Identifier') {
        // e.g. call expression Array(_num_) in Array(_num_).fill(_val_)
        return { startPos: calleeObject.callee.start, typeReq: '=> Array' };
      }
      if (calleeObject.callee.type === 'MemberExpression') {
        // e.g. call expression "".split(_str_) in "".split(_str_).sort()
        return { startPos: calleeObject.callee.property.start, typeReq: '=> Array' };
      }
      return undefined;
    case 'Identifier':
      return { startPos: calleeObject.start, typeReq: 'Array' };
    case 'MemberExpression':
      if (!calleeObject.computed && calleeObject.property.type === 'Identifier') {
        return { startPos: calleeObject.property.start, typeReq: 'Array' };
      }
      // TODO: maybe handle computed MemberExpression, to resolve code like `a[prop]`
      return undefined;
    case 'ParenthesizedExpression':
      return genNodeTypeRequired(ctx, calleeObject.expression);
  }
  return undefined;
}

const objectStaticMutatorMethods = new Set([
  'assign',
  'defineProperty',
  'defineProperties',
  'setPrototypeOf'
]);

function parseCallExpression(ctx: LinterContext, node: T.CallExpression): LintErr[] {
  const getStandardMutatorErrs = (): LintErr[] => {
    const callee = node.callee;
    if (
      callee.type === 'MemberExpression' &&
      callee.object.type === 'Identifier' &&
      callee.object.name === 'Object' &&
      callee.property.type === 'Identifier' &&
      objectStaticMutatorMethods.has(callee.property.name)
    ) {
      return filterLintErr(ctx, {
        rule: 'pure-ts/mutator-fn',
        node: callee.property,
        msg: `Do not call mutator Object.${callee.property.name}(_oldObject_) - instead create a new object via object literal with spread syntax - like { ..._oldObject_, _newField_: _newValue_ }`
      });
    }

    if (
      callee.type === 'MemberExpression' &&
      callee.property.type === 'Identifier' &&
      callee.object.type !== 'ThisExpression' && // in rare cases `this` can have Array type, but a reliable check may be unfeasible
      (ctx.typeAwareMutators
        ? arrayMutators.has(callee.property.name)
        : ctx.typeUnawareArrayMutators.has(callee.property.name))
    ) {
      // TODO: maybe implement and use instead `isChainStartingWithNewOrArrayExpr`
      if (isNewExprOrArrayExprSkipParens(ctx, callee.object)) {
        return [];
      }
      const nodeTypeRequired = ctx.typeAwareMutators
        ? genNodeTypeRequired(ctx, callee.object)
        : undefined;
      const msgPrefix =
        ctx.typeAwareMutators && !nodeTypeRequired ? 'If callee type is Array, ' : '';
      return filterLintErr(ctx, {
        rule: 'pure-ts/mutator-fn',
        node: callee.property,
        msg: `${msgPrefix}Do not call mutator Array.prototype.${callee.property.name} - instead create a new array${getArrayMutatorErrMsgAdviceExample(callee.property.name)}`,
        nodeTypeRequired
      });
    }
    return [];
  };
  return [
    ...getStandardMutatorErrs(),
    ...parseExpression(ctx, node.callee),
    ...parseArguments(ctx, node.arguments)
  ];
}

function parseExpression(ctx: LinterContext, node: T.Expression): LintErr[] {
  // node.type not processing:
  // ChainExpression, ImportExpression, TaggedTemplateExpression,
  // JSXElement, JSXFragment, TSInstantiationExpression, V8IntrinsicExpression
  switch (node.type) {
    case 'ArrayExpression':
      return node.elements.flatMap((itemNode) =>
        !itemNode
          ? []
          : itemNode.type === 'SpreadElement'
            ? parseExpression(ctx, itemNode.argument)
            : parseExpression(ctx, itemNode)
      );
    case 'ArrowFunctionExpression':
      if (node.body.type === 'BlockStatement') {
        const fnBodyDisabledRules = findFnBodyDisabledRules(ctx, node);
        const newCtx = fnBodyDisabledRules ? { ...ctx, fnBodyDisabledRules } : ctx;
        return parseBody(newCtx, node.body.body);
      }
      return parseExpression(ctx, node.body);
    case 'AssignmentExpression':
      const leftErrs = parseAssignmentTarget(ctx, node.left);
      const rightErrs = parseExpression(ctx, node.right);
      return [...leftErrs, ...rightErrs];
    case 'AwaitExpression':
      return parseExpression(ctx, node.argument);
    case 'BinaryExpression':
      return [
        ...(node.operator !== 'in' ? parseExpression(ctx, node.left) : []),
        ...parseExpression(ctx, node.right)
      ];
    case 'CallExpression':
      return parseCallExpression(ctx, node);
    case 'ChainExpression':
      return parseExpression(ctx, node.expression);
    case 'ClassExpression':
    case 'ClassDeclaration':
      return parseClass(ctx, node);
    case 'ConditionalExpression':
      return [
        ...parseExpression(ctx, node.test),
        ...parseExpression(ctx, node.consequent),
        ...parseExpression(ctx, node.alternate)
      ];
    case 'FunctionExpression':
      return parseFunction(ctx, node);
    case 'JSXElement':
      return parseJSXElement(ctx, node);
    case 'JSXFragment':
      return parseJSXFragment(ctx, node);
    case 'LogicalExpression':
      return [...parseExpression(ctx, node.left), ...parseExpression(ctx, node.right)];
    case 'MemberExpression':
      return [
        ...parseExpression(ctx, node.object),
        ...(node.property.type !== 'Identifier' && node.property.type !== 'PrivateIdentifier'
          ? parseExpression(ctx, node.property)
          : [])
      ];
    case 'NewExpression':
      return [...parseExpression(ctx, node.callee), ...parseArguments(ctx, node.arguments)];
    case 'ObjectExpression':
      return node.properties.flatMap((itemNode) => parseObjectProperty(ctx, itemNode));
    case 'ParenthesizedExpression':
      return parseExpression(ctx, node.expression);
    case 'SequenceExpression':
      return node.expressions.flatMap((itemNode) => parseExpression(ctx, itemNode));
    case 'TemplateLiteral':
      return node.expressions.flatMap((itemNode) => parseExpression(ctx, itemNode));
    case 'TSAsExpression':
    case 'TSTypeAssertion':
      if (isAllowedTypecast(ctx, node)) {
        return [];
      }
      return filterLintErr(ctx, {
        rule: 'pure-ts/typecast',
        node,
        msg: `Do not use \`${node.type === 'TSAsExpression' ? 'as' : '<>'}\` type assertion (typecast). Use TypeScript type narrowing https://www.typescriptlang.org/docs/handbook/2/narrowing.html`
      });
    case 'TSNonNullExpression':
      return parseExpression(ctx, node.expression);
    case 'UnaryExpression':
      return parseExpression(ctx, node.argument);
    case 'UpdateExpression':
      return filterLintErr(ctx, {
        rule: 'pure-ts/immutable' as const,
        node,
        msg: "Do not change variable's value unless absolutely necessary."
      });
    case 'YieldExpression':
      if (node.argument) {
        return parseExpression(ctx, node.argument);
      }
      return [];
    default:
      return [];
  }
}

function parseExportDefaultDeclaration(
  ctx: LinterContext,
  nodeDeclaration: T.ExportDefaultDeclaration
): LintErr[] {
  const node = nodeDeclaration.declaration;
  switch (node.type) {
    case 'ClassDeclaration':
    case 'ClassExpression':
      return parseClass(ctx, node);
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'TSDeclareFunction':
    case 'TSEmptyBodyFunctionExpression':
      return parseFunction(ctx, node);
    case 'TSInterfaceDeclaration':
      return [];
    default:
      return parseExpression(ctx, node);
  }
}

function parseForStatementLeft(ctx: LinterContext, node: T.ForStatementLeft): LintErr[] {
  if (node.type === 'VariableDeclaration') {
    return parseDeclaration(ctx, node);
  } else {
    return parseAssignmentTarget(ctx, node);
  }
}

function parseForStatementInit(ctx: LinterContext, node: T.ForStatementInit): LintErr[] {
  if (node.type === 'VariableDeclaration') {
    return parseDeclaration(ctx, node);
  } else {
    return parseExpression(ctx, node);
  }
}

function parseBodyNode(ctx: LinterContext, node: T.Directive | T.Statement): LintErr[] {
  switch (node.type) {
    case 'BlockStatement':
      return parseBody(ctx, node.body);
    case 'DoWhileStatement':
      return [...parseBodyNode(ctx, node.body), ...parseExpression(ctx, node.test)];
    case 'ExportNamedDeclaration':
      if (node.declaration) {
        return parseDeclaration(ctx, node.declaration);
      }
      return [];
    case 'ExpressionStatement':
      return parseExpression(ctx, node.expression);
    case 'ForOfStatement':
      return [
        ...parseForStatementLeft(ctx, node.left),
        ...parseExpression(ctx, node.right),
        ...parseBodyNode(ctx, node.body)
      ];
    case 'ForStatement':
      return [
        ...(node.init ? parseForStatementInit(ctx, node.init) : []),
        ...(node.test ? parseExpression(ctx, node.test) : []),
        ...(node.update ? parseExpression(ctx, node.update) : []),
        ...parseBodyNode(ctx, node.body)
      ];
    case 'IfStatement':
      return [
        ...parseExpression(ctx, node.test),
        ...parseBodyNode(ctx, node.consequent),
        ...(node.alternate ? parseBodyNode(ctx, node.alternate) : [])
      ];
    case 'ExportDefaultDeclaration':
      return parseExportDefaultDeclaration(ctx, node);
    case 'ReturnStatement':
      if (node.argument) {
        return parseExpression(ctx, node.argument);
      }
      return [];
    case 'WhileStatement':
      return [...parseExpression(ctx, node.test), ...parseBodyNode(ctx, node.body)];
    default:
      // avoid `as T.Declaration` - it only works because `parseDeclaration` returns `[]` for non-recognized node.type values
      return parseDeclaration(ctx, node as T.Declaration);
  }
}

const MSG_MUTABLE_CLASS_PROPERTY =
  'Do not define mutable class property - consider instead using readonly property or redux/ngrx action/reducer/store/selector for things that really need to mutate. Also can consider react hook or angular signal if mutable state is small and used in just one or few classes.';

// TODO: rewrite via parsing AST nodes (similar to all other parse* fns):
const isChunkAnAllowedFnCall = (codeChunk: string, allowedFns: string[]): boolean => {
  return allowedFns.some(
    (prefix) => codeChunk.startsWith(`${prefix}(`) || codeChunk.startsWith(`${prefix}<`)
  );
};

function parseClassPropertyDefinition(ctx: LinterContext, node: T.PropertyDefinition): LintErr[] {
  const getMainErrs = () => {
    if (node.readonly) {
      return [];
    }

    // allowed Angular component decorators - @Input, @Output:
    const isAngularInputOrOutput = node.decorators.some((dec) => {
      const decChunk = getCodeChunk(ctx, dec.expression);
      return isChunkAnAllowedFnCall(decChunk, ['Input', 'Output']);
    });
    if (isAngularInputOrOutput) {
      return [];
    }

    // no initial value:
    if (!node.value) {
      return filterLintErr(ctx, {
        rule: 'pure-ts/immutable',
        node,
        msg: MSG_MUTABLE_CLASS_PROPERTY
      });
    }

    // allowed initial values for Angular:
    const initValueChunk = getCodeChunk(ctx, node.value);
    if (
      !isChunkAnAllowedFnCall(initValueChunk, [
        'inject',
        'signal',
        'computed',
        'input',
        'input.required',
        'output',
        'this.store.selectSignal'
      ])
    ) {
      return filterLintErr(ctx, {
        rule: 'pure-ts/immutable',
        node,
        msg: MSG_MUTABLE_CLASS_PROPERTY
      });
    }
    return [];
  };

  return [
    ...parseDecorators(ctx, node.decorators),
    ...getMainErrs(),
    ...(node.value ? parseExpression(ctx, node.value) : [])
  ];
}

function parseClassBodyNode(ctx: LinterContext, node: T.ClassElement): LintErr[] {
  switch (node.type) {
    case 'MethodDefinition':
      return [
        ...parseDecorators(ctx, node.decorators),
        ...(node.value.body ? parseBody(ctx, node.value.body.body) : [])
      ];
    case 'PropertyDefinition':
      return parseClassPropertyDefinition(ctx, node);
    case 'StaticBlock':
      // TODO: need to process this?
      return [];
    case 'AccessorProperty':
      // TODO: need to process this?
      return [];
    default:
      return [];
  }
}

function parseBody(ctx: LinterContext, body: (T.Directive | T.Statement)[]): LintErr[] {
  return body.flatMap((itemNode) => parseBodyNode(ctx, itemNode));
}

// TODO: maybe ban standalone identifier that does nothing e.g. `a;`, `window;` (unless it's banned by eslint already)

// === parser fns for various node types end ===

const genProgramLines = (programString: string): { code: string; start: number }[] => {
  // ptsl-disable-fn immutable

  // TODO: potentially may have issues with \r\n:
  const programLinesCode = programString.split('\n');
  const programLines = new Array<{ code: string; start: number }>(programLinesCode.length); // eslint-disable-line no-new-array
  let lineStart = 0; // absolute offset in whole file
  for (let i = 0; i < programLinesCode.length; i += 1) {
    const lineCode = programLinesCode[i]!;
    programLines[i] = { code: lineCode, start: lineStart };
    // TODO: potentially may have issues with \r\n:
    lineStart += lineCode.length + 1; // + 1 because of dropped '\n'
  }
  return programLines;
};

const IGNORE = {
  CUR_LINE: 'ptsl-disable-line',
  NEXT_LINE: 'ptsl-disable-next-line',
  FN_BODY: 'ptsl-disable-fn'
} as const;
const allIgnoreDirectives: (string | undefined)[] = Object.values(IGNORE);

// mutates `disabledRulesMap` argument:
const appendToDisabledRulesMap = (
  disabledRulesMap: MapRowToDisabledRules,
  row: number,
  disabledRules: DisabledLintRule[]
): void => {
  const existingRules = disabledRulesMap.get(row);
  disabledRulesMap.set(row, existingRules ? [...existingRules, ...disabledRules] : disabledRules);
};

const genRowToDisabledRules = (
  comments: T.Comment[],
  filePosToRow: number[]
): {
  rowToDisabledRules: MapRowToDisabledRules;
  rowToTopFnBodyComment: MapRowToDisabledRules;
  lintErrsForInvalidRule: LintErr[];
} => {
  const rowToDisabledRules: MapRowToDisabledRules = new Map();
  const rowToTopFnBodyComment: MapRowToDisabledRules = new Map();
  const lintErrsForInvalidRule = [];

  for (const comment of comments) {
    const row = filePosToRow[comment.start];
    // TODO: support comment.type = 'Block' as well:
    if ((!!row || row === 0) && comment.type === 'Line') {
      const [directive, ...rulesRaw] = comment.value.trim().split(/,?\s/);
      if (!allIgnoreDirectives.includes(directive)) {
        continue;
      }

      const rules = rulesRaw.map((rule) =>
        rule.startsWith('pure-ts/') ? rule : `pure-ts/${rule}`
      );
      const rulesValid = rules.filter((rule): rule is LintRule => rule in allLintRules);
      const rulesInvalid = rules.filter((rule) => !(rule in allLintRules));
      if (rulesInvalid.length) {
        // ptsl-disable-next-line mutator-fn
        lintErrsForInvalidRule.push({
          // ptsl-disable-next-line typecast
          rule: 'disable-invalid-rule' as LintRule, // this is not correct cast, but no real harm
          node: comment,
          msg: `Attempting to disable an unrecognized lint rule(s): ${rulesInvalid.join(', ')}`
        });
      }

      if (rulesValid.length > 0 || rulesInvalid.length === 0) {
        const disabledRules = rulesValid.length ? rulesValid : ['all' as const];
        if (directive === IGNORE.CUR_LINE || directive === IGNORE.NEXT_LINE) {
          const rowAffected = directive === IGNORE.CUR_LINE ? row : row + 1;
          appendToDisabledRulesMap(rowToDisabledRules, rowAffected, disabledRules);
        }
        if (directive === IGNORE.FN_BODY) {
          appendToDisabledRulesMap(rowToTopFnBodyComment, row, disabledRules);
        }
      }
    }
  }

  return {
    rowToDisabledRules,
    rowToTopFnBodyComment,
    lintErrsForInvalidRule
  };
};

export const parseAndLint = (
  filePath: string,
  config: Pick<LinterContext, 'rulesConfig' | 'typeAwareMutators' | 'typeUnawareArrayMutators'>
): LintError[] => {
  const bytes = readFileSync(filePath);
  const programString = bytes.toString();
  const { program: programAST, comments } = parseSync(filePath, programString);

  const programLines = genProgramLines(programString);
  const filePosToRow = genFilePosToRow(programString);
  const { rowToDisabledRules, rowToTopFnBodyComment, lintErrsForInvalidRule } =
    genRowToDisabledRules(comments, filePosToRow);
  // ptsl-disable-next-line mutator-fn
  const isTsFile = !!filePath.split('.').pop()?.includes('ts');
  const context = {
    path: filePath,
    program: programString,
    programLines,
    filePosToRow,
    rowToDisabledRules,
    rowToTopFnBodyComment,
    fnBodyDisabledRules: [],
    rulesConfig: config.rulesConfig,
    typeAwareMutators: config.typeAwareMutators && isTsFile,
    typeUnawareArrayMutators: config.typeUnawareArrayMutators
  };
  const lintErrs = parseBody(context, programAST.body);

  return [...lintErrs, ...lintErrsForInvalidRule].map((e) => ({
    rule: e.rule,
    msg: e.msg,
    line: getCodeLineToPrint(context, e.node),
    nodeTypeRequired: e.nodeTypeRequired
  }));
};
