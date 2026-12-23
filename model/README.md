# The model

A small, slow core in TypeScript, written from [SPEC.md](./SPEC.md). It never ships. `compare` sends the same inputs to it and to another core, and compares every output and all three copies after every input.

```sh
node model/src/main.ts --core <file> --seed 1 --sequences 300
```

`<file>` is a module that exports `openCore(): Core`, where `Core` has one function, `step(input: Uint8Array): Uint8Array`. The run exits with 1 for a difference and also for a case that never occurred, because it proves nothing about that case. It prints the first failing seed, the shortest sequence that fails in the same way, and a command that replays it.

A core that never ends an input also never ends the run. Give the run a time limit from outside.

**The Blood core is not wired in yet.** `verify` only compares the model with the fixture in [`test/fixture-core.ts`](./test/fixture-core.ts). The run against Blood joins `verify` when that core is on `main`.

## When it finds a difference

[SPEC.md](./SPEC.md) decides who is right. Find the sentence first. If no sentence decides it, the page has a gap: change the page, then the core and the model.

- `differs`: both answered, and one of them is wrong.
- `breaks a rule`: the output is wrong without any model, such as an unknown field, a client twice on a page, or a broken promise of section 9.
- `stops`: the core gave no output. A planted break never counts as caught by this.

## What both sides share

A mistake in one of these can hide, because it is the same on both sides.

| Shared                                                                | What a mistake there would hide                                                           | What else checks it                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The schema: field numbers, enum numbers and limits                    | A wrong limit or number that both follow                                                  | Review of [the schema](../proto/v1/sanguine.proto), and the bounds in [the codec tests](../tools/schema/test)                               |
| The TypeScript codec, which writes every input and reads every output | An output that it reads wrongly, or an unknown part that it does not report               | [The codec tests](../tools/schema/test) compare it with protobufjs. [`judge.test.ts`](./test/judge.test.ts) changes single bytes of outputs |
| `SPEC.md`                                                             | A rule that is wrong or missing on the page                                               | Section 10 of the page has worked examples from [the rules](../docs/rules.md). `examples.test.ts` holds the model to them, value by value   |
| The generator, which looks at the model to choose inputs              | A state that it never makes                                                               | A run fails when a listed case never occurred. The fixed cases do not depend on the generator. A case that nobody listed stays hidden       |
| The log and the damaged entries, made by the runner from the model    | A wrong log that both load                                                                | Entries that a core stores are also loaded into a new one of the same core (`reload` in [`invariants.ts`](./src/invariants.ts))             |
| The comparison: `findDifference`, the page reader and the runner      | A difference that it does not see                                                         | `judge.test.ts`, and the planted breaks in [`expected.ts`](./test/expected.ts), each with the one mismatch that it must give                |
| Digests that the generator makes up                                   | A client that computes a digest wrongly. No core computes one, so neither side can notice | Nothing here. It belongs to the tests of the client                                                                                         |

With the fixture, both sides also run on Node: the same byte order, the same UTF-8 and the same numbers. The fixture has its own size formula, but not its own `Buffer`. The Blood core has its own code for all of this, so only the run against Blood proves these.

[`fixture-core.ts`](./test/fixture-core.ts) comes from the same authors as the model. It shows that the comparison works. It does not show that the page is understood correctly.
