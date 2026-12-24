# The simulator

It runs the shipped room loop, client loop and Blood core in one process, and controls the clock, the network, the journal, each device, crashes and ids. One seed gives one story of a bad day. The same seed gives the same run, byte for byte, on every machine.

```sh
node lab/sim/main.ts                       # 1,000 stories
node lab/sim/main.ts --from 5000 --stories 100000 --all --counts
node lab/sim/main.ts --replay <token>      # one story again. --trace prints every event
node lab/sim/main.ts --real --stories 100  # real SQLite and a real socket
node lab/sim/main.ts --help                # every option and exit code
```

It needs the built core. `pnpm verify` builds it and runs the short run.

## When it finds something

It makes the story as small as it can, and prints the promise, what it saw and a command that plays it again. The token holds the whole story, so it stays good when the generator changes.

Only exit code 20 says that a promise is broken. A crash, a timeout and a run that could not start have their own codes.

Fix the product, then add the small story to [`src/fixed.ts`](src/fixed.ts).

## Rules for a change here

- The judge reads the stored log and the screens. It never asks the product what is right.
- The product has no switch for the simulator. If you need one, change the interface of the loop instead.
- A fake refuses a call that it does not expect. [`test/fakes.test.ts`](test/fakes.test.ts) runs the same cases with the real parts.
- Take time, ids and random numbers only from the story. Anything else breaks the replay.
- A new fault, answer or state goes into [`src/cases.ts`](src/cases.ts). The run fails when a case that can occur did not.

## Known failures

`--known` plays the stories with two servers that fail until [#38](https://github.com/uinaf/sanguine/issues/38) and [#120](https://github.com/uinaf/sanguine/issues/120) are built. It complains when one fails in another way, and also when one passes. Then move it to the fixed stories.

## Deliberate breaks

`--breaks` plants every break of [`lab/guard/breaks`](../guard/breaks) and [`breaks`](breaks), and says which ones the judge catches. It takes minutes, so `verify` does not run it.

A break counts as caught only when the judge names the promise that the break names. [`src/blind.ts`](src/blind.ts) lists the others, each with its reason. Another check must catch those.

A new break here follows the format of the guard ([#29](https://github.com/uinaf/sanguine/issues/29)). Its script plays one small story, so the recorded values stay the same when the generator changes:

```
Script: lab/sim/main.ts --promise same-canvas --replay <token>
```

`--promise` writes the guard's result file. Only the judge can fill it. After a crash, a timeout or another broken promise there is no result.
