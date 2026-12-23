# The guard

A check counts only after we have seen it fail for the expected reason. Each file in [`breaks`](breaks) is one deliberate mistake in our code. The guard plants it and demands that the named test fails with the named message.

```sh
pnpm guard                                   # all controls and breaks
pnpm guard lab/guard/breaks/NAME.patch       # one or more breaks
pnpm guard --list                            # every promise, its breaks, and what is not built
```

## Add a break

1. Make the mistake in the code, and run the test that must catch it.
2. Save it with `git diff -- FILE > lab/guard/breaks/NAME.patch`, and take the mistake out again.
3. Write these five lines above the patch, then an empty line:

```
Break: A repeated edit does not raise the floor
Promise: no-edit-twice
Rule: E4
Test: packages/core/test/refusals.test.ts > the floor forgets every number below it
Message: to deeply equal [ 4, [ 4, 5 ] ]
```

| Line      | What it holds                                                                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Break`   | The mistake, in plain words                                                                                                                                     |
| `Promise` | An id from [`promises.ts`](promises.ts)                                                                                                                         |
| `Rule`    | A rule (`E4`), a section of the rules (`rules 1`) or of the core's page (`SPEC 4`), or an issue (`#20`) when no rule covers it. Separate several with a comma   |
| `Test`    | The test file, then the name of the test, with `>` between them. A `describe` goes in between                                                                   |
| `Message` | A part of the failure on one line, at least 10 characters. Take the part with the right or the wrong value. A timeout says nothing, so give the test a real one |

- A break changes code, never a test.
- When your change moves the lines of a patch, update the patch in the same pull request.
- [`promises.ts`](promises.ts) names breaks that we still need. Use that name for the file, and the entry stops being "not built".

## What it does

It copies the checkout twice, builds both without a cache, and compares the two builds. Then the named tests must pass on the unbroken code. For each break it applies the patch in a copy, builds again without a cache if Blood code changed, and runs only the named test.

| Result            | Meaning                                                                                                                | Exit code |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | --------- |
| `caught`          | The named test failed with the named message                                                                           | 0         |
| `survived`        | The named test still passes                                                                                            | 1         |
| `another message` | It failed, but for another reason                                                                                      | 1         |
| `does not build`  | The compiler refused the break                                                                                         | 1         |
| `too slow`        | The build or the test ran longer than 3 minutes                                                                        | 1         |
| `could not run`   | The patch does not apply, the build is the same as the good one, or the test did not start. This says nothing about it | 2         |

The [`controls`](controls) are breaks with a known result, such as one that nothing catches. They run every time. If one gives another result, the guard itself is wrong and exits with 2.
