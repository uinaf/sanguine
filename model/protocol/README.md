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

| Folder                   | Who is in it                                                                                                                                                                                                                 | Rules                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`room`](room)           | Two servers, two people and a journal. Messages and batches arrive as late as they like                                                                                                                                      | `claim`, `commit` and `read` of section 1 with J1, J2, J5 and J7 to J9, O1, R2, E2 to E9, S1, S4 and S5 |
| [`logs`](logs)           | Two servers, two people who save an artifact, a removal, a restored backup, an older copy of the database, and a follower that reads the artifact                                                                            | J3, J4, J7, J10, J11, O8, E3, E11, E12, S1, S5 and S9                                                   |
| [`snapshots`](snapshots) | Two servers that take snapshots of a canvas and delete its old entries, a checker, a disk that loses a part, somebody who reads from the first entry, and an operator who restores a backup or takes the canvas back         | P2, P4, P6 to P8, P10, and the start of the log in J4                                                   |
| [`resend`](resend)       | Two servers, and two pages that send one edit again and again. The second page has a copy of the device. An owner forgets clients and deletes entries, an operator restores, and a look into the log can reach an older copy | J12, E2 to E7, E10 to E12, P4, P9                                                                       |
| [`owner`](owner)         | Two or three servers that claim one canvas, two people, a Stop at each server. No time and no fences                                                                                                                         | `claim`, O2, O5, O9, O10 and S2                                                                         |
| [`lease`](lease)         | Two servers, a card, a person who drags it, an agent, and somebody who is removed. Time goes on in ticks                                                                                                                     | H1 to H6, H11, H12, O3, S3, S4, and an undo against a hold                                              |
| [`sleep`](sleep)         | One object on Cloudflare that sleeps, crashes and starts, an old instance of it, a person who holds a card, an agent, somebody who is removed or whose pass ends, and an operator who restores. Time goes on in ticks        | O1, O3, O6, J8, E11, H3 to H6, S2 to S4, S6                                                             |
| [`files`](files)         | The same object and an old instance, a store for files, somebody who reads from the first entry, and an operator who restores a backup or takes the canvas back                                                              | J4, P4, P10, E11, O6                                                                                    |

`room` has no clock. A server can think for ever that it owns the canvas, and only the journal can tell it. In `lease` and `sleep` time runs, and faults have no limit. `Guard` in each `state.ts` has every sentence of the rules that a case can take out.

`logs` has two logs under one claim: the canvas gets the removal, and an artifact gets the saves. So the head of the canvas does not stop a save any more. What the cases show:

- A removal closes the door, waits for the open batch of the person, and only then is it decided. In the canvas it waits anyway, because a log has one open batch (J1). So the person has only saves here, and no edits of the canvas.
- **A removal that the database turns down is sent again,** and the door stays closed. Otherwise a copy that is still on its way stores the removal, and the server lets the removed person save.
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
- **A follower believes in a restore only when it finds its own history among the earlier ones.** An older copy, or an old primary that still runs, can name a history from before the one of the follower. A follower that believes it goes back to a history that was given up. When an older copy names a later history, the follower goes on there, and hears of the newest one later. An owner loses only one more claim, as "an owner reads an older copy with an older history" shows. So an old primary, which cannot know that it is none, does no harm here (J11).
- **A restore keeps the histories of the database that it replaces.** When the same backup comes back twice, the backup alone does not know the history between the two. A follower from there never finds itself, and waits for ever.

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

`resend` asks if one edit can be stored twice, and if a page hears something false about it. The edit sets a field, or it creates an object, which the core refuses while the object exists. Every entry that was ever saved stays in the state, also after its deletion, so the model knows the truth. What the cases show:

