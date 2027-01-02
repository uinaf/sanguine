# The simulator

It runs the shipped room loop, client loop and Blood core in one process, and controls the clock, the network, the journal, each device, crashes and ids. One seed gives one story of a bad day. The same seed gives the same run, byte for byte, on every machine.

```sh
node lab/sim/main.ts                       # 1,000 stories
node lab/sim/main.ts --from 5000 --stories 100000 --all --counts
node lab/sim/main.ts --undo-every 1 --stories 1000 # every story undoes a run that did much
node lab/sim/main.ts --replay <token>      # one story again. --trace prints every event
node lab/sim/main.ts --real --stories 1000 # real SQLite, a real socket, the device of a browser
node lab/sim/main.ts --help                # every option and exit code
```

With `--undo-every <n>`, each generated story whose seed divides by n has an agent run that acts on several cards. People edit cards during and after the run, sometimes move one back, and hold random cards for random times. Then one to three undos come from random tabs, a tab can go offline or close, and zero to two kills happen around the undo.

On 4 cores it plays about 2,000 stories a minute, and about 1,000 with `--real`.

`pnpm run verify:stories` plays seeds 1 through 1,500 and the fixed stories. CI splits those seeds across three jobs. Only the first worker of the first job plays the fixed stories. Each job rejects impossible cases and reports its counts. The required `verify` job checks every seed range and looks for missing cases across all three reports.

It needs the built core. `pnpm verify` builds it and runs the short run. [A workflow](../../.github/workflows/daily.yml) plays up to 24,000 new stories with one server and 12,000 with two each day, in four parts beside each other. Each part stops after a fixed time and says how many it played and from which seed. The run is red when a story breaks a promise, when a part played less than a quarter of its stories, which counts as no answer, or when a case occurred in none of the parts. Then its output is kept with the token. CI and the daily run pass `--undo-every 12` to their workers, so every twelfth seed is an undo story and the gap check counts those stories too.

## When it finds something

It makes the story as small as it can, and prints the promise, what it saw and a command that plays it again. The smaller story must still show the same failure: the same kind, about the same card, for the same person, with the same number of servers. The first story is printed too. The command works in the folder where you ran the simulator, with every option that changes the result. A token holds the whole story, so it stays good when the generator changes.

A broken promise does not end a story. The run reports every failure, so a known one cannot hide a new one.

Only exit code 20 says that a promise is broken. A crash, a timeout and a run that could not start have their own codes.

`--lenient` goes on after a forbidden call or a reported problem, to show what breaks later. It is for a diagnosis: it says how many it only noted, and never that a promise was kept. When it noted something, it ends with 6.

Fix the product, then add the small story to [`src/fixed.ts`](src/fixed.ts).

## The parts of the judge

A story has one canvas or two, and all its pages share the servers. Each canvas has a judge of its own, and both use the same names for their cards, so that a mix shows. A server names the canvas of each problem, and the judge of that canvas takes it. Any report that no fault explains is a failure of the story. Two pages can belong to one author with two devices, also on two canvases. A message of the judge names the page, not the author. Three authors are one agent, in two runs and for two people, so the judge sees when one of these parts is lost. Each server start has a clock of its own, up to 10 s apart from the others.

In three of ten stories, a server nearly loses its claim. It stands still for up to 10 seconds while its clocks go on, or an extension of its claim fails, comes late or gets no answer, or it stops while a save is on its way. With two servers, some pages go to the other one meanwhile, so that it takes the canvas. In one of ten stories, a server also cannot reach the journal for up to 46 seconds.

In three of ten stories, one of the people is an agent that works for another one. It starts a run, edits, finishes or is stopped by a person, and can crash in between. In most of these stories, people also undo a run, often two at once or right after a reload. Often it writes from an old reading. The judge has its own rules for the end of a run and for `changed` (E15).

In about two of ten stories with an agent, people hold cards for up to 20 seconds. The agent wants the same cards then and shortly after. The link of the person can stand still, the clock of the page can be up to 5% too slow, and somebody can undo the run of the agent meanwhile. After the bad day, each person of such a story must still get a hold.

More than half of the stories have groups. People and agents put cards into them, take them out, move and delete whole groups, and try to put a group into itself. The judge follows the parent, the order and the point of each card, and who wrote them, by [section 5 of the specification](../../model/SPEC.md) and not by the core. Each move carries the id of its edit in its point.

In every story the servers take, check and replace snapshots, from 250 bytes of log on, and a server that starts again opens the canvas from the newest one (P8). A story can damage a part of the newest one or of all, lose the answer to a step, and kill or stop the server before or after each step. An entry can stop every core that loads it, so the canvas can only be read (R4) until the bad day is over. The log always starts at entry 1.

