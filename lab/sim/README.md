# The simulator

It runs the shipped room loop, client loop and Blood core in one process, and controls the clock, the network, the journal, each device, crashes and ids. One seed gives one story of a bad day. The same seed gives the same run, byte for byte, on every machine.

```sh
node lab/sim/main.ts                       # 1,000 stories
node lab/sim/main.ts --from 5000 --stories 100000 --all --counts
node lab/sim/main.ts --replay <token>      # one story again. --trace prints every event
node lab/sim/main.ts --real --stories 1000 # real SQLite, a real socket, the device of the lab page
node lab/sim/main.ts --help                # every option and exit code
```

On 4 cores it plays about 2,000 stories a minute, and about 1,000 with `--real`.

It needs the built core. `pnpm verify` builds it and runs the short run. [A workflow](../../.github/workflows/daily.yml) plays 24,000 new stories each day, and keeps the output with the token when one fails.

## When it finds something

It makes the story as small as it can, and prints the promise, what it saw and a command that plays it again. The smaller story must still show the same failure: the same kind, about the same card, for the same person, with the same number of servers. The first story is printed too. The command works in the folder where you ran the simulator, with every option that changes the result. A token holds the whole story, so it stays good when the generator changes.

A broken promise does not end a story. The run reports every failure, so a known one cannot hide a new one.

Only exit code 20 says that a promise is broken. A crash, a timeout and a run that could not start have their own codes.

`--lenient` goes on after a forbidden call or a reported problem, to show what breaks later. It is for a diagnosis: it says how many it only noted, and never that a promise was kept. When it noted something, it ends with 6.

Fix the product, then add the small story to [`src/fixed.ts`](src/fixed.ts).

## The parts of the judge

A story has one canvas or two, and all its pages share the servers. Each canvas has a judge of its own, and both use the same names for their cards, so that a mix shows. A server names the canvas of each problem, and the judge of that canvas takes it. Any report that no fault explains is a failure of the story. Two pages can belong to one author with two devices, also on two canvases. A message of the judge names the page, not the author. Three authors are one agent, in two runs and for two people, so the judge sees when one of these parts is lost. Each server start has a clock of its own, up to 10 s apart from the others.

Each part has its own copy of what it needs. [`src/verdict.ts`](src/verdict.ts) lists everything that they can find, with the promise that it breaks.

| File                           | Compares                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| [`books.ts`](src/books.ts)     | the log with what the people asked for                                                    |
| [`owners.ts`](src/owners.ts)   | what a server stores and says with its claim, the log and the answers of the journal      |
| [`talks.ts`](src/talks.ts)     | what a client says with its device and with what it was told                              |
| [`devices.ts`](src/devices.ts) | each record of a device with what the person asked for and settled                        |
| [`people.ts`](src/people.ts)   | the list and the picture of a page with its device, the log and the choices of the person |

[`test/judge.test.ts`](test/judge.test.ts) plays each finding once, without the product.

## Rules for a change here

- The judge reads the stored log, the bytes of each message, each write of a device and each picture. It never asks the product what is right, and takes no limit and no timeout from it.
- The judge keeps its own copy of everything, made at the moment when it happened. It compares values, and never whether two things are the same object.
- The judge looks after every event, also when the product says nothing.
- An edit stays on the list of the page until it is saved, or until the person has sent it again or dropped it. The judge knows each choice of the person, and nothing else excuses a missing edit.
- The device keeps a sent edit until its page heard that it is saved. That the log has it is not enough.
- An edit that a closed tab never sent goes to a server only after the person chose to send it.
- The page tells an end only after its device has it. One exception: while the device refuses to write, a "saved" may come first, because the next page asks the server again. A refusal may not.
- When the server and the network are well, each page is live within 60 seconds, also when its device is full.
- Numbers of the judge's own: a page says that it gets no core after five failures in a row and never before, and no server gives up on an answer of the journal within a second.
- An excuse covers one report. A lost, doubled or late message lets a page complain once, about exactly the entries that did not follow. A doubled welcome excuses nothing.
- A refusal needs its reason at the server that gives it, after the edit first came there. What happened at another server excuses nothing.
- A refusal also needs the word of the journal that the claim still holds (J8). It counts only when the server asked, or first sent the stored batch, after the edit came on that connection. A second refusal there needs an answer from after the second copy. The judge cannot see when the server decided, so a question between the two passes.
- A refusal because of the canvas must also hold with the edits that came to the same room earlier and still wait there. An edit whose end nobody could hear does not count as waiting.
- A page may call a stored edit refused only after its device went back, and only until it is live.
- The product has no switch for the simulator. If you need one, change the interface of the loop instead.
- A fake refuses a call that it does not expect. [`test/fakes.test.ts`](test/fakes.test.ts) runs the same cases with the real parts.
- Take time, ids and random numbers only from the story. Anything else breaks the replay.
- Count what a fault did, not that it was planned. "A page crashed after a write that removes an edit" is a case. "The crash was called" is not.
- A new fault, answer or state goes into [`src/cases.ts`](src/cases.ts). The run fails when a case that can occur did not.

