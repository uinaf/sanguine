# The model

A small, slow core in TypeScript, written from [SPEC.md](./SPEC.md). It never ships. `compare` sends the same inputs to it and to another core, and compares every output and all three copies after every input. It also asks both what changed, joins the pages of the answer, and keeps a view of its own from these answers alone, as a host does. That view must always be the shown copy.

For snapshots, both give their parts while edits go on, and each part must hold what the confirmed copy held at the first one. New cores open from the parts of the model, also from damaged ones, and cores compare them. Where a core cuts a snapshot is free, so only the joined parts count.

```sh
pnpm run prelab                                                # builds the Blood core
node model/src/main.ts --core model/src/blood.ts               # 300 sequences and every fixed case
node model/src/main.ts --core model/src/blood.ts --seed 5000001 --sequences 3000
```

Each worker loads its own model and core. To limit memory use, the checker starts at most four workers by default, fewer on machines with fewer processors. Use `--jobs 1` to run one check at a time. `--sequences 0` still runs every fixed case.

`pnpm verify` runs every fixed case and [30 sequences](./src/verify-range.ts) against [the Blood core](./src/blood.ts). It fails when a listed case does not occur in them. [The guard](../lab/guard/README.md) plants mistakes in the Blood core that this comparison has to catch. After a change of the generator, choose a new range when a listed case no longer occurs.

CI divides the same seeds and fixed cases among five jobs. Each rejects differences and unreachable cases. The required `verify` job checks all five reports together for duplicate or missing inputs and gaps in coverage.

The wide run takes 4,000 new sequences. [A workflow](../.github/workflows/daily.yml) runs it once a day, and the first 1,000 of the same sequences on ARM. After every change of the core, run `pnpm exec vp run @sanguine.build/model#verify`. For a risky one, start the wide run by hand too. It takes about 40 minutes on 4 cores:

```sh
pnpm exec vp run @sanguine.build/model#wide
```

`--core` takes a module that exports `openCore(): Core`. Here `Core` has one function, `step(input: Uint8Array): Uint8Array`. The run exits with 1 for a difference and also for a case that never occurred, because it proves nothing about that case. It prints the first failing seed, the shortest sequence that still gives the same wrong value, and a command that replays it from the root of the checkout. If a shorter one gives another wrong value at the same place, it prints that one too, because it can be another mistake.

The last lines say how many sequences and fixed cases passed. Name the commit of this folder and the commit of the core when you report a run.

A core that never opens or never ends an input also never ends the run. Give the run a time limit from outside.

## When it finds a difference

[SPEC.md](./SPEC.md) decides who is right. Find the sentence first. If no sentence decides it, `SPEC.md` has a gap: change it first, then the core and the model.

- `differs`: both answered, and one of them is wrong.
- `breaks a rule`: the output is wrong without any model, such as an unknown field, a client twice on a page, an empty page of `changes` that says more, or a broken promise of section 9.
- `stops`: the core gave no output. A deliberate break never counts as caught by this.

## What both sides share

A mistake in one of these can hide, because it is the same on both sides.

| Shared                                                                                                                                  | What a mistake there would hide                                                           | What else checks it                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The schema: field numbers, enum numbers and limits                                                                                      | A wrong limit or number that both follow                                                  | Review of [the schema](../proto/v1/sanguine.proto), and the bounds in [the codec tests](../tools/schema/test)                         |
| The TypeScript codec, which writes every input and reads every output                                                                   | An output that it reads wrongly                                                           | [The codec tests](../tools/schema/test) compare it with protobufjs                                                                    |
| The entry decoder, which forgives an unknown field because it reads the log                                                             | An unknown field that a core writes into an entry                                         | [The strict reader](../tools/schema/strict) looks at the bytes of every output before anything decodes them                           |
| The size helpers in [`document.ts`](./src/document.ts): the model, the generator, the fixed cases, the damage and the coverage use them | A wrong size formula: the cases at a limit would then be at a wrong place too             | The Blood core has its own formula. Only a run against it can show it                                                                 |
| `SPEC.md`                                                                                                                               | A rule that is wrong or missing in it                                                     | Section 10 of it has worked examples from [the rules](../docs/rules.md). `examples.test.ts` holds the model to them, value by value   |
| The generator, which looks at the model to choose inputs                                                                                | A state that it never makes                                                               | A run fails when a listed case never occurred. The fixed cases do not depend on the generator. A case that nobody listed stays hidden |
| The log and the damaged entries, made by the runner from the model                                                                      | A wrong log that both load                                                                | Entries that a core stores are also loaded into a new one of the same core (`reload` in [`invariants.ts`](./src/invariants.ts))       |
| The comparison: `findDifference`, the page readers, the host and the runner                                                             | A difference that it does not see                                                         | `judge.test.ts`, and the deliberate breaks of the Blood core with `Script: model/src/guard.ts`                                        |
| Digests that the generator makes up                                                                                                     | A client that computes a digest wrongly. No core computes one, so neither side can notice | Nothing here. It belongs to the tests of the client                                                                                   |

The Blood core has its own code for the byte order, UTF-8 and numbers.
