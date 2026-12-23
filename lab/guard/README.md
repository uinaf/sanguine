# Deliberate breaks

Each file in [`breaks`](breaks) is one mistake in `blood/core`, as a plain patch. The lines above the patch say what is wrong, which test must fail, and what its message must contain.

```sh
node lab/guard/main.ts                                        # all breaks
node lab/guard/main.ts lab/guard/breaks/fields-are-not-sorted.patch
node lab/guard/main.ts --build lab/guard/dist                 # only build each wrong core, as <name>.wasm
```

The runner copies `blood/` to a temporary folder for each break. It never changes the checkout. The unbroken core must pass first.

| Exit code | Meaning                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| 0         | The named test failed with the named message, for every break                                                              |
| 1         | A break survived, or it was caught by another test or with another message                                                 |
| 2         | Something could not run: a patch does not apply, a core does not build, or a test file did not run. This is never "caught" |

A core change that moves the lines of a patch must update the patch in the same pull request.
