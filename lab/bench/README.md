# The bench

Counts the work that a fixed set of workloads costs, and compares it with [`budget.json`](budget.json). `pnpm verify` fails when a count changes, up or down, and names the step with its old and new number.

```sh
pnpm exec vp run @sanguine.build/bench#verify      # build the core and compare everything
node lab/bench/main.ts check edit                  # compare one workload
node lab/bench/main.ts repeat 10                   # show that every run gives the same numbers
node lab/bench/main.ts accept "why it is right"    # take the new numbers
node lab/bench/main.ts remove "STEP" "why"         # take out a step that is gone
```

The comparison takes about 19 seconds on a Linux machine with 4 cores. A Mac needs longer, because there each disk sync waits for the disk itself. It needs a C compiler named `cc`.

## Accept a new number

Run `accept` in the change that causes the new number. The reason goes next to each step that changed, so a reviewer sees both in the diff of `budget.json`. Read the whole diff, because `accept` counts every workload. Do not edit the file by hand.

- Another version of Node, SQLite or Blood can change a count. A failure prints the three versions. Run `repeat` before `accept`, to see that the new number stays the same.
- `accept` refuses when a step or a count is gone. Take each one out with `remove`, which keeps the reason under `removed`. It refuses what the bench still counts.

## Workloads

The seed is 27. Each step is counted alone, and what comes before the first step is not counted.

- **Work that is put off** belongs to the step that caused it. After each step the simulated time runs on, from one timer to the next, until no timer waits. A timer that repeats never ends, so there it stops after ten minutes, and the step holds that work too.
- **People who come back** stay offline until the step in which they come back. The clock of the tabs stands still until then. The start of the server is in the same step, because the room loads when the first person joins, so a start alone costs nothing.
- **Edits that share a batch** wait in front of the server until all of them are there. Then it gets them in one go: the first one is a batch, and the others wait for it and are the next batch. The bench counts them and knows no pause, so no timing decides this.
- **The ids of the server** count up from 1. The order of random ids changed the allocations of a large batch.
- **A step that costs nothing** fails, unless the workload says `isQuiet`. A quiet step must name the time that passes in it, and that time must be above zero.
- **The end of the server** is the last step of each workload, because work can wait for it.
- **The start** is checked: each workload says how many tabs and objects it stands on.
- **The idle hour** is checked: the clocks of the tabs and of the server must both move by one hour.

| Name      | What happens                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `open`    | The server starts, one person comes back to 200 objects, a new person opens them                       |
| `edit`    | Two tabs, 100 objects: create 50, move 100, write 50 texts, delete 20, change 40 at once               |
| `batch`   | Four tabs, 400 objects: edits that share a batch: 8, 64, 2, and 6 around 3 refusals. 10 refusals alone |
| `idle`    | Two tabs, 100 objects: nobody does anything for an hour.                                               |
| `restart` | Two tabs, 100 objects: stop, start, come back, move one object                                         |
| `largest` | 10,000 objects: create them, move 10, a new person opens them, restart, refuse 10 edits                |

Two parts are smaller than the finished product will be:

- 10,000 objects is the target for the largest canvas. Each one is a small card. When a limit for a canvas exists, use the limit.
- There are no snapshots yet. After a restart, the server reads its whole log.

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
| Database rows written | `total_changes()` of SQLite, for every database that the server opens                                                                                                                                                 |
| Allocations in a core | [`allocations.ts`](allocations.ts) adds a counter to a copy of `core.wasm`. A list that grows in place is not a new block, so a change in one step can move a later step by a few. The size of a block does not count |
| Peak memory of a core | The size of its WebAssembly memory, which never shrinks. There are two for each workload, the highest of the server, also over a restart, and the highest of a tab                                                    |

Not counted, because the numbers differ from run to run or from machine to machine: time, processor work, and the memory and allocations of JavaScript. The bench does not count the lab page either, only `openPage` below it. No tab of the bench ever closes, so the work of taking over a closed tab is not counted.

## Time two builds against each other

Counts cannot see slow code or a leak in JavaScript. This runs the same workloads on two builds and compares time, processor work and memory. It takes about 12 minutes, and it does not run on shared CI, because there it would measure the runner.

```sh
node lab/bench/time/main.ts main                                          # main against HEAD
node lab/bench/time/main.ts main --blocks 32                              # when it cannot tell
node lab/bench/time/main.ts HEAD HEAD                                     # a self-check
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-core.patch
node lab/bench/time/main.ts HEAD HEAD --plant lab/bench/plants/slow-opening.patch   # 20 ms for each person who opens
```

Run it on a quiet Linux machine with 4 cores, with nothing else beside it. A small rented cloud machine was steady enough. It refuses to start while the working copy has a change that is not committed.

### How it measures