- **The look into the log prevents a false "refused", and not only a second entry.** Without it, the core decides a stored edit on a canvas that already has it. The journal alone prevents the second entry.
- **`known` ends every story.** It names the edits that the log has. When one edit stands twice in a batch, it names none, and the server then decides one edit at a time. Without the names the server waits for ever, and without the second part it sends the same batch round in a circle. Two cases have no other help, and each story in them ends.
- **After a right look the journal never answers `known`,** also when the look reached an older copy. The server compares the head. The fence does not help: when the same server stored the newer entry, the older copy has the same fence. The history id is needed too, or an edit that a restore took away counts as saved.
- **The log goes before a remembered refusal, and before `forgotten`.** The copy of a page can have stored the edit since then.
- **`forgotten` can say "not in the log",** because the server has looked before.
- **A restore needs only the position to which the canvas went back.** Nobody has to know where the old history ended. Every restore counts since the edit was made, and not only the last one.
- **A `made_at` above the head is refused.** Otherwise the edit is stored below the place that it names, and once its entry is deleted it is stored again.
- **An edit id goes only with its entry, after the start of the log has passed it.**
- **A forgotten client needs no new id.** It counts as a new one, and the look into the log finds what it saved. This needs E7: a message from an old connection, which has waited since before a refusal, must not be decided any more. The case "a message from an old connection counts" stores an edit that its page has given up.
- **A page asks again after each new connection.** Otherwise it shows "refused" for ever, although the copy of its device has stored the edit, and the entry is older than what the page reads.
- **An answer counts only for the newest number.** Otherwise a late "not in the log" hides that the person has sent the edit again.
- A question does not have to wait for an open batch, because its answer names a position. **One answer waits: "saved", when the edit is above the head that the server knows as confirmed.** In the case "an edit counts as saved before a standby has it", a read of the primary shows the batch, the primary is gone, and the standby does not have it. The page showed "saved" for an edit that nobody has. A claim confirms everything before it, because it is a write too.

