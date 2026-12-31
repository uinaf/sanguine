# The bench

Counts the work that a fixed set of workloads costs, and compares it with [`budget.json`](budget.json). `pnpm verify` fails when a count changes, up or down, and names the step with its old and new number. It also fails when `core.wasm` is larger than its limit, because every page downloads it.

```sh
pnpm exec vp run @sanguine.build/bench#verify      # build the core and compare everything
node lab/bench/main.ts check edit                  # compare one workload
node lab/bench/main.ts size                        # compare the bytes of core.wasm with their limit
node lab/bench/main.ts repeat 10                   # show that every run gives the same numbers
node lab/bench/main.ts accept "why it is right"    # take the new numbers
node lab/bench/main.ts remove "STEP" "why"         # take out a step that is gone
```

The comparison takes about 19 seconds on a Linux machine with 4 cores. A Mac needs longer, because there each disk sync waits for the disk itself. It needs a C compiler named `cc`.

## Accept a new number

Run `accept` in the change that causes the new number. The reason goes next to each step that changed, so a reviewer sees both in the diff of `budget.json`. Read the whole diff, because `accept` counts every workload. Do not edit the counts by hand.

- Another version of Node, SQLite or Blood can change a count. A failure prints the three versions. Run `repeat` before `accept`, to see that the new number stays the same.
- `mostBytesOfTheCore` is a limit and no count. `accept` never changes it. Raise it by hand, and say in the pull request what the new bytes give a person.
- `accept` refuses when a step or a count is gone. Take each one out with `remove`, which keeps the reason under `removed`. It refuses what the bench still counts.

## Workloads

The seed is 27. Each step is counted alone, and what comes before the first step is not counted.

- **Work that is put off** belongs to the step that caused it. After each step the simulated time runs on, from one timer to the next, until no timer waits, or for 7 seconds. A page asks a quiet server after 15 seconds, again and again, so a longer rest would count these questions in other steps. What comes later than that shows in the idle hour only. In these 7 seconds a server extends its claims 7 times (O2), so almost each step has 7 rows and 7 disk syncs of the claims.
- **People who come back** stay offline until the step in which they come back. The clock of the tabs stands still until then. The start of the server is in the same step, because the room loads when the first person joins, so a start alone costs nothing.
- **Edits that share a batch** wait in front of the server until all of them are there. Then it gets them in one go: the first one is a batch, and the others wait for it and are the next batch. The bench counts them and knows no pause, so no timing decides this.
- **What a page confirms** (W5) waits in front of the server until the server has nothing else to do. So the count never depends on whether a mark or a decision is faster. A step ends when nothing is on its way any more.
- **The ids of the server** count up from 1. The order of random ids changed the allocations of a large batch.
- **A step that costs nothing** fails, unless the workload says `isQuiet`. A quiet step must name the time that passes in it, and that time must be above zero.
- **The end of the server** is the last step of each workload, because work can wait for it.
- **The start** is checked: each workload says how many tabs and objects it stands on.
- **Snapshots** are off in every workload but `snapshot`, so they change no other count. There, the first step waits until a snapshot is checked. It does not count the allocations in the server's core, because edits and parts take turns as they come, and that decides a few of them. The core of the check runs in its own thread and is not counted either.
- **The idle hour** is checked: the clocks of the tabs and of the server must both move by one hour.

