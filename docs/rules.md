# Rules for saving, people, agents and text

These rules are binding for the core, the server and the clients. Code, tests and issues name them by number.

Every rule needs a test that has failed with the rule removed. Changing a rule needs a model run that passes.

Each rule needs that test before the first release. `pnpm guard --list` lists the rules without a deliberate break.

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
| Author | Who acted. For an agent also its run, and the person who is responsible for it |
| Run | One piece of work of an agent for one person. It begins with an entry, ends as finished, stopped or failed (S8), and can be undone (section 7) |
| Pass | The signed permission to use a canvas, with an end time (S6) |
| "In the test", "in the model" | Our experiments before this repository, with small test cores, models and real databases. They are not public, so nobody can check their numbers here |

## 1. Journal

```ts
interface Journal {
  claim(canvas: string, address: string, attempt: string, why?: Why): Promise<Claim | Held>
  commit(batch: Batch): Promise<Answer>
  read(from: Place, after: number): Promise<Reading>

  // Asks which edits a log has, and stores nothing (J12).
  find(from: Place, ids: EditId[]): Promise<Finding>

  // Asks if the claim still holds, and stores no entry (J8).
  renew(owner: Owner): Promise<"held" | "lost">

  // Extends the claims of many canvases (O2). The answers have the order of the question.
  extend(owners: Owner[]): Promise<("held" | "lost" | "busy")[]>

  // Ends the claim in a planned stop (O9).
  giveBack(owner: Owner): Promise<void>

  // P2, P7 and P8 say what each one does. The room takes them, and none opens from one yet (#41).
  beginSnapshot(owner: Owner, name: string, position: number): Promise<Done>
  writePart(part: { canvas: string; name: string; number: number; bytes: Uint8Array }): Promise<Done>
  publishSnapshot(owner: Owner, name: string, parts: number): Promise<Done>
  storeVerdict(owner: Owner, name: string, isGood: boolean): Promise<Done>
  removeSnapshot(owner: Owner, name: string, why: "damaged" | "replaced"): Promise<Done>
  listSnapshots(from: SnapshotPlace): Promise<SnapshotList>
  readPart(from: SnapshotPlace, name: string, number: number): Promise<PartReading>

  // The operator allows the next snapshot after these wrong ones, and they go away (P2). It needs no
  // fence, but the history id.
  allowSnapshots(place: { canvas: string; history: string }, wrong: string[]): Promise<Done>

  // Deletes one part of a snapshot that nobody finds any more. It needs no fence.
  deleteLeftover(canvas: string): Promise<Deleted>

  // Not written yet (#41). P4 says what it does.
  moveStart(owner: Owner, position: number): Promise<Done>
}

// `not_now` means that something in P2, P4, P7 or P8 is not true, and nothing has changed.
// `failed` and `unknown` are those of `commit`. Every call can be sent again.
type NotStored = { tag: "failed"; reason: "unavailable" | "too_large" } | { tag: "unknown" }
type Done = { tag: "done" } | { tag: "not_now" } | { tag: "fenced"; fence: number } | NotStored
type Deleted = { tag: "deleted" } | { tag: "nothing_left" } | NotStored

// `head` and `start` are those of the log of the canvas. A snapshot that is being written is not in the list.
type SnapshotPlace = { canvas: string; history: string; fence?: number }
type Snapshot = { name: string; position: number; state: "stored" | "checked" | "wrong"; parts: number }
type SnapshotList = { tag: "snapshots"; head: number; start: number; snapshots: Snapshot[] } | Elsewhere

// `gone` means that the snapshot is not in the list any more.
type PartReading = { tag: "part"; bytes: Uint8Array } | { tag: "damaged" } | { tag: "gone" } | Elsewhere

type Owner = { canvas: string; history: string; fence: number }
type Claim = { tag: "claimed"; history: string; fence: number; head: number; earlier: Restore[] }

// One for each history id that the canvas had before, oldest first.
// `backTo` is the head of the canvas right after the restore that replaced this history.
type Restore = { history: string; backTo: number }

// The address and the attempt (O11) of the claim that lives, and the time until it runs out,
// on the clock of the database.
type Held = { tag: "held"; address: string; attempt: string; leftMs: number }

// The reasons of O9 to claim while another claim lives. `stop` is for a Stop and for a removal,
// and the server gives it also when no claim lives (O10).
type Why = { tag: "again"; owner: Owner } | { tag: "no_owner_there" } | { tag: "stop" }

// `log` is empty for the canvas, or the id of an artifact.
// Only an owner gives a fence. Without one, `read` does not check the fence.
type Place = { canvas: string; log: string; history: string; fence?: number }

type Reading =
  | { tag: "entries"; head: number; entries: { position: number; entry: Uint8Array }[] }
  | { tag: "starts_at"; position: number }
  | Elsewhere

// `earlier` has every history id that the canvas had before this one, oldest first.
type Elsewhere =
  | { tag: "restored"; history: string; earlier: string[] }
  | { tag: "other_fence"; fence: number }

// The position in the log that the page had when the edit was made, and 16 random bytes.
// The save of an artifact has 0 and a hash of its author and its save id.
type EditId = { madeAt: number; random: Uint8Array }
type Known = { position: number; digest: Uint8Array }

// `head` and `start` are those of the log. An edit that the log does not have is `undefined`.
type Finding =
  | { tag: "found"; head: number; start: number; edits: (Known | undefined)[] }
  | Elsewhere

type Batch = Owner & {
  log: string
  expectedHead: number
  batchId: string
  entries: Uint8Array[]
  edits?: (EditId & Known)[]
}

// Each `head` is the head of the log in the batch.
type Answer =
  | { tag: "stored"; head: number }
  | { tag: "fenced"; fence: number }
  | { tag: "conflict"; head: number }
  // Nothing is stored. One for each edit of the batch, in its order: where the log has it.
  | { tag: "known"; edits: (Known | undefined)[] }
  | { tag: "failed"; reason: "unavailable" | "too_large" }
  | { tag: "unknown" }
```

**A name is a canvas id, a log, a history id, a batch id or the name of a snapshot.** The host gives the canvas id. The server makes history ids, batch ids and names of snapshots. A log is empty for the canvas, or the id of an artifact. Such an id can come from outside, so the server checks it before it asks the journal.

- **A name has at most 512 bytes, no half of a surrogate pair and no U+0000.** Postgres cannot store U+0000, and a database stores the same character for every half of a pair, so two canvases would become one.
- **On any other name, every call throws an error at once.** It never answers `failed`, because a room tries that again.
- **A name that is only strange is allowed:** spaces, slashes, every script. Names are the same only when all their bytes are the same. So two forms of one letter are two names.

`commit` does this in one transaction, in this order:

1. Lock the canvas row, also for the log of an artifact. SQLite has no lock for a row, so there it is the write lock of the file.
2. If the history id is not the current one, or the fence is not the newest, answer `fenced`.
3. If the last stored batch of this log is this one, extend the claim and answer `stored`.
4. If the head of this log is not `expectedHead`, answer `conflict`. A log that does not exist has head 0, and its first batch creates it.
5. If the log already has one of the edits, or one stands twice in the batch, store nothing and answer `known`.
6. Store all entries, their edit ids, the new head and the batch id. Extend the claim. Flush to disk. Answer `stored`.