After a lost message, nothing more arrives in that direction until the connection breaks, as on a real WebSocket.

Each part has its own copy of what it needs. [`src/verdict.ts`](src/verdict.ts) lists everything that they can find, with the promise that it breaks.

| File                           | Compares                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| [`books.ts`](src/books.ts)     | the log with what the people asked for                                                    |
| [`owners.ts`](src/owners.ts)   | what a server stores and says with its claim, the log and the answers of the journal      |
| [`talks.ts`](src/talks.ts)     | what a client says with its device and with what it was told                              |
| [`devices.ts`](src/devices.ts) | each record of a device with what the person asked for and settled                        |
| [`hands.ts`](src/hands.ts)     | each hold with what the page and the server said about it, and with what agents changed   |
| [`people.ts`](src/people.ts)   | the list and the picture of a page with its device, the log and the choices of the person |

[`test/judge.test.ts`](test/judge.test.ts) plays each finding once, without the product.

## Rules for a change here

- The judge reads the stored log, the bytes of each message, each write of a device and each picture. It never asks the product what is right, and takes no limit and no timeout from it.
- The judge keeps its own copy of everything, made at the moment when it happened. It compares values, and never whether two things are the same object.
- The judge looks after every event, also when the product says nothing.
- An edit stays on the list of the page until it is saved, or until the person has sent it again or dropped it. The judge knows each choice of the person, and nothing else excuses a missing edit. In about half of the cases, the person sends the same content again. Then it has to be the same edit, with the id that it had.
- The device keeps a sent edit until its page heard that it is saved. That the log has it is not enough.
- An edit that a closed tab never sent goes to a server only after the person chose to send it.
- The page tells an end only after its device has it. One exception: while the device refuses to write, a "saved" may come first, because the next page asks the server again. A refusal may not.
- When the server and the network are well, each page is live within 60 seconds, also when its device is full.
- Numbers of the judge's own: a page says that it gets no core after five failures in a row and never before, and no server gives up on an answer of the journal within a second.
- An excuse covers one report. A lost, doubled or late message lets a page complain once, about exactly the entries that did not follow. A doubled welcome excuses nothing.
- A refusal needs its reason at the server that gives it, after the edit first came there. What happened at another server excuses nothing.
- A refusal also needs the word of the journal that the claim still holds (J8). It counts only when the server asked, or first sent the stored batch, after the edit came on that connection. A second refusal there needs an answer from after the second copy. The judge cannot see when the server decided, so a question between the two passes.
- A refusal because of the canvas must also hold with the edits that came to the same room earlier and still wait there. An edit whose end nobody could hear does not count as waiting.
- The judge follows each edit by its id: `made_at` and the random bytes, as they came to a server (E3).
  - A batch that is stored must name each of its edits with the right position and digest. The next server finds an edit only by this.
  - "Forgotten" and "not in the log" name a position. The log may not have the edit up to there, and may not be shorter.
  - A server that sends an edit which the log or the same batch already has breaks the promise too, although the journal turns it down.
- Before a room selects holds, [the judge](src/grants.ts) takes its own list from the grants, releases and pending edits it observed in that room. It checks the bytes sent to the core against that list, even for a group that stores nothing (H1). A renewal can continue during an agent edit or undo, but a new hold cannot begin (H2).
- A person counts on a card for as long as the page says so. After the release, the judge works out itself how long the hold goes on: until the edits from before the release are decided (H11), when the server heard of the release in time. Until then, no agent and no undo may change the card, what it lies in or what lies in it (H7).
  - The page can lose a hold earlier: its connection ends, or a server closes it. A server that closed the connection itself may let an agent go on at once. The next server must wait (H5).
- "Held" needs a hold at that server which could still count after the edit came. A hold that waits for an edit of its page counts until that edit is decided.
  - The same goes for each name in the refusal, and for each card that an undo leaves as "held". A hold at the server before it is no reason.
  - "Held" goes before "changed" in the answer to an agent (H9). For a field that an undo keeps, "changed" goes before "held" (H10).
- A person who asked for a hold goes before the next change of an agent or an undo (H12). An agent that asks for a hold gets none, and the judge expects none.
  - A grant can wait for space on the way to a page that reads slowly. So the judge calls a hold late only when nothing on that connection still waits for the page.
  - A grant may not tell the page more than 4 seconds less the margin (H6), and none may begin while a change of an agent or an undo is open (H2).
