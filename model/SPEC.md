# What the core must answer

This page says exactly what the lab's core does with each input. The core and the model are both written from it, by different authors.

It adds detail to [the rules](../docs/rules.md) and names them by number. If this page and the rules disagree, the rules win and this page has a mistake. Where the rules leave something open, this page settles it. The larger choices are marked **Chosen here**.

Change this page first, then the core and the model.

## 1. Words

| Word | Meaning |
|---|---|
| Text | Valid UTF-8. Two texts are equal only when their bytes are equal. Nothing is normalized, trimmed or changed to lower case |
| Id | A text of at least one byte that the host passes in. The core never makes one |
| Byte order | Compare two texts byte by byte as UTF-8. A text that is the start of a longer one comes first. JavaScript's default sort gives another order for some characters |
| Value | One of: nothing, yes or no, a whole number, text, bytes |
| Author | The id of the person or agent that an edit comes from. The host sets it |
| Edit | A request with a client id, a number, a digest, an oldest open number, an author and a list of changes |
| Entry | The stored result of one saved edit |
| Position | The place of an entry in the log. The first entry has position 1 |
| Head | The position of the last entry in a copy. An empty canvas has head 0 |

Two values are equal only when they have the same kind and the same content. Nothing, no, 0, empty text and empty bytes are five different values.

The schema sets the limits on lengths, counts and number ranges. A message outside them never reaches the core. The core gives a correct answer for every message inside them and never traps on one.

Types and field names also have at least one byte. A missing writer is a missing part of the message, never an empty id.

Positions and edit numbers are whole numbers from 1 to 2^53 - 1. The core never adds to a client's number. A client that has used the last one asks for a new id.

## 2. State

The core keeps two copies of the same shape, **decided** and **confirmed** (R1). Each copy holds:

- the head
- the objects
- the ids of all deleted objects
- one record per client

**An object** has an id, a type and fields. The type never changes. Each field has a name, a value and a writer.

- The writer is the author of the entry that last wrote the field.
- A field that nobody wrote is not stored. It counts as nothing, with no writer.
- A field that someone set to nothing is stored: it has the value nothing and a writer. The two cases are different, because undo needs the writer (E13, U4). **Chosen here.**

**A client record** has a floor and a list of settled numbers. It exists from the first edit or entry of that client. A new record has floor 1 and no settled numbers.

- A settled number has the digest and the first answer: saved at a position, or refused with a reason (E4).
- The floor is the oldest number that the client may still ask about. No settled number below the floor is kept (E4).

The core also remembers one **open group**, or none (J1). While a group is open, its answers are held back.

A client also has a third copy, **shown**: the confirmed copy with the client's open edits on top. It is a guess for the screen. Nothing in it ever reaches the other two copies, because only the server's decision settles a number. When no preview is in use, the shown copy is equal to the confirmed one.

A new core has empty copies and no open group.

## 3. Inputs and outputs

There are five inputs. Each one gives one output.

| Input | Carries |
|---|---|
| `load` | Entries in order, each with its position |
| `decide` | A group of edits in order |
| `stored` | The head that the group reaches |
| `dropped` | The head that the group reaches, and what to tell the clients: `forget`, `unavailable` or `too_large` |
| `preview` | A client's open edits in order |

| Output part | Meaning |
|---|---|
| To store | Entries for the journal. Nobody else may see them yet |
| Answers | Answers that may leave the server now |
| To send | Entries that everyone may see now |
| Fault | The host broke the order of calls, or the log is damaged |

A part that this page does not mention for an input is empty.

### `load`

Used to rebuild a room from the journal, and by every client and follower to apply confirmed entries. A server loads only into a new core, before its first `decide`.

1. If a group is open, the fault is `batch_open`.
2. Take the entries in order. For each one:
   1. If its position is not the head plus 1, the fault is `wrong_position`.
   2. If it does not fit (section 6), the fault is `bad_entry`.
   3. Apply it (section 6).
3. The decided and the confirmed copy become the result.

The output is empty. Loading no entries is allowed. The decided and the confirmed copy then stay as they are.

A `load` without a fault always ends the preview, also with no entries: the shown copy becomes equal to the confirmed one.

