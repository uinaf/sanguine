# AGENTS.md

Sanguine is a library and server for canvases that people and agents edit together. A Blood core decides each edit, in the server and in the page. TypeScript loops around it do all I/O.

[The rules](docs/rules.md) bind the core, the server and the clients. Before you change one of these, read the rules that its code and tests name. [`SPEC.md`](model/SPEC.md) binds the core input by input.

## Run

Install Node from [`.node-version`](.node-version) and [pnpm](https://pnpm.io/installation), then run `pnpm run setup`. `pnpm run doctor` names what is missing.

- `pnpm verify` runs every check except the deliberate breaks and the longest random runs. It replays the last result of a slow check when no file that the check read has changed. `pnpm exec vp check --fix` formats and lints.
- `pnpm lab` starts the lab, `pnpm panel` starts it with buttons that break it, and `pnpm run teardown` stops it.
- Run Blood only as `pnpm blood <verb>`, one command at a time in a checkout, and never beside `pnpm verify`. Plain Blood keeps its store in your home folder, and [an old store can change the built file](https://github.com/anomalyco/blood/issues/3240).
- Setup keeps the archives that it downloads in `${XDG_CACHE_HOME:-~/.cache}/sanguine/`, for all checkouts. You can delete that folder at any time. What runs is installed inside the checkout.
- Exit code 2 means that a check could not run. It proves nothing.

## Prove

Start with the test that shows the change. Run the affected checks below before opening the pull request. For a shared input, generated code or a change whose reach is unclear, run `pnpm verify` or start the [full checks](.github/workflows/full.yml) with `gh workflow run full.yml --ref BRANCH`.

[CI](.github/workflows/ci.yml) runs `pnpm run verify:quick` and `pnpm run verify:lost-edits` in one matrix on every pull request. The quick job runs the format, lint and type checks; license and workflow checks; Blood check, lint and VM tests; proto effect types and schema check; the website build and static pages; and every test file not named in [`slow.ts`](tools/slow.ts). The lost-edits job runs the slow files that [`slow.ts`](tools/slow.ts) marks `lost-edits`. It must answer in two minutes. Add a test file to `slow.ts` when it takes two seconds or more in CI, or needs a build that the quick checks do not make; a new test runs in the quick job unless the list says otherwise. The other tests named in `slow.ts`, every deliberate break and the website in all three browsers run in the [full checks](.github/workflows/full.yml), which run after each merge to main and on the exact commit before the website is released, and can be started by hand with `gh workflow run full.yml --ref BRANCH`. [Daily](.github/workflows/daily.yml) runs the longer searches and the other browsers and platforms.

Changes to `blood/`, `proto/`, `apps/www/worker/`, `packages/effect` and the core, room, journal, server, client and Cloudflare packages are fully proven only by the full checks: the deliberate breaks and the slow tests not marked `lost-edits` do not run in the pull request.

For a simulator failure, replay the seed, then keep the smallest failing story as a regression. Repeat the full incident search only when its range or deadline matters. Daily owns the longer searches and the other platforms.

For changes to restart or undo, run [verify-collaboration](.agents/skills/verify-collaboration/SKILL.md) to check the five edits in both tabs and the reopened log.

### Which check proves which change

| You change                           | Proven by                                                | Run                                                                                |
| ------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `blood/`                             | Examples, and [a model](model/README.md) beside the core | `pnpm exec vp test packages/core`, `pnpm exec vp run @sanguine.build/model#verify` |
| `packages/`                          | The shipped code with the real core                      | `pnpm exec vp test packages`                                                       |
| `examples/`                          | A copy in an empty folder, and a real browser            | `pnpm exec vp test examples`, `pnpm exec vp test tools/pack`                       |
| `proto/`, `tools/`                   | Damaged messages, and the real commands                  | `pnpm exec vp test tools`                                                          |
| What a person sees                   | A real browser, server and file                          | `pnpm exec vp test lab/test`, `pnpm exec vp test lab/panel`                        |
| Reconnects, crashes, late answers    | [Generated stories](lab/sim/README.md)                   | `node lab/sim/main.ts`, `pnpm exec vp test lab/sim`                                |
| The order of two events in the rules | [A search of every order](model/protocol/README.md)      | `pnpm exec vp test model/protocol`                                                 |
| The amount of work                   | [Exact counts](lab/bench/README.md)                      | `pnpm exec vp run @sanguine.build/bench#verify`                                    |
| Code that a break names              | [Deliberate breaks](lab/guard/README.md)                 | Run the [named patches](lab/guard/README.md) that exercise the change.             |
| The guard or how it judges results   | Every break and control                                  | `pnpm guard`                                                                       |

- For example, run `pnpm guard lab/guard/breaks/a-failed-retry-hides-new-advice.patch` for retry advice. If you cannot tell which breaks apply, run `pnpm guard`.
- See a new check fail for the expected reason. Take expected values from the rules or real output, never from the code under test.
- For the website, [check the built drawing and each deployment](.agents/skills/verify-website/SKILL.md).
- Never skip or weaken a check to make it pass. When a browser test fails, look in `.sanguine/evidence/`.

## Deliver

- Only when the user authorized merging this PR, start `pnpm run merge PR HEAD_SHA BASE_SHA` as soon as you open it. Use a trusted checkout, the PR number, the full reviewed commit SHA and the full SHA of `main` you checked against. The command uses `gh` to squash your own same-repository PR once checks pass. It checks the base before requesting the merge and GitHub enforces the expected head. If it stops, inspect the PR before taking further action. Follow any pending advisory review after merge and address findings.
- A merge starts the full checks on main and releases nothing. The pull request proved only the quick checks: main is proven when the full run of its latest commit is green. The full checks run one at a time on main without canceling the run in progress: a merge during a run waits, and a newer merge replaces the waiting run, so the latest main commit covers all merges that came during the run.
- When the full run on main is red, the person who merged fixes or reverts the change before anything else is merged or goes live.
- Only when the user asked for a release, start `gh workflow run website.yml --ref main`. It runs the full checks on that commit, then deploys [the website preview](.github/workflows/website.yml) that they built. When a check fails, nothing is deployed. Fix it in a pull request and start again. When the commit is already live, it ends green and says so.
- Sign every commit and use short [Conventional Commits](https://www.conventionalcommits.org). Never force-push.
- This repository is public. Keep host names, private paths, costs and credentials out of it.
