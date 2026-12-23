# Blood lint

Refuses Blood code that compiles and then gives a wrong answer, loses a change, or makes the core depend on its host. Each message says what to write instead.

```sh
vp run @sanguine.build/blood-lint#verify
```

The exit code is 0 for clean, 1 for findings and 2 for "could not run". A file that the parser cannot read is a 2.

## Rules

| Rule            | Refuses                                                                                  | Upstream                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `nested-alias`  | A call that names one value twice, once inside a nested call                             | [#917](https://github.com/anomalyco/blood/issues/917)                                                          |
| `lost-update`   | An assignment to `x` whose other side can change `x`                                     | [#1215](https://github.com/anomalyco/blood/issues/1215)                                                        |
| `mut-place`     | A change to a picked value: `if`, `match`, `loop`, `try`, `??` or a block                | [#1982](https://github.com/anomalyco/blood/issues/1982)                                                        |
| `copy-shift`    | `Vec.insert` or `Vec.remove`, unless the lint is sure that the element is not `Copy`     | [#2564](https://github.com/anomalyco/blood/issues/2564)                                                        |
| `is-binding`    | A change to a name that comes from an `is` test                                          | [#940](https://github.com/anomalyco/blood/issues/940)                                                          |
| `element-copy`  | A change to a name that got its value from another place, unless the value is surely new | [#649](https://github.com/anomalyco/blood/issues/649), [#2791](https://github.com/anomalyco/blood/issues/2791) |
| `loop-once`     | A `loop` whose body can end with a value, because it stops after one round               | [#2119](https://github.com/anomalyco/blood/issues/2119)                                                        |
| `minus-literal` | `-5i64.abs()`, which means `(-5i64).abs()`                                               | [#1740](https://github.com/anomalyco/blood/issues/1740)                                                        |
| `core-pure`     | Capabilities, `needs`, floats, tasks, channels, and names that no checked file declares  |                                                                                                                |

When the lint is not sure, it refuses and says how to write the line so that it is sure: a written type, a name of its own, `.clone()` or `move`. So it also refuses some code that is right, such as `v.push(v.len())`.

`core-pure` holds for every package. Name a package that connects the core to a host with `--host FOLDER` in the `verify` task of [`vite.config.ts`](vite.config.ts). Such a package has `ffi` in its `package.blood`. The name covers that one package, and no package inside it.

Every rule has wrong and safe files in [`examples`](examples). A rule or an example may go only after a second review.

## What it cannot see

The lint reads the syntax tree and the declared types. It does not have the types that the compiler infers.

- It knows nine patterns. It does not find a new bug in the compiler.
- It reads only the signatures of `std`. It does not see a float or a slow shift inside a `std` function.
- It does not see code that `@derive` or another generator writes.
- It does not see what the compiler or its cache makes of correct code. Our tasks build cold for that reason.

The comparison of the core with the model is the second net. It runs the built code, so it also catches a wrong answer that no rule knows.

## Search for an escape

```sh
vp run @sanguine.build/blood-lint#search --seed 1 --count 5000
```

The search writes random programs around each pattern. It changes names, spacing, nesting, locals and the results of blocks. It works out the right answer on its own, without the lint. Then it builds each program from nothing, runs it, and fails when the lint accepts a program with a wrong answer. One in four programs uses a float or a slow shift, and the lint must refuse those too. `--native` also runs each program as a native build, which needs clang. `--out FILE` keeps every program. `verify` runs a short search.

When it finds an escape, add the program to `examples`, watch the test fail, then change the rule for the whole group of programs.

## Change the Blood version

The lint reads Blood with the compiler's own parser, built from the same version as the pinned compiler. The build stops when the two versions differ.

1. Set the version and the commit of its tag in [`parser/build.ts`](parser/build.ts).
2. Build. If a `match` in [`parser/parser.blood`](parser/parser.blood) misses a new kind of syntax, add it there and decide which rules must see it.
3. Run `vp run @sanguine.build/blood-lint#probe`. It builds every example for native and WebAssembly and prints which patterns are still wrong. It needs clang for native builds.
4. Run a long search.