### `decide`

1. If a group is open, the fault is `batch_open` (J1).
2. Decide the edits in order, each on the decided copy that the edit before it left behind (section 4). Each edit gives exactly one answer.
3. If there is at least one entry, the group is now open. The output has the entries under **to store** and nothing else. All answers are held back, also refusals and repeated answers, because they can depend on an entry that is not stored yet (R2). **Chosen here.**
4. If there is no entry, nothing needs storing. The confirmed copy becomes equal to the decided one. The output has all answers. No group is open.

An empty group is allowed. It gives an empty output and opens nothing.

### `stored`

1. If no group is open, the fault is `no_batch`.
2. If the head is not the decided head, the fault is `wrong_head`. The answer belongs to an older batch.
3. The confirmed copy becomes equal to the decided one. The group closes.
4. The output has the held answers and, under **to send**, the entries of the group.

### `dropped`

The host sends this when the batch is not stored, or when it stops being the owner.

1. If no group is open, the fault is `no_batch`.
2. If the head is not the decided head, the fault is `wrong_head`.
3. The decided copy becomes equal to the confirmed one. The group closes.
4. With `forget`, the output is empty. The core has forgotten every trace of the group, also the floors that it raised. The host answers nobody.
5. With `unavailable` or `too_large`, decide the same edits again in the same order, with one difference: directly after step 3 of section 4, refuse with that reason. The confirmed copy becomes equal to the decided one. The output has the answers.

The host may use `unavailable` and `too_large` only when every attempt to store the batch answered `failed`. After `fenced` or `conflict` it uses `forget`, because the batch may be stored. **Chosen here:** the core gives these refusals itself, so that it can repeat them (E3).

**When a batch is too large.** `dropped` with `too_large` refuses every new edit of the group, also a small one that did nothing wrong. So the host uses it only for a group of one edit. For a larger group, when every attempt answered `failed` and at least one said `too_large`, it sends `dropped` with `forget` and decides the same edits again in the same order, one edit per `decide`. Each of these is a new decision with a new batch id (J2), and each waits for its answer before the next one starts (J1). Then only the edit that is too large by itself is refused. This is safe in the same core: nobody has heard an answer of this group, and the confirmed copy still has every earlier one. After a trap it is not safe (section 11). For `unavailable`, smaller groups do not help, and the host refuses the whole group.

### `preview`

A client uses this to show its open edits before the server has answered. A server never needs it. **Chosen here.**

1. If a group is open, the fault is `batch_open`.
2. The shown copy becomes equal to the confirmed one. The preview before this one is gone.
3. Decide the edits in order on the shown copy (section 4). An edit that is refused changes no object, and the next edit continues. An edit that the confirmed copy already has as saved is not applied again, because of step 2 of section 4.
4. The decided and the confirmed copy do not change. No group opens. The output is empty: a guess is not an answer.

Every other input that gives no fault ends the preview. A client never sends `decide`, `stored` or `dropped`.

The client keeps its open edits in a list, in the order of their numbers:

- After every `load`, and after every change to the list, it sends `preview` with the whole list.
- It takes an edit out of the list when it loads the entry with its client id and that number. "Saved" alone does not take it out: the entry may still be on its way, and the picture would jump back.
- A refusal from the server takes the edit out at once, except `number_reused`, which says nothing about it.
- An edit that has no effect in the preview stays in the list. Only the server decides (E5).

The list on the screen is not the copy on the device. That one follows E5.

### Order of answers and entries

- Answers have the order of the edits in the group. An edit that occurs twice in the group is answered twice.
- Entries have the order of the edits that they come from. Their positions follow the head without gaps.

### Faults

A step with a fault changes nothing in the state. Its output has the fault and nothing else. A fault is never an answer to a client.

## 4. Decide one edit

Take these steps in order. The first one that gives an answer ends the work on this edit.

1. **Is the number below the floor?** The answer is `forgotten`. The client has said that it already knows the answer to this number, so this is a late copy. The core no longer knows what the answer was. **Chosen here.**
2. **Is the number settled?** (E3)
   - Same digest: raise the floor, then give the first answer again. It is equal to the first one in every part.
   - Another digest: refuse with `number_reused`. This changes nothing, also not the floor.
