# The guard

A check counts only after we have seen it fail for the expected reason. Each file in [`breaks`](breaks) is one deliberate mistake in our code, a break. The guard plants it and demands that the named check fails with the recorded values.

The guard protects against honest mistakes, not against someone who wants to cheat.

```sh
pnpm guard                                   # all controls and breaks
pnpm guard lab/guard/breaks/NAME.patch       # one or more breaks
pnpm guard --list                            # every promise, its breaks, and what is not built
```

## Add a break

1. Make the mistake in the code, and run the test that must catch it.
2. Save it with `git diff -- FILE > lab/guard/breaks/NAME.patch`, and take the mistake out again.
3. Write these six lines above the patch, then an empty line:

```
Break: A repeated edit does not raise the floor
Promise: no-edit-twice
Rule: E4
Test: packages/core/test/refusals.test.ts > the floor forgets every number below it
Expected: assertion 2, [0]: 4,
Got: 1,
```

4. If the name was under `planned` in [`promises.ts`](promises.ts), take it out there. If its promise says `isPlanned`, take that out too. No other list needs the name.
5. Run `pnpm guard` with the file. If the values differ, it prints the right two lines. Copy them only if they show your mistake.

| Line       | What it holds                                                                                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Break`    | The mistake, in plain words                                                                                                                                                                         |
| `Promise`  | An id from [`promises.ts`](promises.ts)                                                                                                                                                             |
| `Rule`     | A rule (`E4`), a section of the rules (`rules 1`) or of [`SPEC.md`](../../model/SPEC.md) (`SPEC 4`), or an issue (`#20`) when no rule covers it. Separate several with a comma                      |
| `Test`     | The test file, then the name of the test, with `>` between them. A `describe` goes in between                                                                                                       |
| `Script`   | Instead of `Test`: a script and its options, such as `lab/sim/main.ts --short`                                                                                                                      |
| `Expected` | The number of the assertion in the test, the place of the difference inside the value, and what the assertion wanted there. Several lines are cut to the part from the first to the last difference |
| `Got`      | What it got instead, cut in the same way. After 200 characters, a fingerprint stands for the rest                                                                                                   |

- A break changes only code that we ship. `promises.ts` says where that is. If a promise is about a tool, its `alsoIn` names the tool, and only the breaks of that promise may change it. No break may change its own check.
- The assertion must fail in the test itself, not in a hook such as `beforeEach`. Write it with `expect`, imported or from the test's own arguments, and await each one before the next. The guard counts an assertion only with proof that it ran in turn: its stack must lead back to the test. So it refuses assertions that run at once or in a timer, also in a helper, and it refuses `assert` and `expect.soft`, because another assertion could fail in the place of yours. If the work runs at once, collect the results first, then expect them in order. Inside `vi.waitFor` and `vi.waitUntil` you may use `expect`, if nothing else waits or asserts meanwhile. The guard does not see a `Promise.race`, so keep assertions out of one.
- The two values are compared exactly, so they must be the same in every run. Compare a name, not a path, a port or a time.
- Two breaks cannot have the same check and the same values, because nobody could tell them apart.
- `true` against `false` and a value that the test runner shortened are refused, because they do not show what went wrong.
- A crash, a thrown error and a timeout never count. If a mistake shows only as one of them, let the test turn it into a value and compare that.
- A patch is a plain change of files, as `git diff` writes it. It creates, deletes and renames no file. A patch with the line `\ No newline at end of file` is refused.

## Where a break goes

