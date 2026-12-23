# AGENTS.md

Sanguine is infrastructure for canvases that people and agents edit together. [The rules](docs/rules.md) are the binding contract for saving, reconnecting, holds, undo and text. Code, tests and issues name them by number. The plan is in [the root issue](https://github.com/uinaf/sanguine/issues/1).

## Run

You need two things: Node, in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). Everything else is pinned and installed inside the checkout, `vp` too.

| Command             | What it does                                                               |
| ------------------- | -------------------------------------------------------------------------- |
| `pnpm verify`       | Installs what is missing and runs every check. CI runs the same            |
| `pnpm lab`          | Builds Blood and starts the lab. It stops with the process that started it |
| `pnpm run teardown` | Stops the lab of this checkout, also after a crash. It keeps its files     |
| `pnpm run doctor`   | Names each missing or wrong tool and how to get it                         |
| `pnpm blood <verb>` | The pinned Blood compiler. It works only inside `blood/`                   |
| `pnpm exec vp ...`  | Vite+: `vp check --fix`, `vp test <file>`, `vp run <task>`                 |

- Every checkout gets its own port and its own `.sanguine/` folder. `SANGUINE_PORT` sets another port.
- Run one Blood command at a time in a checkout, and none beside `pnpm verify`. They share a store, and two at once can refuse each other with "superseded". Chain new Blood tasks with `dependsOn` in [`blood/vite.config.ts`](blood/vite.config.ts).
- Always use `pnpm blood`. Plain Blood 0.0.20 can [link old code after an edit](https://github.com/anomalyco/blood/issues/2519). Our command builds cold for everything except `check`, `lint` and `test --engine vm`.
- Our tools exit with 0 for good, 1 for a problem that they found, and 2 when they could not run. A 2 proves nothing.

## Prove

- `pnpm verify` must be green. It finds every `*.test.ts` file by itself. A package that needs more adds a `verify` script to its `package.json`.
- A check counts only after you have seen it fail for the expected reason. Say what you broke and quote the message.
- When a browser test fails, `.sanguine/evidence/` keeps what each tab saw, what went over the wire and what the file had. CI keeps it as `browser-evidence`.
- Take expected results from the rules, a specification or real input and output, never from the code under test.

<!-- Issue #29 adds two tables here: which check proves which kind of change, and which deliberate break each check must catch. -->

## Deliver

- One issue, one branch, one pull request. Short [Conventional Commits](https://www.conventionalcommits.org), signed. Squash merge.
- Merge your own pull request when `verify` is green, the deliberate breaks still fail and every review finding is fixed or answered.
- Do not merge your own change to the model, the rules, deliberate breaks, limits, budgets, CI, access or release code, or to a check that guards them. A reviewer from another model family reads it, and the lead merges it.
- Never force-push, skip a check or weaken one to make it pass.
- The repository is public. Keep host names, private paths, costs and credentials out of it.
- A new dependency needs a license on the list in [`tools/license-policy.ts`](tools/license-policy.ts).