3. **Raise the floor.** From here on the edit is new.
4. **Does it have changes?** If not, refuse with `no_changes`.
5. **Is there a next position?** If the head is 2^53 - 1, refuse with `canvas_full`. At a million entries a second this takes 285 years, so no test reaches it.
6. **Apply the changes** in order (section 5). If one of them is refused, refuse the whole edit with that reason. No change of this edit stays in the copy, and the head does not move.
7. **Is the entry too large?** If its size (section 6) is above the entry limit, refuse the whole edit with `edit_too_large`, in the same way.
8. **Save.** The head goes up by 1. The entry gets the new head as its position. The answer is saved, with that position.

**To raise the floor:** create the client's record if it does not exist. Take the smaller of the edit's oldest open number and the edit's own number. If it is above the floor, it becomes the floor, and every settled number below it is forgotten (E4). **Chosen here:** the edit's own number is the upper bound, because an edit that is being sent is still open.

**Permission checks belong in the core, directly after step 2.** The lab has none yet. #31 and #47 add them there. The host must never check a permission before `decide`: an edit can be saved, its answer lost, and the permission removed before the client asks again. That client must still hear "saved" (E3, S5).

What the core remembers:

- The answers of steps 4 to 8 settle the number, with the edit's digest.
- `forgotten` and `number_reused` settle nothing. A settled number keeps its first digest and its first answer.

More about step 2:

- The core compares only the digest. It does not compare the author, the changes or the oldest open number.
- Numbers may arrive in any order and may have gaps. Only the exact number counts, never the highest one (E4).
- Two clients can use the same number and the same digest. They have nothing to do with each other (E1).

## 5. Changes

Each change sees the result of the changes before it in the same edit.

| Change | Carries | Refused with, in this order | When |
|---|---|---|---|
| Create | Object id, type, fields with a name and a value | `object_deleted` | The id is among the deleted ids |
| | | `object_exists` | An object has this id |
| | | `field_twice` | Two of the fields have the same name |
| | | `object_too_large` | The new object would be above the object limit |
| Set | Object id, field name, value | `object_deleted` | The id is among the deleted ids |
| | | `object_missing` | No object has this id |
| | | `object_too_large` | The object would be above the object limit after this change |
| Delete | Object id | `object_deleted` | The id is among the deleted ids |
| | | `object_missing` | No object has this id |

- **Create** makes the object with exactly these fields. The writer of each is the author of the edit. A field that is given as nothing is stored as nothing.
- **Set** writes the value and makes the author of the edit the writer. Setting the value that is already there is a normal change: it is saved, and the writer changes. The last change wins.
- **Delete** removes the object and adds its id to the deleted ids. The id never comes back, whatever its type was. This also holds inside one edit: create, delete and create again is refused.

The core does not check types, names or kinds of values yet. Any text of at least one byte is a valid type or name.

## 6. Entries

An entry stores results, never commands. It has:

- the position, the author, the client id, the number and the digest
- one stored change for each change of the edit, in the same order. Two changes to the same field stay two stored changes

It does not store the oldest open number.

| Stored change | Carries |
|---|---|
| Created | Object id, type, and the fields with name and value, in the order of the edit |
| Set | Object id, field name, new value, replaced value, and the writer of the replaced value (E13) |
| Deleted | The whole object: id, type, and all fields with name, value and writer, in byte order of the name (E13) |

For a field that nobody wrote, the replaced value is nothing and the writer is absent. If the same edit wrote the field before, the writer is the author of this edit.

**An entry fits** a copy when all of these are true:

- It has at least one change.
- Its number is not below the client's floor, and it is not settled, neither as saved nor as refused.
- Each stored change, in order, would be allowed by section 5. The size limits do not count here: a stored entry is a fact, also for a client with older limits.
- Each replaced value and its writer, and each deleted object, is equal to what the copy holds at that moment.
- The fields of a deleted object are in byte order of the name.

**To apply an entry:** make its changes with the entry's author as the writer, and set the head to its position. Create the client's record if it does not exist. Settle the number as saved at this position with the entry's digest. The floor does not move.