## What it cannot see

These are limits of the method. Another check must cover them.

- What the page does outside the client: the text before an edit is handed over, the focus, the pointer and what is drawn. The browser tests cover it.
- Real time, load and memory. The clock jumps, and nothing here is slow because it is large. The bench covers it.
- A disk that loses what it confirmed, and SQLite under a real power cut. The stories trust the answer of the disk.
- A person or a server that lies. Everybody here runs our code. The tests of the room send wrong messages.
- Two versions of the code that talk to each other.
- More than two canvases, and a page that goes from one canvas to another.
- On which canvas a core stopped, because a core does not know that. The judges of both hear it. It excuses a wrong "trapped" on the other canvas only for an edit with the same content, and only an edit that changes nothing has that.
- Two open tabs of one person that share a device. Here each person has one page at a time, and it takes over what the closed tabs left. The browser tests open several.
- A connection that loses its first message, or lets another one pass it. A WebSocket keeps the order, and the page cannot show its own edits before the welcome. The first message may arrive twice or late.
- Two edits of one client with the same number and content, after a device went back. When a server forgot one of them, the page may call the other one "unknown" too, and the judge accepts it.
- A step between two waits. The code of one loop runs until it waits, and no other loop runs in between.
- Whether pages that lose one server come back at different moments. Each page alone is right. A test of the client loop compares two.
- What no story does. A seed is a sample and proves nothing about the others. [`src/cases.ts`](src/cases.ts) says what must occur, and what cannot.

These promises have another check:

- `messages-are-checked` and `bad-log-is-refused`: the tests of the messages and of the core, with wrong and damaged bytes.
- `a-trap-holds-back-its-sender`: the tests of the room. Stories play this minute, but the judge only checks that the page waits.
- `removed-means-out`: the tests of the lab server, which refuse a page of another site. The rest of it is not built yet.
- A canvas that opens read-only (R4), an early claim (O5) and each promise that only has `planned` breaks in [`promises.ts`](../guard/promises.ts) are not built yet. Each needs its stories here when it is.

## Known failures

`--known` plays the stories that still fail. Each names the issue that it waits for in [`src/fixed.ts`](src/fixed.ts). It complains when one fails in another way, and also when one passes. Then move it to the fixed stories, and let the generated ones do the same thing: `isBuilt` in [`src/generate.ts`](src/generate.ts) holds back what is known to fail.

It also plays 500 generated stories with two servers. They wait for [#38](https://github.com/uinaf/sanguine/issues/38), and 14 of them fail today. It complains about a kind of failure that `knownKinds` does not have, and when more than 30 stories fail.

So a new mistake can hide there when it needs two servers, looks like a known kind and breaks only a few stories: a page that is never live, an edit that never ends, or a canvas that differs. With one server nothing is excused. #38 closes only when `knownKinds` is empty.

## Deliberate breaks

`--breaks` plants each break of [`lab/guard/breaks`](../guard/breaks) that changes code which a story runs, and says what the judge makes of it. It takes hours on a small machine, so `verify` does not run it. The daily workflow does, in seven jobs. `--part 0/7` does the first seventh. It names each break that it leaves out, and says why. A part with nothing to play is no result, and neither is a run that did not end.

`verify` runs `--breaks --since origin/main`. That plays each break that the branch adds, that a story runs and that `src/blind.ts` does not list. When the simulator misses one, say why in that file or teach the judge. It leaves out a break that changes no code of a story, or that the bench counts. It does not see a file before `git add`.

A break counts as caught only when the judge names the promise that the break names. [`src/blind.ts`](src/blind.ts) lists the others with one of three reasons: a check is missing here, no story makes the input that it needs, or nobody could notice it. `--breaks` compares every message, write, answer and picture with a run without the break. If something changed, only the first reason is allowed. If nothing changed, it is not.

The breaks of the simulator are scripts for the guard. Each plays one small story:

```
Script: lab/sim/main.ts --promise same-canvas --replay <token>
```

`--promise` writes the result file of the guard. Only the judge can fill it. After a crash, a timeout, a missing case or another broken promise there is no result. With `--lenient` or `--partial` it never says that a promise was kept.
