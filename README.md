# pure-ts-lint

Fast TypeScript linter to prioritise immutability and type safety (beyond TS strict: true).

Works faster than oxlint with JS plugins for immutability.

Only dependency is `oxc-parser` (since v0.0.17).

## Why

Immutable objects and data structures are first-class citizens in some great programming languages like Erlang, Scala, Haskell, OCaml etc.

This is because they prevent mistakes in distributed systems and provide thread-safe data.

It is also true for some languages that compile to JavaScript - Elm, PureScript, ClojureScript.

The success of React, Redux, RxJS, effects, etc. prove that immutability is very useful for production grade TypeScript client-side applications just as well.

However, TypeScript itself does not prioritise immutability over mutability.

Hence the existence of libraries like `immutable.js` and custom linter rules like `react-hooks/immutability`.

This project attempts to prioritise immutability in all of the application's code via custom linter rule `pure-ts/immutable`.

It doesn't fully ban mutability.

If it is really necessary, linter rule(s) can be disabled via comments `// ptsl-disable-fn` (affects whole body of a function), `// ptsl-disable-line` and `// ptsl-disable-next-line`.

## Usage

### If installing globally

```sh
npm install -g pure-ts-lint
```

Run

```sh
ptsl
```

For "typeAware" option to work also need `typescript@7.1` or above

```sh
npm install -g typescript@7.1
```

### If installing locally

After installing locally npm package `pure-ts-lint`

Add `ptsl` to your package.json lint script: `"lint": "ptsl && echo 'ptsl done' && eslint ."`

Or run

```sh
./node_modules/.bin/ptsl
```

For "typeAware" option to work need to install `typescript@7.1` or above alongside `pure-ts-lint`.

## Rules

### pure-ts/immutable

Examples of _incorrect_ code:

```ts
// Do not use let/var - only use const (or explicit disable comment)
var a;
let x;
var a2 = 1;
let x2 = 1;

// Do not change variable's value unless absolutely necessary.
a = 1;
a.b = 1;
a++;
a += 1;

class Component {
  // Do not define mutable class property - consider instead using readonly property or redux/ngrx action/reducer/store/selector for things that really need to mutate. Also can consider react hook or angular signal if mutable state is small and used in just one or few classes.
  public a;
  public b = 1;
}
```

Examples of _correct_ code for pure-ts/immutable rule:

```ts
const a = 1;

class Component {
  public readonly a = 1;
  private readonly b = 2;

  public store = inject(Store);
  public c = this.store.selectSignal(...);
  public d = signal(1);
  public e = input();
  public f = output();
}
```

### pure-ts/mutator-fn

Bans standard built-in `Object` mutator functions like `Object.assign()`.

If "typeUnawareArrayMutators" option is enabled for this rule in `purelint.config.json`:

```json
{
  "rules": {
    "pure-ts/mutator-fn": { "typeUnawareArrayMutators": true }
  }
}
```

then it will also ban `Array.prototype` mutator functions like `Array.prototype.push()`.

Beware that this option also bans non-mutator methods with same names as array mutator methods (copyWithin, fill, pop, push, reverse, shift, sort, splice, unshift), since the implementation that is simple and fast is not aware of types.

Examples of _incorrect_ code:

```ts
const oldObject = { f: 1 };
Object.assign(oldObject, { g: 2 }); //  Do not call mutator Object.assign(_oldObject_) - instead create a new object via object literal with spread syntax - like { ..._oldObject_, _newField_: _newValue_ }
Object.defineProperty(oldObject, 'h', { value: 3 }); // Do not call mutator Object.defineProperty(_oldObject_) - instead create a new object via object literal with spread syntax - like { ..._oldObject_, _newField_: _newValue_ }
Object.defineProperties(oldObject, { i: { value: 4 } });
Object.setPrototypeOf(oldObject, oldObject.__proto__);
```

Examples of _incorrect_ code for pure-ts/mutator-fn rule when "typeUnawareArrayMutators" enabled:

```ts
const arr = [1, 2, 3];
arr.map((el) => el).copyWithin(0, 1); // Do not call mutator Array.prototype.copyWithin - instead create a new array - like via [..._arr_.slice(), ..._arr_.slice()]
arr.map((el) => el).fill(1); // Do not call mutator Array.prototype.fill - instead create a new array - like via _arr_.map()
arr.map((el) => el).pop(); // Do not call mutator Array.prototype.pop - instead create a new array - like via _arr_.slice(0, _arr_.length - 1)
arr.push(4); // Do not call mutator Array.prototype.push - instead create a new array - like via [..._arr_, _newValue_]
arr.reverse(); // Do not call mutator Array.prototype.reverse - instead create a new array via _arr_.toReversed()
arr.shift(); // Do not call mutator Array.prototype.shift - instead create a new array via _arr_.slice(1)
arr.sort((a, b) => a - b); // Do not call mutator Array.prototype.sort - instead create a new array via _arr_.toSorted()
arr.splice(1, 1); // Do not call mutator Array.prototype.splice - instead create a new array via _arr_.toSpliced()
arr.unshift(0); // Do not call mutator Array.prototype.unshift - instead create a new array - like via [_newValue_, ..._arr_]
```

Examples of _correct_ code for pure-ts/mutator-fn rule:

```ts
const oldObject = { f: 1 };
const newObject = { ...oldObject, g: 2 };

const arr = [1, 2, 3];
const copyWithin = [...arr.slice(1), ...arr.slice(2)];
const fill = arr.map(() => 1);
const pop = arr.slice(0, arr.length - 1);
const push = [...arr, 4];
const reverse = arr.toReversed();
const shift = arr.slice(1);
const sort = arr.toSorted((a, b) => b - a);
const splice = arr.toSpliced(1, 1);
const unshift = [0, ...arr];
```

### typeAware pure-ts/mutator-fn

Since v0.0.25 it is possible to enable type-awareness for `pure-ts/mutator-fn` rule via "typeAware" option in `purelint.config.json`:

```json
{
  "rules": {
    "pure-ts/mutator-fn": { "typeAware": true }
  }
}
```

In this case the array mutator method call errors are dropped if the callee type is proven to be different from Array.

This feature depends on `typescript` 7.1 optional peer dependency.
If `typescript` is not installed alongside `pure-ts-lint`, "typeAware" will fail with `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript' imported from ...`

Or if `typescript` installed is below 7.1 - with `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../node_modules/typescript/sync' imported from .../node_modules/pure-ts-lint/dist/type-aware.js`

<details>
<summary>Or a bit different errors if using yarn pnp</summary>

No typecript - `Error: pure-ts-lint tried to access typescript (a peer dependency) but it isn't provided by your application; this makes the require call ambiguous and unsound. Required package: typescript (via "typescript/sync") Required by: pure-ts-lint`

Low typescript version - `Error: Qualified path resolution failed: we looked for the following paths, but none could be accessed. Source path: .../node_modules/typescript/sync`
</details>

Examples of _correct_ code for pure-ts/mutator-fn rule with "typeAware" enabled:

```ts
// ptsl-disable-next-line typecast
const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
if (canvas) {
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fill();
  }
}

class Some {
  sort() {
    return this;
  }
}
new Some().sort();
```

<details>
<summary>typeAware implementation details</summary>

First the main fast linter creates candidate lint errors of array mutator method calls - to later verify that their callee type is Array.

Then the slow `typescript` 7 is used to compile only the source files containing the candidate lint errors.

After that the candidate lint errors with guaranteed non-Array callee type are dropped, while errors with Array or inconclusive callee type are kept.
</details>

### pure-ts/typecast

Examples of _incorrect_ code:

