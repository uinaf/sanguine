# The guard

Each file in [`breaks`](breaks) is a deliberate mistake in our code. The guard plants it in a copy of the checkout. The test that the file names must pass without the mistake, and fail with an assertion with it.

```sh
pnpm guard                                # everything
pnpm guard --part 1/3                     # first of three parts, with all controls
pnpm guard lab/guard/breaks/NAME.patch    # one or more breaks
pnpm guard --list                         # every promise with its breaks
pnpm guard --page                         # writes docs/promises.md
```

A named run checks only the patches you give it. It skips the controls and the check for promises without a break. Use the full guard when you change how it judges results or cannot tell which breaks depend on a shared helper.

After merges to main and before a release, three jobs of the [full checks](../../.github/workflows/full.yml) divide the breaks in filename order. The first takes breaks 1, 4, 7 and so on. Every job reports unreadable files and missing breaks and runs all controls. Only the job that plants a patch checks whether it fits.

## Add a break

Make the mistake, save `git diff -- FILE` as `breaks/NAME.patch`, and take the mistake out again. Write this above the patch, then an empty line:

```
Break: A repeated edit does not raise the floor
Promise: no-edit-twice
Rule: E4
Test: packages/core/test/refusals.test.ts > the floor forgets every number below it
```

- `Promise` is an id from [`promises.ts`](promises.ts). Each promise there needs a break.
- Run `pnpm guard --page` afterwards. A test fails while [the page](../../docs/promises.md) is old.
- A rule without a kept break needs a line in [`seen.ts`](seen.ts). Take the rule out, and name a test that fails.
- `Rule` is a rule (`E4`), a section (`rules 1`, `SPEC 4`) or an issue (`#20`).
- `Script: FILE OPTIONS` can replace `Test`. The script calls `reportResult` from [`result.ts`](result.ts) once and ends with its code.
- A break changes only code that we ship, or what its promise names in `alsoIn`.
- Line numbers do not matter. The old lines must stand exactly once in the file. `git diff -U10` keeps more lines around a place that looks like another.

## Results

| Exit code | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| 0         | Every break was caught                                                                 |
| 1         | One survived, crashed, did not build or took longer than 3 minutes                     |
| 2         | Could not run: a patch does not fit, or its test fails without it. This proves nothing |

The [`controls`](controls) are breaks of a small [`sample`](sample) with a known result.