| Answer | What the server does |
|---|---|
| `stored` | Confirms the edits and sends them out |
| `fenced`, `conflict` | Steps down and tells clients to reconnect. Refuses nothing, because the batch may be stored |
| `known` | Nothing is stored. It drops the decision and settles each edit that the answer names, as in E3. It decides the rest again, one edit at a time. It raises an alert, because its own look into the log should have found the edit |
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
- J8. **A server refuses an edit only after the journal has said that its claim still holds.** An older owner cannot know that the newer one stored this edit. The server asks after it has decided to refuse, and an earlier answer does not count, because a newer owner can have claimed since then. `held` from `renew` says that the claim holds, and so does `stored` for other edits of the same decision. **On Postgres `renew` writes to the row of the claim.** An old primary that still runs would answer a plain read with `held`. Its write needs the confirmation of a standby, and with the replication of J11 it does not get one. **On Cloudflare `renew` writes a value that is new each time, and waits for `storage.sync()`.** `storage.get` can answer from memory, so only a write is sure. SQLite can skip a write that changes nothing. Then the row of the canvas gives the history id and the fence. If both are those of the server, the answer is `held`. If the write or the `sync` fails, or one of the two is another, the answer is `lost`. This counts for every rule that asks with `renew`, also for E12. After `lost` the server steps down and refuses nothing. This check comes before each refusal, also before one that the server repeats.
- J9. A refusal goes only to a connection that was open when the server asked. When a `stored` takes the place of `held` (J8), that is the moment when the server first sent this batch. A client that connected later may come from a newer owner, which stored the edit. It hears nothing of this refusal. It has sent its open edits again when it connected (E6), so the server asks the journal again and then answers.
- J10. **An owner reads with its fence.** If the fence in the database is another one, the answer is `other_fence`. A lower one means an older copy of the database: the owner reads again. A higher one means that its claim is lost: it steps down. After `restored` it steps down too and claims again, and the answer to that claim names the current history id. When this happens again and again, it raises the alert of J11. The head alone does not show this, because `claim` names the head of the canvas and not the heads of its artifacts.
- J11. A reader that is not the owner can get a lower head than its own position. That is an older copy too. It keeps its position and reads again, because going back would give it the same entries twice. **The reader believes `restored` only when its own history id is among the `earlier` ones.** Otherwise it asked an older copy, which does not know this id. It keeps its position and reads again. After a time limit it raises an alert, because somebody may have put the whole database back to an earlier time. The alert names the history id of the reader, because the operator may have to add it to `earlier` by hand (P10). An adapter that knows that it reads a copy throws an error instead. On Postgres that is every server for which `pg_is_in_recovery()` is true.
  - **A restore keeps the history ids of the database that it replaces,** and adds them to `earlier`. When the same backup comes back twice, it does not know the history id between the two, and a reader from there would wait for ever.
  - **Who runs Postgres with a standby must stop an old primary from confirming alone.** Without that, a failover can lose confirmed edits, whatever `read` answers. `synchronous_standby_names = 'ANY 2 (a, b)'` keeps this promise for two standbys: every standby in the list has to confirm, and no other standby may become the primary. `'ANY 1 (a, b)'` alone does not, because the standby that still follows the old primary confirms for it. It is enough when a failover tool makes two things sure: it promotes only a standby that has every confirmed save, and it stops the old primary first. The journal cannot check this. It reads the settings when it opens, and says once if they alone do not keep the promise.
- J12. **`find` says which edits a log has.** The history id, the fence, the head, the start of the log and all answers come from one snapshot of the database, and are checked in the order of J4. It finds every edit from the start of the log on. It may also find an older one that is not deleted yet. **What a read shows is not yet saved.** After a restart, Postgres also shows an entry that no standby has. For everything from before its claim, an owner may say "saved", because the claim itself waited for a standby and nobody else can store after it. For what the owner sent itself, only the answer to `commit` counts. It waits for a standby also when the batch is already there. So an owner does not call an edit saved because of `find` while it still sends that edit. **A reader that is not the owner gets an entry, or another history id, only after a standby has it.** It has no claim that waited, and a failover would take back what it already showed. So `read` without a fence waits for a standby as a save does, when it has one of the two to give, and throws an error when none confirms. `find` without a fence waits each time, unless nobody has claimed the canvas: then it throws an error at once. `listSnapshots` without a fence does the same as `find`, and `readPart` waits only before it names another history id. The cost is that it gets nothing new while a standby is away that has to confirm. All of this needs the replication of J11: with `synchronous_commit = local`, nothing waits for a standby.
  - **`find` names the head.** When it is lower than the head of the server, it came from an older copy, and the server asks again. The fence does not show this, because the server can have stored the newer entry itself.
  - **An edit that it finds was saved, when its position is not above the head that the server knows as confirmed.** A `claim` and each `stored` confirm the head. An edit above it is in a batch that has no answer yet. Postgres can show that entry before a standby has it, and a failover can then lose it. So the server waits for `stored` before it says "saved".
  - **A missing edit can be from before the start of the log exactly when `madeAt < start - 1`,** because its entry stands at `madeAt + 1` or later. Then the answer to the client is `unknown`. Otherwise it was not saved under this history id. After a restore, E12 says what to answer.
  - The log of an artifact never forgets an edit while that log exists. So a missing save was not saved there, also with `madeAt` 0.

## 2. Ownership