### Sizes

A delete stores the whole object, and many small edits can build a large one. Without a limit, an object could grow until no entry can hold it, and then nobody could delete it. **Chosen here.**

Sizes are counted from the content, so nobody has to look at an encoding. The size of a text is its number of UTF-8 bytes. The size of a bytes value is its number of bytes. Every other value has size 0.

| Thing | Size |
|---|---|
| Object | 256, plus its id and type, plus 256 for each field, plus each field's name and value |
| Stored change: created or deleted | The size of the object |
| Stored change: set | 256, plus the object id, the name, the new value and the replaced value |
| Entry | 1024, plus all its stored changes |

The fixed amounts cover writers, the author, the client id, the digest and the encoding. So the size does not depend on who writes.

There are two limits: the object limit and the entry limit. A size equal to the limit is allowed. The schema file owns both numbers, and these must hold:

- The entry limit is at least 1024 plus two times the object limit. Then an edit with one change to an object within the object limit is never refused with `edit_too_large`: a set holds at most the old and the new value. Every such object can be deleted. Only `load` can bring in a larger object, from a server with higher limits.
- Author ids and client ids have at most 128 bytes, and digests at most 64.
- An encoded entry is never longer than its size.
- The limits on counts allow every object within the object limit in one entry, whole. A field costs at least 257, so an object can have up to the object limit divided by 257 fields, also when they came one by one.
- A journal accepts a batch with one entry of the entry limit, with everything that the journal adds to it. An adapter that cannot do that refuses to start.
- A limit can go up in a later version, never down.

The size of the entry is looked at after all changes, so a refusal from section 5 always wins, also when it comes from a later change. A core can stop building an entry that is already too large, but it must still check the changes that are left.

An undo is one entry with up to 10,000 changes (U7). #43 gives it its own limit.

## 7. Answers

| Answer | Carries |
|---|---|
| Saved | Client id, number, position |
| Refused | Client id, number, reason |
| Forgotten | Client id, number |

Every answer names its edit by client id and number (T3).

`forgotten` is not a refusal. The edit may be saved. The host never turns it into "refused" or "not saved". The client can ignore it, because it no longer waits for that number.

| Reason | Settles the number |
|---|---|
| `number_reused` | no |
| `no_changes` | yes |
| `canvas_full` | yes |
| `object_deleted` | yes |
| `object_exists` | yes |
| `object_missing` | yes |
| `field_twice` | yes |
| `object_too_large` | yes |
| `edit_too_large` | yes |
| `unavailable` | yes |
| `too_large` | yes |

The host gives one more reason itself: `trapped` (section 11). The core never gives it.

`too_large` comes from the journal and is about the batch. For a group of one edit it means that the adapter is broken, because section 6 promises that one entry always fits. It stays as a safe answer. The core finds the other two sizes itself.

A client that hears `number_reused` has learned nothing about the first edit with that number.

## 8. Reading the state

The host can ask for a full view of the decided or the confirmed copy. Reading changes nothing, and it is allowed while a group is open. The view has no choices in it, so two correct cores give equal views:

- the head
- all objects in byte order of the id: id, type, and all fields in byte order of the name, each with value and writer
- all deleted ids in byte order
- all client records in byte order of the client id: the floor, and the settled numbers from low to high, each with its digest and its answer

Joining clients, snapshots and followers get only the confirmed copy (R1).

A view of the shown copy has the objects and nothing else, in the same order. Its head, deleted ids and client records are guesses, so they cannot be read.

## 9. What must always be true

These follow from the sections above. A test can check them without the model.

- While no group is open, the decided and the confirmed copy are equal.
- While a group is open, the confirmed copy does not change.
- The same inputs in the same order give the same outputs and the same views, on every host.
- Load all entries from position 1 to the confirmed head into a new core. It then has the same head, objects and deleted ids as the confirmed copy. It has no refusals, and all its floors are 1. It has every saved number that the confirmed copy has.
- `preview` changes nothing that lasts. Take any sequence of inputs, add `preview` steps anywhere, and compare. Every other step gives the same output, and the decided and confirmed views are the same after every step.
- After any input without a fault that is not a `preview`, the shown copy is equal to the confirmed one. After a `preview`, it depends only on the confirmed copy and on that `preview`. An older preview leaves no trace. A fault does not change it.
- An edit is saved at most once.
- An object id is created at most once.
- An edit that only deletes one existing object is never refused for its size, as long as that object is within the object limit.