| Name       | What happens                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`     | The server starts, one person comes back to 200 objects, a new person opens them                                                                                                                           |
| `edit`     | Two tabs, 100 objects: create 50, move 100, write 50 texts, delete 20, change 40 at once                                                                                                                   |
| `batch`    | Four tabs, 400 objects: edits that share a batch: 8, 64, 2, and 6 around 3 refusals. 10 refusals alone                                                                                                     |
| `crowded`  | Two tabs, 40 objects, each with 1,000 fields by 1,000 people: 8 edits of 3,800 changes on one object, 32 refused edits that add 900 fields each, 32 edits on all 40. One small edit goes before each group |
| `idle`     | Two tabs, 100 objects: nobody does anything for an hour. Each page asks four times a minute whether the server is there                                                                                    |
| `restart`  | Two tabs, 100 objects: stop, start, come back, move one object                                                                                                                                             |
| `again`    | Two tabs, 100 objects: 40 edits are made without the server, and somebody else has saved one meanwhile. So the server looks for each of them in the log                                                    |
| `small`    | 400 objects: create them, move 10. A tab must do the same work for a move as in `largest`                                                                                                                  |
| `largest`  | 10,000 objects: create them, move 10, a new person opens them, restart, refuse 10 edits                                                                                                                    |
| `snapshot` | Two tabs, 10,000 objects: move 25 while a snapshot is taken and checked, then move 25 others without one                                                                                                   |

Two parts are smaller than the finished product will be:

- 10,000 objects is the target for the largest canvas. Each one is a small card. When a limit for a canvas exists, use the limit.
- No canvas opens from a snapshot in the bench: only the `snapshot` workload turns snapshots on, and it does not restart. In the other workloads, the server reads its whole log after a restart.

After each step, every tab must show the canvas that [`canvas.ts`](canvas.ts) works out without the core: each object and each field once, with its writer, in the order that [section 8 of `SPEC.md`](../../model/SPEC.md) promises. Each page must say the position at which its edit is saved. At the end, the bench reads the log through the journal, as the next server would. It must hold each edit once, at its position and with its author, and give the same canvas. If not, the bench gives no numbers.

Three mistakes stay unseen here:

- One tab gets the author of another. The lab server gives every tab the same author.
- A journal stores a wrong position and reads it back as the right one.
- The answer "saved" names the position of another edit. The client takes the position from the entry in the log and ignores the one in the answer. [The simulator](../sim/README.md) reads the answer itself and catches this.

## Counts

| Count                 | How it is taken, without a change to the product                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages and bytes    | At the socket of each tab. Bytes are the content of a WebSocket message, without its header                                                                                                                           |
| Writes to the devices | Each time that a page gives its record to its device, which is in memory here. It says how often a page writes, not how much                                                                                          |
| Disk syncs            | [`syncs.c`](syncs.c) stands in front of `fsync` and its relatives in the server's process                                                                                                                             |
| Database transactions | Every `BEGIN` of the server. A batch is one, and so is a question to the journal: a read, or a look for edits that somebody sends again                                                                               |
| Database rows written | `total_changes()` of SQLite, for every database that the server opens                                                                                                                                                 |
| Allocations in a core | [`allocations.ts`](allocations.ts) adds a counter to a copy of `core.wasm`. A list that grows in place is not a new block, so a change in one step can move a later step by a few. The size of a block does not count |
| Peak memory of a core | The size of its WebAssembly memory, which never shrinks. There are two for each workload, the highest of the server, also over a restart, and the highest of a tab                                                    |

Not counted, because the numbers differ from run to run or from machine to machine: time, processor work, and the memory and allocations of JavaScript. The bench does not count the lab page either, only `openPage` below it. No tab of the bench ever closes, so the work of taking over a closed tab is not counted.

## Time two builds against each other

Counts cannot see slow code or a leak in JavaScript. This runs the same workloads on two builds and compares time, processor work and memory. It takes about 12 minutes on a quiet machine, and up to 30 on a machine of GitHub. [The daily run](../../.github/workflows/daily.yml) compares `main` with the day before.

```sh
node lab/bench/time/main.ts main                                          # main against HEAD
node lab/bench/time/main.ts main --blocks 32                              # when it cannot tell
node lab/bench/time/main.ts HEAD HEAD                                     # a self-check
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-core.patch
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-opening.patch   # 20 ms for each person who opens
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-save.patch      # 10 ms for each batch that is stored
```

Run it on a quiet Linux machine with 4 cores, with nothing else beside it. A small rented cloud machine was steady enough. It refuses to start while the working copy has a change that is not committed.

### How it measures

1. It builds each revision in a new folder, with its own install and without a cache. Each one runs its own bench, because the bench of today often needs a function that the product of yesterday does not have. A workload whose steps differ between the two is left out, and the report names it.
2. Each round runs one workload in a new process. A round with a wrong canvas has no numbers, and a wrong canvas in the new build ends the run with 20. A step ends when every page has what it changed. Only then the bench asks the server and the pages, and lets 12 simulated seconds pass, and neither of them is timed. So work that a step puts off is not timed. The counts see it, and so does the memory.
3. The builds take turns in 16 blocks: old, new, new, old, and then new, old, old, new. So a machine that gets slower and slower favours neither.
4. It takes the workloads and steps from [`budget.json`](budget.json) of both revisions. When a block or a reading is missing, there is no answer.

### When the bench itself changes

A change of what the bench measures looks like a faster or slower product. So whoever makes one raises the number in [`measures.json`](measures.json) in the same commit. Never use a number twice, and keep the file, also when you revert. Two builds with different numbers are not compared: the run says so and ends with 2.

On that day, the daily run compares two parts: the commits before the one that raised the number, and the commits after it. So no report calls such a change "better". What that one commit changes is not timed, so change nothing in the product with it.

| Number | The server of the bench                                                                                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | The whole server of the lab. It also builds the pages of the lab with Vite, writes down slow calls of the storage, and loads the client of Postgres                                           |
| 2      | Without these three, because users do not get them. The start needs about a third less processor work. The kept memory is about 9 MiB less and the peak about 68 MiB. The product is the same |

### How it answers

Each reading of each step and of each whole workload gets one of three answers. A block compares the two builds inside itself. A whole workload adds up the time and CPU of its steps, and takes the highest memory of them. So a restart can hide a leak in a whole workload, and then only the steps before it show the leak.

| Answer      | What it needs                                                            | Exit code |
| ----------- | ------------------------------------------------------------------------ | --------- |
| Not worse   | 13 of 16 blocks are below the margin                                     | 0         |
| Worse       | 13 of 16 blocks are lost, and the middle block is at the margin or above | 20        |
| Cannot tell | Everything else. The report names the readings and proposes more blocks  | 2         |

The run is as bad as its worst reading. The code 2 also means that it could not run.

| Margin           | Time and CPU | Peak memory | Kept memory |
| ---------------- | -----------: | ----------: | ----------: |
| A whole workload |          10% |         10% |          1% |
| A step           |          25% |         25% |          1% |

The margin itself is too much: exactly 10% more in every block is "worse". The judge compares whole nanoseconds and bytes without rounding, so one of them more or less decides.

A coin gives 13 of 16 or more in 1.1% of cases. So a reading whose middle block is really worse by its margin passes in 1.1% of cases at most, whatever the noise looks like, as long as the blocks do not depend on each other. With another number of blocks the limit is 2%. This is about the middle block. It says nothing about the average cost or a single round.

### How often it is right

We once put known slowdowns into the real noise of five rented machines, 4,000 times for each. Without a slowdown the judge never said "worse", and in 1 run of 13 it could not tell; a slowdown at the margin passed in 0.7% of the runs at most, and 30% on a whole workload was always "worse".

### Attempts

`.cache/time` keeps every attempt with its revisions, the SHA-256 of a planted patch, and all readings. The report says which attempt it is and how the ones before it ended. It counts only this checkout, so when you run on more than one machine, link all of the reports. A later "not worse" does not take back a "worse": say in the pull request why they differ.

### What it does not see

- A slowdown below the margin. The report shows it under "Change", but nothing fails.
- What stays of a page that left, because every tab stays open. [A test of the room](../../packages/room/test/memory.test.ts) counts its objects. A map that grows by a text or a number for each page stays unseen, here and there.
- A leak below 1% of the kept memory, about 330 KiB in the server. Kept memory is what is left after a forced garbage collection.
- The page, a real network and a slow disk. Simulated time does not count, so a longer pause is not a slowdown.
- Whether the product or the bench changed. A workload that does more under the same step names looks like a slowdown, and one that does less can hide one. A revision from before the bench cannot run.

## Use the workloads for something else

[`play`](play.ts) runs one workload and hands each step to a function that measures it. It checks the canvas for every caller.

## Breaks

[`plants`](plants) has four deliberate mistakes: a slow core, a slow save, a slow opening of the canvas and a room that leaks. Only the timed runs can see them, so no check in CI plants them. A test checks that they still fit the code.
