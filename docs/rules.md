# Rules for saving, people, agents and text

These rules are binding for the core, the server and the clients. Code, tests and issues name them by number.

Every rule needs a test that has failed with the rule removed. Changing a rule needs a model run that passes and a second reviewer.

Each rule needs that test before the first release. `pnpm guard --list` lists the rules without a deliberate break. [Planned breaks](../lab/guard/promises.ts) link each to its issue.

## Words

| Word | Meaning |
|---|---|
| Canvas | One shared document. It has its own log |
| Artifact | A tree of files that belongs to a canvas. It has its own log under the claim of the canvas ([#80](https://github.com/uinaf/sanguine/issues/80)) |
| Core | The code that decides edits on the server and previews them in each client. It knows no clock, network or disk. It is written in [Blood](https://github.com/anomalyco/blood), a language that compiles to WebAssembly |
| Client | One open editor with its own client id, such as a tab (E1) |
| Room | One canvas in the memory of its server, with the two copies of R1 |
| Claim | What makes one server the **owner** of a canvas, for a limited time (O2). A newer claim takes it over, but not at any time (O9) |
| Fence | A claim number that increases within one canvas history. After a restore the number can repeat, so the journal checks the history id too |
| Edit | What a client asks to change |
| Edit id | Names one edit for ever: `made_at` and 16 random bytes. `made_at` is the position in the log that the page had when the person made the edit (E2) |
| Entry | What the log keeps: the result of a saved edit, or something else that must last, such as a stop (S1) |
| Group | Edits that the core decides together |
| Batch | The entries that the journal stores in one transaction, such as those of one group |
| Log | All entries of a canvas, or of one artifact, in order. Old entries can be deleted from its beginning. The **start of the log** is the position of the first entry that counts (P4) |
| Restore | The canvas goes back to an earlier position, by a backup or by a step of the operator (P10) |
| History id | Names one version of a canvas with all its logs. Each restore creates a new one (E11) |
| Journal | The code that stores and reads the log in a database, with the calls of section 1 |
| Trap | The core stops in the middle of an input. That core is lost (R3) |
| Hold | Temporarily blocks agent edits to an object, its parents and its children. In text it covers only the lines being typed in (H7) |
| Run | One piece of work of an agent. It can be stopped (S8) and undone (section 7) |
| Pass | The signed permission to use a canvas, with an end time (S6) |
| "In the test", "in the model" | Our experiments before this repository, with small test cores, models and real databases. They are not public, so nobody can check their numbers here |

## 1. Journal

```ts
interface Journal {
  claim(canvas: string, address: string, why?: Why): Promise<Claim | Held>
  commit(batch: Batch): Promise<Answer>
  read(from: Place, after: number): Promise<Reading>

  // Asks if the claim still holds, and stores nothing (J8).
  renew(owner: Owner): Promise<"held" | "lost">

  // Not written yet. Issue #41 builds these and may choose other names. P2, P4 and P7 say what each one does.
  beginSnapshot(owner: Owner, name: string, position: number): Promise<Done>
  writePart(name: string, index: number, part: Uint8Array): Promise<Done>
  publishSnapshot(owner: Owner, name: string): Promise<Done>
  storeVerdict(owner: Owner, name: string, isGood: boolean): Promise<Done>
  readSnapshot(from: Place, name: string, index: number): Promise<Uint8Array | "damaged" | "gone">
  dropSnapshot(owner: Owner, name: string): Promise<Done>
  moveStart(owner: Owner, position: number): Promise<Done>
}

// `not_now` means that something in P2, P4 or P7 is not true, and nothing has changed.
type Done = "done" | "fenced" | "not_now"

type Owner = { canvas: string; history: string; fence: number }
type Claim = { tag: "claimed"; history: string; fence: number; head: number }

// The address of the owner, and the time until its claim runs out, on the clock of the database.
type Held = { tag: "held"; address: string; leftMs: number }

// The reasons of O9 to claim while another claim lives. `stop` is for a Stop and for a removal,
// and the server gives it also when no claim lives (O10).
type Why = { tag: "again"; owner: Owner } | { tag: "no_owner_there" } | { tag: "stop" }

// `log` is empty for the canvas, or the id of an artifact.
// Only an owner gives a fence. Without one, `read` does not check the fence.
type Place = { canvas: string; log: string; history: string; fence?: number }

type Reading =
  | { tag: "entries"; head: number; entries: { position: number; entry: Uint8Array }[] }
  | { tag: "starts_at"; position: number }
  | { tag: "restored"; history: string }
  | { tag: "other_fence"; fence: number }

type Batch = Owner & {
  log: string
  expectedHead: number
  batchId: string
  entries: Uint8Array[]
}

// Each `head` is the head of the log in the batch.
type Answer =
  | { tag: "stored"; head: number }
  | { tag: "fenced"; fence: number }
  | { tag: "conflict"; head: number }
  | { tag: "failed"; reason: "unavailable" | "too_large" }
  | { tag: "unknown" }
```

`commit` does this in one transaction, in this order:

1. Lock the canvas row, also for the log of an artifact. SQLite has no lock for a row, so there it is the write lock of the file.
2. If the history id is not the current one, or the fence is not the newest, answer `fenced`.
3. If the last stored batch of this log is this one, answer `stored`.
4. If the head of this log is not `expectedHead`, answer `conflict`. A log that does not exist has head 0, and its first batch creates it.
5. Store all entries, the new head and the batch id. Extend the claim. Flush to disk. Answer `stored`.

| Answer | What the server does |
|---|---|
| `stored` | Confirms the edits and sends them out |
| `fenced`, `conflict` | Steps down and tells clients to reconnect. Refuses nothing, because the batch may be stored |
| `failed`, `unavailable` | Sends the same batch again. Refuses nothing |
| `failed`, `too_large` | Steps down if an earlier attempt was `unknown`, because the batch may be stored. Otherwise refuses the edits, after J8 |
| `unknown` | Sends the same batch again. Every timeout is `unknown` |

- J1. One open batch per log. Decide the next one only after an answer.
- J2. A batch id is new for each decision and the same for each resend.
- J3. Checking first and writing later is not allowed.
- J4. `read` returns every entry in order, without gaps, from the primary database. When the first position it was asked for is before the start of the log (P4), it answers `starts_at`, also when that entry is still there. On Cloudflare, an old instance can still read old data without an error, so only an instance that has just passed the check in O6 may read for someone else. The history id, the fence, the head, the start of the log and the entries come from one snapshot of the database. **`read` checks the history id first and the fence second.** A fence counts only within one history id, and a restore can bring back a lower one. `entries` always names the head, also when the list is empty because the position is at the head or beyond it. `starts_at` names the start of the log, also when an earlier entry is not deleted yet.
  - **`read` may give only the first part of the entries.** While the last position is below the head, the caller reads on from there. Each part is a `read` of its own with all its checks. When the start of the log moves past the next entry in between, the next part answers `starts_at`.
  - A log that does not exist is empty with head 0, but only after the history id and the fence were checked.
  - `read` throws an error when nobody has claimed the canvas. It also throws when the position is below the head, but no entry comes after it. A hole between two entries is an error too. So none of these ever looks like an empty log or like the end.
- J5. Not finding a batch in the log proves nothing. It can still land.
- J6. An adapter refuses to start when the database may confirm before the disk has the data. Postgres with `synchronous_commit = off` lost 5,082 saved batches in the test. SQLite below `synchronous = FULL` is refused too.
- J7. The journal has no access version. Stop, removal and undo are log entries, so the head check covers them in the log of the canvas. In the log of an artifact, S9 covers a Stop and a removal, and undo changes only the canvas. An object of the canvas can name a revision of an artifact, which is one entry in the log of the artifact. That name is a value like any other, so an undo puts the earlier name back by U4. It takes no revision out of the log. **The permission race and all fault runs must pass with this contract.**
- J8. **A server refuses an edit only after the journal has said that its claim still holds.** An older owner cannot know that the newer one stored this edit. The server asks after it has decided to refuse, and an earlier answer does not count, because a newer owner can have claimed since then. `held` from `renew` says that the claim holds, and so does `stored` for other edits of the same decision. On Cloudflare there is no claim row, so `renew` is the check of O6 there: an awaited `storage.get` of the history id. If it succeeds and gives the history id of the server, the answer is `held`. If it fails or gives another one, the answer is `lost`. This counts for every rule that asks with `renew`, also for E12. After `lost` the server steps down and refuses nothing. This check comes before each refusal, also before one that the server repeats.
- J9. A refusal goes only to a connection that was open when the server asked. When a `stored` takes the place of `held` (J8), that is the moment when the server first sent this batch. A client that connected later may come from a newer owner, which stored the edit. It hears nothing of this refusal. It has sent its open edits again when it connected (E6), so the server asks the journal again and then answers.
- J10. **An owner reads with its fence.** If the fence in the database is another one, the answer is `other_fence`. A lower one means an older copy of the database: the owner reads again. A higher one means that its claim is lost: it steps down. After `restored` it steps down too and claims again, and that claim names the current history id. The head alone does not show this, because `claim` names the head of the canvas and not the heads of its artifacts.
- J11. A reader that is not the owner can get a lower head than its own position. That is an older copy too. It keeps its position and reads again, because going back would give it the same entries twice. **`restored` must come from the primary database,** because an older copy names an older history id, and the reader cannot see the difference. An adapter that knows that it reads an older copy, or cannot tell, throws an error instead, and the reader reads again. How each adapter can tell is not decided: see section 10.

## 2. Ownership

- O1. Claim first, read second.
- O2. A claim lasts 5 seconds, on Postgres and on SQLite. Each `commit` extends it. A timer extends it every second when nobody edits. **While a claim lives, `claim` from another server changes nothing and answers `held`,** except in the cases of O9. How the client then finds the owner is [#76](https://github.com/uinaf/sanguine/issues/76). On Cloudflare the same 5 seconds are the longest time between two checks of O6.
- O3. When its claim runs out, a server stops sending other people's changes, live drags included. Clients stay connected, can keep working and see "not saved". The outage test must cover this.
- O7. A server that cannot reach the database for 30 seconds tells its clients to look for another one. This number is a guess.
- O4. After a database outage, a standby waits 1.5 seconds before it claims.
- O5. A refused connection to the owner is only one half of a reason to claim early (O9). It is never proof that the owner is gone. Two servers that cannot reach each other both see it, and would take the canvas from each other for ever.
- O6. On Cloudflare the object itself is the claim. There is no claim row and no renewal, so no `claim` answers `held`, and O9 and O10 do not apply. What `renew` means there is in J8. An instance is current only if a write or an awaited `storage.get` succeeds. A plain SQL read proves nothing. Before it sends canvas content on a stream that stays open, it checks this at least once per claim lifetime, and ends the stream if the check fails. It also checks before anything that acts outside the object: a webhook, a file, a publication, a call to another object or an MCP answer. Renewing a hold may keep a canvas awake.
- O8. **A new fence never goes on an old decision.** A server that loses its claim drops everything that waits or is half done, also when it claims the canvas again. The clients send it again, and it is decided again.
- O9. **When no claim lives, any server may claim.** A claim ends when it runs out, when the owner gives the canvas back in a planned stop, or when the canvas is restored (P10). **Every `claim` that succeeds gives a new fence, higher than all before it under this history id,** also in case 1, so a batch from before it is `fenced`. While a claim lives, `claim` succeeds in exactly three cases. The database checks what it can see, under the lock and with its own clock: the history id and the fence in case 1, the 2 seconds in case 2, and O10.
  1. **The owner claims again,** for example after a trap (R3). It names the history id and the fence that its own `claim` gave it, and both are still the newest. The database does not compare the address. A server that reads a newer fence in an answer of the journal has lost its claim, and never names that fence here. If its claim was for a Stop or a removal that is not stored yet, the new one is too.
  2. **The owner is gone.** Both of these are true: nobody at its address answers as the owner of this canvas, **and** nothing has extended the claim for 2 seconds, no `commit` and no timer. The 2 seconds are a guess. [#38](https://github.com/uinaf/sanguine/issues/38) measures them.
  3. **A Stop or a removal cannot reach the owner** (S2).

  In every other case the server waits until the claim runs out. That includes a server that starts again: its name and its address give it no right to its old canvas, because two processes can have the same ones during an update. Case 2 is enough for it.
- O10. A claim for a Stop or a removal cannot be taken by case 2 or 3 until that is stored, or until it runs out. This counts for every claim with the reason `stop`, also when no other claim lived. Without this, two of them can take the canvas from each other before one is stored. The journal cannot read an entry. So the Stop or the removal is in the first batch of this claim, in the log of the canvas, and the server sends no batch before it to any log. It has nothing to wait for in S9, because it dropped all older work (O8). The journal takes the first `stored` as the end. A claim for another Stop or removal hears `held` until then, and that request is tried again with its own id, as in S2. **This has a limit:** the timer of O2 extends this claim too. When a server can extend its claim but cannot store the Stop, for example because the disk has no room for a new entry, no other server can store one either. Then every caller hears the same as in S2 when the database cannot be reached, and tries again. Without the timer, two servers whose Stops are not stored in time take the canvas from each other again.

## 3. State in a room

- R1. A room keeps two copies: decided and confirmed. Joining clients, snapshots and followers see only the confirmed one.
- R2. "Saved" and the new entries leave the server only after `stored`. Cloudflare does not enforce this. In the test it delivered "saved" and then failed the write, 20 times out of 20. Write first, then send.
- R3. After a trap, the server claims again, reads the journal and rebuilds the room. It claims first, because the last batch can still be on its way. An edit that is already stored is never refused. The rest of the group then runs one input at a time, so that only the input that traps is refused. Its sender is blocked for a minute.
- R4. If a stored entry traps during a rebuild, the canvas opens read-only from the newest good snapshot and raises an alert. A sender cannot cause this with an input that was refused.

## 4. Edits and reconnecting

- E1. Each open editor has its own client id from the server. Two tabs never share one. A new tab may take over the id and the open edits of a closed one, under an exclusive lock on the device, and only after the last write of the closed one has ended. E12 says which of these edits it sends by itself. **A page takes a new client id in two cases:** its number belongs to another edit (E3), or another open page is connected with the same id. To tell that page from a reconnect, the first message has a random value that a page makes when it opens and never stores. The page first stores the new id on the device. Then it numbers its open edits again in their order and goes on. Each edit keeps its edit id.
- E2. A client numbers its edits. **An edit gets its edit id when the person makes it, and keeps it on every try:** under another number, from another page, after "refused", and when the page has moved on in the log. The edit also names the history id in which it was made. The digest covers that history id, the edit id and the changes, and the server computes it itself. The entry stores the client id, the number, the edit id and the digest. **The id of a new object is made from the edit id and the place of the change in the edit,** and the core refuses any other. So an app can not choose it, but the SDK gives it to the app at once, before the server has answered. The device keeps with each edit what the person saw: the value and the writer of each field that it sets, and the whole object that it deletes. The device marks an edit as sent before it sends it.
- E3. **No edit is stored twice.** The server goes through this list for each edit, also for text. The first line that is true gives the answer:
  1. The number belongs to an edit with another digest: `number_reused`. This settles nothing.
  2. The log has the edit id: "saved" at that position, also under another number or client id, and also before the start of the log. With another digest the edit is refused.
  3. The edit can be in a deleted part of the log: `unknown` (E12).
  4. The number is below the oldest open edit that the server has for this client: `forgotten` (E4).
  5. The server remembers a refusal of this number: the same refusal.
  6. `made_at` is above the head, and the edit names the present history id: the server reads again, as in E9. If that changes nothing, the edit is refused.
  7. Otherwise the core decides. The check of the permission (S6) comes here and not earlier, because a person who was removed still hears about an edit that was saved (S5).

  So the same edit gets the same answer again, except that a refusal becomes "saved" when the log has the edit since then.
  - **The look into the log** is `find` (J12). It comes after the last batch of this log has its answer and before the decision, and nothing else is stored in between (J1). When `find` names a lower head than the server has, it was an older copy, and the server asks again. The same history id with the same head means the same log. So after a right look the journal never answers `known`.
  - `forgotten`, `unknown` and "not in the log" refuse nothing and stay true under a newer owner, so they do not wait for `renew` (J8).
  - The server may answer from its memory when it holds the edit id of every entry from the earliest place of the edit on (E12).
  - **An edit id never stands twice in a group.** The group ends before the second one, and the rest keeps its order.
  - When line 2 finds an edit under another number, this number is settled too. No entry says that, so no snapshot holds it, and the next server finds the edit in the log again.
  - A room tries the edits of a canvas in the order in which they reached it, also after it split a group. When a room stops, each client sends its open edits as E6 says, in their own order, and nothing promises an order between clients. A save of an artifact has a save id in place of the client id and the number. The id counts for one author and one artifact, so the same id of another author is another save. The digest covers everything that the caller chose. The server looks for it in the log of the artifact before it decides the save.
- E4. The server remembers exact numbers and their answers, never only the highest. The answers to saved edits, from the oldest open edit on, are part of every snapshot. A refusal never is, because a replay of the log does not know it (P2). Each message from a client names its oldest open edit, and an entry stores that number too, but never a lower one than the server has for this client, and never a higher one than the number of its own edit. A new client begins with 1. A server that loads an entry which breaks this refuses the log. The server forgets the answers below that number when such an entry is stored. **A message alone makes it forget nothing,** because a replay does not know the message. It never forgets an answer because the client has heard it, because the same edit can still be on its way. A refusal is not an entry, so a crash can forget it. The new server then decides that edit again, but only when its number is not below the one that the server has for this client. Below it, the server saves nothing and answers `forgotten`. It has looked into the log before (E3), so **this answer names the position up to which the log does not have the edit.** A client that heard "refused" does not send it again by itself, but a device that was set back to an older copy does, and then the edit can be stored, if its number is not below that one. **A stored entry outranks a refusal,** the one that the device remembers and the one that the server remembers. When a page finds its own edit in what the server sends, with the same edit id and digest, the edit is saved.
- E5. A client keeps an edit on the device until it hears "saved", "refused", `unknown` or `forgotten` for that exact edit. An answer other than "saved" counts only for the newest number of the edit. **Until then the person sees "not saved" and can keep working.** If the journal does not answer, neither to the batch nor to `renew`, the edit stays open and the person still sees "not saved". The server asks again, goes quiet when its claim runs out (O3), and after 30 seconds sends its clients to another server (O7). That server decides the edit again, so it can still be saved or refused. **After `forgotten` the person hears "not saved".** That is honest only because the server has looked into the log (E3). The person can send the edit again, under a new number and with the same edit id. If its entry comes later, the edit is saved. Only after `unknown` the person hears that nobody can tell any more. A slow reader that is reset to the current canvas keeps its id and its unsent edits.
- E6. When a client reconnects, it names the history id, its last position and its oldest open edit. When the server has the same history, the client then sends every open edit, also the ones that it has sent before. For another history see E12. **It also asks for each edit that it still shows as refused or not saved (E12),** because another page can have stored it since then, and the entry can be older than what the page reads now.
- E7. Both sides ignore messages from an older connection. **The server decides none of them, also when one arrived earlier and has waited since then.** Otherwise it can store an edit after the person heard "refused" and gave it up.
- E8. A client that waits too long for an answer reconnects and sends the same edit with the same number. On Cloudflare a socket can close with 1006 at any time, also on a canvas that nobody touches, and 1013 means overload. The client waits a random moment before it reconnects.
- E9. A client applies entries in order. Within one history id, a client that is ahead of its server never goes back. The server signs each position that it sends. Only a signed position counts here, so nobody can lock a canvas with a false one. The server steps down and reads again. If it is still behind after a fresh read, the canvas opens read-only and raises an alert, because someone restored a database by hand.
- E10. **Forgetting a client is an entry.** The owner writes it when the last saved edit of a client is more than 24 hours old, by the times in the entries. The entry names a position, and forgets every client whose last saved edit is not after it. So each server that loads the log forgets the same clients, and their refusals too. **A forgotten client counts as a new one:** its oldest open edit begins with 1 again. It hears nothing of this, and sends its open edits as always. What was saved, the server finds by the edit id (E3). So this ships only after E3.
- E11. Each canvas has a history id. Each restore creates a new one, by a backup and by a step of the operator (P10). **The canvas keeps every earlier history id, oldest first, each with the position to which the canvas went back when it was replaced.** The restore writes this in its own transaction, and `claim` gives the list. `claim`, `commit`, `renew`, the client's first message and every pass carry it. So do `read` and the stored position of every follower, which starts again after a restore. A client with an old history id is disconnected when it reaches the restored canvas, or when its old server learns that it lost its claim. It then follows E12. The server that signs passes for the team's app also gives it the current history id. **A pass and an agent run count only in the history in which they began.** A restored canvas can lack a removal or a Stop that came after it, and nothing can bring that entry back. So after a restore the server refuses every older pass, and the app decides again who gets a new one. The app must keep its own list of the people whom it removed, because the canvas can have forgotten it. No older run goes on, also when nobody stopped it. A person starts a new one, and an older run that is in the log can still be undone. A late write from before the restore is refused, even when its fence and head match.
- E12. **After a restore or a long time, an open edit is sent again only when the server can tell if it was saved.**
  - **The earliest place of an edit** is the entry after the lowest of these positions: its `made_at`, and the position to which the canvas went back in each restore since the history that the edit names (E11). When the start of the log is after that place, a missing edit proves nothing. The answer is `unknown`, and the server never decides the edit. A false `made_at` changes nothing here: in the present history E3 refuses it, and in an older one the position of the restore counts. When the server does not know the history id that an edit names, it asks the journal with `renew`. After `lost` it steps down, and after `held` the answer is `unknown`.
  - **A page can ask for an edit without sending it.** The answer is "saved" at a position, "not in the log" up to a position, or `unknown`. It names a position, so it is true also while a batch is open. **When the log has the edit above the head that the server knows as confirmed (J12), the server waits for `stored` before it answers.** On Postgres a read can show an entry that no standby has yet, and it can still be lost. The page takes "not in the log" back when the entry comes or a later answer finds it.
  - **What a page sends by itself:**

    | The edit | By itself | The person decides |
    |---|---|---|
    | Of an open page, with the same history | Always | Never |
    | Of a closed tab | When the log does not have it, and everything that it changes is still as the person saw it (E2) | When something has changed: "A move to 3 4 was not saved. The card is at 5 5." |
    | After a restore | The same | When something has changed: "The canvas was set back to an older version. A move to 3 4 is not in it." |
    | The answer is `unknown` | Never | Always: "Nobody can tell any more if a move to 3 4 from 24 September was saved. If you send it, it may happen twice." |

  - "Send again" keeps the edit id of the line that the person chose. Only after `unknown` does the edit become a new one, with a new edit id and so with new object ids, and the later open edits use these. An edit that was saved and then undone counts as saved.
  - A save of an artifact names the history id that its author had when it started. If the server has another history id, it never decides the save, also when it arrives for the first time. Nobody can see from two history ids which one is newer, so the server asks the journal with `renew`. After `lost` it steps down, and the save stays open. After `held` the save is from before a restore, and the server looks only in the restored log. The same author, save id and digest mean saved. The same author and save id with another digest are refused, as in E3. Not found means `unknown`. So a save that was "saved" before the restore can now be `unknown`, and here this rule goes before the first answer of E3. A server that has not learned of the restore yet can still say "saved" about a save that is in its old log. If the save is not there, it decides it, and the journal answers `fenced`.
- E13. **Each entry stores the value that it replaced, and who wrote that value.** A delete stores the whole object. Undo then never needs an entry from before the run.

## 5. Stop, removal and passes

- S1. Stop and removal are entries. They return only when stored.
- S2. If the owner cannot be reached, the caller claims the canvas and writes the entry. If the database cannot be reached, the answer is "not removed yet", and the request is tried again with the same id. By O3, the old server is quiet after at most one claim lifetime.
- S3. After a recent takeover, removal waits one claim lifetime plus the clock margin before it returns.
- S4. No canvas content is sent to a removed person after the removal is stored. An old server can still send until S3 has passed. Their connection closes after S5.
- S5. Before that, the person hears the truth about their open edits. Some may have been saved.
- S6. Every operation is checked against the current permission and the pass's end time, not only the connection. A pass has a version.
- S7. An agent is checked together with its person.
- S8. A stopped run id never starts again. After a restore, no older run goes on at all (E11).
- S9. **A removal closes the door first.** From then on the server decides and sends nothing more from this person. If it has decided something and not sent it yet, it drops that decision. The server keeps their open work, also that of a dropped decision, and they hear no answer yet. Then it waits for the final answer to each batch with their work that it has already sent, in every log. Only then does it decide the removal. If an answer does not come within one claim lifetime, the server steps down, and the caller sends the removal again with the same id (S2). The same counts for a Stop, but only for the work of that run, in every log. The person and their other runs go on.

## 6. Holds

- H1. The owner keeps holds in memory and is the only one that decides agent edits.
- H2. While an agent's edit or an undo is open, the server grants no new hold on the objects that it touches.
- H3. A hold always ends before the server's claim ends.
- H4. The server counts a hold from when it granted it. The client counts from when it asked, because the grant can arrive late. Releases are numbered, so an old release cannot end a new hold.
- H5. After a takeover, agents and undo wait one claim lifetime plus the clock margin. On Cloudflare they wait one hold lifetime plus the margin after **every** start of the object, also after sleep, because sleep forgets all holds.
- H6. The clock margin covers a slow clock on each side. A margin of 0 or 1 tick failed in the model and 2 passed.
- H7. A hold covers the whole object, its parents and its children. In text it covers only the lines being typed in. Those lines move with other people's edits, like any position in the text.
- H8. A hold starts at 4 seconds and is renewed every second. This is a guess. [#45](https://github.com/uinaf/sanguine/issues/45) measures how often a person loses a hold on the 40 ms link with stalls, and changes both numbers if it is more than 1 in 100 drags.

## 7. Undo of a run

- U1. An undo is one entry. It holds the changes, the skip list and "this run is stopped".
- U2. It is decided on the newest state. If the log moved, it is decided again.
- U3. There is one undo per run. Every later request gets the stored answer, also with a new request id. This check comes before U8, so an old run keeps its answer.
- U4. For each field that the run wrote last, put back the latest value from anyone else. Walk back through the run's own entries and their replaced values to find it.
- U5. Bring back deleted objects and move objects home. Repeat until nothing changes.
- U6. Remove a new object only if nobody else changed it, nobody holds it and nothing is left inside it.
- U7. Never split an undo. An undo of up to 10,000 changes must work on SQLite and Postgres. Above the limit of a host, refuse all of it and say so.
- U8. An undo needs every entry from the run's first change to now. If some of them are gone, refuse all of it and say that the run is too old.
- U9. Two undos of different runs are decided one after the other. This is not modelled yet. [#43](https://github.com/uinaf/sanguine/issues/43) models it before it ships.

| Reason for a skip | Meaning |
|---|---|
| `changed` | Someone else changed this field later |
| `in_use` | The run made this object, and someone changed it or put something in it |
| `deleted` | Someone else deleted the object |
| `held` | Someone is holding it now |
| `blocked` | Its old place is gone, or moving it back would make a loop |

**The model that checks undo follows U1 to U9**, with added and removed objects, objects that the run made and someone used, and holds. "Replay the log without the run" is not that model. It is right only for stories with field changes, so it is an extra check there.

## 8. Text

- T1. An edit has a base version and UTF-16 positions. At the same spot, the lower client id goes first.
- T2. One unconfirmed edit per client and text. Later typing waits and joins the next one.
- T3. Every refusal names its edit. Without this, a client sent the same text twice in the test. The server also refuses a base that is older than the client's own last stored edit.
- T4. The entry stores the request digest and the removed text.
- T5. A client that is behind reads the missing entries first and learns what happened to its sent edit. Then it moves its waiting text and sends it under a new number.
- T6. When a base is more than 2,000 entries of that text old, the server answers `rebase`. That number is then settled as not stored. The client keeps the text and follows T5.
- T7. Text entries stay readable as long as E10 allows a client to return. The client always reads the entries, also when there are many, and shows progress. 100,000 entries took about 2 seconds in the test.
- T8. E3 and E4 also hold for text. The test core remembered only the last edit per client, so this part is new.
- T9. Undo inside text that several people typed is not modelled. [#61](https://github.com/uinaf/sanguine/issues/61) models it before it ships.

## 9. Snapshots and old entries

- P1. Take a snapshot when the log since the last one is as large as that snapshot, and at least 1 MB.
- P2. **A snapshot counts only after somebody has checked it.** It has a name that nobody has used before, and goes through these states:
  1. **Being written.** The owner writes the parts of its confirmed copy (R1). It begins one only when no other snapshot is stored and waits for its check, and only at a higher position than the newest checked one. A part can be written only in this state, so a late part finds no place. A new owner removes a snapshot that another owner left in this state.
  2. **Stored.** The owner publishes it when all parts are there.
  3. **Checked** or **wrong.** A **checker** is another process, without a claim. It starts from a usable snapshot that is not newer than this one, or from an empty canvas and entry 1, if the log still starts there. It replays the log up to the position of the snapshot and compares what both hold. It never compares the bytes, because two snapshots with the same mistake would confirm each other. The owner stores the verdict under the name of this snapshot. When a part is missing or damaged, there is no verdict: the owner removes the snapshot and takes a new one.

  A snapshot is **usable** when it is checked and whole, and the entry after it is not before the start of the log (P4). Only a usable one can open a canvas, start a check or serve a follower. The newest snapshot is the one with the highest position. After two wrong ones in a row the server raises an alert and takes no more, until the operator allows it again. Otherwise a mistake in the program makes it try for ever. The canvas goes on, and its log gets longer. A damaged snapshot does not count as a wrong one.
- P3. A snapshot holds only what a replay of the log finds too: the confirmed objects, who last wrote each field, for each client the oldest open edit, the answers to its saved edits from there on (E4), and the position and the time of its last saved edit (E10), the open runs, people and their permissions, and recent text entries. It names the history id, and its position with a digest of the entry there. These lists are not in it, because something else keeps each promise:
  - **Stopped runs:** a run begins with an entry, and only an open run may save (S8, [#44](https://github.com/uinaf/sanguine/issues/44)).
  - **Undo answers:** the server looks for the entry of the undo in the log (U3, [#46](https://github.com/uinaf/sanguine/issues/46)).
  - **Forgotten clients:** a forgotten client counts as a new one (E10), and the log finds its saved edits (E3, [#39](https://github.com/uinaf/sanguine/issues/39)).
  - **Deleted ids:** see P9.

  Until its issue is built and the rule named here says the same, such a list stays in the snapshot.
- P4. **An entry stays where it is for 90 days.** A team can change this time. Named versions stay until someone deletes them, and the start of the log does not move past the position of one. Each entry stores what it replaced (E13), so the way back from a later snapshot to the objects of the version needs only the entries after it (section 10). After that time the owner can delete entries from the beginning of the log, one step at a time:
  1. It reads the last two checked snapshots again. If one of them is not usable, it deletes nothing. P8 says what it does with a damaged one.
  2. If both are usable, it moves the start of the log forward, past entries that are all older than 90 days, and at most **to the position of the older snapshot**. The entry there stays, because the snapshot names its digest. From then on `read` gives nothing from before the start (J4).
  3. It deletes the entries before the start in small pieces, each entry together with its edit id. An edit id never goes while its entry still counts, because a "not in the log" would then be false (E12). Each piece reads the start in its own transaction, and never uses a start that the server remembers, because a restore can bring back an earlier one. It needs no fence, because nobody reads these entries any more. When a server stops in between, the next owner goes on.

  **Each step of P2, P4 and P7 that others can see is one transaction. It checks the history id and the fence first.** Nobody sees a part before the snapshot is stored, and nobody sees an entry before the start of the log go, so these two need no fence. Every step can be done again when its answer is lost. An artifact has no snapshot, and an object can name any of its revisions (J7). So nothing is deleted from the log of an artifact yet.
- P5. Undo reads the log from one position to one position. When the start of the log is after the first change of the run, U8 refuses it.
- P6. A follower has a stored position. When the entry after it is before the start of the log, it hears `starts_at` (J4). Then it starts again from the newest usable snapshot, and knows that it missed changes. If there is none, it hears that and tries again later.
- P7. Keep the last two checked snapshots. An older one goes only when two newer ones are checked, and after the owner has read both again, as in P4. It can go while somebody without a claim reads it. So a missing part is damage only when the snapshot is still in the list. Otherwise the reader begins again with the newest one.
- P8. **A damaged snapshot never opens as an empty canvas.** A start takes the newest usable snapshot. If the newer one is damaged, that is the older one. If none is usable, it begins with entry 1, but only when the log still starts there. Otherwise the canvas does not open, and says why. A server that finds a damaged snapshot raises an alert. An owner that finds a damaged snapshot removes it and takes a new one, except when nothing is left from which the new one can be checked (section 10). It does not move the start of the log until it has read two usable ones again.
- P9. A deleted object never comes back through an old edit. Its id is made from the edit id (E2), and no edit is stored twice (E3). When an edit is too old to be found, the server does not decide it (E12). So the server keeps no list of deleted ids. **Only an undo brings a deleted object back, under its old id** ([#46](https://github.com/uinaf/sanguine/issues/46)). Until [#39](https://github.com/uinaf/sanguine/issues/39) is built, the server keeps each deleted id for 24 hours, in the snapshot too.
- P10. **There are two kinds of restore, and both create a new history id (E11).** What the rules say about a restore counts for both.
  1. **A backup of the whole database comes back,** with its entries, its snapshots and its start of the log.
  2. **The operator takes one canvas back to an earlier position** in the same database. First everything that it takes away is kept where no reader looks, and without a complete copy nothing changes ([#98](https://github.com/uinaf/sanguine/issues/98)). The step itself is one transaction. After it, `read` and `find` find no entry after that position, and every snapshot with a higher position is gone, in whatever state it was. It is refused, and changes nothing, unless a usable snapshot stands at or before that position, or the log starts at entry 1. The logs of the artifacts stay as they are, because an object names its revision (J7). Then perhaps only one usable snapshot is left.

  **A restore keeps every earlier history id.** A backup that comes back gets the ones of the database that it replaces, beside its own. A step back adds the id that it ends to the ones that the database already has. The backup alone does not know a history that began after it, and a follower from there would wait for ever. When nobody can read the replaced database any more, some of its history ids can be missing. A follower with such an id finds no history that it knows, waits, and raises an alert with its id (J11, [#36](https://github.com/uinaf/sanguine/issues/36)). The operator then adds each missing id, with the position to which the canvas went back.

  **When fewer than two snapshots are usable after a restore, and the log does not start at entry 1 any more, the owner does not wait for P1.** It takes the next one as soon as the canvas has an entry after the newest checked snapshot, or at once when it already has one (P2). Until two are usable, the start of the log does not move (P4).

  Work from before can still arrive after both. Three rules make it harmless:
  - **Every step that checks the fence checks the history id too.** A backup brings back an old fence, so a late server can have the present one.
  - **The name of a snapshot is random,** and never a counter or a position. A backup forgets the names that came after it. With a counter, one of them would come again, and a verdict or a part from before the restore would count for the wrong snapshot.
  - **Each piece reads the start of the log itself** (P4). A late server can remember a higher one than the backup has, and would delete entries that count again.

## 10. Not proven yet

- All rules together on Sanguine code. The first models and test cores passed. The real core now runs beside [the model](../model/README.md), and the real server and client loops run in [the simulator](../lab/sim/README.md), but only with the rules that are built.
- Power loss. The tests killed processes. No disk lost power.
- Undoing an undo, two undos, undo inside shared text.
- P1, P3, P5 and E13. No model shows them. [#41](https://github.com/uinaf/sanguine/issues/41) and [#46](https://github.com/uinaf/sanguine/issues/46) test them.
- An edit id, `find` before each decision, `known`, `forgotten` with a position, forgetting a client, and the earliest place of an edit (E1 to E7, E10 to E12, P4 and P9). The model has them, and [#39](https://github.com/uinaf/sanguine/issues/39) builds them. No room asks `find` yet, no entry has an edit id, and an app still chooses the ids of its objects. The model does not show `number_reused`, the new client id of E1, or which edits a page sends by itself (E12). [#39](https://github.com/uinaf/sanguine/issues/39) tests these three on the real client and room, in the simulator. An edit in shared text is not in the model either, and [#60](https://github.com/uinaf/sanguine/issues/60) tests it.
- P10. The model has both kinds of restore for a canvas and its snapshots, and `logs` has the kept history ids. It does not have the copy of what a step takes away, an artifact beside a canvas that goes back, the alert of a follower with an unknown id, or the time when the owner takes the next snapshot. [#41](https://github.com/uinaf/sanguine/issues/41) and [#98](https://github.com/uinaf/sanguine/issues/98) build it. A backup in the model is good. Nothing checks a backup before it is needed.
- Taking a wrong step back again, after the operator took a canvas back (P10). What came after that position is kept (P10), but no command brings it back, because new entries get the same positions. To bring it back in the same database, each entry and each snapshot has to name its history, and `read` and `find` have to know which history counts up to which position.
- Both checked snapshots are damaged while the canvas is open, and the log does not start at entry 1 any more. Then nothing can check a new snapshot, and the open canvas is the last good copy. The owner goes on and raises an alert. It writes a new snapshot marked "not checked", also at the position of an old one, keeps every part of the old ones, and does not move the start of the log. A start does not open from this snapshot by itself. The operator accepts it with one command. [#41](https://github.com/uinaf/sanguine/issues/41) builds this. The model stops before it: there the next start refuses.
- P2, P4, P6 to P8, and the start of the log in J4. The model has them, but [#41](https://github.com/uinaf/sanguine/issues/41) builds them. Old entries stay in the database for their 90 days. An archive outside of it is a later option, and needs rules of its own. A named version is not in the model. It keeps every later entry in the log until [#70](https://github.com/uinaf/sanguine/issues/70) gives it a snapshot of its own. The way back from a later snapshot, to a version or to any earlier time, is not proven, above all not for shared text. How the server measures 90 days when a clock jumps is not decided either. The oldest open edit is not in an entry yet (E4). [#181](https://github.com/uinaf/sanguine/issues/181) adds it. No call finds an edit by its id and names the start of the log from the same moment (E12). [#39](https://github.com/uinaf/sanguine/issues/39) needs it, and says how the server knows the earliest place where an edit can be.
- `held` in O2, O9 and O10. The model shows that a canvas comes to rest at one owner. It has no fence, no answer `held` with its values, and no restore, and a removal is the same as a Stop there. Today every `claim` succeeds. [#36](https://github.com/uinaf/sanguine/issues/36) builds `claim` in the journal, with its 5 seconds and the call that extends it, and [#38](https://github.com/uinaf/sanguine/issues/38) builds the reasons to claim early, measures the 2 seconds, and adds the call with which an owner gives a canvas back. The model lets each person reach each server, and [#76](https://github.com/uinaf/sanguine/issues/76) has to make that true.
- How an adapter can tell that it reads an older copy (J11). On Postgres, `pg_is_in_recovery()` finds a standby. It does not find an old primary that still runs after a failover. On Cloudflare the check in O6 is meant for it. [#36](https://github.com/uinaf/sanguine/issues/36) decides it for each adapter.
- J10, J11, O8, S9 and logs of artifacts. The model has them. [#36](https://github.com/uinaf/sanguine/issues/36) adds `log`, the head and the fence to the journal, [#37](https://github.com/uinaf/sanguine/issues/37) builds the door in the room, and [#38](https://github.com/uinaf/sanguine/issues/38) builds the takeover. The model has a removal, but no Stop beside an artifact and so no person whose other runs go on, no undo of a run from before a restore (E11), no wait of one claim lifetime, no removal that the database turns down, and no log whose start moves.
- J8, J9, and the answers to `failed`. The model has them. The journal has `renew`, but the room does not use it yet and still refuses after `unavailable`. [#37](https://github.com/uinaf/sanguine/issues/37) changes that.
- Going quiet after a lost claim (O3) while clients stay connected, and O7. [#38](https://github.com/uinaf/sanguine/issues/38) tests both.
- The 4-second hold and H4, in [#45](https://github.com/uinaf/sanguine/issues/45). T5 above 2,000 entries and T8, in [#60](https://github.com/uinaf/sanguine/issues/60).
- O6 and H5 on Cloudflare. They were measured on a real deployment, and [#71](https://github.com/uinaf/sanguine/issues/71) models them. Nobody can cut the network between Cloudflare's machines in a test.
