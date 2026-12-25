# AGENTS.md

Sanguine is infrastructure for canvases that people and agents edit together. [The rules](docs/rules.md) are the binding contract for saving, reconnecting, holds, undo and text. Code, tests and issues name them by number. The plan is in [the root issue](https://github.com/uinaf/sanguine/issues/1).

## Run

You need two things: Node, in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). Everything else is pinned and installed inside the checkout, `vp` too. In a new clone, run `pnpm run setup` before any command that begins with `node`.

| Command             | What it does                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm verify`       | Installs what is missing and runs every check. CI runs the same, split over three jobs          |
| `pnpm run review N` | Checks that pull request N has the review it needs. CI runs it too                              |
| `pnpm guard`        | Plants every deliberate break, and its check has to catch it. About 15 minutes. CI runs it, too |
| `pnpm lab`          | Builds Blood and starts the lab. It stops with the process that started it                      |
| `pnpm panel`        | Starts the lab with [a panel](lab/panel/README.md) that breaks it and replays a saved session   |
| `pnpm run teardown` | Stops the lab of this checkout, also after a crash. It keeps its files                          |
| `pnpm run doctor`   | Names each missing or wrong tool and how to get it                                              |
| `pnpm blood <verb>` | The pinned Blood compiler. It works only inside `blood/`                                        |
| `pnpm exec vp ...`  | Vite+: `vp check --fix`, `vp test <file>`, `vp run <task>`                                      |

- Every checkout gets its own port and its own `.sanguine/` folder. `SANGUINE_PORT` sets another port.
- Run one Blood command at a time in a checkout, and none beside `pnpm verify`. `check`, `lint` and `test --engine vm` share a store, where two at once can refuse each other with "superseded". Chain new Blood tasks with `dependsOn` in [`blood/vite.config.ts`](blood/vite.config.ts).
- Always use `pnpm blood`. Plain Blood can [link old code after an edit](https://github.com/anomalyco/blood/issues/2519), and [an old store changes the file](https://github.com/anomalyco/blood/issues/3240). So every other command gets a new store and takes it away at the end. `--db` is refused.
- Tests refuse a Blood file from another compiler or from other sources, and name the command that builds it again.
- Our tools exit with 0 for good, 1 for a problem that they found, 20 for a promise that a check found broken, and 2 when they could not run. A 2 proves nothing. `pnpm verify` ends with 1 for all of them, because `vp run` does when it runs several tasks, so read the message.

## Prove

- `pnpm verify` must be green. It finds every `*.test.ts` file by itself. A package that needs more adds a `verify` script to its `package.json`. The tests that it skips are long ones: the wide run of [the model](model/README.md) plays most of them, and `SCHEMA_FUZZ_SCALE=2` the rest.
- A check counts only after you have seen it fail for the expected reason. Say what you broke and quote the message.
- When a browser test fails, `.sanguine/evidence/` keeps what each tab saw, what went over the wire and what the file had. CI keeps it as `browser-evidence`.
- Take expected results from the rules, a specification or real input and output, never from the code under test.

### Which check proves which change

`pnpm verify` runs all of them except the guard, which CI runs beside it. While you work, run the one that fits.

| You change                                       | Proven by                                                                         | Run                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Messages: `proto/`, `tools/schema/`              | Random, damaged and oversized messages through the codec                          | `pnpm exec vp test tools/schema`                                                        |
| The lab, setup, doctor, licenses: `tools/`       | The real commands in temporary checkouts                                          | `pnpm exec vp test tools/test`                                                          |
| Reviews and signatures: `tools/review.ts`        | A real Git repository and a stand-in for GitHub                                   | `pnpm exec vp test tools/test`                                                          |
| A check, or code that a deliberate break names   | [The guard](lab/guard/README.md) plants each break                                | `pnpm guard`                                                                            |
| The rules of the Blood lint: `tools/blood-lint/` | Small Blood files with each forbidden form                                        | `pnpm exec vp test tools/blood-lint`                                                    |
| The core: `blood/`                               | Examples from [`SPEC.md`](model/SPEC.md) and [a model](model/README.md) beside it | `pnpm exec vp test packages/core`, then `pnpm exec vp run @sanguine.build/model#verify` |
| The room: `packages/room/`                       | The shipped room with the real core, a SQLite file and a clock of the test        | `pnpm exec vp test packages/room`                                                       |
| The client: `packages/client/`                   | The shipped client with the real core and a clock of the test                     | `pnpm exec vp test packages/client`                                                     |
| React: `packages/react/`                         | The shipped hooks with the real client and core, in a page without a browser      | `pnpm exec vp test packages/react`                                                      |
| A journal: `packages/journal/`                   | [One suite](packages/journal/README.md) for every journal, on SQLite and Postgres | `pnpm exec vp test packages/journal`                                                    |
| Artifacts: `packages/artifacts/`                 | A pinned entry, odd trees, a process that is killed, and what a power cut takes   | `pnpm exec vp test packages/artifacts`                                                  |
| Packing: `package.json`, `tools/pack/`           | All packages in an empty folder, on the oldest Node that works, ours and Bun      | `pnpm exec vp test tools/pack`                                                          |
| What a person sees                               | A real browser, a real server and SQLite                                          | `pnpm exec vp test lab/test`                                                            |
| Reconnects, kills, late answers                  | [Generated stories](lab/sim/README.md), each from one seed                        | `node lab/sim/main.ts`, then `pnpm exec vp test lab/sim`                                |
| The panel: `lab/panel/`                          | Each button and each command, in a real browser                                   | `pnpm exec vp test lab/panel`                                                           |
| Rules about two events at once                   | [A model of the protocol](model/protocol/README.md) that visits every order       | `pnpm exec vp test model/protocol`                                                      |
| Work: messages, syncs, rows, allocations         | [Counts](lab/bench/README.md) of seven workloads                                  | `pnpm exec vp run @sanguine.build/bench#verify`                                         |
| Speed and memory                                 | Two builds that take turns                                                        | `node lab/bench/time/main.ts main`                                                      |

