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
- **A step that costs nothing** fails, unless the workload says `isQuiet`. A quiet step must name the time that passes in it, and that time must be above zero.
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

## Use the workloads for something else

[`play`](play.ts) runs one workload and hands each step to a function that measures it. It checks the canvas for every caller.

## Breaks

[The guard](../guard/README.md) plants eight deliberate mistakes that the bench must catch. They are under `work-is-counted` in [`promises.ts`](../guard/promises.ts). When you accept a new number that such a break names, take the new values that the guard prints.