## 10. Examples

`A` and `B` are clients, `ann` and `bot` are authors. `A1/x` is edit 1 of client A with digest x. The oldest open number is 1 unless it is shown.

**A group with a refusal and a repeat**

| Step | Input | Output |
|---|---|---|
| 1 | `decide`: A1/x by ann creates `card` with `x` = 64. B1/y by bot sets `card.x` = 128 and `card.z` = 1. A2/z by ann creates `card`. A1/x again | To store: entry 1, created `card`. Entry 2, set `x` to 128, replaced 64 by ann, and set `z` to 1, replaced nothing by nobody |
| 2 | `decide`: anything. Then `stored` with head 1 | Fault `batch_open`. Then fault `wrong_head` |
| 3 | `stored` with head 2 | Answers: A1 saved at 1, B1 saved at 2, A2 refused `object_exists`, A1 saved at 1. To send: entries 1 and 2 |
| 4 | `decide`: A2/z again, A2/q | Answers: A2 refused `object_exists`, A2 refused `number_reused` |
| 5 | `stored` with head 2 | Fault `no_batch` |

**A refusal that depended on a dropped entry.** `card` exists and is saved.

| Step | Input | Output |
|---|---|---|
| 1 | `decide`: A5/x deletes `card`. B7/y sets `card.x` | To store: one entry, with the whole object |
| 2a | `dropped` with `forget` | Nothing. `card` is there again. A5 and B7 are not settled |
| 2b | or `dropped` with `unavailable` | Answers: A5 refused `unavailable`, B7 refused `unavailable`. `card` is there again. Both numbers are settled |

**A late copy**

| Step | Input | Output |
|---|---|---|
| 1 | `decide`: A1/x is saved, then `stored` | A1 saved at 1 |
| 2 | `decide`: A2/y with oldest open number 2 is saved, then `stored` | A2 saved at 2. The answer of A1 is forgotten |
| 3 | `decide`: A1/x again, with oldest open number 1 | A1 `forgotten` |
| 4 | A new core loads entries 1 and 2, then `decide`: A1/x again | A1 saved at 1. The log still knows it |

**A guess that turns out wrong.** This core runs in client A. `card` does not exist in its confirmed copy yet.

| Step | Input | Output | Shown copy |
|---|---|---|---|
| 1 | `preview`: A1/x sets `card.x` = 64 | Nothing | No objects. The edit has no effect yet, and A1 is not settled |
| 2 | `load`: entry 1, B1/y by bot creates `card` | Nothing | `card` without fields |
| 3 | `preview`: A1/x again | Nothing | `card` with `x` = 64 |
| 4 | `load`: entry 2, A1/x by ann set `card.x` to 64. Entry 3, B2/z by bot set it to 9 | Nothing | `card` with `x` = 9. A1 leaves the list, so it cannot hide the later change |

With `decide` in place of `preview`, step 1 would settle A1 as refused with `object_missing`, and step 3 would only repeat that refusal.

**A trap must not bring back a refused edit.** This one is for the host. `x` does not exist at first.

| Step | What happens | Result |
|---|---|---|
| 1 | A1 deletes `x` | A hears refused `object_missing`. A second copy of A1 is still on its way |
| 2 | B1 creates `x` | B hears saved |
| 3 | The copy of A1 arrives. It is decided in one group with C1, and C1 traps | The core is lost. A1 and C1 are suspects |
| 4 | The host closes all connections, claims, reads, and loads a new core | `x` is there. The new core does not know that A1 was refused |
| 5 | A reconnects with oldest open number 2 | A1 never comes back. `x` stays |
| 6 | C reconnects and sends C1 again. It is decided alone and traps | The host recovers again. C1 is now a trapping edit |
| 7 | C sends C1 again | The host finds no entry for it. C hears refused `trapped` and is blocked for a minute |

