# Blood lint

Refuses Blood code that compiles and then gives a wrong answer, loses a change, or makes the core depend on its host. Each message says what to write instead.

```sh
vp run @sanguine.build/blood-lint#verify
```

The exit code is 0 for clean, 1 for findings and 2 for "could not run". A file that the parser cannot read is a 2.

## Rules

| Rule            | Refuses                                                                            | Upstream                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `nested-alias`  | A call that names one value twice, once inside a nested call                       | [#917](https://github.com/anomalyco/blood/issues/917)                                                          |
| `lost-update`   | `x.a += ...` when the right side can change `x`                                    | [#1215](https://github.com/anomalyco/blood/issues/1215)                                                        |
| `mut-place`     | `mut` before `if`, `match`, `loop`, `try`, `??` or a block                         | [#1982](https://github.com/anomalyco/blood/issues/1982)                                                        |
| `copy-shift`    | `Vec.insert` or `Vec.remove` on a `Copy` element, or on one the lint cannot name   | [#2564](https://github.com/anomalyco/blood/issues/2564)                                                        |
| `is-binding`    | A change to a name that comes from an `is` test                                    | [#940](https://github.com/anomalyco/blood/issues/940)                                                          |
| `element-copy`  | A change to a silent copy, as in `let p = v[i]` or `let p = if x { a } else { b }` | [#649](https://github.com/anomalyco/blood/issues/649), [#2791](https://github.com/anomalyco/blood/issues/2791) |
| `loop-once`     | A `loop` whose body ends with a value, because it stops after one round            | [#2119](https://github.com/anomalyco/blood/issues/2119)                                                        |
| `minus-literal` | `-5i64.abs()`, which means `(-5i64).abs()`                                         | [#1740](https://github.com/anomalyco/blood/issues/1740)                                                        |
| `core-pure`     | Capabilities, `needs`, floats, tasks and channels                                  |                                                                                                                |

`core-pure` holds for every package. Name a package that is not part of the core with `--host FOLDER` in the `verify` task of [`vite.config.ts`](vite.config.ts).

Every rule has wrong and safe files in [`examples`](examples). A rule or an example may go only after a second review.

## Change the Blood version

The lint reads Blood with the compiler's own parser, built from the same version as the pinned compiler. The build stops when the two versions differ.

1. Set the version and the commit of its tag in [`parser/build.ts`](parser/build.ts).
2. Build. If a `match` in [`parser/parser.blood`](parser/parser.blood) misses a new kind of syntax, add it there and decide which rules must see it.
3. Run `vp run @sanguine.build/blood-lint#probe`. It builds every example for native and WebAssembly and prints which patterns are still wrong. It needs clang for native builds.