1. It takes the bench from the commit that is checked out, and builds each revision in a new folder, with its own install and without a cache. Both use the same bench, so only the product differs.
2. Each round runs one workload in a new process. A round with a wrong canvas has no numbers, and a wrong canvas in the new build ends the run with 20. After each step it waits only 12 simulated seconds, not ten minutes as the counts do: a page looks for closed tabs every second, and ten minutes of that would hide a slow step. Work that starts later can run in a later step and count there, or miss the timed run.
3. The builds take turns in 16 blocks: old, new, new, old, and then new, old, old, new. So a machine that gets slower and slower favours neither.
4. It compares the workloads, steps, blocks and readings with [`budget.json`](budget.json) of the same commit. When something is missing, there is no answer.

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

`node lab/bench/time/trial.ts` puts known slowdowns into real noise and asks the judge 4,000 times for each row. `take` accepts only complete self-checks: their steps and blocks must match the budget of the commit that measured them. The noise is [`time/noise.json`](time/noise.json): one self-check from each of five rented machines. Each block also counts with its two sides changed, so the true difference is zero.

| Planted                              |    By | Not worse | Cannot tell | Worse |
| ------------------------------------ | ----: | --------: | ----------: | ----: |
| Nothing                              |    0% |     92.3% |        7.8% |    0% |
| Time and CPU of a whole workload     |    5% |     82.3% |       17.6% |  0.1% |
| Time and CPU of a whole workload     |   10% |      0.3% |       36.4% | 63.2% |
| Time and CPU of a whole workload     |   30% |        0% |          0% |  100% |
| Time and CPU of one step under 30 ms | 12.5% |     81.7% |       18.2% |  0.1% |
| Time and CPU of one step under 30 ms |   25% |      0.3% |       29.2% | 70.5% |
| Time and CPU of one step under 30 ms |   30% |        0% |        1.3% | 98.7% |
| Peak memory of a whole workload      |    5% |     91.7% |        8.3% |    0% |
| Peak memory of a whole workload      |   10% |      0.7% |       46.3% | 53.1% |
| Peak memory of a whole workload      |   30% |        0% |          0% |  100% |
| Kept memory of a whole workload      |  0.5% |     92.3% |        7.8% |    0% |
| Kept memory of a whole workload      |    1% |      0.1% |       22.4% | 77.5% |
| Kept memory of a whole workload      |   30% |        0% |          0% |  100% |

- **Nothing planted:** 1 run in 13 cannot tell, most often because of the time of the idle hour. More blocks help.
- **Ten real self-checks** after these rules were fixed, two on each of five machines, were all "not worse".
- **At the margin:** it passes in 0.7% of the trials at most. It is called worse or it cannot tell.
- **At half the margin:** it is allowed, and it can still end with "cannot tell".

A test asks the same with fewer trials, so a change of the rules or the margins that breaks this fails.

### Attempts

`.cache/time` keeps every attempt with its revisions, the SHA-256 of a planted patch, and all readings. The report says which attempt it is and how the ones before it ended. It counts only this checkout, so when you run on more than one machine, link all of the reports. A later "not worse" does not take back a "worse": say in the pull request why they differ.