- O1. Claim first, read second.
- O2. A claim lasts 5 seconds, on Postgres and on SQLite. Each `stored` extends it, also the one for a repeated batch. When nobody edits, a timer extends it every second, with one `extend` for all canvases of the server. `held` says that it is extended, and on Postgres this needs a standby, as in J8. `lost` says that there is a newer fence, another history or no such canvas. `busy` says that another call works on this canvas, so nothing is extended and the server asks again. Postgres does not wait for that call, because one canvas that hangs would cost the server all the others. It still needs a connection for the question, so when writes that hang have every connection that writes may use, the server does lose its other claims. SQLite locks the whole file, so it waits as for every write and never answers `busy`. `renew` extends nothing. It also answers `held` when the claim ran out and nobody took it, because then no newer owner can have stored anything. **The owner counts the 5 seconds from the moment when it asked,** not from the answer. When more than 10 seconds are left, somebody has set the clock of the database back, and the claim counts as run out. **While a claim lives, `claim` from another server changes nothing and answers `held`,** except in the cases of O9. How the client then finds the owner is [#76](https://github.com/uinaf/sanguine/issues/76). On Cloudflare the same 5 seconds are the longest time between two checks of O6.
- O3. When its claim runs out, a server stops sending other people's changes, live drags included. Clients stay connected, can keep working and see "not saved". The outage test must cover this.
- O7. A server that cannot reach the database for 30 seconds tells its clients to look for another one. This number is a guess.
- O4. After a database outage, a standby waits 1.5 seconds before it claims.
- O5. A refused connection to the owner is only one half of a reason to claim early (O9). It is never proof that the owner is gone. Two servers that cannot reach each other both see it, and would take the canvas from each other for ever.
- O6. On Cloudflare the object itself is the claim. There is no claim row and no renewal, so no `claim` answers `held`, and O9 and O10 do not apply. What `renew` means there is in J8. Only a write that `storage.sync()` confirms proves that an instance is current. An awaited `storage.get` can answer from memory: when it fails, the instance is old, and when it succeeds, that is no proof. A plain SQL read says nothing. Before it sends canvas content on a stream that stays open, it checks this at least once per claim lifetime, and ends the stream if the check fails. It also checks before anything that acts outside the object: a webhook, a file, a publication, a call to another object or an MCP answer. Renewing a hold may keep a canvas awake.
- O8. **A new fence never goes on an old decision.** A server that loses its claim drops everything that waits or is half done, also when it claims the canvas again. The clients send it again, and it is decided again.
- O9. **When no claim lives, any server may claim.** A claim ends when it runs out, when the owner gives the canvas back in a planned stop, or when the canvas is restored (P10). **Every `claim` that succeeds gives a new fence, higher than all before it under this history id,** also in case 1, so a batch from before it is `fenced`. The one exception is a repeated question (O11). `giveBack` raises the fence too, so nothing that is still on its way counts after it, and nobody owns the canvas then. Only the newest owner can give back. While a claim lives, `claim` succeeds in exactly three cases. The database checks what it can see, under the lock and with its own clock: the history id and the fence in case 1, the 2 seconds in case 2, and O10.
  1. **The owner claims again,** for example after a trap (R3). It names the history id and the fence that its own `claim` gave it, and both are still the newest. The database does not compare the address. A server that reads a fence newer than the one that its own `claim` gave it has lost its claim, and never names that fence here. If its claim was for a Stop or a removal that is not stored yet, the new one is too.
  2. **The owner is gone.** Both of these are true: nobody at its address answers as the owner of this canvas, **and** nothing has extended the claim for 2 seconds, no `commit` and no timer. The 2 seconds are a guess. [#38](https://github.com/uinaf/sanguine/issues/38) measures them.
  3. **A Stop or a removal cannot reach the owner** (S2).

  In every other case the server waits until the claim runs out. That includes a server that starts again: its name and its address give it no right to its old canvas, because two processes can have the same ones during an update. Case 2 is enough for it.
- O10. A claim for a Stop or a removal cannot be taken by case 2 or 3 until that is stored, or until the claim ends in one of the ways of O9. This counts for every claim with the reason `stop`, also when no other claim lived, and for the claim with which its owner claims again (O9, case 1). Without this, two of them can take the canvas from each other before one is stored. The journal cannot read an entry. So the Stop or the removal is in the first batch of this claim, in the log of the canvas, and the server sends no batch before it to any log. It has nothing to wait for in S9. It dropped all older work (O8), the new fence stops every batch from before, and it has read the log after it claimed. The journal takes the first `stored` as the end. A claim for another Stop or removal hears `held` until then, and that request is tried again with its own id, as in S2. **This has a limit:** the timer of O2 extends this claim too. When a server can extend its claim but cannot store the Stop, for example because the disk has no room for a new entry, no other server can store one either. Then every caller hears the same as in S2 when the database cannot be reached, and tries again. Without the timer, two servers whose Stops are not stored in time take the canvas from each other again.
- O11. **Each `claim` names an attempt, which is a random id.** Without it, a server whose answer got lost would hear `held` about itself. It asks again with the same id when no answer came, or an error, and with a new one after an answer. The database keeps the id of the newest claim that succeeded.
  - When that is the claim of this attempt, the answer is `claimed` with the same fence, and the claim is extended. This comes before every other check.
  - When the canvas was given back or restored since, nothing changes. The answer is `held` with an empty address, an empty attempt and 0 ms. So both end the claim, but the database keeps the id.
  - **`held` names the attempt of the claim that lives.** When that is an older one of the server itself, a late copy of its question took the canvas for it. It asks again with that id.
  - **An answer to any of its own questions counts, also a late one.** Otherwise a slow database could keep a server asking for ever. `claimed` counts more than `held`.
  - The database knows only one id. So a very late copy can still take the canvas for a server that has gone. No saved edit is lost, but the next server waits 5 seconds.

## 3. State in a room

- R1. A room keeps two copies: decided and confirmed. Joining clients, snapshots and followers see only the confirmed one.
- R2. "Saved" and the new entries leave the server only after `stored`. Cloudflare does not enforce this. In the test it delivered "saved" and then failed the write, 20 times out of 20. Write first, then send.
- R3. After a trap, the server claims again, reads the journal and rebuilds the room. It claims first, because the last batch can still be on its way. An edit that is already stored is never refused. The rest of the group then runs one input at a time, so that only the input that traps is refused. Its sender is blocked for a minute.
- R4. If a stored entry traps during a rebuild, the canvas opens read-only, and raises an alert. It begins where every start begins (P8), and ends with the entry before the one that trapped. Edits stay "not saved" on the device, and the page says why. A sender cannot cause this with an input that was refused.
- R5. A room stores an entry only when its changes are those of the edit that it received. Otherwise it stores nothing of that edit and answers nothing, so the person still sees "not saved", and the operator hears of it once.

## 4. Edits and reconnecting

- E1. Each open editor has its own client id from the server. Two tabs never share one. **An id belongs to the one who got it:** a person, or an agent of a person in any of its runs. The server stores that with the id. For everybody else the id is unknown. Entries show the ids of others, so without this, one person could close the connection of another and use up the numbers of their edits. A new tab may take over the id and the open edits of a closed one, under an exclusive lock on the device, only after the last write of the closed one has ended, and only if both belong to the same person. The server says who that is, so nothing is taken over before its first welcome. E12 says which of these edits the new tab sends by itself. A tab that loads again follows the same rule: when somebody else is there now, it gets a new client id and leaves the edits on the device. **A page goes on under a new client id in three cases:** the server does not know its id for this person, its number belongs to another edit (E3), or another open page is connected with the same id. To tell that page from a reconnect, the first message has a random value that a page makes when it opens and never stores. The page first stores the new id on the device. Then it numbers its open edits again in their order and goes on. Each edit keeps its edit id.
- E2. A client numbers its edits. **An edit gets its edit id when the person makes it, and keeps it on every try:** under another number, from another page, after "refused", and when the page has moved on in the log. The edit also names the history id in which it was made. That can be another one than the history of its positions (E11, E15). The digest covers everything in the edit except the client id and the number, and the server computes it itself. The entry stores the client id, the number, the edit id and the digest, also the entry of a start, an end or an undo of a run (E14). **The id of a new object is made from the edit id and the place of the change in the edit,** and the core refuses any other. So an app can not choose it, but the SDK gives it to the app at once, before the server has answered. The device keeps with each edit what the person saw: the value and the writer of each field that it sets, and the whole object that it deletes. The device marks an edit as sent before it sends it.
- E3. **No edit is stored twice.** The server goes through this list for each edit, also for text. The first line that is true gives the answer:
  1. The number belongs to an edit with another digest: `number_reused`. This settles nothing.
  2. The log has the edit id: "saved" at that position, also under another number or client id, and also before the start of the log. With another digest the edit is refused.
  3. The edit can be in a deleted part of the log: `unknown` (E12).
  4. The number is below the oldest open edit that the server has for this client: `forgotten` (E4).
  5. The server remembers a refusal of this number, or the answer "undone" (U3): the same answer.
  6. `made_at` is above the head, and the edit names the present history id: the server reads again, as in E9. If that changes nothing, the edit is refused.
  7. Otherwise the core decides. The check of the permission (S6) comes here and not earlier, because a person who was removed still hears about an edit that was saved (S5).

  So the same edit gets the same answer again, except that a refusal becomes "saved" when the log has the edit since then.
  - **The look into the log** is `find` (J12). It comes after the last batch of this log has its answer and before the decision, and nothing else is stored in between (J1). When `find` names a lower head than the server has, it was an older copy, and the server asks again. The same history id with the same head means the same log. So after a right look the journal never answers `known`.
  - `forgotten`, `unknown` and "not in the log" refuse nothing and stay true under a newer owner, so they do not wait for `renew` (J8).
  - The server may answer from its memory when it holds the edit id of every entry from the earliest place of the edit on (E12).
  - **An edit id never stands twice in a group.** The group ends before the second one, and the rest keeps its order.
  - When line 2 finds an edit under another number, this number is settled too. No entry says that, so no snapshot holds it, and the next server finds the edit in the log again.
  - A room tries the edits of a canvas in the order in which they reached it, also after it split a group. An edit reaches the room when its turn comes: the server reads a few messages of each connection in turn, and keeps the order within each connection. Only a Stop that a person asks for passes the edits of its client that wait because their author saves too much (E5). When a room stops, each client sends its open edits as E6 says, in their own order, and nothing promises an order between clients. A save of an artifact has a save id in place of the client id and the number. The id counts for one author and one artifact, so the same id of another author is another save. The digest covers everything that the caller chose. The server looks for it in the log of the artifact before it decides the save.
- E4. The server remembers exact numbers and their answers, never only the highest. The answers to saved edits, from the oldest open edit on, are part of every snapshot. A refusal never is, because a replay of the log does not know it (P2). The answer "undone" is not in a snapshot either, for the same reason. Each message from a client names its oldest open edit, and an entry stores that number too, but never a lower one than the server has for this client, and never a higher one than the number of its own edit. A new client begins with 1. A server that loads an entry which breaks this refuses the log. The server forgets the answers below that number when such an entry is stored. **A message alone makes it forget nothing,** because a replay does not know the message. The number of an edit is less than 2,000 above the oldest open edit that its message names. Otherwise the server does not look at the edit and closes the connection, so no client can make it remember answers without end. What it saved before that stays saved, so a client that connects again gets further. It never forgets an answer because the client has heard it, because the same edit can still be on its way. A refusal is not an entry, so a crash can forget it. A running server keeps the newest 10,000 refusals and answers "undone" of a canvas, and forgets the older ones. After both, the server decides that edit again, but only when its number is not below the one that the server has for this client. Below it, the server saves nothing and answers `forgotten`. It has looked into the log before (E3), so **this answer names the position up to which the log does not have the edit.** A client that heard "refused" does not send it again by itself, but a device that was set back to an older copy does, and then the edit can be stored, if its number is not below that one. **A stored entry outranks a refusal,** the one that the device remembers and the one that the server remembers. When a page finds its own edit in what the server sends, with the same edit id and digest, the edit is saved.
- E5. A client keeps an open edit on the device until it hears "saved", "refused", "undone" (U3), `unknown` or `forgotten` for that exact edit. **After "refused", `unknown` and `forgotten` the edit is not open any more, but it stays on the device** until the person sends it again or drops it, or until its entry comes. `number_reused` ends nothing: the edit stays open, and the page goes on as E1 says. An answer other than "saved" and "undone" counts only for the newest number of the edit. **Until then the person sees "not saved" and can keep working.** If the journal does not answer, neither to the batch nor to `renew`, the edit stays open and the person still sees "not saved". The server asks again, goes quiet when its claim runs out (O3), and after 30 seconds sends its clients to another server (O7). That server decides the edit again, so it can still be saved or refused. **An author who saves more than everybody can follow waits, and loses nothing.** The server counts the bytes of the entries, and of the messages of refused edits, for each person, and once more for all agents of that person together. While one of these counts is in debt, its edits wait in their order. The server tells the client so again and again, so the client does not hang up, and the person sees "not saved" and why. A Stop that a person asks for does not wait for this, and it costs nothing. An undo that a person asks for does not wait for the debt, but it waits behind the edits of its own client, as E14 says, and its bytes count. **After `forgotten` the person hears "not saved".** That is honest only because the server has looked into the log (E3). The person can send the edit again, under a new number and with the same edit id. If its entry comes later, the edit is saved. Only after `unknown` the person hears that nobody can tell any more. A slow reader that is reset to the current canvas keeps its id and its unsent edits.
- E6. When a client reconnects, it names the history id, its last position and its oldest open edit. When the server has the same history, the client then sends every open edit, also the ones that it has sent before. For another history see E12. **It also asks for each edit that it still shows as refused or not saved (E12),** because another page can have stored it since then, and the entry can be older than what the page reads now.
- E7. Both sides ignore messages from an older connection. For the server, that is one after which the same page has connected again. **The server decides no edit from it, also when that edit arrived earlier and has waited since then.** Otherwise it can store an edit after the person heard "refused" and gave it up. An edit of a page that has only left still counts, so a person who closes a tab at once loses nothing.
- E8. A client that waits too long for an answer (W6) reconnects and sends the same edit again (E2). On Cloudflare a socket can close with 1006 at any time, also on a canvas that nobody touches, and 1013 means overload. The client waits a random moment before it reconnects.
- E9. A client applies entries in order. Within one history id, a client that is ahead of its server never goes back. The server signs each position that it sends. Only a signed position counts here, so nobody can lock a canvas with a false one. The server steps down and reads again. If it is still behind after a fresh read, the canvas opens read-only and raises an alert, because someone restored a database by hand.
- E10. **Forgetting a client is an entry.** The owner writes it when the last saved edit of a client is more than 24 hours old, by the times in the entries. The entry names a position, and forgets every client whose last saved edit is not after it. The entry at that position is itself more than 24 hours old, so nobody is forgotten early. So each server that loads the log forgets the same clients, and their refusals too. **A forgotten client counts as a new one:** its oldest open edit begins with 1 again. It hears nothing of this, and sends its open edits as always. What was saved, the server finds by the edit id (E3). The server still stores whose id it is (E1). It never forgets that, because old entries show the id to others. This ships only after E3.
- E11. Each canvas has a history id. Each restore creates a new one, by a backup and by a step of the operator (P10). **The canvas keeps every earlier history id, oldest first, each with the position to which the canvas went back when it was replaced.** The restore writes this in its own transaction, and `claim` gives the list. `claim`, `commit`, `renew`, the client's first message and every pass carry it. So do `read` and the stored position of every follower, which starts again after a restore. A client with an old history id is disconnected when it reaches the restored canvas, or when its old server learns that it lost its claim. It then follows E12. The server that signs passes for the team's app also gives it the current history id. **A pass and an agent run count only in the history in which they began.** A restored canvas can lack a removal or a Stop that came after it, and nothing can bring that entry back. So after a restore the server refuses every older pass, and the app decides again who gets a new one. The app must keep its own list of the people whom it removed, because the canvas can have forgotten it. No older run goes on, also when nobody stopped it. A person starts a new one, and an older run that is in the log can still be undone. **After a restore another run can get the number of a lost one, so each edit in a run, and each end and undo of a run, names the history of that number.** From an earlier history only an undo still counts, and only when the number of its run is not above the restore point. That is the lowest `backTo` in `earlier` of `claim`, from this history on, so a second restore counts too. Everything else gets `run_ended`, also an undo that names an unknown history or none. A late write from before the restore is refused, even when its fence and head match.
- E12. **After a restore or a long time, an open edit is sent again only when the server can tell if it was saved.**
  - **The earliest place of an edit** is the entry after the lowest of these positions: its `made_at`, and the position to which the canvas went back in each restore since the history that the edit names (E11). When the start of the log is after that place, a missing edit proves nothing. The answer is `unknown`, and the server never decides the edit. A false `made_at` changes nothing here: in the present history E3 refuses it, and in an older one the position of the restore counts. When the server does not know the history id that an edit names, it asks the journal with `renew`. After `lost` it steps down, and after `held` the answer is `unknown`.
  - **A page can ask for an edit without sending it.** The answer is "saved" at a position, "not in the log" up to a position, or `unknown`. It names a position, so it is true also while a batch is open. **When the log has the edit above the head that the server knows as confirmed (J12), the server waits for `stored` before it answers.** On Postgres a read can show an entry that no standby has yet, and it can still be lost. A question takes one of the 64 places of W4, as an edit does. The page takes "not in the log" back when the entry comes or a later answer finds it.
  - **What a page sends by itself:**

    | The edit | By itself | The person decides |
    |---|---|---|
    | Of an open page, with the same history | Always | Never |
    | Of a closed tab | When the log does not have it, and everything that it changes is still as the person saw it (E2) | When something has changed: "A move to 3 4 was not saved. The card is at 5 5." |
    | After a restore | The same | When something has changed: "The canvas was set back to an older version. A move to 3 4 is not in it." |
    | A start, an end or an undo of a run, after a restore | Never | "The canvas was set back to an older version. This undo is not in it." The person looks at the runs and asks again, as a new edit (E14) |
    | The answer is `unknown` | Never | Always: "Nobody can tell any more if a move to 3 4 from 24 September was saved. If you send it, it may happen twice." |

  - "Send again" keeps the edit id of the line that the person chose. Only after `unknown` does the edit become a new one, with a new edit id and so with new object ids, and the later open edits use these. An edit that was saved and then undone counts as saved.
  - A save of an artifact names the history id that its author had when it started. If the server has another history id, it never decides the save, also when it arrives for the first time. Nobody can see from two history ids which one is newer, so the server asks the journal with `renew`. After `lost` it steps down, and the save stays open. After `held` the save is from before a restore, and the server looks only in the restored log. The same author, save id and digest mean saved. The same author and save id with another digest are refused, as in E3. Not found means `unknown`. So a save that was "saved" before the restore can now be `unknown`, and here this rule goes before the first answer of E3. A server that has not learned of the restore yet can still say "saved" about a save that is in its old log. If the save is not there, it decides it, and the journal answers `fenced`.
- E13. **Each entry stores the value, place or point that it replaced, and who wrote it, with the run and the responsible person if it was an agent.** A delete stores the whole object. **An undo is the exception:** it stores what comes back, and not what it takes away. Of an object that it removes, it stores only the id. The entries of the run have the rest, so a reader of the history has to look further back.
- E14. **A start, an end and an undo of a run are edits.** They get a number, an edit id and a digest, are kept on the device, are sent again and count as "not saved" like every other edit. They leave the page in one queue with the changes, in the order in which the person clicked. **An undo and a start keep this order, because an undo must see the person's own changes. A stop may go before waiting edits** (W4). This order holds within one page and for what it took over from closed tabs. Between two open pages nothing promises an order: an edit that another open page holds, also one that it took over from a closed tab, can land after the undo as a normal edit of the person, or is refused there, and that page shows its end. After a restore, the device never sends them again under the new history, because the same number can then mean another run. E12 says what the person hears. **An undo is done as soon as the page has an undo of that run in its history, whoever asked for it. A stop is done as soon as the run is not open any more.** In the same history, an undo may also be asked again as a new edit, because U3 makes that harmless.
- E15. **An agent never overwrites what it has not seen.** Each change of an agent, except a create, names the position up to which the agent had seen the object. The edit names the history of these positions. The core refuses the whole edit with `changed` when the last write of a property that the change would write is after this position and another author made it. A person and another run are both other authors. A delete writes every property of the object. An undo that takes a field away counts as a write by nobody. The core keeps for each object only the last such undo, so it asks about it for every field that is not there, and for a delete. An object that is missing or deleted comes first: then the edit gets that reason. After that, a position above the head of the copy before this edit is refused too.
  - **It protects every property: the place, the point and each field.** An object has a place and a point from its create on, so an agent cannot delete or move an object that it has not seen. A new field overwrites nothing, so an agent can add one to an object that it has not seen, unless an undo has taken a field away there since.
  - **The position is the head of the complete confirmed state in which the agent saw the object.** With entries, it is the last one applied when the agent read, and it stays the same when more entries arrive. With a snapshot or a reset, it is its head, and only after its last page. It is never the head that a connection announces, and never one that counts the client's own guesses. An agent reads nothing before the canvas is loaded.
  - **After a restore, no position from an earlier history counts.** The edit names one history for these positions and for its run. So an edit of an agent that names an earlier history, an unknown one or none gets `run_ended` (E11), before anybody compares its positions.
  - **One new reading always ends such a refusal,** if nobody writes in between. The agent then makes a new edit, with a new number and a new edit id. The old number is settled, so the old edit gets `changed` again (E3). The core can refuse once too often, but it never lets an unseen write be lost.
  - Edits of people and an undo are not asked. There the last change wins, and undo has rules of its own (U4). E3 comes first, so a resend gets its first answer.

## 5. Stop, removal and passes

- S1. Stop and removal are entries. They return only when stored.
- S2. If the owner cannot be reached, the caller claims the canvas and writes the entry. If the database cannot be reached, the answer is "not removed yet", and the request is tried again with the same id. By O3, the old server is quiet after at most one claim lifetime.
- S3. After a recent takeover, removal waits one claim lifetime plus the clock margin before it returns.
- S4. No canvas content is sent to a removed person after the removal is stored (W7). An old server can still send until S3 has passed. Their connection closes after S5.
- S5. Before that, the person hears the truth about their open edits. Some may have been saved.
- S6. Every operation is checked against the current permission and the pass's end time, not only the connection. A pass has a version: the position of the canvas when it was signed.
- S7. An agent is checked together with its person.
- S8. **A run begins with an entry and ends with one: finished, stopped, failed or undone. Only an open run may save.** An ended run never opens again, and a second end changes nothing. Failed means that the code of the agent threw an error, so nobody stopped it. Such a run can be undone like every other one. An edit names the run in which it was made, so a late one is refused, also when its agent has begun another run. **An agent that ran inside the server is gone with it,** and never begins again by itself. An agent in a process of its own connects again and goes on, as every client does (E6). The page cannot know which one it is, so it says "not finished", and never "working" or "stopped". After a restore, no older run goes on at all (E11).
- S9. **A removal closes the door first.** From then on the server decides and sends nothing more from this person. If it has decided something and not sent it yet, it drops that decision. The server keeps their open work, also that of a dropped decision, and they hear no answer yet. Then it waits for the final answer to each batch with their work that it has already sent, in every log. Only then does it decide the removal. If an answer does not come within one claim lifetime, the server steps down, and the caller sends the removal again with the same id (S2). The same counts for a Stop, but only for the work of that run, in every log. The person and their other runs go on.
- S10. **A page brings a signed pass with its hello, and a new one before that ends.** The server asks for it one minute before the end, or after half of a shorter pass. A new pass must name the same person and agent. It counts at once, also when it allows less. While it is read, the old one counts.
- S11. **When a pass ends, the connection ends, and no work is refused for it.** The page hears that it needs a new pass. An edit that the server has not begun to decide gets no answer, stays open on the device, and is sent again under the next pass. One that was already with the journal goes on. If it is stored, the page finds it in the log (E3), and otherwise it is still open and goes out again.
- S12. **`not_allowed` is final, and it comes only from the core.** The core looks first if the edit has an answer already, so a saved edit is "saved" under every pass. What counts is the pass at the moment of the decision, not at the moment when the edit came.
- S13. **After a Stop, an agent starts no new run for this person with a pass whose position is below the one of the Stop.** The time of the signature does not count. An undo of a run that is still open counts as a Stop. The refusal is `start_needs_new_pass`. The other open runs of this agent go on (S9).
- S14. **A stranger costs one check of a signature.** The server checks the signature, the end and the canvas of a pass before it claims, opens or loads anything. The history and the position it checks when the canvas is open. The operator hears why a pass was not good, at most once a minute for each reason, and never the pass itself.
- S16. **One entry ends every pass that somebody had.** It counts for every pass of this person that was signed before its position, also those of their agents. A removal is this entry, and the backend of the app signs nothing new for the person. For fewer permissions it is the same entry, and then a new pass. A removal also ends every open run that works for the person, in the same entry. A pass signed at its position or later counts, so somebody can come back. The server remembers the newest such position of each person for ever. The closed door (S9) keeps older passes from the core. If an edit under one gets through, the core stores and answers nothing of that group, and the server steps down. It is no refusal, because a refusal is final and the person may come back.

## 6. Holds

- H1. The owner keeps holds in memory and is the only one that decides agent edits. The core does not know the holds. With each group that has a change of an agent or an undo, the room gives it the ids of all objects that are held at that moment. The core works out what else a hold covers (H7), because the tree can change inside a group. An agent holds nothing itself. One connection holds at most 100 objects, also with those that it released and that still wait for its edits (H11), and a canvas 10,000. What goes above that is not granted, and the page asks again when it renews.
- H2. While an agent's edit or an undo is open, the server grants no new hold on the objects that it touches.
- H3. A hold always ends before the server's claim ends.
- H4. The server counts a hold from when it granted it. The client counts from when it asked, because the grant can arrive late. Each grab has a number that only rises on its connection, and a renewal and a release name it. So an old release cannot end a new hold. Nothing says that a hold is refused: without an answer it is not granted yet. A client forgets all its holds when its connection ends, and asks again on the next one.
- H5. After a takeover, agents and undo wait one claim lifetime plus the clock margin. They do not wait when the last owner gave the canvas back (O9), because it had closed all connections before, so no hold is left. After any other claim they wait, also after one that ran out. The server refuses nothing because of that wait. It keeps these edits in their order. On Cloudflare they wait one hold lifetime plus the margin after **every** start of the object, also after sleep, because sleep forgets all holds.
- H6. The clock margin covers a slow clock on each side. A margin of 0 or 1 tick failed in the model and 2 passed. [#45](https://github.com/uinaf/sanguine/issues/45) measures the clock margin in milliseconds, together with H8.
- H7. A hold covers the object, everything that it lies in, and everything that lies inside it. An agent puts nothing into a held object or into something inside it, and takes nothing out. Beside a held object, agents work on. In text it covers only the lines being typed in. Those lines move with other people's edits, like any position in the text.
- H8. A hold starts at 4 seconds and is renewed every second. This is a guess. [#45](https://github.com/uinaf/sanguine/issues/45) measures how often a person loses a hold on the 40 ms link with stalls, and changes both numbers if it is more than 1 in 100 drags.
- H9. **An agent's edit that touches a held object is refused with `held`,** whoever holds it, also the person for whom the agent works. The refusal names up to 8 of the held objects, who holds each one, and when the hold ends if nobody renews it. When the edit comes again after that, nobody may know the holds any more, and it is `held` without a list. A person's edit is never refused for a hold. The check comes before that of E15. Afterwards the agent reads again and makes a new edit with a new number.
- H10. **An undo changes nothing on an object that a hold covers, and puts nothing into it.** What would have gone back stays, with the reason `held`, whoever asks for the undo. What somebody else has written since then has the reason `changed`, also when it is held. **A deleted object whose parent is held comes back above it,** so it is never lost. A run has only one undo (U3), so what was skipped stays for good. The list on the page says so, and that a person can change it by hand.
- H11. **A release counts only after the edits that the same client sent before it are decided.** Otherwise an agent's edit could slip in between the release and the drop. A closed connection releases everything in the same way. For it, only the edits count that the room had begun to decide, because nobody knows if the others come again. For the same reason an edit for which the room had no place never counts. Until then the hold does not run out, also after its 4 seconds.
- H12. **A hold that waits because of H2 goes before the next group.** Otherwise an agent that edits one card again and again would keep the person out for ever.

## 7. Undo of a run

- U1. An undo is one entry. It holds the changes and what was kept, with a reason, **and it ends the run.** The list that people see shows what the log had at the position of the undo, never the present value.
- U2. It is decided on the newest state. If the log moved, it is decided again.
- U3. There is one undo per run. Every later request gets the position of the first one, also with a new request id, **from another person and after a restart.** This check comes before U8. The core knows this answer for the newest 1,000 ended or undone runs. For an older one it says that the run is too old. **Only a stored undo counts. After a refusal, nothing is undone, the run goes on, and the person can try again.**
- U4. Take each property that the run wrote: a field, a place or a point. If the run is still its writer, put back the latest value from anyone else, with its writer. If a field was not there before, it goes away again. If somebody else is its writer now, it stays, with the reason `changed`. The writer decides, never the value. **A move goes back whole or not at all:** only when the run is still the writer of the place and of the point. If nobody else ever wrote a property, the newest value of the run stays, and never an older one. **Everything that the run wrote goes back, or is on the list with a reason.**
- U5. Then the tree. Do the first of these that is possible, and start again, until none is:
  1. Remove a new object that is free (U6) and that no waiting object wants as its parent.
  2. Move home the waiting object whose move is the newest and whose old place fits now.
  3. Bring one deleted object back in the nearest object that was above it, still exists, is not held and has a level free.
  4. Remove a new object that is free, although a waiting object wanted it.

  An object that still waits stays where it is, with the reason `blocked`.
- U6. A new object is **free** when the run is the writer of all its properties after U4, no hold covers it and nothing lies inside it. One that is not free stays whole, with one reason for all of it.
- U7. Never split an undo. **Every run that is saved fits into its undo.** The server refuses an edit of a run with `run_full` before the undo would be too large, and stores nothing of that edit. The agent then ends the run and begins another one, and a person undoes the two one after the other. One run can hold at least one of these: 10,000 objects with one short field set, 10,000 drags, 10,000 moves into another object, 10,000 new objects, or about 2,900 deleted objects with 6 short fields. The largest undo must work on SQLite and Postgres.
- U8. A run can be undone as long as the core has its earlier values. When they are gone, the server refuses all of it and says that the run is too old. **An open run always has them.** An undo never reads the log.
- U9. Two undos of different runs are decided one after the other. This is not modelled yet. [#43](https://github.com/uinaf/sanguine/issues/43) models it before it ships.

| Reason for a skip | Meaning |
|---|---|
| `changed` | Someone else changed this property later |
| `in_use` | The run made this object, and someone changed it or put something in it |
| `deleted` | Someone else deleted the object |
| `held` | Someone was holding it at the moment of the undo |
| `blocked` | Its old place is gone or full, or moving it back would make a loop. Or somebody else changed the other half of the same move |
| `object_full` | The object has no room for the earlier value, so the value of the run stays |

A deleted object that comes back is no skip, but the list says two things about it: that it lies **elsewhere,** because its own parent is gone, held or full, and that its point was **cut** at the bound.

**The model that checks undo follows U1 to U9**, with added and removed objects, objects that the run made and someone used, and holds. "Replay the log without the run" is not that model. It is right only for stories with field changes, so it is an extra check there.

## 8. Text

- T1. An edit has a base version and UTF-16 positions. At the same spot, the lower client id goes first.
- T2. One unconfirmed edit per client and text. Later typing waits and joins the next one.
- T3. Every refusal names its edit. Without this, a client sent the same text twice in the test. The server also refuses a base that is older than the client's own last stored edit, when it still knows that edit (E10).
- T4. The entry stores what E2 says, and the removed text.
- T5. A client that is behind reads the missing entries first and learns what happened to its sent edit. Then it moves its waiting text and sends it as a new edit, with a new edit id.
- T6. When a base is more than 2,000 entries of that text old, the server answers `rebase`. That number is then settled as not stored. The client keeps the text and follows T5. The server has looked into the log before this answer (E3).
- T7. Text entries stay readable as long as they are not before the start of the log (P4). The client always reads the entries, also when there are many, and shows progress. 100,000 entries took about 2 seconds in the test.
- T8. E3 and E4 also hold for text. The test core remembered only the last edit per client, so this part is new.
- T9. Undo inside text that several people typed is not modelled. [#61](https://github.com/uinaf/sanguine/issues/61) models it before it ships.

## 9. Snapshots and old entries

- P1. Take a snapshot when the log since the last one is as large as that snapshot, and at least 1 MB. Both count before anything is packed. The server counts each part of the snapshot as 256 KiB, so it can wait a little longer.
- P2. **A snapshot counts only after somebody has checked it.** It has a name that nobody has used before, and goes through these states:
  1. **Being written.** The owner writes the parts of its confirmed copy (R1). It begins one only when no other snapshot is stored and waits for its check, and only at a higher position than the newest checked one. A part can be written only in this state, so a late part finds no place. Each part is packed once with gzip, and the same bytes go to the database, to the checker and to a page. Its digest is over the packed bytes. A new owner removes a snapshot that another owner left in this state, before it begins its own.
  2. **Stored.** The owner publishes it when all parts are there.
  3. **Checked** or **wrong.** A **checker** is another thread or process, without a claim. It is a core with a memory of its own that has read the log itself, so a mistake in the open core cannot confirm itself. When it stops, takes too much memory or hangs, the server goes on and can end. It starts from a usable snapshot that is not newer than this one, or from an empty canvas and entry 1, if the log still starts there. It replays the log up to the position of the snapshot and compares what both hold. It never compares the bytes, because two snapshots with the same mistake would confirm each other. The owner stores the verdict under the name of this snapshot. When a part is missing or damaged, there is no verdict: the owner removes the snapshot and takes a new one. There is no verdict either when the checker fails, has nothing to start from, or does not know the format. Then the snapshot still waits, and an alert says why. **Damaged** is only what the digest of a part finds. **Wrong** is everything else that is not right in parts with the right digest: a part that does not unpack or has more than 256 KiB, one that the core cannot read or use, or a difference. The owner stored such a part itself, so the next snapshot would have the same fault, and somebody has to hear of it.

  A snapshot is **usable** when it is checked and whole, and the entry after it is not before the start of the log (P4). Only a usable one can open a canvas, start a check or serve a follower. The newest snapshot is the one with the highest position. After two wrong ones in a row the server raises an alert and takes no more, until the operator allows it again. **The operator names the wrong ones that they saw,** and only these go away. No name is used twice, so a late copy of this call allows nothing new. Otherwise a mistake in the program makes it try for ever. The canvas goes on, and its log gets longer. A damaged snapshot does not count as a wrong one.
- P3. A snapshot holds only what a replay of the log finds too: the confirmed objects, who last wrote each property and at which position, for each object the position of the last undo that took a field away (E15), for each client the oldest open edit and the answers to its saved edits from there on (E4), and the time of its last saved edit (E10), the runs with what their undo needs, people and their permissions, and recent text entries. It names its position. The host keeps beside it the history id, and the digest and the time of the entry at that position. **Every open run stays in it, and the newest 1,000 ended or undone ones,** with what the undo of an ended run needs (U3, U8). Later, these lists are not in it, because something else keeps each promise:
  - **Stopped runs:** a run begins with an entry, and only an open run may save (S8, [#44](https://github.com/uinaf/sanguine/issues/44)).
  - **Forgotten clients:** a forgotten client counts as a new one (E10), and the log finds its saved edits (E3, [#39](https://github.com/uinaf/sanguine/issues/39)).
  - **Deleted ids:** see P9.

  Until its issue is built and the rule named here says the same, such a list stays in the snapshot.
- P4. **An entry stays where it is for 90 days.** A team can change this time. Named versions stay until someone deletes them, and **each keeps one checked snapshot at or before its position,** with every entry after it, so the start of the log does not move past that snapshot. While the log starts at entry 1, a version needs none. Its objects are found by going forward from there. The way back from a later snapshot is not enough, because an undo does not store what it takes away (E13). After that time the owner can delete entries from the beginning of the log, one step at a time:
  1. It reads the last two checked snapshots again. If one of them is not usable, it deletes nothing. P8 says what it does with a damaged one.
  2. If both are usable, it moves the start of the log forward, past entries that are all older than 90 days, and at most **to the position of the older snapshot**. The entry there stays, because the snapshot names its digest. From then on `read` gives nothing from before the start (J4).
  3. It deletes the entries before the start in small pieces, each entry together with its edit id. An edit id never goes while its entry still counts, because a "not in the log" would then be false (E12). Each piece reads the start in its own transaction, and never uses a start that the server remembers, because a restore can bring back an earlier one. It needs no fence, because nobody reads these entries any more. When a server stops in between, the next owner goes on.

  **Each step of P2, P4 and P7 that others can see is one transaction. It checks the history id and the fence first.** Nobody sees a part before the snapshot is stored, and nobody sees an entry before the start of the log go, so these two need no fence. Every step can be done again when its answer is lost. An artifact has no snapshot, and an object can name any of its revisions (J7). So nothing is deleted from the log of an artifact yet.
- P5. Undo needs no entry of the log. What it puts back is in the core and in each snapshot (U8), so a cut of the log takes no undo away.
- P6. A follower has a stored position. When the entry after it is before the start of the log, it hears `starts_at` (J4). Then it starts again from the newest usable snapshot, and knows that it missed changes. If there is none, it hears that and tries again later. **An undo names each object that goes, and has everything that comes back,** so a follower can apply it to its own copy. What the undo took away is only in that copy or in older entries (E13).
- P7. Keep the last two checked snapshots, **and for each named version the newest checked one at or before its position** (P4). Any other older one goes only when two newer ones are checked, and after the owner has read both again, as in P4. It can go while somebody without a claim reads it. So a missing part is damage only when the snapshot is still in the list. Otherwise the reader begins again with the newest one.
- P8. **A damaged snapshot never opens as an empty canvas.** For whoever opens a canvas or starts a check from a snapshot, a part is also damaged when it does not unpack, or when it unpacks to more than 256 KiB. Nobody unpacks such a part to the end. A start takes the newest usable snapshot. If the newer one is damaged, that is the older one. If none is usable, it begins with entry 1, but only when the log still starts there. Otherwise the canvas does not open, and says why. A server that finds a damaged snapshot raises an alert. An owner that finds a damaged snapshot removes it and takes a new one, except when nothing is left from which the new one can be checked (section 10). It does not move the start of the log until it has read two usable ones again.

  **The snapshot of a named version has no newer one to take its place.** The owner reads it again too, each time before it moves the start of the log. When it is damaged, another usable one at or before the version takes its place, or entry 1 if the log still starts there. If there is neither, **the version is lost:** the server raises an alert that names it, the version says so to whoever opens it, and the owner keeps what is left of the snapshot. The canvas itself goes on.
- P9. A deleted object never comes back through an old edit. Its id is made from the edit id (E2), and no edit is stored twice (E3). When an edit is too old to be found, the server does not decide it (E12). So the server keeps no list of deleted ids. **Only an undo brings a deleted object back, under its old id** ([#46](https://github.com/uinaf/sanguine/issues/46)). Until [#39](https://github.com/uinaf/sanguine/issues/39) is built, the server keeps each deleted id, in the snapshot too, and forgets none.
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

- The page does not send or show drags yet (W9), only the server relays them. The models of section 11 are not in this repository yet. They leave out the time in W6, the limits of W4, more than one reader (W8) and the encoded pieces (W1).
- The numbers of section 11 on a real network. They come from a trial on one machine, where a program between the sockets lost packets. Cloudflare needs smaller ones, and nobody has tried a room there that sleeps while a mark is out.
- All rules together on Sanguine code. The first models and test cores passed. The real core now runs beside [the model](../model/README.md), and the real server and client loops run in [the simulator](../lab/sim/README.md), but only with the rules that are built.
- Power loss. The tests killed processes. No disk lost power.
- Undoing an undo, two undos, undo inside shared text.
- P3, P5 and E13. No model shows them. [#41](https://github.com/uinaf/sanguine/issues/41) and [#46](https://github.com/uinaf/sanguine/issues/46) test them.
- An edit id, `find` before each decision, `known`, `forgotten` with a position, forgetting a client, and the earliest place of an edit (E1 to E7, E10 to E12, P4 and P9). The model has them, and [#39](https://github.com/uinaf/sanguine/issues/39) builds them. Until then, this holds:
  - No message and no entry of a canvas has an edit id, and no room asks `find` for one. The saves of artifacts have both.
  - The server compares the digest, and does not compute it. An app still chooses the ids of its objects.
  - After `forgotten`, after a restore and under a new client id, the person hears that nobody can tell any more. The page does not ask for an edit.
  - "Send again" makes a new edit. After a device was set back, it can store an edit twice.
  - The server can still decide an edit that waited on an older connection (E7).
  - Nobody is forgotten.

  The model does not show `number_reused`, the new client id of E1, the answer "undone", an edit that names a history which the server does not know, or which edits a page sends by itself (E12). [#39](https://github.com/uinaf/sanguine/issues/39) tests these on the real client and room, in the simulator. An edit in shared text is not in the model either, and [#60](https://github.com/uinaf/sanguine/issues/60) tests it.
- P10. The model has both kinds of restore for a canvas and its snapshots, and `logs` has the kept history ids. It does not have the copy of what a step takes away, an artifact beside a canvas that goes back, the alert of a follower with an unknown id, or the time when the owner takes the next snapshot. [#41](https://github.com/uinaf/sanguine/issues/41) and [#98](https://github.com/uinaf/sanguine/issues/98) build it. A backup in the model is good. Nothing checks a backup before it is needed.
- Taking a wrong step back again, after the operator took a canvas back (P10). What came after that position is kept (P10), but no command brings it back, because new entries get the same positions. To bring it back in the same database, each entry and each snapshot has to name its history, and `read` and `find` have to know which history counts up to which position.
- Both checked snapshots are damaged while the canvas is open, and the log does not start at entry 1 any more. Then nothing can check a new snapshot, and the open canvas is the last good copy. The owner goes on and raises an alert. It writes a new snapshot marked "not checked", also at the position of an old one, keeps every part of the old ones, and does not move the start of the log. A start does not open from this snapshot by itself. The operator accepts it with one command. [#41](https://github.com/uinaf/sanguine/issues/41) builds this before the start of the log can move. The model stops before it: there the next start refuses.
- P4, P6, the opening from a snapshot in P8, and the start of the log in J4. The model has them, but [#41](https://github.com/uinaf/sanguine/issues/41) builds them. The room takes, checks and replaces snapshots (P1, P2, P7), but no canvas opens from one, and the start of the log never moves. Old entries stay in the database for their 90 days. An archive outside of it is a later option, and needs rules of its own. A named version is not in the model. It keeps an older snapshot and every later entry in the log until [#70](https://github.com/uinaf/sanguine/issues/70) gives it a snapshot of its own. The way back from a later snapshot, to a version or to any earlier time, is not proven, above all not for shared text. How the server measures 90 days when a clock jumps is not decided either. `find` names the start of the log (J12), but no room asks it yet. [#39](https://github.com/uinaf/sanguine/issues/39) does. E12 says how the server knows the earliest place where an edit can be.
- `held` in O2, O9 and O10. The model shows that a canvas comes to rest at one owner. It has no fence, no answer `held` with its values, and no restore, and a removal is the same as a Stop there. It has no attempts (O11) and no `giveBack`. Both journals and the room have all of this, except that no room claims for a Stop or a removal yet: [#76](https://github.com/uinaf/sanguine/issues/76) builds that. [#38](https://github.com/uinaf/sanguine/issues/38) measures the 2 seconds. The model lets each person reach each server, and [#76](https://github.com/uinaf/sanguine/issues/76) has to make that true.
- J11 and J12. No server compares the head that `find` names with its own yet (J12). No reader waits and raises an alert yet. On Cloudflare the check in O6 is meant for J11, and [#71](https://github.com/uinaf/sanguine/issues/71) models it.
- J10, J11, O8, S9 and logs of artifacts. The model has them. [#36](https://github.com/uinaf/sanguine/issues/36) adds `log`, the head and the fence to the journal, [#37](https://github.com/uinaf/sanguine/issues/37) builds the door in the room. The model has a removal, but no Stop beside an artifact and so no person whose other runs go on, no undo of a run from before a restore (E11), no wait of one claim lifetime, no removal that the database turns down, and no log whose start moves.
- J8 and J9 while two servers take a canvas from each other again and again. The model has them, the room follows them, and stories play servers that lose their claim or wait for one.
- Going quiet after a lost claim (O3) while clients stay connected, and O7. [#38](https://github.com/uinaf/sanguine/issues/38) tests both.
- S16. [#48](https://github.com/uinaf/sanguine/issues/48) builds it. The model of the core has it.
- Passes, S6, S7 and S10 to S14. The messages are there, and [`packages/access`](../packages/access/README.md) signs and reads a pass. No server asks for one yet: [#47](https://github.com/uinaf/sanguine/issues/47) builds that. Until then only the local server may listen.
- Holds, in [#45](https://github.com/uinaf/sanguine/issues/45). The two models have H1 to H6 and H9 to H12, the core works out H7, and the room has H1, H2, H4 and H8 to H12. No page asks for a hold yet, and the simulator has none. H3 and H5 need a room that knows when its claim ends, and [#38](https://github.com/uinaf/sanguine/issues/38) builds that. The 4 seconds and the clock margin are not measured. T5 above 2,000 entries and T8, in [#60](https://github.com/uinaf/sanguine/issues/60).
- **Not built for Cloudflare: S2, S3, H5, snapshots, and the question of O6 before a page sees something.** The object can prove itself, but no room asks for that yet ([#38](https://github.com/uinaf/sanguine/issues/38)). After a start, an object does not ask the log who was removed, and a removal does not wait. It does not store until when a hold can exist, so it grants no hold at all. [#72](https://github.com/uinaf/sanguine/issues/72) builds these.
- O6 and H5 on Cloudflare. They were measured on a real deployment, and [#71](https://github.com/uinaf/sanguine/issues/71) models them. Nobody can cut the network between Cloudflare's machines in a test.

## 11. What is on its way to a reader

| Word | Meaning |
|---|---|
| Reader | A connection that gets the entries of a canvas |
| Sent | The bytes of all messages that the server gave to this connection. A message of less than 256 bytes counts as 256 |
| Mark | Eight random bytes that the server puts into the stream of one connection |
| Confirmed | What was sent before the newest mark that the page sent back |
| Applied | The last whole entry that the core of the page has |
| Window | How much may be sent and not confirmed |

- W1. **For a reader that is behind, the server keeps a position in the log and no list of messages.** What it sends is encoded once for all readers at that position. It may forget that encoding at any time and make it again.
- W2. **An entry or a part goes out only when all of it fits into the window.** The window is 32 KiB. **A page that opens the canvas has a window of 1 MiB until it has the whole log,** because with 32 KiB the opening waits for a round trip again and again: 10,000 objects took 1.7 s on a round trip of 40 ms, and 0.13 s with 1 MiB. A room has 16 places for such pages. When all are taken, the next page opens with 32 KiB until one is free, so it is only slower. A page gives its place back when it has confirmed all but 32 KiB, or when its connection ends (W6). Until then the server still holds what is on its way. A host with less memory can choose smaller numbers. The server asks nobody how much its socket holds, because "confirmed" cannot be false (W5). Drags and the room's answers to a ping need free space as well. While there is none, one such answer waits, and later pings get no other. The text `pong` of the host is not the room's, and has its own limit (W6). Only the answers to edits (W4), the marks, and the last message of a connection go out when the window is full.
- W3. **An entry of more than 8 KiB goes in parts,** and small ones go together up to 8 KiB. The cuts depend only on the log and the position where a message begins, and never on the reader. Each part names its entry, its place in it and the size of the whole. The page gives only whole entries to its core. A part that does not follow the last one ends the connection.
- W4. **"Saved" goes out at once, ahead of entries that wait.** It names its position and does not move "applied". **"Refused" waits until the reader was sent every entry before the decision,** because one of them can be the reason. Answers go out also when the window is full, so their number has a limit:
  - **A page has at most 64 edits on their way without an answer,** and keeps the others on the device (E5). A question about an edit (E12) counts as one of them, on both sides.
  - **A stop and the undo of a run have four more places,** and only they. A stop is an end with the reason "stopped". It goes before edits that wait on the device. An undo keeps its turn (E14), and then needs none of the 64. The place depends on the kind of the edit and not on its number.
  - **An agent's own end, "finished", is no stop.** It keeps its turn and counts among the 64. If it overtook changes that wait, the run would be over and the server would refuse them.
  - **An edit gives its place back as soon as it is done,** also when that is before its own answer. An undo is done when somebody else has undone the run.
  - **The server decides at most 64 edits of one connection whose answers are not confirmed.** What comes above that waits in the room, and nothing is refused for it. A stop goes before what waits there too, and has four more places, so up to four of them need no confirmation. An undo keeps its turn, and so does the end that an agent sends itself. A message that waits for its turn (E3) and then for a confirmation takes its place in the memory of the room once.
- W5. **A confirmation is a mark that comes back.** The server sets a mark after 12 KiB at the latest, and after 32 answers. The page sends each one back when it has read everything before it, from the message that arrives and not from a timer, because a browser slows down the timers of a hidden tab. A mark that is not on its way to this connection ends it, also an old one that comes a second time. **Each connection has marks of its own,** or a tab that reads tells them to one that does not. **A mark says nothing about the canvas:** after a new connection the page goes on after "applied" (E6).
- W6. **One deadline on both sides: 10 seconds without progress.** For the page, progress is a message that it waits for: an entry or a part, an answer, or the word that its edits are saved later. A drag or the answer to a ping is none, or an edit without an answer would wait for ever. For the server, each mark that comes back is. Its clock runs only while a mark is out, so a quiet canvas has no clock. After the deadline either side ends the connection, and the page connects again. **A quiet connection can be dead, so the page asks.** After 15 seconds without a message from the server it sends the text `ping`, and the host answers with the text `pong`, without the room and without waking a canvas that sleeps. Any message from the server ends this wait and starts the 15 seconds again, because a `pong` can stand behind a large entry. While more than 1 KiB waits for a connection, the host leaves out the `pong` or stops reading from that connection. What waits is the answer, and somebody who asks without reading must not fill the memory of the host. When nothing comes within 10 seconds, the page says that it is offline and connects again. Neither the `ping` nor its answer moves the deadline of an edit without an answer, or of missing entries.
- W7. **The right to send is checked before each message, and not once for an entry:** that the claim is alive (O3), and that the person may read (S4). This counts also for parts that are ready, and for drags. The answers of S5 still go to a person who was removed.
- W8. **A room takes at most 512 connections.** A host with less memory can choose a smaller number, and it then stands for each 512 here. Its windows and what it keeps are smaller then too. They are counted when a client is welcomed, after the room has ended the older connection of the same page (E1). So a person whose connection broke takes their own place again. A connection that has not said hello after 10 seconds ends, and no more than 512 of them wait for that. While the room still opens, no more than 512 connections wait for it, and the server keeps only the hello of each connection, and at most 8 KiB of it. A second message, or a larger one, ends the connection. The server turns away one more with a reason, and the page says that the canvas is full. All windows together are 32 MiB, half of them for pages that open, and what is encoded and kept is at most 8 MiB.
- W9. **A drag is shown and never stored.**
  - The first place goes out at once, then only the newest place of each object in each round. What does not fit waits for the next round or for a newer place.
  - **All drags of one round have one limit together:** 8 KiB for each reader, and 896 KiB for all readers. The next message is always from the client that has sent the least in this round, and clients that found no space go first in the next one.
  - **An edit takes out what waits for its objects.** Its entry ends the drag of that client on that object. Each drag names the number that the next edit of its page gets. An entry with a lower number does not end it.
  - **The server says every other end of a drag that it has shown:** when the page lets go without a drop, when the page leaves, and when the drop is refused. While the drop has no answer, the end waits for it. When the page has left, it waits only for a drop that the room had begun to decide, because nobody knows if the others come again. Otherwise the object jumps back for a moment. The end names the next edit of its page too, so the server knows of a drop that has not arrived yet.
  - **Only a reader who has every entry gets drags, and only while a piece of an entry still fits into its window behind the whole round.** So no edit waits for a drag. One who missed a round first hears that all drags are over, and then sees each one that goes on with its next place. A page also begins every connection without drags.
