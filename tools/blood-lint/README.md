# Blood lint

Refuses Blood code that compiles and then gives a wrong answer or loses a change. Each message says what to write instead.

```sh
pnpm exec vp run @sanguine.build/blood-lint#verify
```

The exit code is 0 for clean, 1 for findings and 2 for "could not run". A file that the parser cannot read is a 2.

## Rules

| Rule           | Refuses                                                                                                                                 | Upstream                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `nested-alias` | A call that names one value twice, once inside a nested call                                                                            | [#917](https://github.com/anomalyco/blood/issues/917)                                                          |
| `lost-update`  | An assignment to `x` whose other side can change `x`                                                                                    | [#1215](https://github.com/anomalyco/blood/issues/1215)                                                        |
| `mut-place`    | `mut` before `if`, `match`, `loop` or a block, also when it is harmless. A change to what `try`, `??` or a new tuple gives              | [#1982](https://github.com/anomalyco/blood/issues/1982)                                                        |
| `is-binding`   | A change to a name that comes from an `is` test                                                                                         | [#940](https://github.com/anomalyco/blood/issues/940)                                                          |
| `element-copy` | A value that is not plainly new, as soon as code stores, returns, moves or changes it                                                   | [#649](https://github.com/anomalyco/blood/issues/649), [#6929](https://github.com/anomalyco/blood/issues/6929) |
| `lost-change`  | A change to a copy that code asked for by name, such as `.get_cloned(k)`, `.to_vec()` or `.clone()`, when nobody uses the copy after it |                                                                                                                |

Blood refuses most changes to a name from an `is` test itself since 0.0.22. `is-binding` stays for the ones that it lets through, such as `let first = cards[0]` and then `if first is .Some(c) { c.x = 8 }`. It also refuses a fresh local, which is safe: write `if move maybe is .Some(c)`, or test the call itself.

When the lint is not sure, it refuses and says how to write the line so that it is sure: a written type, a name of its own, `.clone()` or `move`. So it also refuses some code that is right, such as `v.push(v.len())`.

Every rule has wrong and safe files in [`examples`](examples). The line `// right:` gives the answer that the program means. When a rule or an example goes, the pull request says why.

### Copies

Blood copies a value out of a list, a field or a parameter without a word. A change then reaches only the copy. The lint does not follow such a copy. It lets code read it, and refuses everything else.

A value is plainly new when it is a literal, the result of a call, or a local value that `move` hands over. Numbers are free. Code may store and return other `Copy` types too, such as a struct with `@derive(Copy)`, an array or a tuple of numbers, but it cannot change a part of a silent copy.

| To do this                      | Write this                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| Read an element                 | `let cell = cells[k]`                                                                            |
| Change an element               | `cells[k].n = 8`                                                                                 |
| Change a part of a `Copy` value | `spots[k].x = 8`, or `spots[k] = Spot { x: 8, ..spots[k] }`                                      |
| Change a copy and store it      | `let .Some(card) = cards.get_cloned(k) else { ... }`, `card.x = 8`, `cards.insert(k, move card)` |
| Keep a copy on purpose          | `cells[k].clone()`. The lint offers no other form.                                               |
| Hand a local value over         | `Named { cell: move cell }`                                                                      |
| Take the parts of a value out   | `match move first { ... }` or `let .Some(cell) = move first ...`                                 |

### Packages

The lint checks every member that `workspace.blood` names, whatever the folder is called, and stops with a 2 when it cannot.

## What it cannot see

The lint reads the syntax tree and the declared types. It does not have the types that the compiler infers.

- A copy by name can still lose a change when code uses the copy afterwards, but only to read it. [#127](https://github.com/uinaf/sanguine/issues/127) keeps the list of the forms that pass.
- It knows six patterns. It does not find a new bug in the compiler.
- It reads only the signatures of `std`. It does not see a hidden copy inside a `std` function.
- It does not see code that `@derive` or another generator writes.
- It does not see what the compiler or its cache makes of correct code. Our tasks build cold for that reason.

The comparison of the core with the model is the second net. It runs the built code, so it also catches a wrong answer that no rule knows.

## Change the Blood version

The lint reads Blood with the compiler's own parser, built from the same source as the pinned compiler.

1. Set the version in [`blood/workspace.blood`](../../blood/workspace.blood), and the commit of its tag and the three tree ids in [`blood-source.ts`](../blood-source.ts). In a clone of Blood, `git rev-parse COMMIT:std` gives the id of `std`.
2. Build. If a `match` in [`parser/parser.blood`](parser/parser.blood) misses a new kind of syntax, add it there and decide which rules must see it.
3. Run the tests of the lint.