```ts
const x = { a: 1 } as object; // Do not use `as` type assertion (typecast). Use TypeScript type narrowing https://www.typescriptlang.org/docs/handbook/2/narrowing.html

const y = <object>{ b: 2 }; // Do not use `<>` type assertion (typecast). Use TypeScript type narrowing https://www.typescriptlang.org/docs/handbook/2/narrowing.html

const z = (array: (string | null)[]): string[] => {
  return array.filter((v) => !!v) as string[]; // Do not use `as` type assertion (typecast). Use TypeScript type narrowing https://www.typescriptlang.org/docs/handbook/2/narrowing.html
};
z([null, '', 'str']);
```

Examples of _correct_ code for pure-ts/typecast rule:

```ts
const x = { a: 1 } as const;
const y = <const>{ b: 2 };

const z = (array: (string | null)[]): string[] => {
  return array.filter((v) => v !== null).filter((v) => !!v);
};
z([null, '', 'str']);
```

## Configuration file

`ptsl` will read configuration file `purelint.config.json` if it's present in current working directory.

It allows to configure `rules` and `ignore files`:

### Configure rules

To configure rule options use "rules" config field and the rule's name:

`purelint.config.json`

```json
{
  "rules": {
    "pure-ts/mutator-fn": { "typeAware": true }
  }
}
```

It also allows to disable a rule via `false` or `null`:

```json
{
  "rules": {
    "pure-ts/mutator-fn": null,
    "pure-ts/immutable": false
  }
}
```

### Configure ignore files

`**/node_modules` and `**/dist` folders are always ignored.

Additional files/folders to ignore can be defined in "exclude" config field. Example:

`purelint.config.json`

```json
{
  "exclude": ["test", "**/__tests__/*.spec.ts"]
}
```

`exclude` is a list of glob patterns to be excluded, relative to `pwd`.

It is passed to `node:fs` `globSync`'s `exclude` option.

Negation patterns (e.g. '!file.ts') are not supported.

## Disable rules

Supports an advanced function-scope single-line comment `// ptsl-disable-fn`

And also supports ESLint-like single line comments `// ptsl-disable-line`, `// ptsl-disable-next-line`

### ptsl-disable-fn

Disables lint rule(s) for the whole body of a function,

including nested functions if they are defined in the body.

Should be specified on the first line of the function body on a line by itself.

```ts
const lambda = () => {
  // ptsl-disable-fn immutable
  let x = 0;
  const increment = () => {
    return (x += 1);
  };
  return increment;
};

function lambda2(): number {
  // ptsl-disable-fn typecast
  return <number>'10';
}
```

### ptsl-disable-next-line

```ts
type Color = 'red' | 'green';

// ptsl-disable-next-line immutable, typecast
let a = ['red'] as Color[];

// ptsl-disable-next-line pure-ts/immutable, pure-ts/typecast
let b = ['green'] as Color[];

// ptsl-disable-next-line
for (let i = 0; i < 10; i += 1) {
  console.log(i);
}
```

### ptsl-disable-line

```ts
let x = 0; // ptsl-disable-line pure-ts/immutable
let y = 1; // ptsl-disable-line immutable
```

## Bulk suppressions

Intended for gradual legacy codebase improvement that has too many rule violations to fix or disable at once.

Inspired by ESLint bulk suppressions, but is much simpler.

Init with

```sh
ptsl --suppress-init
```

It will create `ptsl-suppression.json` files in each folder that has `package.json` and in root folder (regardless if it has `package.json`).

These files contain per-file per-rule maximum allowed number of errors.

Subsequent

```sh
ptsl --suppress
```

run will succeed if in all typescript files the number of current rule errors is not exceeding the maximum numbers described in ptsl-suppression.json files.

Otherwise, `ptsl --suppress` run will fail - only for those files and those rules that exceeded the maximum.

To decrease the maximums (or fail if some maximums were exceeded) run

```sh
ptsl --suppress-prune
```

Useful to run before finalising each improvement commit.

In some cases you may need the opposite. To increase maximums simply reset them via running `ptsl --suppress-init` again.

## Linting JavaScript

To lint JavaScript files in addition to TypeScript, use `--js` option

```sh
ptsl --js
```