A break has its place by its lines. The line numbers in the patch decide nothing, so nobody updates them. The guard and [the simulator](../sim/README.md#deliberate-breaks) use the same function, [`place.ts`](place.ts).

- Each part of the patch goes where the lines that it removes, with all lines around them in the patch, stand exactly once in the file. For a part that only adds lines, the lines around them decide alone. Each part needs at least one line around it, if it does not change the whole file. The parts must keep their order and share no line.
- When the lines stand nowhere, or more than once, the break is refused with the reason, also when its number fits. A mistake that the code already has is refused too.
- `verify` looks for the place of every break: `pnpm exec vp test lab/guard/test/place.test.ts` names all that have none.

Then a person decides: make the patch again when the mistake still makes sense, or remove it as described below. For a place that looks like another one, use `git diff -U10`, which keeps more lines around it.

The guard compares with no earlier commit. So when one pull request takes away the old place of a break and adds the same lines elsewhere in that file, the break goes there, and no line of a patch shows it. It must still fail its check with the same two values. Over several pull requests this cannot happen while each one passes the guard: the break has two places after one of them, or none.

## The main demo

`pnpm exec vp test lab/test/board.test.ts` plays the nine steps of the main demo ([#19](https://github.com/uinaf/sanguine/issues/19)) until the first thing that is not as it must be. It prints how far it got, such as `main demo: 1 of 9`.

[`main-demo.ts`](main-demo.ts) holds that number and the exact message of the next step. The test fails when the demo gets less far, further, or says something else. So whoever builds the next step moves the mark in the same pull request.

The same file lists the breaks that each step must catch. [A test](test/main-demo.test.ts) refuses a mark that has reached a step while one of its breaks is still planned, or is caught by another test and not by the demo. In [the steps](../test/main-demo.ts), each `missing` is a comparison that nobody can write yet. Put the comparison in its place: without it, the demo does not catch the break, and the mark cannot move.

## Take protection away

The guard cannot miss a file that is gone. So `pnpm run review`, which CI runs for each pull request, compares the breaks with those that the branch started from. It fails until the text of the pull request has one line for each loss, with a reason:

```
Removed break: NAME, because REASON
Moved break: NAME, because REASON
```

- A deleted or renamed break or control is removed. A break with another `Promise` than before is moved.
- The lines must stand before any HTML or code block. After that, they do not count.

The guard also refuses a promise without a break, unless [`promises.ts`](promises.ts) says `isPlanned: true` for it. A promise that has a break must not say so. When a pull request deletes a whole promise, only the `Removed break:` lines and the diff of `promises.ts` show it, so a reviewer must look there.

## A check that is not a test

A script calls `reportResult` from [`result.ts`](result.ts) exactly once, and ends with the exit code that it returns:

```ts
process.exitCode = await reportResult(
  same
    ? { passed: true, promise: "same-canvas" }
    : { passed: false, promise: "same-canvas", expected: "card A at 3", got: "card A at 4" },
);
```

It names the promise of the break. The code is 0 when the promise holds and 20 when it is broken. No result, two results or any other code, such as the 1 of a crash, does not count.

For the core, `Script: model/src/guard.ts PROMISE SEED` compares it with [the model](../../model/README.md) in one sequence that `verify` also runs. Use it for a mistake that no test of the core catches.

## What it does

1. It reads every file in `breaks` and `controls`, and refuses one with an unknown promise or rule, or one that is still planned. Then it takes its part of them.
2. It copies the checkout, builds it twice without a cache, and compares the two builds.
3. For each break it runs only the named check on the unbroken code, in a new copy. It must pass.
4. It applies the patch in another new copy. If Blood code changed, it asks the compiler which programs hold that package, and builds only those again, without a cache. If that is unclear, it builds all. The new build must differ from the good one. It checks the types only of the packages that the break touches.
5. It runs exactly the same check there, and compares the two values.

Each copy has its own home and temporary folder, and no variable that begins with `SANGUINE_`. Only the installed packages, the compilers and the browser are shared. The guard takes away the right to write to its copy of the first two, and stops with 2 if any shared file changed.

Root can write anywhere, so as root the guard runs one job and refuses more. On a machine where you are root, run it as a normal user, in a clone that this user can reach. `/root` is closed to it, `/srv` is not:

```sh
useradd --create-home guard && chown -R guard . && su guard -c "pnpm install --force && pnpm guard"
```

| Result           | Meaning                                                                                                                                                                                                                                    | Exit code |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `caught`         | An assertion of the named check failed with the recorded values                                                                                                                                                                            | 0         |
| `survived`       | The check still passes                                                                                                                                                                                                                     | 1         |
| `other values`   | The assertion failed, but with other values                                                                                                                                                                                                | 1         |
| `another reason` | It failed in another way: a thrown error, a timeout, a missing tool, a crash, or more than one failure                                                                                                                                     | 1         |
| `does not build` | The Blood compiler or the type check refused it                                                                                                                                                                                            | 1         |
| `too slow`       | The build or the check ran longer than 3 minutes                                                                                                                                                                                           | 1         |
| `could not run`  | The patch does not fit or changes other code than we ship, the build is the same as the good one, the check fails without the break, the failed assertion is in a hook or has no number, or nothing proves that the assertions ran in turn | 2         |

The [`controls`](controls) are breaks of a small [`sample`](sample) with a known result, such as one that nothing catches. They run every time, and prove nothing about our promises. If one gives another result, the guard itself is wrong and stops with 2.