`pnpm guard --list` shows every promise, the deliberate break for it, and what is not built. Add a break with the check that you add. A test refuses a break when no command here names the file of its check, or a folder or package around it. It does not see that a wider row hides a missing one, or that a package has no `verify`.

### Which change needs a timed run

When a change touches one of these, time it against `main` before it merges. [The bench](lab/bench/README.md#time-two-builds-against-each-other) says how to run it and what each answer means.

- The `.blood` files in `blood/core`, `blood/schema` or `blood/wasm`, and the recipe that builds them: `built.ts`, `build.ts` and `blood.ts` in `tools/`.
- `packages/` without its tests, the generated codec in `proto/gen`, the runtime code in `proto/ts`, and `proto/package.json`.
- The version or an archive of Blood or of its WASI toolchain, the version of `ws`, or of what a package in `packages/` depends on.
- Any number in [`budget.json`](lab/bench/budget.json) that gets larger.

Post the report as a comment, and put a line `Timed: LINK` into the text of the pull request. If the change needs no run, write `Not timed, because REASON` instead. `pnpm run review` asks for one of the two, with [the same list](tools/timed-policy.ts). The old build of the report must have the code of the place where your branch left `main`. A later change of such a file makes the report old. A clean merge of `main` keeps it, also when `main` changed such a file, so nobody has timed the two together. The check shows the answer in the summary of the job and does not judge it: whoever merges reads the report or the reason.

Docs, tests, the lab page and the rest of `tools/` need none. Compare with the commit where your branch left `main`. When it does not run with the present bench, the run says so instead of giving an answer, and then you merge today's `main` first. A new Node cannot be timed, because both builds run on the same one: read what changes in the counts of `verify`, and do not compare times from before and after.

### What the lab covers

| Exercised                                                                                                                                                                                                                                                       | Replaced                                                                                                         | Not tested                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The pinned Blood compiler and its WebAssembly file. Processes, ports and files of two checkouts. The TypeScript codec. The core, beside a model. Real tabs of one browser, a real server, `kill -9` and SQLite. The shipped loops on bad days, in the simulator | Downloads in the setup tests: a local server. In the simulator: the clock, the network, the disk and each device | Another browser, a cut network between real computers, power loss, Linux on ARM, a fresh clone on a Mac |

## Deliver

- One issue, one branch, one pull request. Short [Conventional Commits](https://www.conventionalcommits.org), signed. Squash merge.
- GitHub merges a pull request only when it accepts the signature of every commit. `verify` fails early and names the others. Then put the same content into a signed commit on a new branch from `main`, and open a new pull request.
- Get the reviews before you open the pull request, so that a finding does not cost another run of CI. When `pnpm verify` is green, commit and start them on that commit at the same time: `greptile review --agent`, and for a guarded file also the reviewer from another model family. Fix all findings together, then review again. After the third round, open the pull request and name what is left. When Greptile is not installed or not signed in, go on without it and say so in the text.
- Do a timed run before you open it, too. Right after you open it, the reviewer posts the review as a comment and you post the report. One edit of the text then adds both links, because every edit starts CI again.
- Merge `main` into your branch only to solve a conflict or to get something that you need.
- Before a pull request merges, try it together with today's `main` in another worktree: `pnpm exec vp check` and the tests of what both sides changed. Two changes can break each other without a conflict, and CI does not show it when it ran before the other one landed. If they do, merge `main` into your branch and repair it there.
- Merge your own pull request when it has no guarded file, or when the rules below let you. Every finding is fixed or answered, and the run after your last edit has started. Then turn on auto-merge with `gh pr merge --auto --squash`. GitHub merges when `verify` is green, and that includes the deliberate breaks.
- A change to a guarded file needs a reviewer from another model family. Start one yourself. Which files are guarded stands below.
- After that review says ready, merge the pull request yourself when all its guarded files are in `.github/`, in `tools/` or at the root of the repository. This guide and the review check (`tools/review.ts`, `tools/review-policy.ts` and their tests) are not among these.
- The lead merges every other pull request with a guarded file. The lead is the agent that plans and coordinates the work. When nobody leads, the author merges it after the review. The lead also gets the missing review for open pull requests from others, and merges them.
- A pull request that needs this review has a line `Review: LINK` in its text, with the link to the comment of that reviewer. The last line of the text is the signature of the author's agent with its model, or "Written by a person".
- The comment of the reviewer has one line `Reviewed: FULL_COMMIT_ID` and one line `Verdict: ready` or `Verdict: changes needed`. Its last line is the signature of the reviewer's agent with its model. Only the newest linked review decides. After "changes needed", link a newer one that says ready. If the findings need no change, answer them in a newer comment with the line `Settles: LINK_OF_THE_REVIEW`, and put `Settled: LINK_OF_THE_ANSWER` under the `Review:` line.
- A clean merge of `main` keeps the review. A later change of a guarded file, or a conflict that you fix in one, cancels it. So does a rebase or any rewrite that removes the reviewed commit, even with the same content: merge `main` instead, or ask for a new review.
- A file is guarded when the answer to one of two questions is yes. Does it say what must hold: the rules, this guide, a schema, a limit, access? Or does it decide what is checked and what counts as passed: the model, the guard, the simulator, the bench, most of `tools/`, CI? A README in such a folder counts too, because agents obey it. Everything else needs no such review: tests hold the product, and the deliberate breaks hold the tests. Only four things that never ship are free as well: the origin checks of the lab and of the panel, the film limits of the panel, and how long both wait for a start.
- [`tools/review-policy.ts`](tools/review-policy.ts) has the patterns. A file or folder named `access`, `budget`, `limits`, `memory` or `sizes` is guarded everywhere. So put access code, a limit, or how long and how often something waits or tries again, in one with such a name. The code that hosts the frames of artifacts goes into `packages/frames`, which is guarded as a whole. No check finds a limit that stands elsewhere, so a reviewer looks for one.
- `verify` proves that such a comment was there when it ran. It does not prove who wrote it, because agents share one account. It runs again when the text of the pull request changes, but not when a comment does. For about a minute after such an edit, GitHub still shows the old result, so wait for the new run. A pull request can also change the check itself. So whoever merges opens the link and reads every change to CI.
- Never force-push, skip a check or weaken one to make it pass.
- The repository is public. Keep host names, private paths, costs and credentials out of it.
- A new dependency needs a license on the list in [`tools/license-policy.ts`](tools/license-policy.ts).