`owner` asks if a canvas comes to rest at one owner ([#152](https://github.com/uinaf/sanguine/issues/152)). Every story must end there. A story that goes round in a circle is a broken promise. What the cases show:

- **While a claim lives, another `claim` changes nothing,** except in the three cases of O9. Without this, two servers take the canvas from each other for ever.
- **A closed address is not enough for an early claim.** When two servers can not reach each other, both find the address of the other closed, and the same circle starts again. The server also waits until the owner misses a renewal. An owner that is alive does not miss it again and again.
- **A server that starts again has no right to its old canvas.** Two processes can have one name in a rolling update, and they take the canvas from each other. The new process waits for a missed renewal like any other server, and the old one renews no more when it has stopped.
- **A Stop that can not reach the owner claims at once.** Nobody else may claim early until this Stop is stored. Without this, two Stops take the canvas from each other before one is stored. The server that claimed for a Stop stores it before any edit. That nothing breaks without this order is no proof here, because each person makes only one edit.
- **The timer extends a claim for a Stop too.** Without that, the claim can run out before the Stop is stored, and the circle starts again. No case is about the price: a server that can extend its claim and cannot store the Stop keeps everybody else away (O10).
- **Only the owner itself may claim again at once,** for example after a trap (R3). In the rules it proves that with its fence. This model has no fences, and only knows who is the owner. A server that lost its claim and does the same starts the circle again.

`owner` has no clock: an owner that is alive renews too late only once, and its trap comes only once. A person without a connection to a server can turn to each server that runs. How a person finds the owner behind a load balancer is [#76](https://github.com/uinaf/sanguine/issues/76).

A **hold** counts while the owner counts it, while its grant is on its way to Ann, or while Ann's client relies on it. No agent and no undo may change the card then. A server that lost its claim can count a hold a little longer, because it adds the clock margin (H6). Nobody relies on that rest, so it does not count.

When Ann lets the card go, her release ends the hold at once. Only a release of an earlier grab is ignored (H4).

In two cases Ann does more ([#45](https://github.com/uinaf/sanguine/issues/45)):

- **She sends an edit, and right after it her release.** The server counts the release only when it has decided the edit (H11). Otherwise an agent gets in between.
- **Her question for a hold comes while an agent's edit is open.** The server remembers it, and decides no edit of an agent and no undo until it has answered (H12). Otherwise an agent that edits again and again keeps her out. When the question is too old, nobody waits for it any more.

In `room`, a **cutoff** is a Stop or a removal. Both hit Bo, as a run of an agent or as a person. A batch has the name `fence.head.decision`, so `2.1.0` is the first decision of the server with fence 2 on a log with one entry. In `logs` a name is such as `page 1.2.0 (save of Ann)`: the log, the history, the fence and the head, and then the entry.

**`renew`** asks the journal if a server still owns the canvas, and stores no entry. In a story it is a request without entries. A server that wants to refuse an edit asks first, because an older owner can not know that the newer one stored this edit. The case "a refusal leaves at once" has the story: Ann reaches the new owner, loses the connection and comes back to the old one ([#120](https://github.com/uinaf/sanguine/issues/120)). What the cases show:

- A refusal leaves only after the journal has said that the claim holds. It goes only to a connection that was there when the server asked.
- **An old primary cannot answer `renew`.** After a failover it can still run, and it knows only the old claim. If it says that the claim holds, a server refuses an edit that the new owner then stores. So `renew` has to write to the row of the claim, because an old primary cannot confirm a write alone. The guard only takes the wrong answer away. The model has no write that waits for a confirmation (J8).
- A refusal that the server remembers waits again when it is repeated.
- The server keeps a refusal after the client has heard it, because the same edit can still be on its way.
- `unavailable` refuses nothing. The edit stays open, and the same batch goes out again.
- `too_large` refuses after `renew`, but only when no attempt is without an answer. With one, the batch can be stored, so the server steps down.

Two designs are here that the rules do not use, because they show the reason: a door in the journal that `commit` checks (J7), and holds that the journal stores.

## A canvas that sleeps

`sleep` and `files` are about [Cloudflare](https://github.com/uinaf/sanguine/issues/9), where the object itself is the claim (O6). An **old instance** is an earlier one that still runs beside the object.

What the cases of `sleep` show:

- **The object stores a moment before it grants a hold, and waits until it is stored (H5).** No grant goes past it. Without the write, or with a grant before its answer, the next instance finds no moment, or an old one. A renewal that does not look at the moment goes past it.
- **After each start, agents wait until the moment that the start finds.** It does not matter if the sockets are open: after a sleep they are, and the holds are forgotten.
- **A later moment does not make a wait longer.** The object knows the holds that it grants itself. Otherwise one person who drags keeps agents away from every card, for as long as the drag goes on. The case is a bounded one: an edit must not wait while the object stores a third moment.
- **A restore stores the latest moment that can be.** Otherwise a backup brings an old one back, and an agent overwrites a card that somebody still holds.
- **The margin is a sum.** Two instances can have clocks that differ, and the clock of a person can be slow. A margin for one of the two is too small when both happen (H6). The object also counts a hold with the margin, because Ann can still believe in it. For a removal and a restore, the margin covers the slow clock of an old instance.
- **With a stored moment, holds need no check of O6.** A `get` that memory answers does no harm to them, and neither does a hold that outlasts the check. The checks are for what an instance sends.
- **The design that is not taken: agents wait one claim lifetime and the margin after each start, and nothing is stored.** It holds too, but its margin has to cover two slow clocks: the one of the old instance during its check, and the one of Ann. A quiet canvas always sleeps, so the first edit of an agent would always wait more than 5 seconds. One hold lifetime is too short for it: with 5 ticks for a check and 4 for a hold, an old instance that has just passed its check grants a hold that ends after the wait.
- **Work that waits needs one timer, and nothing else may have one.** Without it, the object sleeps and forgets an edit. The agent does not send it again, because its socket is still open. With a timer that never ends, a quiet canvas never sleeps.
- **A check is a write, and counts from its question.** When it is a plain read, or a `get` that memory answers, an old instance takes itself for the current one for ever. It sends to a person after the removal has returned. For a refusal, `room` has the same mistake: an old primary answers `renew`.
- **A removal waits after each start,** also when the log already has it and somebody asks again. The model leaves the wait out when no old instance runs. The object cannot know that, so the rule is stricter.
- **A start asks the log who was removed,** and compares the history of each socket. The sockets stay open over a sleep and know neither.
- **Each message looks at the end of the pass.** So no timer is needed for it: the socket stays open and gets nothing.
- **A restore in the same object needs the history in the check and in the commit.** The instance is still current, but its room is from before.

`files` is a proposal, because P4 has no rule for files yet. The object keeps a list that says which entries are in which file. An entry moves in four steps: the file goes out, the store confirms it, the list names it, and then the entries go one by one. The object can stop between any two steps. What the cases show:

- **The list names a file only after the store has confirmed it, and entries go only when the list in the storage has them.** Otherwise an entry is nowhere.
- **A file name is never used twice,** also not after a restore, so it has to be random. A number from the storage would come back with the backup. The store knows no fence. A file from before a stop can arrive much later, and takes the place of the new one.
- **Who deletes a file looks first, and then checks that it is current.** The other way round, an old instance deletes a file that the object has just put on its list.
- **A file stays as long as a backup can name it,** also when the start of the log is past it. Cloudflare can go back 30 days, so the file has to stay 30 days after the list has dropped it. The model has no days: a file stays while a backup names it.
- **A file stays while its move is open.** No list names it yet, and the object could take it for one that nobody needs.
- **Going back shortens the list,** and the step that names a file compares the history. Otherwise a file gives entries that the restore took away.
- **A restore and its new history id are one step.** Otherwise a reader goes on after its last entry, and gets an entry of another history.
- **A reader that misses a file asks again.** The file can be gone because the start of the log has moved.
- **A read takes the list and the entries from one moment.** Otherwise the entry moves between the two, and the reader finds a hole.
- An old instance that reads for others does no harm here. J4 forbids it, and the model only shows that these promises hold without that.

What both take from Cloudflare:

| The model says                                                                                                               | Source                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sleep forgets the memory and keeps the sockets. A timer or work that is not finished prevents it                           | [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/), [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)                                                                     |
| Today it begins after 10 quiet seconds, but that is up to Cloudflare. So the model lets the object sleep at any quiet moment | [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)                                                                                                                                                                 |
| A crash or an update ends the sockets, and nothing tells the object before                                                   | [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)                                                                                                                                                                 |
| An old instance can run beside a new one, and does not notice before it uses the storage                                     | [Known issues](https://developers.cloudflare.com/durable-objects/platform/known-issues/)                                                                                                                                                                          |
| A write and an awaited `storage.get` fail in an old instance. A plain SQL read does not                                      | Measured on a real deployment. The page above says that every use of the storage fails. [The docs](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) also say that `get` can answer from memory. So in the model only a write is a check |
| An old instance keeps its sockets                                                                                            | **No source.** After an update they were closed. When the network is cut, nobody knows, so this is the worst case                                                                                                                                                 |
| No write of an old instance lands after the first write of the new one                                                       | **No source says it in these words.** It follows from [one instance for each id](https://developers.cloudflare.com/durable-objects/platform/known-issues/), and the measurements agree                                                                            |
| The clocks of two instances can differ                                                                                       | **No source** says how much. The model tries 1 tick                                                                                                                                                                                                               |
| A recovery puts back the whole storage at the next start, up to 30 days                                                      | [Recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)                                                                                                                                             |
| A stored file is there for everybody at once. The last write to a name wins, and one without an answer can still arrive      | [R2](https://developers.cloudflare.com/r2/reference/consistency/)                                                                                                                                                                                                 |

The model uses no alarm, and does not count on Cloudflare holding back a message until a write is stored (rule R2).

## What it does not show

- **Larger cases.** It is a search of small ones and no proof. The journal takes a batch only from the newest owner, on the head that it was decided on, so more servers or edits add more refused batches. That is an argument, and the model does not check it.
- **Parts of these rules.** A group has one edit, or two of different people. There is one card, so a hold on its parents, its children or a part of a text (H7) is missing. Ann lets go of one hold at a time. A closed connection does not release her hold, so H11 is shown only for a release that she sends. That an agent of the holder hears `held` too (H9) is in [the other model](../README.md). Passes, an agent with its person, and a stopped run that starts again (S6 to S8) are missing too. So are the digest of an edit (E3), and signed positions and the read-only canvas (E9). `logs` has the history only for a save. For a pass or a run it knows only if Ann got it before the restore. It has no undo of such a run. It has no digest, so a save that is found always has the same content (E12). It compares the numbers of two histories where a real server has to ask with `renew` (E12). An adapter and its reader are one step, so the guard of J11 stands at the reader. It has no clock, so a server that waits too long for a batch can step down at any moment (S9). It has no Stop, and deciding and sending a batch are one step. Messages arrive in any order, so the order in which a client sends its edits (E3) does not matter here and is not checked.
- **Parts of O2 to O4, O6, O7 and H5, and no promise breaks without them:**
  - Clients that stay connected and see "not saved" (O3). That is for the simulator and [#38](https://github.com/uinaf/sanguine/issues/38).
  - Live drags (O3). The model has only what is stored: an edit of an agent, and what comes after a removal.
  - What extends a claim (O2): each `commit`, and a timer when nobody edits. In the model a server can also renew at any time. Without that it is quiet more often, and no promise here is about that.
  - The 5 seconds of a claim (O2). Here it is some ticks long.
  - The 1.5 seconds of a standby (O4).
  - A server that sends its clients away after 30 seconds without the database (O7).
- **Parts of O9, O10 and S2.** `owner` has no fence or history id that a claim can get wrong, no answer `held` with an address and a time, no restore, and no database that is away. A removal is the same as a Stop. A server looks if somebody answers at the address of the owner, but nothing breaks without that: a missed renewal is enough to come to rest.
- **Parts of `sleep`.** At most one old instance runs beside the object. There is one card, one agent, one restore, and one removal. The model does not say who is told what before a socket closes (S5), and a new pass after a restore is missing. A removal in the same case as a restore is only in `logs`. An object that loses its memory in the middle of work, with its sockets open, was seen under load: for holds that is the same as a sleep, but an edit that is lost there is missing. The end of a pass has no margin and no slow clock, and the rules do not say which clock counts. That [the clock of an object stands still while code runs](https://developers.cloudflare.com/workers/runtime-apis/performance/) (H6) is missing. Ann sends no edits and no release here, so H11 is only in `lease`. After a crash, an agent can come before an edit that Ann sends again. The model has ticks and not seconds, so the 9 seconds of H5 are an argument: a hold and a moment that is 0 to 3 ticks later hold. What an old instance does outside the object, such as a webhook, counts as sending.
- **Parts of `files`.** At most two files and three entries, and three files and four entries without a restore. A stored file is never damaged, and the two checked snapshots that P4 asks for before the start of the log moves are only in `snapshots`. A file that arrives after its move was given up stays in the store until somebody clears it away, and no promise is about that. One backup is made, at any moment.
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
- **Parts of `resend`.** The start of the log can go past the last entry, which P4 forbids: these are more stories than the rule allows, and the promises hold in them too. There is one edit id, so nobody uses the number of the edit for another edit, and `number_reused` and a new client id (E1, E3) are missing. So are the answer "undone", and an edit from a history that the server does not know, which asks with `renew` (E12). A restore counts by its position only. An edit with the same id and other content is missing too. The person does not decide, but can do everything that a person may do: so it does not show which edits a page sends by itself (E12). An edit after `unknown` ends there. The server never answers from its memory. What Bo saves, another edit of page 1, forgetting and deleting are one step each. A failover never loses what a standby has confirmed, and an old primary does not go on. That a `find` names the fence (J10) has no guard, because nothing breaks without it.

## When you change it

- **A new rule** needs a guard, a case that breaks without it, and its saved story. A test fails when a guard has no such story. Three guards have none, because nothing breaks without them: in `room` an owner looks for its batch in the log, in `logs` an owner reads again when a read has a lower head, and in `files` only a current instance reads for others.
- **A number of states changes** when you add a step or a field. Say in the pull request why. A smaller number can mean that the search does not reach something any more.
- `forget` in [`room/change.ts`](room/change.ts) drops what can not matter any more, so that equal states become one. A mistake there can hide a broken promise. The numbers of most cases come from an older program in Blood. It took a gap in the stored numbers for a refusal, so the cases with a refusal, and "edits are taken in any order", have new numbers. So has "the journal fails twice", because `unavailable` refuses nothing any more. Another one in TypeScript, which stored states in another way, agreed on every case that both had. The new numbers come only from this program.
