# The model of the protocol

[The rules](../../docs/rules.md) say what servers, clients and the journal do when they lose a claim, an answer or a connection. This model visits every order in which that can happen, up to a number of faults, and looks for a broken promise. It is a program of its own and shares no code with the room, the client or the journal. It never ships.

```sh
node model/protocol/main.ts                                    # the short cases, under a minute
node model/protocol/main.ts --only "room: no fence"            # one case, or all with this text in their name
node --max-old-space-size=11000 model/protocol/main.ts --wide  # every case
```

`pnpm verify` runs the short cases. [A workflow](../../.github/workflows/daily.yml) runs every case each day. Every case has an expected result, and another result is a failure:

- **With every guard,** all promises hold, and the number of states is the expected one. A mistake that hides a part of the search changes this number.
- **Without one guard,** a promise breaks after the expected number of steps. The shortest story is saved in `stories.ts`. A test plays it again with the guard. Then one of its steps is not possible any more, or nothing breaks.

## The eight parts

| Folder                   | Who is in it                                                                                                                                                                                                         | Rules                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`room`](room)           | Two servers, two people and a journal. Messages and batches arrive as late as they like                                                                                                                              | `claim`, `commit` and `read` of section 1 with J1, J2, J5 and J7 to J9, O1, R2, E2 to E9, S1, S4 and S5 |
| [`logs`](logs)           | Two servers, two people who save an artifact, a removal, a restored backup, an older copy of the database, and a follower that reads the artifact                                                                    | J3, J4, J7, J10, J11, O8, E3, E11, E12, S1, S5 and S9                                                   |
| [`snapshots`](snapshots) | Two servers that take snapshots of a canvas and delete its old entries, a checker, a disk that loses a part, somebody who reads from the first entry, and an operator who restores a backup or takes the canvas back | P2, P4, P6 to P8, P10, and the start of the log in J4                                                   |
| [`owner`](owner)         | Two or three servers that claim one canvas, two people, a Stop at each server. No time and no fences                                                                                                                 | `claim`, O2, O5, O9, O10 and S2                                                                         |
| [`lease`](lease)         | Two servers, a card, a person who drags it, an agent, and somebody who is removed. Time goes on in ticks                                                                                                             | H1 to H6, O3, S3, S4, and an undo against a hold                                                        |
| [`readers`](readers)     | One reader who gets the log in parts, with a window. One edit of the reader is saved and one refused. A connection is lost, the reader is removed, and it names marks that it did not get                            | W1 to W8 (a draft for [#40](https://github.com/uinaf/sanguine/issues/40)), S4 and S5                    |
| [`sending`](sending)     | One page with more edits than places for them, a stop, an undo, or the own end of an agent. Somebody else undoes the same run, and connections are lost                                                              | W4 (the same draft) and E14                                                                             |
| [`drags`](drags)         | One person who drags an object, drops it and lets it go, and one reader who watches                                                                                                                                  | W9 (the same draft)                                                                                     |

`room` has no clock. A server can think for ever that it owns the canvas, and only the journal can tell it. In `lease` time runs, and faults have no limit. `Guard` in each `state.ts` has every sentence of the rules that a case can take out.

`logs` has two logs under one claim: the canvas gets the removal, and an artifact gets the saves. So the head of the canvas does not stop a save any more. What the cases show:

- A removal closes the door, waits for the open batch of the person, and only then is it decided. In the canvas it waits anyway, because a log has one open batch (J1). So the person has only saves here, and no edits of the canvas.
- A server that loses its claim drops what it decided, a save or a removal, and never sends it with a new fence.
- A save names the history in which it was started. After a restore the new owner does not decide it any more, also when it arrives for the first time. A server that has not learned of the restore can still say "saved" about a save that the restore took back. That was true in the old history, so the model allows it.
- **A restore takes a removal back when the backup is older.** The model treats the removal as gone, as the rules do. So what Ann had before the restore, a pass or a run, must not count after it (E11). Otherwise somebody who was removed saves again. Ann stands for a removed person and for a stopped run here. She may save again only with something new, and then somebody has decided again that she may.
- `commit` checks the history and the fence of the canvas for each log, under the lock.
- **An owner needs the fence of a read, and not only its head.** `claim` names the head of the canvas, so a server can see that the canvas comes from an older copy. It knows no head of an artifact. In the case "an owner looks only at the head", it takes an artifact without the save of Ann, and tells Ann "not saved" although the save is stored. A lower fence is an older copy, so the server reads again. A higher one is a lost claim, so it steps down.
- What an owner reads comes from one snapshot with the checks. Otherwise a restore between the two makes it say "not saved" about a stored save.
- An owner that also compares the head of a read with its own gains nothing: "an owner does not look at the head" holds. So this guard is no sentence of the rules.
- A read checks the history before the fence. After a restore the fence can be lower for good, and an owner that looks at the fence first reads again for ever.
- A long log comes in parts. Each part is checked like the first one, and the server reads on until the head. Otherwise it takes a part of the log for the whole, and says "not saved" about a stored save.
- A follower that gets a lower head than its own position keeps the position and reads again. Going back makes it hear an entry twice.
- **A follower believes in a restore only when it finds its own history among the earlier ones.** An older copy, or an old primary that still runs, can name a history from before the one of the follower. A follower that believes it goes back to a history that was given up. When an older copy names a later history, the follower goes on there, and hears of the newest one later. An owner loses only one more claim, as "an owner reads an older copy with an older history" shows. J11 does not say this yet. It asks that `restored` comes from the primary database, and an old primary cannot know that it is none. [#36](https://github.com/uinaf/sanguine/issues/36) brings the new text.
- **A restore keeps the histories of the database that it replaces.** When the same backup comes back twice, it does not know the history between the two. A follower from there never finds itself, and waits for ever.

`snapshots` asks if the canvas still opens, and if everybody who reads the log gets every entry or hears that some are gone. Three entries are the fewest with which an old entry is deleted (P4). Entries can become old at any moment, so 90 days are a step and no number. What the cases show:

- **A start takes only a checked snapshot,** and a check starts from a checked one. Otherwise two snapshots with the same mistake confirm each other, and the canvas opens with wrong content.
- **A start without a snapshot begins with entry 1.** Then two damaged snapshots are no end, as long as the log starts there.
- **Only entries below the older snapshot are deleted, and only after a look at both.** Otherwise one damaged part is enough, and the canvas does not open.
- **A snapshot goes only when two newer ones are checked.** Otherwise one is left, and one damaged part is enough again.
- **The start of the log moves first, and then the entries go one by one.** The other way round a reader finds a hole. The same happens when a read does not obey the start, or looks at it a moment before it reads the entries.
- **A reader can lose the snapshot that it reads.** That is no damage, and it begins again with the newest one.
- **A program that makes every snapshot wrong** tries for ever, if two wrong ones in a row do not stop it.
- **A damaged snapshot does not count as wrong.** Otherwise two damaged parts stop all further snapshots, although the program makes no mistake.
- **One mark is enough.** A room opens from a snapshot and reads what comes after it. So nothing depends on where new entries end and old ones begin.
- **Every step checks the fence.** Otherwise a late server drops the oldest of three snapshots, after the new owner has removed a damaged one and just before it moves the start of the log. Then one is left, and one damaged part is enough. This needs four entries, so only the daily run searches for it. Each pull request plays the saved story.
- **Every step that checks the fence checks the history id too.** Otherwise a server from before a restore moves the start of the log, because the backup has the same fence again. The canvas then does not open.
- **A name is never used twice.** A model without this guard names a snapshot by its position. Then the good verdict on one from before the restore counts for a wrong one that came after it.
- **A piece is deleted only before the start in the database.** Otherwise a late server deletes entries that count again since the restore, and the next start finds a hole.
- **Going back takes away every later snapshot.** Otherwise the next start opens the canvas that was given up.
- **Nobody goes back to where the canvas cannot open.** The model does not offer such a step.
- An owner looks at both snapshots once, and not again in the step that moves the start or drops the oldest. It does one step at a time, so only the disk can change something in between. A second look would only make that time shorter.

A canvas may refuse to open in one case only: every usable snapshot was damaged after the last look, and the log does not start at entry 1 any more. That takes two damaged ones, or one when the operator went back to where only one is left.

`readers` asks how much waits for one reader, and if the reader hears something too late or too early. Every story must end. What the cases show:

- **A confirmation must prove itself.** The server puts a random mark into the stream, and the page sends it back. So nobody can confirm what did not come, and the server never has to ask how much its socket holds. When a page can guess a mark, the server holds more than the window.
- **Each connection needs marks of its own.** Otherwise a tab that reads tells them to a tab that does not.
- **"Saved" goes before the next part.** A refusal waits until the reader was sent the entries that explain it.
- **The right to read is checked before each part,** and not once for an entry. A person who was removed still hears about the own edits (S5).
- **A page goes on after its last whole entry,** never after the last part that came.
- **Two sizes must fit together.** The server sets a mark after half a window at the latest, and a part has at most half a window. Otherwise the server waits for a mark that it never sent, and no deadline is wrong.

`sending` asks what a page sends next, when it may have only so many edits on their way. The server decides them in the order in which they come. What the cases show:

- **Only a stop goes first.** An agent with changes that wait says that its run is finished. When that end goes first, the run is over, and the server refuses the changes. So the own end of an agent keeps its turn, and so does an undo, which must see the person's own changes.
- **A stop needs a place of its own.** Otherwise it waits for an answer to an earlier edit, although it goes first.
- **An undo can be done before its answer comes,** because somebody else undid the run. Its place is free from then on, or the next stop waits for an answer that nobody needs.

`drags` asks if the reader ever sees an older place again, and if every drag ends on the screen. What the cases show:

- **An edit takes out what waits for its object,** and its entry ends the drag. An entry with a number from before the drag does not end it, or the next drag of the same object jumps back.
- **The server says the end, and no clock does.** It knows of each one: the page lets go or leaves, or the drop is refused. So a person can hold an object still for as long as they like, and nothing has to be repeated.
- **An end waits until the drop has its answer.** Otherwise the object jumps back for a moment, and then to the new place.
- **A reader that lacks an entry gets no drags.** Then it starts without any, and sees the ones that go on with their next place. So the server remembers one flag for it and no list. A new connection starts the same way.

`owner` asks if a canvas comes to rest at one owner ([#152](https://github.com/uinaf/sanguine/issues/152)). Every story must end there. A story that goes round in a circle is a broken promise. What the cases show:

- **While a claim lives, another `claim` changes nothing,** except in the three cases of O9. Without this, two servers take the canvas from each other for ever.
- **A closed address is not enough for an early claim.** When two servers can not reach each other, both find the address of the other closed, and the same circle starts again. The server also waits until the owner misses a renewal. An owner that is alive does not miss it again and again.
- **A server that starts again has no right to its old canvas.** Two processes can have one name in a rolling update, and they take the canvas from each other. The new process waits for a missed renewal like any other server, and the old one renews no more when it has stopped.
- **A Stop that can not reach the owner claims at once.** Nobody else may claim early until this Stop is stored. Without this, two Stops take the canvas from each other before one is stored. The server that claimed for a Stop stores it before any edit. That nothing breaks without this order is no proof here, because each person makes only one edit.
- **The timer extends a claim for a Stop too.** Without that, the claim can run out before the Stop is stored, and the circle starts again. No case is about the price: a server that can extend its claim and cannot store the Stop keeps everybody else away (O10).
- **Only the owner itself may claim again at once,** for example after a trap (R3). In the rules it proves that with its fence. This model has no fences, and only knows who is the owner. A server that lost its claim and does the same starts the circle again.

`owner` has no clock: an owner that is alive renews too late only once, and its trap comes only once. A person without a connection to a server can turn to each server that runs. How a person finds the owner behind a load balancer is [#76](https://github.com/uinaf/sanguine/issues/76).

A **hold** counts while the owner counts it, while its grant is on its way to Ann, or while Ann's client relies on it. No agent and no undo may change the card then. A server that lost its claim can count a hold a little longer, because it adds the clock margin (H6). Nobody relies on that rest, so it does not count.

In `room`, a **cutoff** is a Stop or a removal. Both hit Bo, as a run of an agent or as a person. A batch has the name `fence.head.decision`, so `2.1.0` is the first decision of the server with fence 2 on a log with one entry. In `logs` a name is such as `page 1.2.0 (save of Ann)`: the log, the history, the fence and the head, and then the entry.

**`renew`** asks the journal if a server still owns the canvas, and stores no entry. In a story it is a request without entries. A server that wants to refuse an edit asks first, because an older owner can not know that the newer one stored this edit. The case "a refusal leaves at once" has the story: Ann reaches the new owner, loses the connection and comes back to the old one ([#120](https://github.com/uinaf/sanguine/issues/120)). What the cases show:

- A refusal leaves only after the journal has said that the claim holds. It goes only to a connection that was there when the server asked.
- **An old primary cannot answer `renew`.** After a failover it can still run, and it knows only the old claim. If it says that the claim holds, a server refuses an edit that the new owner then stores. So `renew` has to write to the row of the claim, because an old primary cannot confirm a write alone. The guard only takes the wrong answer away. The model has no write that waits for a confirmation. J8 does not say this yet, and [#36](https://github.com/uinaf/sanguine/issues/36) brings the text.
- A refusal that the server remembers waits again when it is repeated.
- The server keeps a refusal after the client has heard it, because the same edit can still be on its way.
- `unavailable` refuses nothing. The edit stays open, and the same batch goes out again.
- `too_large` refuses after `renew`, but only when no attempt is without an answer. With one, the batch can be stored, so the server steps down.

Two designs are here that the rules do not use, because they show the reason: a door in the journal that `commit` checks (J7), and holds that the journal stores.

## What it does not show

- **Larger cases.** It is a search of small ones and no proof. The journal takes a batch only from the newest owner, on the head that it was decided on, so more servers or edits add more refused batches. That is an argument, and the model does not check it.
- **Parts of these rules.** A group has one edit, or two of different people. There is one card, so a hold on its parents, its children or a part of a text (H7) is missing. Ann lets go of one hold at a time. Passes, an agent with its person, and a stopped run that starts again (S6 to S8) are missing too. So are the digest of an edit (E3), a server that forgets the answers below the oldest open edit, a device that was set back to an older copy (E4), signed positions and the read-only canvas (E9), and a client whose id the server does not know or whose history is another one (E11, E12). `logs` has the history only for a save. For a pass or a run it knows only if Ann got it before the restore. It has no undo of such a run. It has no digest, so a save that is found always has the same content (E12). It compares the numbers of two histories where a real server has to ask with `renew` (E12). An adapter and its reader are one step, so the guard of J11 stands at the reader. It has no clock, so a server that waits too long for a batch can step down at any moment (S9). It has no Stop, and deciding and sending a batch are one step. Messages arrive in any order, so the order in which a client sends its edits (E3) does not matter here and is not checked.
- **Parts of O2 to O4, O6, O7 and H5, and no promise breaks without them:**
  - Clients that stay connected and see "not saved" (O3). That is for the simulator and [#38](https://github.com/uinaf/sanguine/issues/38).
  - Live drags (O3). The model has only what is stored: an edit of an agent, and what comes after a removal.
  - What extends a claim (O2): each `commit`, and a timer when nobody edits. In the model a server can also renew at any time. Without that it is quiet more often, and no promise here is about that.
  - The 5 seconds of a claim (O2). Here it is some ticks long.
  - The 1.5 seconds of a standby (O4).
  - A server that sends its clients away after 30 seconds without the database (O7).
  - All of Cloudflare: the object as the claim and its checks (O6), and the wait after each start (H5).
- **Parts of O9, O10 and S2.** `owner` has no fence or history id that a claim can get wrong, no answer `held` with an address and a time, no restore, and no database that is away. A removal is the same as a Stop. A server looks if somebody answers at the address of the owner, but nothing breaks without that: a missed renewal is enough to come to rest.
- **Parts of W1 to W9.** `readers` has one reader, so the bounds for all readers and for the encoded blocks are missing. It has no time, so the deadline (W6) is missing, and a story that waits for ever stands for it. `sending` has 2 places and 1 more, not 64 and 4, and its server never refuses for another reason. `readers` has two answers and no limit for them (W4), and it does not count them in the window. `drags` has one object, one reader and no limits, and nobody restarts the server: then every reader has a new connection.
- **The real code.** [The simulator](../../lab/sim/README.md) plays random stories on that.
- **What an entry does to the document.** That is in [the other model](../README.md).
- **Parts of section 9.** In `snapshots` a snapshot is right or wrong as a whole, and has two parts. So what a snapshot holds (P3) is missing, and so is a mistake that replay and snapshot share. A server reads a snapshot in one step, and only a reader without a claim can lose it. When a snapshot is taken (P1), the 90 days, a clock that jumps, undo (P5), and the alerts are missing too. When no snapshot is usable and the log does not start at entry 1, the owner keeps the damaged ones, as P8 says. Nothing can check its next one, because the mark "not checked" is missing. A reader waits there until a snapshot is usable. It tells nobody of a damaged part, so a snapshot that is damaged and one that is gone look the same to it.
- **Sentences of section 9 without a guard.** The model obeys these, but no story shows what happens without them:
  - P2: the newest snapshot has the highest position; the checker starts from one that is not newer; no other snapshot waits; the next one has a higher position; all parts are there; a late part finds no place; a new owner removes what another one left; the checker has no claim and starts from a usable snapshot, or from entry 1 if the log starts there; the owner stores the verdict, under the name of the snapshot.
  - P4: the entry at the position of the older snapshot stays; both snapshots must be usable, and not only whole.
  - P6: a follower starts again from a usable snapshot.
  - P8: a start takes the newest usable snapshot; a damaged snapshot stays when nothing is left from which the next one can be checked.
- **Sentences of section 9 that are not in the model:** the operator allows snapshots again after two wrong ones (P2), a step that is done again after a lost answer, except writing, dropping and moving the start (P4), named versions (P4), deleted ids (P9), a follower hears that there is no snapshot (P6), a canvas that does not open says why (P8), the copy of what a step back takes away, and the refusal that the operator then hears, the logs of artifacts beside a canvas that goes back, a follower with a history id that nobody knows, and when the owner takes the next snapshot after a restore (P10).
- **Names of snapshots.** The model gives a name again, but only when nobody remembers it: no list, no server, also no late one, no checker and no reader. So such a name is as good as a new one, and there are fewer states.
- `renew` on a timer (O2), forgetting a client, and a removal that the database turns down. [#35](https://github.com/uinaf/sanguine/issues/35) adds them.

## When you change it

- **A new rule** needs a guard, a case that breaks without it, and its saved story. A test fails when a guard has no such story. Two guards have none, because nothing breaks without them: in `room` an owner looks for its batch in the log, and in `logs` an owner reads again when a read has a lower head.
- **A number of states changes** when you add a step or a field. Say in the pull request why. A smaller number can mean that the search does not reach something any more.
- `forget` in [`room/change.ts`](room/change.ts) drops what can not matter any more, so that equal states become one. A mistake there can hide a broken promise. The numbers of most cases come from an older program in Blood. It took a gap in the stored numbers for a refusal, so the cases with a refusal, and "edits are taken in any order", have new numbers. So has "the journal fails twice", because `unavailable` refuses nothing any more. Another one in TypeScript, which stored states in another way, agreed on every case that both had. The new numbers come only from this program.