- Five orders look wrong and are allowed, each only for its own reason:
  - An edit is refused without an earlier one of another client that waited for the look into the log (E3). The judge accepts it when that edit, or an older one of its client, was looked for in time: the question began before the refusal left, and its answer came after the refused edit. A question that follows another one at once counts from the beginning of that one, because the room has one question open at a time.
  - An edit is refused without an earlier one of another client that waited because of H5. The server must have taken the canvas from an owner that had not given it back as free, and the refused edit must have come at most 5.25 s after the answer to that claim. The passed edit, or an older one of its client, must be a change of an agent or an undo.
  - An edit is refused without an earlier one of another client that waited for its turn. Both must have come in the same moment, and at least 16 KiB must have come before the earlier one on its connection, because the server then lets the next connection have its turn.
  - An edit is stored after an undo that the person asked for later (E14). An older server must have refused it, before the undo was stored. The answer can leave later, because it waits for the journal. So when that server stored a later edit of the same client, the judge takes the refusal as decided before that edit. A server that loses its canvas before it can answer tells nobody. Then that server must not have heard that the undo is stored while the connection lived on which it came, and the edit must have come to it before the undo, and must break a rule on a canvas between the two.
  - An edit that the person has settled is still on the device (E5). It must be saved, and the last write of that record must have failed.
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
- Whether the server looks into the log before it decides (E3). No page sends an edit under a new number yet, and with the same number the server knows it from the log anyway. So stories stay green without the look. Until step B of [#39](https://github.com/uinaf/sanguine/issues/39), only the five written orders in [the tests of the room](../../packages/room/test/orders.test.ts) cover it.
- Two edits of one client with the same number and content, after a device went back. When a server forgot one of them, the page may call the other one "unknown" too, and the judge accepts it.
- Whether a server passed over an edit that it could have refused since it came, when a later one of the same client is refused and the server never stores the earlier one. "a page that comes again keeps the order of its edits" in [the tests of the room](../../packages/room/test/refusals.test.ts) covers it.
- A server that stores an undo before an earlier edit of the same page, never hears about that undo, and then loses the canvas. From outside, it looks like a refusal that nobody heard, which E14 allows. The judge finds the same mistake when the server does hear about the undo. No edit is lost.
- A step between two waits. The code of one loop runs until it waits, and no other loop runs in between.
- What a server may still show after its claim ran out (O3). The judge only looks at what a server says once another one has the canvas. That a room is quiet before that is shown by the tests of the room.
- Whether pages that lose one server come back at different moments. Each page alone is right. A test of the client loop compares two.
- A hold that waits for an edit for longer than 4 seconds after its release (H11). The judge knows that rule, but in the stories the room decides nothing else while it waits for the journal. The tests of the room cover it.
- A refusal with "held" but without names. The room names only objects that the edit itself names, so it gives no names for a held group around them. The judge accepts that.
- What no story does. A seed is a sample and proves nothing about the others. [`src/cases.ts`](src/cases.ts) says what must occur, and what cannot.

These promises have another check:

- `messages-are-checked` and `bad-log-is-refused`: the tests of the messages and of the core, with wrong and damaged bytes.
- `a-trap-holds-back-its-sender`: the tests of the room. Stories play this minute, but the judge only checks that the page waits.
- `only-our-own-page-comes-in`: the tests of the servers, which refuse a page of another site.
- Stories have no passes. A removed person is somebody whom the host vouched for until then. The host refuses them when they come back, and with two servers it stops vouching for an open connection too.
- The end of a run with a restore (E11), and what an agent has seen before one (E15): the tests of the room and of the client. No story restores a canvas.
- Two agents with runs at the same time, and a position above the head (E15): the tests of the core.
- How `openOn` says what an agent has seen: the tests of the client. The stories use the client below it.
- An early claim (O5) and text are not in the stories yet. Each needs its stories here when it is.
- How often a person loses a hold on a real network: [H8](../../docs/rules.md) has what was measured. The stories choose their stalls, so they say nothing about that.

## Known failures

`--known` plays the stories that still fail. Each names the issue that it waits for in [`src/fixed.ts`](src/fixed.ts). It complains when one fails in another way, and also when one passes. Then move it to the fixed stories, and let the generated ones in [`src/generate.ts`](src/generate.ts) do the same thing.

It also plays 500 generated stories with two servers. Nothing is excused there: each story that fails is a mistake.

## Deliberate breaks

`--break <patch>` plays the stories with a mistake in the product. Some breaks of [the guard](../guard/README.md) are scripts that play one small story:

```
Script: lab/sim/main.ts --promise same-canvas --replay <token>
```

`--promise` writes the result file of the guard. Only the judge can fill it. After a crash, a timeout, a missing case or another broken promise there is no result. With `--lenient` or `--partial` it never says that a promise was kept.
