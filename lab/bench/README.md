# The bench

Counts the work that a fixed set of workloads costs, and compares it with [`budget.json`](budget.json). `pnpm verify` fails when a count changes, up or down, and names the step with its old and new number.

```sh
pnpm exec vp run @sanguine.build/bench#verify      # build the core and compare everything
node lab/bench/main.ts check edit                  # compare one workload
node lab/bench/main.ts repeat 10                   # show that every run gives the same numbers
node lab/bench/main.ts accept "why it is right"    # take the new numbers
node lab/bench/main.ts remove "STEP" "why"         # take out a step that is gone
```

The comparison takes 8 seconds on a Linux machine with 4 cores. On a Mac it took 28, because there each disk sync waits for the disk itself. It needs a C compiler named `cc`.

## Accept a new number

Run `accept` in the change that causes the new number. The reason goes next to each step that changed, so a reviewer sees both in the diff of `budget.json`. Read the whole diff, because `accept` counts every workload. Do not edit the file by hand.

- Another version of Node, SQLite or Blood can change a count. A failure prints the three versions. Run `repeat` before `accept`, to see that the new number stays the same.
- `accept` refuses when a step or a count is gone. Take each one out with `remove`, which keeps the reason under `removed`. It refuses what the bench still counts.

## Workloads

The seed is 27. Each step is counted alone, and what comes before the first step is not counted.

- **Work that is put off** belongs to the step that caused it. After each step the simulated time runs on until no timer waits. A timer that repeats never ends, so there it stops after ten minutes, and the step holds that work too.
- **People who come back** stay offline until the step in which they come back. The clock of the tabs stands still until then. The start of the server is in the same step, because the room loads when the first person joins, so a start alone costs nothing.
- **A step that costs nothing** fails, unless the workload says `isQuiet`. A quiet step names the time that must pass in it.
- **The end of the server** is the last step of each workload, because work can wait for it.
- **The start** is checked: each workload says how many tabs and objects it stands on.
- **The idle hour** is checked: the clocks of the tabs and of the server must both move by one hour.

| Name      | What happens                                                                             |
| --------- | ---------------------------------------------------------------------------------------- |
| `open`    | The server starts, one person comes back to 200 objects, a new person opens them         |
| `edit`    | Two tabs, 100 objects: create 50, move 100, write 50 texts, delete 20, change 40 at once |
| `idle`    | Two tabs, 100 objects: nobody does anything for an hour.                                 |
| `restart` | Two tabs, 100 objects: stop, start, come back, move one object                           |
| `largest` | 10,000 objects: create them, move 10, a new person opens them, restart                   |

Two parts are smaller than the finished product will be:

- 10,000 objects is the target for the largest canvas. Each one is a small card. When a limit for a canvas exists, use the limit.
- There are no snapshots yet. After a restart, the server reads its whole log.

After each step, every tab must show the canvas that [`canvas.ts`](canvas.ts) works out without the core: each object and each field once, in the order that [section 8 of the core's page](../../model/SPEC.md) promises. At the end, the stored entries must give it too, each edit once and in order. If not, the bench gives no numbers.

## Counts

| Count                 | How it is taken, without a change to the product                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages and bytes    | At the socket of each tab. Bytes are the content of a WebSocket message, without its header                                                                                       |
| Disk syncs            | [`syncs.c`](syncs.c) stands in front of `fsync` and its relatives in the server's process                                                                                         |
| Database rows written | `total_changes()` of SQLite, for every database that the server opens                                                                                                             |
| Allocations in a core | [`allocations.ts`](allocations.ts) adds a counter to a copy of `core.wasm`. A list that grows in place is not a new block, so a change in one step can move a later step by a few |
| Peak memory of a core | The size of its WebAssembly memory, which never shrinks. There are two for each workload, the highest of the server, also over a restart, and the highest of a tab                |

Not counted, because the numbers differ from run to run or from machine to machine: time, processor work, and the memory and allocations of JavaScript. The bench does not count the page either, only its client.

## Time two builds against each other

Counts cannot see slow code or a leak in JavaScript. This runs the same workloads on two builds and compares time, processor work and memory. It takes 10 minutes, and it does not run on shared CI, because there it would measure the runner.

```sh
node lab/bench/time/main.ts main                                          # main against HEAD
node lab/bench/time/main.ts HEAD HEAD                                     # must say "not worse"
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-core.patch
```

It takes committed code only. Run it on a quiet Linux machine with 4 cores, with nothing else beside it. A small rented cloud machine was steady enough. Put the printed report into the pull request. It names the machine by its kind.

### How it measures

1. It builds each revision in a new folder, with its own install and without a cache. Both use the bench of this checkout, so only the product differs. The report has the SHA-256 of both `core.wasm` files.
2. Each round runs one workload in a new process. A round with a wrong canvas has no numbers, and a wrong canvas in the new build ends the run with 20.
3. The builds take turns in 10 blocks: old, new, new, old, and then new, old, old, new. So a machine that gets slower and slower favours neither.

### How it decides

Each step and each whole workload is judged by the median of its blocks. "Worse" needs both:

- The new build loses at least 8 of the 10 blocks.
- The median is worse by the margin: 10% for time and processor work, 5% for peak memory, 0.5% for kept memory. If five standard errors of the median are more than that, they are the margin.

"Sees from" is the smallest slowdown that a run with this noise finds in about 19 of 20 cases: the margin and two more standard errors. The lowest and the highest block count as their neighbours in the standard error, so one hiccup of the machine does not spoil a run.

| Exit code | Meaning                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| 0         | Not worse                                                                                                   |
| 20        | Worse, or a wrong canvas. The report names each step                                                        |
| 2         | It could not run, or the machine is too restless: a whole workload could not show a slowdown of 25% or less |

### What it does not see

- A slowdown below "Sees from". In ten runs of a build against itself, a whole workload showed one from 11% to 18%. Steps under 30 ms are less steady: usually 17%, at worst 40%.
- A leak below 0.5% of the kept memory, about 170 KiB in the server. Kept memory is what is left after a forced garbage collection.
- The page, a real network and a slow disk. Simulated time does not count, so a longer pause is not a slowdown.
- A change of the bench itself, because both builds use the same one. A revision from before the bench cannot run.

### When a change needs a run

Link a run of `main` against the change before it merges, when it touches one of these:

| Change                                                            | Why the counts are not enough                    |
| ----------------------------------------------------------------- | ------------------------------------------------ |
| Code in `blood/core`, `blood/schema` or `blood/wasm`              | The same allocations can take longer             |
| `packages/`, except tests, and the generated codec in `proto/gen` | Nothing counts the work and memory of JavaScript |
| The version of Node, Blood or `ws`                                | They run every step                              |
| Any change that makes a number in `budget.json` larger            | The run says what the extra work costs           |

Docs, tests, tools and the page need none.

## Use the workloads for something else

[`play`](play.ts) runs one workload and hands each step to a function that measures it. It checks the canvas for every caller.

## Breaks

[The guard](../guard/README.md) plants eight deliberate mistakes that the counts must catch. They are under `work-is-counted` in [`promises.ts`](../guard/promises.ts). When you accept a new number that such a break names, take the new values that the guard prints.

[`plants`](plants) has two more, a slow core and a room that leaks. Only the timed comparison can see them, so no check in CI plants them. A test checks that they still fit the code.