If the host had decided A1 again in step 4, it would have deleted the object of B.

## 11. What the host must do

The core trusts the host with these. A core cannot notice when one of them is broken.

**Journal**

- One batch id for each decision, new for each `decide` and the same for each resend (J2). Match every answer to its batch id, use one answer for each decision, and ignore later ones. The head in `stored` and `dropped` catches most mistakes, but after `forget` a new group can reach the same head.
- `unknown`, and every timeout: from now on, only send the same batch with the same id again, until the answer is `stored`, `fenced` or `conflict` (J1). A later `failed` does not count, because the first attempt can still land. If this takes too long, step down as after `fenced`.
- Not finding a batch in the log proves nothing (J5). Never send `dropped` because of an empty read.
- Every attempt answered `failed`: if one of them said `too_large` and the group has more than one edit, split the group (section 3, `dropped`). In every other case send `dropped` with the reason of the last attempt.
- `fenced` or `conflict`: `forget`, then stop using this core. Tell the clients to reconnect and refuse nothing. To serve again, claim, read the journal and load it into a new core (O1). Its floors and refusals start empty.

**After a trap**

A trap loses the core, and with it every refusal and floor. So the host does what a new server does (R3):

1. Remember the edits of the group that trapped: client id, number and digest. These are the suspects. Remember nothing else of the group.
2. Close every connection. A copy that is still on its way then belongs to an older connection and is ignored (E7).
3. Claim, read the journal, and load it into a new core. Never decide an edit again from the host's own memory: its client may have heard "refused" already, and E4 is safe only because that client never sends it again.
4. The clients reconnect and send what is still open (E5, E6). Decide a suspect alone, one for each `decide`. Every other edit goes the normal way. A suspect that gets an answer is no suspect any more.

An edit that traps when it is alone in its `decide` is a **trapping edit**. The host recovers in the same way and does not give this edit to a core again, because every question about it would trap again. When it comes back, the host answers it from the entries that it read after the claim. After a claim no older batch can land, so this look is complete:

| In the log | Answer from the host |
|---|---|
| An entry with this client id, number and digest | Saved, with the position of that entry |
| An entry with this client id and number, and another digest | Refused, `number_reused` |
| No such entry | Refused, `trapped` |

- After `trapped`, the host takes no edits from this client for a minute (R3). It does not refuse them. The client keeps them and sends them again.
- The host keeps trapping edits, with their digests, as long as it runs, so the same request gets the same answer (E3). Another digest under that number is refused with `number_reused`.
- If `load` traps on a stored entry, R4 holds: the canvas opens read-only.

**Clients**

- The server gives out client ids, and only messages with an id that it gave out reach `decide` (E1). It must still know them after a restart, so it stores an id before it gives it out.
- An id that it gave out can have no record in the core, for example after a restart when all its edits were refused. That client is known. Its first edit creates a new record with floor 1, and its refused edits are decided again if they come again (E4).
- An id that it did not give out gets `expired` (E12) and never reaches the core. In the lab no id expires.
- Messages from an older connection of the same client are ignored (E7).
- The digest is the same for every resend of an edit. It does not cover the oldest open number, because that can change between two sends.
- The oldest open number in the first message after a reconnect (E6) does not go to the core yet. The next edit carries it. Until then the core remembers more than it has to, and that never gives a wrong answer: a late copy gets its true first answer. If the answers of quiet clients grow too large, #39 adds an input for it.

## 12. Not part of this version

- **The host's work.** The core does not know the canvas id, the history id, the fence or the batch id. The host checks them, and which client and connection a message comes from, before `decide`. It checks no permission (section 4).
- **Runs.** The writer is only an author for now. Undo needs the run as well, and #43 adds it.
- **The digest.** The host passes it in. The core only compares it.
- **Later issues.** Parents and order (#30), field types, defaults, limits and permissions (#31), snapshots, forgetting old clients and old deleted ids (E10, P9, #35), stop, holds and undo (S1 to S8, H1 to H8, U1 to U9), shared text (T1 to T9). Each adds its reasons and its order of checks to this page before anyone builds it.
