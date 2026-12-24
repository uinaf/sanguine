# The bench

Counts the work that a fixed set of workloads costs, and compares it with [`budget.json`](budget.json). `pnpm verify` fails when a count changes, up or down, and names the step with its old and new number.

```sh
pnpm exec vp run @sanguine.build/bench#verify      # build the core and compare everything
node lab/bench/main.ts check edit                  # compare one workload
node lab/bench/main.ts repeat 10                   # show that every run gives the same numbers
node lab/bench/main.ts accept "why it is right"    # take the new numbers
```

The comparison takes 8 seconds on a Linux machine with 4 cores. On a Mac it took 28, because there each disk sync waits for the disk itself. It needs a C compiler named `cc`.

## Accept a new number

Run `accept` in the change that causes the new number. The reason goes next to each step that changed, so a reviewer sees both in the diff of `budget.json`. Do not edit the file by hand.

## Workloads

The seed is 27. Each step is counted alone, and what comes before the first step is not counted.

| Name      | What happens                                                                             |
| --------- | ---------------------------------------------------------------------------------------- |
| `open`    | The server starts, one person comes back to 200 objects, a new person opens them         |
| `edit`    | Two tabs, 100 objects: create 50, move 100, write 50 texts, delete 20, change 40 at once |
| `idle`    | Two tabs, 100 objects: nobody does anything for an hour. The clock is ours               |
| `restart` | Two tabs, 100 objects: stop, start, come back, move one object                           |
| `largest` | 10,000 objects: create them, move 10, a new person opens them, restart                   |

Two parts are smaller than the finished product will be:

- 10,000 objects is the target for the largest canvas. Each one is a small card. When a limit for a canvas exists, use the limit.
- There are no snapshots yet. After a restart, the server reads its whole log.

After each step, every tab must show the canvas that [`canvas.ts`](canvas.ts) works out without the core. At the end, the stored entries must give it too, each edit once and in order. If not, the bench gives no numbers.

## Counts

| Count                 | How it is taken, without a change to the product                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages and bytes    | At the socket of each tab. Bytes are the content of a WebSocket message, without its header                                                                                       |
| Disk syncs            | [`syncs.c`](syncs.c) stands in front of `fsync` and its relatives in the server's process                                                                                         |
| Database rows written | `total_changes()` of SQLite, for every database that the server opens                                                                                                             |
| Allocations in a core | [`allocations.ts`](allocations.ts) adds a counter to a copy of `core.wasm`. A list that grows in place is not a new block, so a change in one step can move a later step by a few |
| Peak memory of a core | The size of its WebAssembly memory, which never shrinks. In a later step it still holds the peak of an earlier one                                                                |

Not counted, because the numbers differ from run to run or from machine to machine: time, processor work, and the memory and allocations of JavaScript. The bench does not count the page either, only its client.

## Use the workloads for something else

[`play`](play.ts) runs one workload and hands each step to a function that measures it. It checks the canvas for every caller.

## Breaks

[The guard](../guard/README.md) plants five deliberate mistakes that the bench must catch. They are under `work-is-counted` in [`promises.ts`](../guard/promises.ts). When you accept a new number that such a break names, take the new values that the guard prints.