Post the report as a comment of the pull request, link the file with the readings, and [name the comment in the text](../../AGENTS.md#which-change-needs-a-timed-run). The report names the machine by its kind.

### What it does not see

- A slowdown below the margin. The report shows it under "Change", but nothing fails.
- A small slowdown of a short step. That is the price of playing the real page: it looks for closed tabs every second, and this adds about 9 ms to each step. A new person who opens 200 objects takes about 23 ms instead of 13, so the check notices about 6 ms more instead of 3.
- What stays of a page that left, because every tab stays open. [A test of the room](../../packages/room/test/memory.test.ts) counts its objects. A map that grows by a text or a number for each page stays unseen, here and there.
- A leak below 1% of the kept memory, about 330 KiB in the server. Kept memory is what is left after a forced garbage collection.
- The page, a real network and a slow disk. Simulated time does not count, so a longer pause is not a slowdown.
- A change of the bench itself, because both builds use the same one. A revision from before the bench cannot run.

### When a change needs a run

[`AGENTS.md`](../../AGENTS.md#which-change-needs-a-timed-run) has the only list.

## Time the messages of one edit

Reading and writing the messages of one edit has a limit in WebAssembly ([#23](https://github.com/uinaf/sanguine/issues/23)): **3 µs for an edit with up to 6 fields, and 0.2 µs more for each further field.** This rule is provisional until that issue has an answer. It stands in one place, `limitUs` in [`codec-judge.ts`](time/codec-judge.ts). The check takes about 12 minutes. It does not run in `pnpm verify`, because a shared machine has no steady time.

```sh
node lab/bench/time/codec.ts                                              # HEAD
node lab/bench/time/codec.ts --blocks 32                                  # when it cannot tell
node lab/bench/time/codec.ts --plant lab/bench/plants/slow-codec.patch    # must say "Over the limit"
```

Run it when a change touches a `.proto` file, the generator in `tools/schema`, `blood/schema`, what `blood/core` reads or writes, or the version of Blood. Put the report into the pull request.

**Only 4 cores of an AMD EPYC 9684X count.** That is the slower kind of the machines that we rent. On any other machine the report gives the times and no answer. An AMD EPYC 9965 takes about a fifth less.

- **What it measures:** six edits, each with 400 and with 10,000 objects, alone and in a group of 64: a create with 6 and with 16 fields, a move of 2 fields, a set of 1 field, a text of 40 words and a delete. For each edit the core decides and then hears that it is stored.
- **What the clock counts:** the two calls into the core, `sanguine_step` and `sanguine_output`. The room that the host takes and gives back for the bytes is not in it.
- **How:** a CPU profile gives the part of the messages in the core's time: every function of the namespace `schema` with all that it calls, and every function that frees a type of the messages with all that it calls. Other work counts as core only, for example when `sanguine_output` frees the bytes of an answer. The clock gives the time of the core, on other edits without a profile. The product of both is the time of the messages.
- **Same code:** a profile needs the names of the functions. The check builds the core once more with names, and stops when anything else differs from the core that we ship. It also stops, and says which one, when a function from the list in [`codec-names.ts`](time/codec-names.ts) has no name in the build. Without that, its time would be missing in the answer.
- **Blocks:** each of the 16 blocks is a new process with two canvases. A block with a missing reading, a profile with few samples, or one without the functions that read and write ends the check without an answer.

| Answer           | What it needs                                                                      | Exit code |
| ---------------- | ---------------------------------------------------------------------------------- | --------- |
| Within the limit | For every edit, the slower canvas **plus 0.7 µs** is within it, in 13 of 16 blocks | 0         |
| Over the limit   | For one edit, the faster canvas **minus 0.7 µs** is over it, in 13 of 16 blocks    | 20        |
| Cannot tell      | Everything else. Closer to the limit than 0.7 µs, more blocks hardly help          | 2         |

Both canvases of a block should take the same time, so a restless machine mostly gives "Cannot tell". What slows both of them, or both of their profiles, is not seen.

**The machine and the hour change a time.** 16 runs of one core on eight of these machines gave 6.4 to 7.1 µs for the same create with 16 fields. One of the eight had given 5.8 µs earlier that day. So near the limit one run is no proof: repeat it on another machine and at another hour. Compare two cores only in turns on one machine.

### How far it can be off

A profile that says too little could turn "over" into "within", and one that says too much the other way round. So both answers keep **a margin of 0.7 µs** from the limit, `unsureUs` in [`codec-judge.ts`](time/codec-judge.ts). It is a little more than the largest difference that we saw on one machine. It is no upper bound.

We changed the core and compared the change in this check with what it should be, in turns on one machine, for 16 edits each:

| Change to the core                          | Should be       | Off on average | Most for one edit |
| ------------------------------------------- | --------------- | -------------: | ----------------: |
| Reading burns time                          | As on the clock |       −0.04 µs |           0.24 µs |
| Writing burns time                          | As on the clock |       −0.05 µs |           0.39 µs |
| The core burns time outside of the messages | Nothing         |       +0.02 µs |           0.16 µs |
| A faster writer                             | As on the clock |       −0.04 µs |           0.32 µs |

- **These four fit the noise** of comparing two cores in 10 rounds.
- **An open cause:** a first test of the faster writer, with 6 rounds, was off by 0.60 µs for the create with 16 fields and 10,000 objects. That is more than noise. The second test found 0.32 µs for the same edit. We do not know why, so the margin is above this value.
- **Not seen:** a function of the schema that the compiler moves into the core whole. Read a sudden gain with care.

### What it catches

These are estimates from 10 rounds on one machine: it said "over" in 99 of 100 drawn runs when an edit took about 1.1 µs more than its limit, or 1.8 µs with 16 fields. Another machine or another hour moves this too.

- **Smaller slowdowns** can still give "over", but the check catches them less reliably.
- **The comparison of two builds above does not catch them.** One create alone takes almost 4 ms there, so a microsecond more is far below its margin.
- **One more allocation** does fail `pnpm verify`, because the counts are exact.

## Use the workloads for something else

[`play`](play.ts) runs one workload and hands each step to a function that measures it. It checks the canvas for every caller.

## Breaks

[The guard](../guard/README.md) plants deliberate mistakes that the counts must catch. Their promise is `work-is-counted`. When you accept a new number that such a break names, take the new values that the guard prints.

[`plants`](plants) has four more: a slow core, a slow codec, a slow opening of the canvas and a room that leaks. Only the timed checks can see them, so no check in CI plants them. A test checks that they still fit the code.
