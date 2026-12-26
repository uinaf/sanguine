# What the core must answer

This page says exactly what the lab's core does with each input. The core and the model are both written from it, by different authors.

It adds detail to [the rules](../docs/rules.md) and names them by number. If this page and the rules disagree, the rules win and this page has a mistake. Where the rules leave something open, this page settles it. The larger choices are marked **Chosen here**.

It describes the core only. Each input names what must be true before a host sends it, because the core cannot check that. [The rules](../docs/rules.md) bind the host, and #36, #37 and #39 hold its details.

Change this page first, then the core and the model.

## 1. Words

| Word               | Meaning                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Text               | Valid UTF-8. Two texts are equal only when their bytes are equal. Nothing is normalized, trimmed or changed to lower case                                                      |
| Id                 | A text of at least one byte that the host passes in. The core never makes one                                                                                                  |
| Byte order         | Compare two texts byte by byte as UTF-8. A text that is the start of a longer one comes first. JavaScript's default sort gives another order for some characters               |
| Value              | One of: nothing, yes or no, a whole number, text, bytes                                                                                                                        |
| Sender             | Who is connected, as the server knows it: the id of a person who works by hand, or an agent's own id with the id of the **person responsible** for it                          |
| Pass               | A signed text that says who a sender is and what they may do. The host checks it. The core gets what it allows and its **position:** the head of the canvas when it was signed |
| Person of a sender | The sender, or for an agent the person responsible for it                                                                                                                      |
| Run                | One piece of work by one agent for one person. It begins with an entry, and its number is the position of that entry. So no number comes twice in a log                        |
| Author             | Who acted: the id of a person who works by hand, or an agent's own id with its run and the person responsible for it. Two authors are the same only if all parts are equal     |
| Writer             | The author of the entry that last wrote a property                                                                                                                             |
| Property           | The place, the point or one field of an object. Each has a writer of its own                                                                                                   |
| Parent             | The object that another object lies in. An object without one lies on the canvas itself, at the **top**                                                                        |
| Place              | The parent or the top, and an order key. One property                                                                                                                          |
| Point              | `x` and `y`, in whole numbers of 1/64 pixel, counted from the point of the parent, or from the canvas at the top. Each is at most 2^47 - 1 away from 0. One property           |
| Order key          | 1 to 64 bytes. Two keys are compared byte by byte, as numbers from 0 to 255, and the start of a longer key comes first                                                         |
| Ancestors          | The parent of an object, its parent, and so on up to the top                                                                                                                   |
| Level              | 1 for an object at the top, and 1 more than its parent for every other object                                                                                                  |
| Time               | Milliseconds since 1970 in UTC, from 1 to 2^53 - 1                                                                                                                             |
| Edit               | A request with a client id, a number, a digest, an oldest open number and a sender. It has **changes**, or one **request about a run**: start, end or undo                     |
| Acting run         | The run in which the sender acts: the `run` of the edit. An agent names it in every edit but a start. A person has none                                                        |
| Target run         | The run that an end or an undo is about. It has nothing to do with the acting run                                                                                              |
| Entry              | The stored result of one saved edit, or the end of the access of a person                                                                                                      |
| Position           | The place of an entry in the log. The first entry has position 1                                                                                                               |
| Head               | The position of the last entry in a copy. An empty canvas has head 0                                                                                                           |

**The core makes the author of an edit from its sender.**

| Edit        | Author                                                                                 |
| ----------- | -------------------------------------------------------------------------------------- |
| By a person | The person                                                                             |
| By an agent | The agent, the acting run and the person responsible                                   |
| A start     | The agent, the person responsible, and **the position that the entry gets** as the run |

Two values are equal only when they have the same kind and the same content. Nothing, no, 0, empty text and empty bytes are five different values.

[The schema](../proto/v1/sanguine.proto) and [the file of the core messages](../proto/internal/core.proto) set the limits on lengths, counts and number ranges, and say how each message travels. This page repeats none of it. The core gives a correct answer for every message inside these limits and never traps on one.

**Writers travel as numbers.** A message that names writers has one list of them. A writer is a place in that list, and the first place is 1. The list has each author once, in the order of the first use, and nobody who is not used. In an entry, the first writer always counts as used. 0 means nobody. A place and a point always have a writer. Only three writers can be 0: the replaced writer of a field, the writer of a field that goes away in an undo, and the writer in the line of a deleted object.

**Unknown parts.** A message can have a field, a kind of change, of request or of value, or a reason that this core does not know. It sees that the part is there, but not what it means.

| Where                                                               | What the core does                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Anywhere in an edit as the client sent it                           | Refuses the edit with `unknown_kind` (section 4)                                      |
| A field inside a stored entry                                       | Ignores it, and never copies it into a new entry                                      |
| A kind of entry, change or value, or a reason inside a stored entry | Gives the fault `bad_entry` (section 6)                                               |
| Anywhere else in an input                                           | Gives the fault `unreadable`, because the host and the core are always built together |

An object type or a field name is ordinary text. It is never unknown and always kept.

Positions and edit numbers are whole numbers from 1 to 2^53 - 1. The core never adds to a client's number.

## 2. State

The core keeps two copies of the same shape, **decided** and **confirmed** (R1). Each copy holds:

- the head
- the objects
- the ids of all deleted objects
- one record per client
- one record per run
- the **last Stop** of each pair of agent and person
- the **end of access** of each person

**An object** has an id, a type, a place, a point and fields. The type never changes. The place and the point always have a writer each. Each field has a name, a value and a writer.

- The writer is the author of the entry that last wrote the property, with the run and the person. The core keeps who it is, never a number of a list.
- A field that nobody wrote is not stored. It counts as nothing, with no writer.
- A field that someone set to nothing is stored: it has the value nothing and a writer. The two cases are different, because undo needs the writer (E13, U4). **Chosen here.**
- An undo can take a field away again. Then it is as if nobody had written it. It can also bring a deleted object back, under its old id. Only an undo can do that.
- Each field also has a **position:** that of the entry that last wrote it, also when the value stayed the same. Two writes in one edit have the same position. A field that an undo puts back gets the position of the undo, and its earlier writer.
- Each object has a **gone position:** that of the last undo that took a field of this object away, or 0. A create sets it to 0. The core does not keep which field it was.
- In an edit that is being decided, its writes get the position that its entry will have: the head plus 1. Not that of the group.
- No entry stores a position, because it is the position of the entry itself. No view shows one.

**The objects form a tree:**

- A parent is an object of the same copy. Any object can be one, whatever its type is.
- No object lies inside itself, however many levels are between.
- No object is on a level above 64. The schema owns this limit.

Children of one parent are sorted by order key, and equal keys by object id in byte order. The core only stores the keys and takes every key of 1 to 64 bytes. Every host that shows or lists children sorts them this way. The core never adds points. With 64 levels and the bound of a point, their sum is exact in JavaScript.

**A client record** has a floor, a list of settled numbers, and the time in the entry of its newest saved edit. It exists from the first edit or entry of that client. A new record has floor 1, no settled numbers and no time.

- A settled number has the digest and the first answer: saved at a position, refused with a reason, or undone at a position (E4).
- The floor is the oldest number that the client may still ask about. No settled number below the floor is kept (E4). It is the number in the last entry of this client, so every core that has read the same entries has the same floor. Nothing else moves it.
- **The core keeps the newest 10,000 refusals and answers `undone`, of all clients together** (#128). It remembers in which order it settled them. Whenever no group is open, only the newest 10,000 are left, and the core has forgotten the numbers of the older ones. A client record without a settled number is then gone too.

- **The time** is that of the last entry of this client. A refusal and the answer `undone` do not change it. No view shows it. `forget_clients` compares it (section 3), and so does loading an entry that forgets clients (section 6).
- **A client that is forgotten has no record any more** (E10): no floor, no answer and no time, also none of its refusals. Its next edit begins a new record. A client of which nothing was ever saved is never forgotten this way, because only its refusals are kept, and their number has the limit above.

**A run record** has the author of the run and its state: **open**, **ended** or **undone** with the position of the undo. It exists from the start of the run. An ended run never opens again. Only an undo changes the state of an ended run, and nothing changes that of an undone one.

**The record of an old run goes** (U3). A run **closes** at the entry that ends or undoes it, and closes again when an ended run is undone. When more than 1,000 runs are closed after an entry, the record of the one that closed longest ago goes. An open run always keeps its record, however old it is. The core also keeps the **highest forgotten run:** the highest number of a run whose record went, or 0. It follows from the log alone. The order is that of closing and not of the numbers, so an agent that works for days can still be undone when it ends. **Chosen here.**

One entry can close many runs: an end of access closes all runs of a person. They closed at the same position, and then the one with the lowest number counts as closed first.

**The last Stop** of an agent for a person is the position of the newest entry that stopped it: an end of one of its runs for this person with the reason `stopped`, or an undo of such a run while it was **open.** Who asked does not matter. An end with `finished` or `failed`, an undo of a run that had ended before, and an end of access are none.

**The end of access** of a person is the position of the newest entry that ended it (`end_access` in section 3).

The core never forgets either of them, also when the record of the run goes. **Chosen here.** Each takes two ids at most and a position.

**For its undo, a run that is not undone also has its earlier values,** one set for each object that it wrote to:

- whether it **made** the object
- each field that it wrote, with the **earlier value:** the replaced value and the replaced writer of the newest write of this run **whose replaced writer is not this run**. Only the replaced writer counts, not which entry came before: after the undo of another run, a field can have this run as its writer again. When nobody had written the field, there is neither. On an object that the run made, a field that only the run ever wrote has no earlier value at all: such an object goes or stays whole
- either a **home,** or an **earlier key** and an **earlier point,** each with its writer. See below. An object that only this run ever wrote has none of them
- if it **deleted** the object: the whole object at that moment, its ancestors with their points, and the position of the entry and the index of the change in it, from 0 on

How the core keeps this is free, but a snapshot has exactly this.

**Home, earlier key and earlier point** change only when the run itself writes the place or the point. "Own" means that this run is the writer.

| The run                                                                       | Then                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| sets the order, and the replaced writer is not this run                       | The earlier key is the replaced key with its writer. If there was a home, it goes, and the earlier point is **only written**                                                                                                                                                                                                                                       |
| sets the point, and the replaced writer is not this run                       | The earlier point is the replaced point with its writer. If there was a home, it goes, and the earlier key is **only written**                                                                                                                                                                                                                                     |
| sets one of the two, and the replaced writer is this run                      | Nothing changes                                                                                                                                                                                                                                                                                                                                                    |
| moves the object, and there is a home, and both replaced writers are this run | The home stays, and this move is now its **newest move**                                                                                                                                                                                                                                                                                                           |
| moves the object in every other case                                          | The new home is the replaced place and point with their writers. An own key gives way to the earlier key, and an own point to the earlier point, if there is one that is more than only written. Then these two go. If both are still own after that, there is no home, and this can only be an object that the run made. This move is the newest move of the home |
| creates or deletes the object                                                 | Nothing changes                                                                                                                                                                                                                                                                                                                                                    |

The newest move is the position of its entry and the index of the change in it, from 0 on.

So a home always lies in the parent that the object had before a move of this run. An earlier key and an earlier point count in the parent where it lies. **Only written** means that the run has written this half in a move that cannot go back any more. It has no value and no writer, and is there for the mark.

The core also remembers one **open group**, or none (J1). While a group is open, its answers are held back.

The core also remembers one **snapshot that is being read**, or none, with the confirmed copy that it began with. And it remembers if it is **opening** (section 8a).

For `changes`, the core also remembers:

- the **number** of its last complete answer, or that it has none. A new core has none
- the **listed ids**: the ids that its inputs have listed since that answer (section 8). Without a number it lists nothing, so a server that never asks keeps nothing
- the **ids of the open preview** (section 8), with or without a number. They stay until that preview ends. No answer and no limit takes them away

If more than 65,536 ids are listed after an input, the core forgets the listed ids and its number. So the next complete answer is whole. An id counts once, also when several inputs since the last complete answer listed it. The schema owns this limit.

A client also has a third copy, **shown**: the confirmed copy with the client's open edits on top. It is a guess for the screen. Nothing in it ever reaches the other two copies, because only the server's decision settles a number. When no preview is in use, the shown copy is equal to the confirmed one.

A new core has empty copies and no open group.

## 3. Inputs and outputs

There are fourteen inputs. Each one gives one output. A core that trapped or stopped in the middle of an input is lost and gets no more inputs.

| Input            | Carries                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `load`           | The position before the first entry, and entries in order. Their positions follow from it without gaps |
| `decide`         | A group of edits in order, and one time                                                                |
| `stored`         | The head that the group reaches                                                                        |
| `dropped`        | The head that the group reaches, and what to tell the clients: `forget` or `too_large`                 |
| `preview`        | A client's open edits in order                                                                         |
| `read`           | Which copy to read                                                                                     |
| `changes`        | The number of the last answer that the host applied, and the page that it wants                        |
| `snapshot`       | The number of the part that the host wants (section 8a)                                                |
| `stop_snapshot`  | Nothing                                                                                                |
| `load_part`      | One part of a snapshot                                                                                 |
| `compare_part`   | One part of a snapshot                                                                                 |
| `end_access`     | A person, whether their runs end too, 16 random bytes, who did it, and one time                        |
| `forget_clients` | One time                                                                                               |
| `access_ends`    | The page that the host wants                                                                           |

| Output part | Meaning                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| To store    | The confirmed head, the entries for the journal that follow it, and which edit made which of them. Nobody else may see them yet |
| Answers     | Answers that may leave the server now                                                                                           |
| To send     | The head before the group, and its entries. Everyone may see them now                                                           |
| View        | What the copy that was read contains (section 8)                                                                                |
| Known       | What the confirmed copy already knows about the open edits of a `preview`                                                       |
| Changes     | What changed in the shown copy since an earlier answer, or all of it (section 8)                                                |
| Part        | One part of a snapshot, and whether another one follows                                                                         |
| Compared    | Whether the part is equal to the confirmed copy, and whether another one follows                                                |
| Access ends | Everybody whose access was ended, and the position of that                                                                      |
| Fault       | The host broke the order of calls, or the input, the log or a snapshot is damaged                                               |

A part that this page does not mention for an input is empty. When all parts are empty, the output is always the same: the schema calls it `Done`.

### `load`

Used to rebuild a room from the journal, and by every client and follower to apply confirmed entries.

**Before it is sent:** the entries are stored. A server loads only into a new core, before its first `decide`.

1. If a group is open, the fault is `batch_open`.
2. If the position before the first entry is not the head, the fault is `wrong_position`, also when there are no entries.
3. Take the entries in order. If one does not fit (section 6), the fault is `bad_entry`. Otherwise apply it (section 6).
4. The decided and the confirmed copy become the result.

The output is empty. Loading no entries is allowed. The decided and the confirmed copy then stay as they are.

A `load` without a fault always ends the preview, also with no entries: the shown copy becomes equal to the confirmed one.

### `decide`

**Before it is sent:**

- The client id of each edit was given out by the server, and the message comes from the newest connection of that client (E1, E7, E12).
- Each edit comes with what the pass of its sender allows at this moment, and with the position of that pass. For an agent, only what is allowed to both the agent and its person counts (S7). The host has checked the signature, the end, the canvas and the history of the pass, and that its position is not above the confirmed head. The core checks none of this. It checks what the pass allows, because that comes after the look at settled numbers (section 4).
- The host lets no edit through whose pass was signed before the access of its person ended (S9, S16).
- An edit has the same digest each time it is sent. The digest does not cover the oldest open number, because that can change between two sends.
- The host gives the ids of all objects that somebody holds at this moment (`held_ids`), in byte order and each once (H1). They count for the whole group. There are at most 10,000, so a host grants no hold above that. **Chosen here.**
- The server sets the sender. It takes the id and the responsible person from the signed-in connection, never from a message of the client. The run comes from the edit, because a late edit must keep the run that it was made in.
- After a restore, the host sends no edit in a run, no end and no stop whose run number counts in another history. It sends an undo from another history only when the run is at or below the restore point, so that the number still means the same run (E11). The core cannot know this, because the run is open in the log, or another run has the number now.
- The server that owns the canvas sets the time: its clock, or the time of the last entry if that is later. So the host never gives an older time than before. It keeps the last time also over a snapshot and a cut of the log.
- There is one time for a group. When the host sends the same batch to the journal again, it keeps the same bytes, so also the time.

1. If a group is open, the fault is `batch_open` (J1).
2. Look at every edit of the input, also at those that the group would not take. If the position of a pass is below the end of access of its person in the confirmed copy, the fault is `access_ended`. Equal is allowed.
3. Decide the edits in order, each on the decided copy that the edit before it left behind (section 4). Each edit that the group **takes** gives exactly one answer. The group ends early when its **work** would get too large (below).
4. If there is at least one entry, the group is now open. The output has only the part **to store**. Each entry has the time of this `decide`. Beside the entries, every edit that the group took is named in its order, with its client id, its number and the position of the entry that it made. The position is 0 when it made none: it was refused, or it was decided before, also earlier in the same group. So the host sees before it stores anything that no edit is missing. This is no answer. All answers are held back, also refusals and repeated answers, because they can depend on an entry that is not stored yet (R2). **Chosen here.**
5. If there is no entry, nothing needs storing. The confirmed copy becomes equal to the decided one, and the oldest refusals above 10,000 go (section 4). The output has all answers, one for each edit that the group took. No group is open.

An empty group is allowed. Its output is empty, and it opens nothing.

**`access_ended` is a fault and no refusal.** A refusal is final, and the person may be let in again. So nothing of this input is decided or stored, and nobody hears an answer: also not somebody whose edit was saved before. Such a pass can only get this far when the host has made a mistake. It stops as after a trap, and all edits stay open. **Chosen here.**

**When a group ends early.** A delete of 70 bytes stores the whole object, so a small group can make a core open and store a whole canvas. That is why the core adds up the **work** of a group. It begins at 0, and all sizes are those of section 6.

- **The objects of an edit** are the objects of its changes (section 8). For an undo of a run that is not undone, they are also all objects that its record names, as the decided copy has the run at that moment. A record that has given up its earlier values names none. Each object counts once.
- **Before each edit,** take those of its objects that the confirmed copy has and that no earlier edit of this group had. Add their sizes in the confirmed copy to the work. For such an undo, also add the size of the run in bytes (section 6), which is the most that its entry can take. If the result is above 8,388,608 (8 MiB) and this is not the first edit of the group, the group ends before this edit. It takes neither this edit nor any later one.
- **After each edit** that made an entry, add the size of the entry. An undo adds nothing here, because the size of its run is in the work already.
- The answer does not matter: the objects of an edit that is refused, or was decided before, count too.

An edit that the group did not take has no answer and leaves no trace: no settled number, no floor, no change. The core does not remember it. The edits that the group took are always the first ones, in order, and at least one. So the length of the list beside the entries, or the number of answers when there is no entry, says where the group ended. **Chosen here.**

**What the host does with the others:** it puts them back in front of all edits that wait, in their order, and sends them with the next `decide`. That one has its own time and its own held ids.

- **They get no answer until then.** If the host stops for good before that, they never get one from it, and their clients send them again (E6).
- **A hold can be granted in between, and then an agent's edit that was put back is refused with `held`. This is right and wanted:** a hold that waits goes before the next group (H12), and an edit is held to what is held when it is decided (H1).
- **An edit that was put back needs no second look into the log for its edit id (E3).** Only this host stores, and an edit id never stands twice in a group, so what the group stored cannot be this edit.

**The core copies the time, and keeps it as the time of the client.** Only `forget_clients` and the loading of an entry that forgets clients compare two times. No answer to an edit depends on one, except that a forgotten client counts as a new one. Only the position says which entry came first.

**What the core does with a bad sender, author or time:**

| Part                                                                                                                          | In `decide` and `preview`                                     | In a stored entry                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| No word about what the pass allows                                                                                            | `unreadable`. A `preview` has no pass                         | An entry stores nothing of a pass                                                                                                     |
| No sender, or no author. An agent without a person. In an author, an agent without a run. A 0 or an empty id for one of these | `unreadable`                                                  | `bad_entry`                                                                                                                           |
| No time, 0, or a time above 2^53 - 1                                                                                          | `unreadable`. A `preview` has no time                         | `bad_entry`                                                                                                                           |
| Another id or person than the right one                                                                                       | Takes it, if step 6 of section 4 does. Only the host can know | Takes it as the author, if the entry fits (section 6). As a replaced writer, or as the writer of a deleted field, it is a `bad_entry` |
| A time older than the last one                                                                                                | Takes it. The host never sends it                             | Takes it                                                                                                                              |

### `end_access`

Ends everything that was signed for one person before this entry (S16). A removal and a change to fewer permissions are both this input. **Chosen here.**

**Before it is sent:**

- The backend of the app has asked for it. The host has closed the door for this person and has the final answer to each batch with their work (S9). The core cannot check this.
- The host has asked the journal if an entry with the same 16 bytes is there already (S2). The core only copies them, and never compares them.
- The time is as for `decide`.

1. If a group is open, the fault is `batch_open`.
2. If the head is 2^53 - 1, the fault is `wrong_position`. No test reaches it.
3. The entry gets the next position. The end of access of this person is now this position, also when there was one before. If the input says so, every open run whose author works for this person is ended.
4. The group is open. The output has only the part to store: this entry, with the time, and an empty list of edits.

It never gives an answer, and it settles no number. Edits of this person that are open stay open. It is always stored, also for a person that this canvas has never seen.

### `forget_clients`

Forgets each client whose newest saved edit is more than 24 hours old (E10). A client of which nothing was ever saved stays. It makes one entry, or none.

**Before it is sent:**

- The host looks into the log for the edit id of each edit before it decides it (E3). **Without that, this input would let an edit be saved twice.** The core cannot check it.
- The time is as for `decide`. It can come from a wrong clock, and then a client can be forgotten too early. The outcome is still right, because of the line above.
- How often the host sends it is free. The core never asks for it.

1. If a group is open, the fault is `batch_open`.
2. Take the clients of which something is saved, in the order of their newest saved edits, the oldest first. Go through them as long as the time of the client is **more than 86,400,000 milliseconds** below the time of this input, and stop at the first one that is younger. Exactly 24 hours is younger. The **position** is that of the newest saved edit of the last client before the stop.
3. If the first one is younger already, or there is none, the output is empty. No group is open, and nothing has changed, except that a preview ends.
4. If the head is 2^53 - 1, the fault is `wrong_position`. No test reaches it.
5. The entry gets the next position, and says up to which position it forgets. Every client whose newest saved edit is there or before loses its record.
6. The group is open. The output has only the part to store: this entry, with the time, and an empty list of edits.

It never gives an answer. The order is that of the positions, also when a host gave an older time to a later entry. Then an old client behind a younger one is forgotten later. **Chosen here.**

### `access_ends`

Gives each person whose access was ended in the confirmed copy, with the position, in byte order of the id. A host that opens a canvas asks for it before it sends anything to a connection that is still there. Later it learns the same from the entries.

It is read in pages (below). A page says **more** exactly when another one follows, and no page is empty, except the only page of an empty list. It changes no copy, opens and closes no group, and never ends a preview. It is allowed while a group is open.

### `stored`

**Before it is sent:** the journal has stored the batch of the open group (R2). The head is the position of the last entry in that batch. It catches most answers for an older batch, but after `forget` a new group can reach the same head.

1. If no group is open, the fault is `no_batch`.
2. If the head is not the decided head, the fault is `wrong_head`. The answer belongs to an older batch.
3. The confirmed copy becomes equal to the decided one. The group closes, and the oldest refusals above 10,000 go (section 4).
4. The output has the held answers and, under **to send**, the entries of the group. After `end_access` and `forget_clients` there are no answers.

### `dropped`

**Before it is sent:**

- `too_large`: the batch is certainly not stored and can never be stored later.
- The edits of the group are those that it took.
- `forget`: nobody has heard an answer of this group. If the batch may still be stored, this core gets no more inputs. If it is certainly not stored, the core can go on, also with the same edits in smaller groups. The host sends them before the edits that this group did not take.

1. If no group is open, the fault is `no_batch`.
2. If the head is not the decided head, the fault is `wrong_head`.
3. The decided copy becomes equal to the confirmed one. The group closes.
4. With `forget`, the output is empty. The core has forgotten every trace of the group, also the floors of its entries. So a number that such an entry made it forget has its answer again.
5. With `too_large`, decide the same edits again in the same order, with one difference: directly after step 3 of section 4, refuse with `too_large`. This refusal settles the number before the next edit of the group is decided, so a second copy of the edit in the same group gets the same answer again. The confirmed copy becomes equal to the decided one, and the oldest refusals above 10,000 go (section 4). The output has the answers. This never ends early: each edit is refused before the core looks at an object, so it opens none and makes no entry, and the objects that the group had opened are gone since step 3.

After `end_access` and `forget_clients` there are no edits, so nothing is decided again: with either word the output is empty, and nothing of the entry is left.

**Chosen here:** the core gives these refusals itself, so that it can repeat them (E3).

### `preview`

A client uses this to show its open edits before the server has answered. **Chosen here.**

**Before it is sent:** these are all open edits, in the order of their numbers. The schema limits how large they can be together, and the client refuses a new local edit that would not fit. The core belongs to a client, which never sends `decide`, `stored` or `dropped`. The core cannot check that, so this page says what `preview` does in every core. The sender is the one that the server gave in its welcome. The core makes the author from it and from the run of the edit, as in `decide`. The client uses it for its own guess and sends it to nobody.

A guess has no pass, so step 6 of section 4 leaves out its first two lines. A page can show an edit that the server will refuse with `not_allowed`.

The core does not compare `counts_in` with the present history. So after a restore, an edit of an agent from an earlier history can be in the guess until the server has refused it.

1. If a group is open, the fault is `batch_open`.
2. The shown copy becomes equal to the confirmed one. The preview before this one is gone.
3. Decide the edits in order on the shown copy (section 4). An edit that is refused changes no object, and the next edit continues. An edit that the confirmed copy already has as saved is not applied again, because of step 2 of section 4. A request changes no object, no record of a run and not the head in the shown copy, and the next edit continues. Its number is settled, and it moves no floor, because the guess does not know if the server saves it. So an edit in a run that only this preview starts is refused in the guess, with `run_ended`.
4. The decided and the confirmed copy do not change, and neither does any floor in them. No group opens. The shown copy has floors of its own: they begin equal to the confirmed ones, and an edit with changes that is saved in the guess moves them as section 4 says. So a later edit of the same preview whose number is below such a floor is `forgotten` in the guess and changes no object. The next preview begins with the confirmed floors again.
5. The output has, under **known**, the answers that the confirmed copy already has. Look at each edit alone, in order: if step 1 or 2 of section 4 gives an answer on the confirmed copy, this answer is known. It moves no floor, so an edit that occurs twice is answered twice, each time from the same copy. A client's core can only give saved at a position, `number_reused`, or `forgotten`, because the entries say its floor. A core that has decided edits can also give `undone` and other refusals. What only this preview saved or refused is not known, because a guess is never an answer.

**A preview never ends early,** however much work it is. A person must see all of their open work: otherwise a deleted object would come back on the screen while its delete still waits.

Every other input that gives no fault ends the preview, except `read`, `changes`, `access_ends`, `snapshot`, `stop_snapshot` and `compare_part`. After a `load`, the client sends `preview` again with the edits that are still open.

### `read`

Reads one of the three copies (section 8). It changes no copy, opens and closes no group, and never ends a preview. It is allowed while a group is open.

### `changes`

Gives what changed in the shown copy since the answer that the host applied last, or everything. **Chosen here.**

**Before it is sent:** the core cannot check this. A host that breaks it can miss changes, and nothing tells it.

- `after` is the number of the last answer that this host applied completely, or 0. The host applies only the answer to its newest question. When it asks after 0, it drops its old number for good, also when that answer gets lost.
- One core serves one host. A new core can take its place, and the host keeps its number.

1. Page 0 starts an answer. If the core has a number and `after` is equal to it, the answer has what is listed. Otherwise it is **whole**: it has everything, and replaces what the host has.
2. The number of the answer is `after` + 1, and after 2^53 - 1 comes 1.
3. Every page of an answer has the same number, and says the same about whole. A page says **more** exactly when another page follows. No page is empty, except the only page of an answer with nothing in it.
4. With the last page the answer is complete. Its number becomes the core's number, and nothing is listed any more. Until then, nothing of this changes.

`changes` changes no copy, opens and closes no group, and never ends a preview. It is allowed while a group is open. The host applies all pages together, after the last one.

### `snapshot`, `stop_snapshot`, `load_part` and `compare_part`

Section 8a says what they do.

### Reading in pages

Page 0 of `read`, of `changes` or of `access_ends`, or part 0 of `compare_part`, always starts a new reading, also while another one goes on. There is one reading at a time, and only its next page goes on with it: the next number, with the same copy or the same `after`. A part names its number itself. Everything else ends it, also an input with a fault and bytes that cannot be read. Any other page or part that does not go on with a reading has the fault `read_interrupted`. The parts that `snapshot` gives are no such reading (section 8a).

### Order of answers and entries

- Answers have the order of the edits in the group. An edit that occurs twice in the group is answered twice.
- Entries have the order of the edits that they come from. Their positions follow the head without gaps.

### Faults

For every input, the core looks for faults in this order and gives the first one:

1. `unreadable`: the bytes are not an input of the schema. This includes an entry of zero bytes or with more bytes than the schema allows for one entry, an unknown part outside an edit and an entry, and an unknown kind of input, copy or answer for `dropped`.
2. `opening`.
3. `batch_open` or `no_batch`.
4. `access_ended`, `wrong_position` or `wrong_head`.
5. `bad_entry` or `bad_part`. The core looks into an entry or a part only here. So one that has an allowed length and cannot be read has this fault.
6. `read_interrupted`. Only `read`, `changes`, `access_ends`, `snapshot` and `compare_part` give it, and `unreadable` comes before it: a page that does not follow and has an unknown field is `unreadable`.

A step with a fault changes no copy and leaves the group and the preview as they are. It lists no ids, forgets none, and leaves the number for `changes` as it is, also when some of its entries were good. It still ends a reading. Section 8a says what a fault does to a snapshot. Its output has the fault and nothing else. A fault is never an answer to a client.

## 4. Decide one edit

Take these steps in order. The first one that gives an answer ends the work on this edit.

1. **Is the number below the floor?** The answer is `forgotten`. The client has said that it already knows the answer to this number, so this is a late copy. The core no longer knows what the answer was. **Chosen here.**
2. **Is the number settled?** (E3)
   - Same digest: give the first answer again. It is equal to the first one in every part.
   - Another digest: refuse with `number_reused`.

   Neither changes anything.

3. **Which floor will its entry have?** From here on the edit is new. Take the smaller of its oldest open number and its own number. If that is below the client's floor, take the floor. It counts only if the edit is saved (step 12). **Chosen here:** its own number is the upper bound, because an edit that is being sent is still open.
4. **Does it have changes or a request?** If neither, refuse with `no_changes`. An unknown part counts as a request here, so an edit with only an unknown request, or only an unknown field, goes on to step 5.
5. **Does this core know all of it?** If any part of the edit is unknown, refuse with `unknown_kind`: a kind of change, of request or of value, or a field anywhere in the edit as the client sent it. So nothing unknown is ever stored, and the size of an entry is always right. These count as unknown too: changes and a request in one edit, an unknown reason for an end, a start by a person, and a start with an acting run. The schema already refuses a target run of 0 and an end without a reason, so such bytes are `unreadable`.
6. **May this sender act?** The first line that fits decides.

   | Edit                                                                                          | Answer                                                                                                                                                                                                  |
   | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | An edit that its pass does not allow (below)                                                  | Refused with `not_allowed` (S12)                                                                                                                                                                        |
   | A start, when the position of its pass is below the last Stop of this agent for this person   | Refused with `start_needs_new_pass` (S13). Equal is allowed                                                                                                                                             |
   | An undo whose target run is undone, whoever asks                                              | `undone`, with the position of that undo. There is no new entry. So every later request finds the first undo: from another client, from an agent whose acting run is not open, and after a restart (U3) |
   | By a person, with an acting run                                                               | Refused with `run_ended`                                                                                                                                                                                |
   | By an agent, not a start, without an acting run                                               | Refused with `run_ended`                                                                                                                                                                                |
   | By an agent, not a start, and the acting run is not an open run of this agent for this person | Refused with `run_ended`                                                                                                                                                                                |

   So `run_ended` means here: no open run of yours has this number. The core does not say if there ever was one. Only for an undo that is undone and for the permission to end a run is the target run looked at before section 5a.

   **What an edit needs:**

   | Edit                                                             | Its pass must allow                                      |
   | ---------------------------------------------------------------- | -------------------------------------------------------- |
   | With changes                                                     | edit                                                     |
   | A start                                                          | one of comment, suggest, edit, approve, export and admin |
   | An end, when the target run is open and works for another person | one of edit and admin                                    |
   | Every other end                                                  | nothing                                                  |
   | An undo                                                          | edit                                                     |
   - No permission includes another one. Somebody with only admin cannot edit.
   - View is never asked here. The host closes a connection that has lost it.
   - The reason of an end does not matter. So everybody can stop the agents that work for them, also under a pass that allows nothing else.
   - An end of a run that is not open needs nothing, because it changes nothing: it gets `run_ended`.
   - The last Stop is that of the decided copy. So in one group, a start after a Stop of the same agent and person is refused: no pass can have the position of an entry that is not stored yet.

7. **Is there a next position?** If the head is 2^53 - 1, refuse with `canvas_full`. At a million entries a second this takes 285 years, so no test reaches it.
8. **Does somebody hold it?** (H7, H9) Only for an edit with changes whose author is an agent. It does not matter who holds it. An object is **covered** when it is in `held_ids`, when it lies inside such an object, or when such an object lies inside it, however many levels are between. Refuse with `held` if one of these is true in the copy as it was **before this edit:**
   - A change other than a create names an object that is there and covered.
   - A create or a move names a new parent that is there, and that is in `held_ids` or lies inside such an object.

   So nothing is put into a held object or taken out of it. When only a card in a group is held, an agent can still put another card into that group. An id that no object has covers nothing. The parents count as they are at this edit, also when an earlier edit of the same group has moved something.

   An object that is not there gets its reason in section 5, also when somebody still holds it, because waiting would not help. The same is true for a new parent that is not there. A create with an id that is taken gets `held` only for its parent. **Chosen here.**

   This comes before step 9, because the person who holds an object nearly always writes when they let go. So the agent waits once and reads once. After `held` it always reads again.

9. **Has somebody else written since the agent read?** (E15) Only for an edit with changes whose author is an agent. Look at every change except a create, in the copy as it was **before this edit.** If its object is not there, go on to the next change, whatever its number is: section 5 has the reason.

   The number is `seen_up_to` of this change. Refuse with `changed` if one of these is true:
   - The number is above the head of the copy before this edit.
   - The change sets a field that is there. The position of the field is above the number, and its writer is another author.
   - The change sets a field that is not there. The gone position of the object is above the number.
   - The change sets the point, and this is true for the point: its position is above the number, and its writer is another author.
   - The change sets the order, and the same is true for the place.
   - The change moves the object, and the same is true for the place or the point.
   - The change deletes the object, and the same is true for a field, the place or the point, or the gone position is above the number.

   Two authors are the same only if agent, run and person are equal. A create is never asked, also when its number is above the head.

   **A place and a point are there from the create on.** So an agent that deletes or moves an object which it has never seen gets `changed`. But it can set a field that nobody has written, also when it has never seen the object, if the gone position is not above the number: that overwrites nothing. A create has no position of its own. **Chosen here.**

   **`changed` comes before `moved`.** When somebody else has moved the object, the position of its place says so. An agent gets `moved` only when it has read everything and its `from` is still wrong.

10. **Apply it.** Changes in order as in section 5, a request as in section 5a. If something is refused, refuse the whole edit with that reason. Nothing of this edit stays in the copy, and the head does not move.
11. **Is the entry too large?** If its size (section 6) is above the entry limit, refuse the whole edit with `edit_too_large`, in the same way. An undo has limits of its own, which it never passes (section 6). **Then, for an edit with changes in a run:** if the undo of this run would now be above its limits, refuse with `run_full` (U7).
12. **Save.** The head goes up by 1. The entry gets the new head as its position, and the floor of step 3. The answer is saved, with that position. The client now has this floor, and every settled number below it is forgotten (E4).

**Only an entry moves a floor.** A refusal, the answer `undone`, a repeated edit and a dropped group store nothing, so a new core could not know that they had moved it. The price: a client whose edits are all refused keeps these refusals until one of its edits is saved, or until newer ones take their place.

**A pass is asked only after steps 1 to 5.** Checked earlier, it could hide the truth: an edit can be saved, its answer lost, and the permission taken away before the client asks again. That client must still hear "saved" (E3, S5). `not_allowed` and `start_needs_new_pass` settle the number, as every refusal after step 3 does. So the same edit gets the same answer under a better pass, and the client makes a new edit.

What the core remembers:

- The answers of steps 4 to 12 settle the number, with the edit's digest. Among them is the answer `undone`. So does the refusal `too_large` from `dropped`.
- Two reasons come only from the host, because the core does not see edit ids: `other_content` and `place_above_head`. The host looks into the log before it asks the core (E3). It also puts the position into `forgotten`, where the core says 0.
- `forgotten` and `number_reused` settle nothing. A settled number keeps its first digest and its first answer, for as long as the core remembers it.

**Which refusals stay.** `undone` counts as a refusal here, and a saved answer never does.

- The order is that in which the edits were decided. A repeated answer does not make a refusal newer. The refusals of `dropped` with `too_large` count in the order in which that step decides them.
- Refusals go only when a group closes, or when a `decide` opens none. So inside a group every copy of an edit gets the same answer. `forget` goes back to the confirmed copy, and with it to the refusals and the order that this one had.
- A refusal below a floor that moved is gone, and does not count any more.
- An edit whose refusal has gone is new: the core decides it again, as after a restart. It can now be saved, or refused with another reason, also with another digest. Its refusal is then the newest one.
- A `preview` forgets nothing. The shown copy may have more than 10,000.

More about step 2:

- The core compares only the digest. It does not compare the sender, the pass, the run, the time, the changes, the request or the oldest open number.
- Numbers may arrive in any order and may have gaps. Only the exact number counts, never the highest one (E4).
- Two clients can use the same number and the same digest. They have nothing to do with each other (E1).

## 5. Changes

Each change sees the result of the changes before it in the same edit.

| Change    | Carries                                                       | Refused with, in this order                 | When                                                                         |
| --------- | ------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------- |
| Create    | Object id, type, place, point, fields with a name and a value | `object_deleted`                            | The id is among the deleted ids                                              |
|           |                                                               | `object_exists`                             | An object has this id                                                        |
|           |                                                               | `parent_deleted`                            | The id of the parent is among the deleted ids                                |
|           |                                                               | `parent_missing`                            | No object has the id of the parent. Also when it is the id of the new object |
|           |                                                               | `too_deep`                                  | The new object would be on level 65                                          |
|           |                                                               | `field_twice`                               | Two of the fields have the same name                                         |
|           |                                                               | `object_too_large`                          | The new object would be above the object limit                               |
| Set point | Object id, `from`, point                                      | `object_deleted`                            | The id is among the deleted ids                                              |
|           |                                                               | `object_missing`                            | No object has this id                                                        |
|           |                                                               | `moved`                                     | The object does not lie in `from`                                            |
| Set order | Object id, `from`, order key                                  | `object_deleted`, `object_missing`, `moved` | As for set point                                                             |
| Move      | Object id, place, point, and `from` or none                   | `object_deleted`, `object_missing`          | As for set point                                                             |
|           |                                                               | `moved`                                     | There is a `from`, and the object does not lie in it                         |
|           |                                                               | `parent_deleted`                            | The id of the new parent is among the deleted ids                            |
|           |                                                               | `parent_missing`                            | No object has the id of the new parent                                       |
|           |                                                               | `would_loop`                                | The new parent is the object itself, or lies inside it on any level          |
|           |                                                               | `too_deep`                                  | The object, or something inside it, would be on level 65                     |
| Set       | Object id, field name, value                                  | `object_deleted`, `object_missing`          | As for set point                                                             |
|           |                                                               | `object_too_large`                          | The object would be above the object limit after this change                 |
| Delete    | Object id, `from`                                             | `object_deleted`, `object_missing`, `moved` | As for set point                                                             |
|           |                                                               | `has_children`                              | An object lies in this one                                                   |

So the order is: the object itself, then what the person saw, then the new place, then content and size.

- **Create** makes the object with exactly this place, this point and these fields. The writer of each is the author of the edit. A field that is given as nothing is stored too, with the value nothing and the author as its writer. So somebody wrote it, exactly as if it had been set to nothing later.
- **Set point** writes the point and its writer. **Set order** writes the order key, keeps the parent, and writes the writer of the place. Neither touches the other property.
- **Move** writes place and point in one change, because a point means nothing without its parent. What lies inside the object goes with it, and nothing about it changes. A move into the parent where the object already lies is allowed. It is stored as moved, also when only the order key or only the point is new, and never as an order set or a point set.
- **Set** writes the value and makes the author of the edit the writer. The last change wins.
- **Delete** removes one object, never what lies inside it, and adds its id to the deleted ids. The id never comes back, whatever its type was. This also holds inside one edit: create, delete and create again is refused. Nor can the id be a parent. Only an undo brings a deleted object back. No edit can.
- **The same again.** Writing the value, the place, the order key or the point that is already there is a normal change: it is saved, and the writer changes.
- **`from`** names the parent that the person saw, or the top. The top is a value of its own. A set point, a set order and a delete always have it, also at the top. An edit without it is not an input of the schema. Only a move may leave it out: then the person wanted the new parent, whatever the old one was. It is not stored in the entry.

**Several changes in one edit.** The tree must be right after each change, not only after the last one. So:

- A parent is created before its children, and deleted after them.
- When `q` lies in `p` and the two change places, `q` moves out first, and then `p` moves into `q`. The other order is refused with `would_loop`.
- `from` is compared with the parent at that moment, so also with a parent from an earlier change of the same edit.
- A reason describes the edit at the change where it stopped, not the canvas afterwards. Deleting `p` and creating `p` again in one edit gives `object_deleted`, and `p` is still there.

The core does not check yet whether a type, a field name or a kind of value makes sense for the app (#31).

## 5a. Requests about a run

**Start** makes a run that is open. It carries a name for people and, if the agent knows it, how many objects it plans to change. The core copies both and does nothing else with them. A planned number of 0 means that the agent does not know it.

**End** has a target run and a reason: `finished`, `stopped` or `failed`. The core copies the reason. Only `stopped` moves the last Stop (section 2). In everything else all three are the same.

If no open run has this number, refuse with `run_ended`. So a second end changes nothing. Otherwise the run is ended.

**Undo** has a target run. Step 6 of section 4 has already answered for a run that is undone. "The run" is always the target run, and "own" means that it is the writer. An undo is never refused for its size, and never for a hold.

1. **No record of this run:** refuse with `run_too_old` if its number is not above the highest forgotten run, and with `run_missing` otherwise. A record that has given up its earlier values: refuse with `run_too_old`. Nothing on this page gives them up, but #128 will.
2. **The properties.** Take each object with earlier values, in byte order of the id.
   - **Somebody else has deleted it:** the whole object stays, with `deleted`. Nothing else is done for it.
   - **It is there and covered** (step 8 of section 4): nothing in it changes (H10). Every property that would have gone back by the lines below stays with `held`, and with a home these are the place and the point. What somebody else has written has `changed`, as always. For an object that the run made, the whole object has `held` instead.
   - **Otherwise,** its fields and then its place and point go back as the next two paragraphs say. For an object that the run deleted, take it as it was when it was deleted.
3. **The tree,** as said below.
4. **The marks** of what stays, as said below.
5. The run is undone, at the position of this entry. This also ends an open run (U1), and then it moves the last Stop (section 2). Its earlier values go.

**Fields.** Each own field with an earlier value gets this value and its writer back, also when that writer is a run that is undone (U4). If nobody had written it, it goes away. A field with another writer stays, with `changed`. The writer decides, and never the value.

An object must never be above the object limit. So take first the fields whose name and value together get smaller or stay equal, or that go away, in byte order of the name, and then the others in the same order. A field that would bring the object above the limit stays, with `object_full`.

**Place and point.**

| Writers now                                                             | What happens                                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Both own, and there is a home                                           | The object **waits** to go there. If the home is in the parent where it lies, and the object is there, its place and point go back at once |
| The place is own, and there is an earlier key                           | The key goes back, with its writer                                                                                                         |
| The point is own, and there is an earlier point                         | The point goes back, with its writer                                                                                                       |
| The place is own, and the run has written it, but none of these is true | The place stays, with `blocked`                                                                                                            |
| The same for the point                                                  | The point stays, with `blocked`                                                                                                            |
| Another writer has the place, and this run has written it               | The place stays, with `changed`                                                                                                            |
| The same for the point                                                  | The point stays, with `changed`                                                                                                            |

"This run has written it" means: there is a home, or an earlier key for the place, or an earlier point for the point, also one that is only written. **A field that is not there any more has nothing to go back and no mark.** Only a log that no core wrote can lead to this.

**When one writer of a home is the run,** its earlier move stays: the object goes there, and that place or point has the mark `blocked` as well. This happens when the run moved an object, somebody else changed the point, and the run moved it again.

**A move goes back whole or not at all.** So when somebody else has written the point after a move, the place stays too: the point with `changed`, and the place with `blocked`.

**An object that the run deleted always waits,** also without a home. Then its home is the place and the point that it had when it was deleted, with the row for the key and the point above done.

- **The newest move** of an object that waits is that of its home. For a deleted object it is the delete.
- **An object that the run made and deleted** waits only if another waiting object has its home in it. If all its properties are own, nothing is said about it otherwise. If somebody else had written one of them, it waits like every other deleted object.

### The tree

A made object is **free** when it is there, all its properties are own after step 2, nothing covers it, and nothing lies inside it (U6). For an object that waits, the two writers of its home count, and not those of where it is now: a place that somebody else gave it is not work of the run. It is **wanted** when an object that waits has its home in it.

A parent is **open** when it is the top, or an object that is there and that is neither held nor inside a held one. Nothing is put into another parent (H10). A held object itself is in `held_ids`; what is around it is only covered. **What is held or covered comes from the tree before the undo.** So an id that no object had then covers nothing, also when its object comes back.

**Do the first of these that is possible, and start again from the first, until none is** (U5):

1. Remove an object that is free and not wanted.
2. Take the object that waits and whose newest move is the newest one of those that **fit:** the parent of the home is open, does not lie inside the object, and leaves nothing of what moves on a level above 64. Put it there.
3. Take a deleted object that waits, and bring it back in the nearest ancestor that is open and has a level free. The ancestors are those of the delete, the parent first, and after them comes the top. Take first those objects whose home is not in another deleted object that waits, in the order of the key at the delete and then of the id. If there is none, take the one with the newest delete.
   - If this ancestor is the parent that it had when it was deleted, it gets the place and the point that it had then, with their writers. If there was a home, the place and the point have `blocked`, because it did not go there.
   - Otherwise it is **elsewhere.** Its point is the one that it had then plus the points of all ancestors that were passed over, as they were then. Each axis is cut at the bound of a point, and then the object is **clamped.** Its key is the end key below. The author of the undo is the writer of both, and neither has a mark.
4. Remove an object that is free, although it is wanted.

An object that was there and still waits at the end stays where it is. The place and the point both have `held` if the parent of its home is there and not open, and both have `blocked` otherwise.

**The end key** has 4 bytes. Take the highest key of the children of the new parent, or 128, 0, 0, 0 without a child. Its first 4 bytes are a number, the first byte the highest, and a shorter key counts as filled up with zeros. Add 1, and 1 more if the last byte is then 0. With a child whose key begins with four times 255, it is exactly these 4 bytes, and the object lies among the last ones. **Chosen here.**

**After every step the tree is whole.** An object in step 1 or 4 goes with everything that the run wrote in it, and its id is a deleted one. An object that comes back leaves the deleted ids. Its gone position is that of this undo, because the entry does not say if a field of it went away. So an agent reads it again before it sets a new field.

**Two waiting objects can stand in each other's way.** The one with the newer move goes first, also when another choice would bring both home. **Chosen here.**

### The marks

| Mark          | On                 | When                                                                          | Writer                               |
| ------------- | ------------------ | ----------------------------------------------------------------------------- | ------------------------------------ |
| `deleted`     | The object         | Somebody else has deleted it                                                  | 0                                    |
| `held`        | The object         | The run made it, and something covers it                                      | The run                              |
| `in_use`      | The object         | The run made it, and it is still there at the end                             | The newest writer who is not the run |
| `held`        | A property         | The object is covered, or the home lies in a held object                      | The run                              |
| `changed`     | A property         | Somebody else has written it                                                  | That writer                          |
| `blocked`     | A place or a point | The object did not get home, or the other half of the move has another writer | The run                              |
| `object_full` | A field            | The earlier value has no room                                                 | The run                              |

- **Every property that the run wrote goes back or has a mark,** or its object has one, goes away, or came back elsewhere.
- An object that the run made has one mark for the whole object, and no property of it has one.
- **The newest writer for `in_use`:** of all properties of the object before this undo, the one with the highest position whose writer is not the run. If all were own, or if the object came back, it is the first other writer after the undo, in the order: place, point, fields by name. If there is none either, only something inside keeps the object, and the writer is the run.
- **What stays, stays for good,** because the run is undone. A person can change it by hand.

**A property that goes back gets its earlier writer,** never the one who asked for the undo. Only the place and the point of an object that comes back elsewhere have that one.

A run that wrote nothing can be undone too: its undo has no objects.

**A core from a snapshot** knows of each older run what the snapshot says (section 8a). "The log has a run" means here: its record is in the copy.

## 6. Entries

An entry stores results, never commands. It has:

- the format, which is 7 for everything on this page
- the list of writers
- the time
- one kind. This page knows six: a saved **edit**, **run started**, **run ended**, **undo**, **access ended** and **clients forgotten**. Each of the first four has the client id, the number and the digest of its edit, and the **oldest open number:** the floor of this client from this entry on (E4)

| Entry             | Carries besides                                                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edit              | One stored change for each change of the edit, in the same order. Two changes to the same field stay two stored changes                                                                                              |
| Run started       | The name, and the planned number of objects, or none                                                                                                                                                                 |
| Run ended         | The run and the reason                                                                                                                                                                                               |
| Undo              | The run, one line for each object in which something went back, went away or stays, and each object that came back, whole. Both lists are in byte order of the id                                                    |
| Access ended      | The person, whether their runs end, the 16 bytes of the request, and who did it, or an empty text. All four are copies from the input. No edit made it, so it has no client id, number, digest or oldest open number |
| Clients forgotten | The position up to which it forgets. No edit made it either, so it has nothing of an edit                                                                                                                            |

**The first writer of every entry is its author,** also when nothing else in it names it. Only an access ended and a clients forgotten have no author, and their list of writers is empty: no person made them. The core cannot know if the name in an access ended is a person of this canvas. In an edit, after it come the replaced writers and the writers in deleted objects, in the order of the changes. Within one change, first come those of the fields, then that of the place, then that of the point. So a drag and then a new order of one object name the writer of the point first. The writers of the fields in a deleted object come in byte order of the names. The order in which the fields were created or set never counts.

The list of an undo has the author and the writers that its lines name, first those of the lines and then those of the objects that came back. In one line the order is: the place, the point, the fields that went back, the fields that stay, the object. An object that came back names its writers as a deleted one does.

Its position is not inside it: it follows from the position before the first entry.

| Stored change | Carries                                                                                                                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Created       | Object id, type, place, point, and the fields with name and value, in the order of the edit                                                                                                                                      |
| Point set     | Object id, new point, replaced point, and the writer of the replaced point (E13)                                                                                                                                                 |
| Order set     | Object id, new order key, replaced order key, and the writer of the replaced place (E13)                                                                                                                                         |
| Moved         | Object id, new place and point, replaced place and point, and the writer of each of the two (E13)                                                                                                                                |
| Set           | Object id, field name, new value, replaced value, and the writer of the replaced value (E13)                                                                                                                                     |
| Deleted       | The whole object: id, type, place and point, each with its writer, and all fields with name, value and writer, in byte order of the name (E13). And its ancestors at that moment: the id and the point of each, the parent first |

An ancestor has no writer in the entry. Its point is there so that an undo can work out a place on the screen, and nobody undoes the ancestor itself.

For a field that nobody wrote, the replaced value is nothing and the writer is 0. For a field that somebody set to nothing, the value is nothing too, but the writer is not 0. If the same edit wrote the property before, the writer is 1.

**A line of an undo** has the object id and any of these, but at least one:

| Part                 | Carries                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Field that went back | The name, the earlier value and its writer. When the field goes away, there is no value and the writer is 0                                      |
| Field that stays     | The name, the mark and the writer                                                                                                                |
| Place, point         | What went back, with its writer. Or the mark, with the writer. Both only when the writer that it gets is the run, and then the mark is `blocked` |
| Object that stays    | The mark and the writer. Such a line has no other mark, but properties can have gone back                                                        |
| Object that goes     | Nothing else, only that it goes                                                                                                                  |

**An object that came back** is the whole object as it is after this undo, and whether it lies elsewhere and whether its point was clamped. It also has a line if something of it stays.

**An undo does not repeat what it takes away.** The entries of the run have it (E13).

**A mark names its writer only while there is room.** First count the undo with all writers of what came back, went back, and of the marks whose writer is the run. Then go through the other marks in the order of the entry. A writer that is not counted yet is added if the undo then stays within its two limits. If not, this mark has the writer 0, and it means "somebody else". The same is then true for every later mark with a writer that is not counted, because each one counts the same.

**An entry fits** a copy when all of these are true:

- Its bytes are an entry of the schema, and its format is 7. A new meaning gets a new format. The core never reads an older one.
- It is of a kind on this page. No change or value in it is of an unknown kind, and no reason is unknown. A saved edit has at least one change.
- Its list of writers is the right one: each number is on the list or a correct 0, each author is there once, all are used, and the order is that of the first use.
- Its number is not settled in any way. An access ended and a clients forgotten have none, so this line is not for them. Its oldest open number is not below the client's floor, and not above its own number. So its own number is not below the floor either.
- The entry is not above the entry limit, or, for an undo, not above the limits of an undo. After an edit of a run, the size of this run is not above them either.
- Each stored change, in order, would be allowed by section 5, with the parent that the copy holds at that moment as `from`. All limits count here too. A limit only changes in a way that keeps every valid log valid, so no correct log breaks one. After the protocol is frozen, any change of a limit comes with a new protocol version.
- Each replaced value, place, order key and point with its writer, and each deleted object with its place, its point and their writers, is equal to what the copy holds at that moment. Writers are equal when the authors are, whatever their numbers.
- The fields of a deleted object are in byte order of the name.
- The ancestors of a deleted object are all its ancestors in the copy at that moment, and no other: the parent first, then up to the top, each with the point that it has there. An object at the top has none.
- **Run started:** its author is an agent, and the run of this author is the position of this entry.
- **Edit, run ended and undo:** when the author is an agent, an open run has exactly this author.
- **Run ended:** its target run is open, and the reason is known.
- **Access ended:** nothing else. It fits every copy, also when the person has no open run or was never seen. **Its bytes and its position say whose passes end,** without a copy, a writer or an earlier entry. A host reads it this way when a core cannot come so far (R4). Every later format keeps this. Only which runs end with it needs the copy.
- **Clients forgotten:** the position that it names is that of the newest saved edit of a client that the copy has. Take each client whose newest saved edit is there or before: the time of that edit is more than 86,400,000 milliseconds below the time of this entry. The entry may forget fewer clients than `forget_clients` would, but never one that is younger.
- **Undo:** the copy has a record of its target run, with its earlier values, and the run is not undone. Its lines and objects are right:
  - The ids are in byte order in both lists, and none is twice in one list. The names are in byte order among the fields that went back, and also among those that stay, and no name is in both.
  - **Every line has something** (see above), and no part has a mark that its row in the table of section 5a does not allow.
  - **A line with `deleted`** has nothing else and the writer 0. Its object is among the deleted ids and did not come back.
  - **An object that goes** exists, its line has nothing else, and the run is the writer of all its properties.
  - **An object that came back** was among the deleted ids, and the record of the run says that it deleted it.
  - **In every other line** the object exists or came back. Each property that went back has the run as its writer in the copy, and the writer that it gets is on the list. A field without an earlier value has the writer 0. No property of an object that came back went back in its line.
  - **A field that stays** exists after the undo. The writer of a mark is the one that its property has after the undo. With `changed` this is not the run, and with every other mark on a property it is. With `held` on an object it is the run, and with `in_use` it is the writer of any property of this object. The writer 0 stands only where another writer had no room, or with `deleted`.
  - **After all lines together** the objects are a tree as section 2 says, and no object is above the object limit. The order of the work is not in the entry, and nobody has to find it again.

**The core does not check more about an undo.** It takes what comes back as it is stored, and does not compare it with the earlier values in its own record. It cannot know if somebody held an object.

An entry with an older time than the one before it still fits.

**To apply an entry:** make its changes with the first writer as the writer, set the positions of section 2, and set the head to its position. `load` never asks steps 8 and 9 of section 4, and an entry stores neither the holds nor what the agent had seen. A start makes the run, an end ends it and can move the last Stop, an undo does what its lines say, with its position for every property that it writes, and marks the run as undone. An access ended moves the end of access of its person and can end their open runs. A clients forgotten takes away the records that section 3 names. Neither has a client, so the rest of this paragraph is not for them. An object that an undo takes a field from gets this position as its gone position. The records of runs change as section 2 says. Create the client's record if it does not exist. Settle the number as saved at this position with the entry's digest. The oldest open number of the entry becomes the floor, and every settled number below it is forgotten.

At least one change, and the author as the writer of all changes, are rules for a saved edit. Each later kind has rules of its own.

### Sizes

A delete stores the whole object, and many small edits can build a large one. Without a limit, an object could grow until no entry can hold it, and then nobody could delete it. **Chosen here.**

Sizes are counted from the content, so nobody has to look at an encoding. The size of a text is its number of UTF-8 bytes. The size of a bytes value is its number of bytes. Every other value has size 0.

| Thing                    | Size                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Object                   | 512, plus its id and type, plus 256 for each field, plus each field's name and value |
| Stored change: created   | The size of the object                                                               |
| Stored change: point set | 256, plus the object id                                                              |
| Stored change: order set | 512, plus the object id                                                              |
| Stored change: moved     | 768, plus the object id                                                              |
| Stored change: deleted   | The size of the object, plus 256 for each ancestor                                   |
| Stored change: set       | 256, plus the object id, the name, the new value and the replaced value              |
| Saved edit               | 1024, plus all its stored changes                                                    |
| Run started              | 1024, plus the name                                                                  |
| Run ended                | 1024                                                                                 |
| Access ended             | 1024                                                                                 |
| Clients forgotten        | 1024                                                                                 |

The fixed amounts cover writers, the author, the client id, the numbers, the digest and the encoding. So the size does not depend on who writes. The list of writers therefore counts nothing. An id in it has at most 64 bytes, so each fixed amount has room for the longest writers of the part that it counts: those of the place and the point in an object, the one of a field, the one that a set, a drag or a new order replaces, and the two that a move replaces.

Place, point and ancestors count the same whatever is in them. So no move changes the size of an object.

There are two limits: the object limit and the entry limit. A size equal to the limit is allowed. The schema owns both numbers. These must hold:

- The entry limit is at least 1024 plus two times the object limit. Then an edit with one change is never refused with `edit_too_large`: a set holds at most the old and the new value, and a delete holds its object and at most 63 ancestors, which count 16,128, less than the object limit. So every object without children can be deleted.
- The encoding of an entry that this core makes is never longer than its size.
- The limits on counts never stop an object that is within the object limit, or an edit on its own whose entry is within the entry limit. A group of such edits can still be too much for one input. For `decide`, the host then splits the group. A `preview` is one complete list, so nobody splits it: it always fits, because the client refuses a new local edit that would make it too large (section 3).

The size of the entry is looked at after all changes, so a refusal from section 5 always wins, also when it comes from a later change. A core can stop building an entry that is already too large, but it must still check the changes that are left.

### Limits of an undo

An undo has two limits of its own: **4,194,304 bytes** and **20,400 items.** The schema owns both, as the largest entry. Both numbers can change until the format is frozen, and only here and there.

| Part of an undo                                       | Bytes                                                 | Items |
| ----------------------------------------------------- | ----------------------------------------------------- | ----- |
| The undo itself                                       | 1024                                                  | 0     |
| Each different writer on its list, also the author    | 160                                                   | 1     |
| Line                                                  | 64, plus the object id                                | 1     |
| Field that went back                                  | 32, plus the name and the earlier value               | 1     |
| Field that stays                                      | 32, plus the name                                     | 1     |
| Place that went back                                  | 48, plus the parent id and the key                    | 0     |
| Point that went back, or a mark on a place or a point | 32                                                    | 0     |
| Object that came back                                 | 160, plus its id, its type, its parent id and its key | 1     |
| Field in it                                           | 32, plus the name and the value                       | 1     |

A mark on the whole object, or that it goes, is inside the 64 of its line. An undo in its bytes on the wire is never longer than this.

**The size of a run** is the most that its undo can take, worked out from its earlier values alone. It counts:

- the undo itself, two writers, for the one who asks and for the run, and each different writer in the earlier values who is not the run
- **for each object that it wrote to and did not delete:** a line, and each field that it wrote, as a field that goes back. With a home, also a place that goes back there and a point, and a mark for each of the two whose writer is the run. Without one, for an earlier key a place with this key and 64 for the parent id, and for an earlier point a point, also when it is only written
- **for each object that it deleted:** the object as it came to be deleted, with its writers. Each field counts with the longer of its present and its earlier value, and an earlier one that is not there any more counts too. Its parent id counts as the longest id among that of its home and those of all its ancestors, and its key as the longest of that at the delete, that of its home, the earlier key, and 4 bytes. If the run made it or wrote a property of it before the delete, also a line with 64 for its place and point, and each of these fields as one that stays

**A run is full** when its size is above one of the two limits. So every run that was saved fits into its undo, whatever others do later. **No edit is too large for an empty run:** the undo of one edit counts at most 320 more than its entry, which is at most 1,048,576. So after `run_full` an agent ends the run, begins another one, and the same changes pass this check there.

## 7. Answers

| Answer    | Carries                                                                  |
| --------- | ------------------------------------------------------------------------ |
| Saved     | Client id, number, position                                              |
| Refused   | Client id, number, reason                                                |
| Forgotten | Client id, number                                                        |
| Undone    | Client id, number, and the position of the undo that the run already has |

`undone` is no refusal, and it makes no entry. It settles the number. Like a refusal, it is not in the log. So a new core does not know it and decides the edit again, with the same answer.

`forgotten` is not a refusal. The edit may be saved. The client no longer waits for that number.

| Reason             | Settles the number        |
| ------------------ | ------------------------- |
| `number_reused`    | no                        |
| `no_changes`       | yes                       |
| `unknown_kind`     | yes                       |
| `canvas_full`      | yes                       |
| `object_deleted`   | yes                       |
| `object_exists`    | yes                       |
| `object_missing`   | yes                       |
| `moved`            | yes                       |
| `parent_deleted`   | yes                       |
| `parent_missing`   | yes                       |
| `would_loop`       | yes                       |
| `too_deep`         | yes                       |
| `has_children`     | yes                       |
| `field_twice`      | yes                       |
| `object_too_large` | yes                       |
| `edit_too_large`   | yes                       |
| `run_ended`        | yes                       |
| `run_missing`      | yes                       |
| `run_full`         | yes                       |
| `run_too_old`      | yes                       |
| `held`             | yes                       |
| `changed`          | yes                       |
| `too_large`        | yes                       |
| `trapped`          | the core does not know it |

`held` and `changed` name no object. The client reads all objects of the edit again and makes a new edit with a new number.

`trapped` is for an edit that stops the core. Only the host gives it, never the core.

The schema also has the reasons `unavailable` with the number 10 and `fields_only` with the number 16. They are reserved: nothing gives them, and no other reason may ever take their numbers.

**`run_full` reaches an agent in the middle of its work.** Nothing of the edit is stored. The client says what to do: end this run, begin another one, and make the edit there. A person then undoes the two runs one after the other, the newer one first.

`too_large` comes from the journal and is about the batch. The core finds the other two sizes itself.

The answer to a start is saved at a position, and this position is the number of the run.

A client that hears `number_reused` has learned nothing about the first edit with that number.

## 8. Reading the state

The host can read the decided or the confirmed copy. The view has no choices in it, so two correct cores give equal views:

- the head
- all objects in byte order of the id: id, type, all fields in byte order of the name, each with value and writer, and place and point, each with its writer. A child can come before its parent
- all deleted ids in byte order
- all client records in byte order of the client id: the floor, and the settled numbers from low to high, each with its digest and its answer

Joining clients, snapshots and followers get only the confirmed copy (R1).

A view of the shown copy has the objects and nothing else, in the same order. Its head, deleted ids and client records are guesses, so they cannot be read.

**What `changes` lists.** An input lists the ids of the objects that it may have changed in the shown copy:

| Input without a fault                    | Lists                                                                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `load`                                   | The object of each stored change in its entries, each object of an undo that came back or goes, or in which something went back, and the ids of the preview that it ends |
| `preview`                                | The ids of the preview before it, and its own                                                                                                                            |
| `decide`, `end_access`, `forget_clients` | The ids of the preview that it ends. Not those of its group, because nobody may see them yet                                                                             |
| `stored`                                 | The same for the entries of the group                                                                                                                                    |
| `dropped`                                | Nothing: the confirmed objects are as before                                                                                                                             |
| `read`, `changes`, `access_ends`         | Nothing, on no page                                                                                                                                                      |

- **The object of a change** is the one that it creates or deletes, or whose place, order key, point or field it writes. No other id in a change counts: no parent, old or new, and nothing inside a moved object. After a moved group, the host itself works out the screen places of what is inside, and the children of both parents. A line of an undo that has only marks lists nothing.
- **The ids of a preview** are the objects of all changes in the edits that it applied. An edit that is refused adds none, also not for its first changes. An edit that the confirmed copy already knows adds none.
- The ids of a preview are listed when it begins and again when it ends, also when an answer came in between, and also when the core had no number when it began.

**What an answer has.** For each listed id, the shown copy decides at the moment of the answer: if it has the object, the answer has the whole object. If not, the id is among the removed ids. So each id occurs once, and an object that was gone and is there again is an object.

The core compares no objects and no copies for this. So an object can come that is equal to the one before, and a removed id can come that the host never had.

**Work.** For an answer that is not whole, the core looks only at the listed ids, never at all objects of the canvas. No output shows this, so a count of the work must.

The objects come first, in byte order of the id, and then the removed ids in byte order. A whole answer has all objects of the shown copy and no removed ids.

This page always means the whole view. The schema says how a large view travels in pages. Section 3 has the fault that belongs to that.

Each page has a list of writers of its own, from 1 on, in the order of the objects on this page. In one object, the order is that of a stored one: fields, place, point. This holds for `read` and for `changes`. A page without objects has an empty list.

**The joined pages have the author of each property in place of its number.** Two views, or two answers to `changes`, are equal when their joined pages are equal.

## 8a. Snapshots

A snapshot is the confirmed copy at one position, in parts that a journal can store (P2, P3). Another core can open from it, or compare it with what it has replayed. **Chosen here,** as is everything in this section that the rules leave open.

**What it holds:**

- its position, which is the head of the copy
- all objects in byte order of the id: id, type, gone position, place, point, and all fields in byte order of the name. The place, the point and each field have a writer and a position
- all deleted ids in byte order (P9)
- each client with at least one saved number, in byte order of the client id: the floor, the time of its newest saved edit, and the saved numbers from low to high, each with its digest and its position
- each run that has a record, in the order of the numbers: author, state, and the position at which it closed, or 0. If it is not undone, also its size (section 6) in bytes and items, and its earlier values
- the last Stop of each pair of agent and person, in byte order of the agent and then of the person
- the end of access of each person, in byte order of the person
- the highest forgotten run (section 2)

**The earlier values of a run** are a list, in byte order of the object id, and for one object in this order: that the run made it, the object as it was deleted, its ancestors with the position and the index of the delete, the home with its newest move, the earlier key, the earlier point, the fields in byte order of the name. A field that was not there before has neither a value nor a writer.

It never holds a refusal or the answer `undone`, because no entry has them. So a client whose edits were all refused is not in it.

**A snapshot does not grow with each run for ever:** the open runs and the newest 1,000 closed ones are in it. A run has at most 4 MiB of earlier values. #128 limits those of all runs together. Deleted ids stay until #39.

**The record of a client that was forgotten is not in it** (E10), and no part says that it was there. When the same client saves again, its new record is in it like every other one.

**Without the last Stops and the ends of access,** a core from a snapshot would take an old pass again: an agent that somebody stopped could start, and somebody who was removed could write.

**The host keeps beside it** what the core does not know: the history id, and the digest and the time of the entry at this position.

### Parts

- Each part names the format, which is 3 for everything on this page, the position of the snapshot, the highest forgotten run, its own number from 0 on, and whether **more** follow. It has a list of writers of its own, as a page of a view has, in this order of use: for each object its fields, its place and its point, then for each run its author and the writers of its earlier values.
- The schema limits a part to 256 KiB. Any object fits into one part, and is never cut. The same is true for a deleted object of a run. That is why its ancestors are apart from it.
- A client can be cut only between two saved numbers, because each piece needs one. A run can be cut before any earlier value, also before the first one, and then its first piece has none. What was cut comes again as the first of its kind in the next part, with the same floor and time, or the same author, state, closing position, mark and size, and with what follows.
- Every part has at least one object, deleted id, client, run, last Stop or end of access, except the only part of a snapshot without any. A client has at least one saved number in each part. A run that comes again has at least one earlier value there.
- Where the core cuts is free. The **joined parts** are what the parts hold together, with authors in place of numbers and with each cut client and run in one piece. Two snapshots are equal when their joined parts are.

### `snapshot`: give one part

1. Part 0 begins a snapshot of the confirmed copy **as it is at this input.** It is allowed while a group is open. An older snapshot that is still being read is gone.
2. The next number gives the next part of the same snapshot. **Every other input can come in between, and changes nothing in it.** After the last part, no snapshot is being read.
3. Any other number has the fault `read_interrupted`. No snapshot is being read after it.

`stop_snapshot` ends the snapshot that is being read. Its output is empty, also when there is none.

Both change no copy, open and close no group, and never end a preview. They do not list ids. They end a reading of `read`, `changes` or `compare_part`, as every input does. A fault of another input does not end a snapshot.

**The core must not hold the whole snapshot or a second copy of the canvas for this.** It keeps the old form only of what an input changes before its turn. No output shows this, so a measurement of the memory must.

### `load_part`: open from a snapshot

**Before it is sent:** the core is new. The snapshot is checked and whole (P2), the digest of the part is right, and the host knows its format. After the last part, the host loads the entries that follow the position.

1. If a group is open, the fault is `batch_open`.
2. If the head is not 0, the fault is `wrong_position`.
3. From here on the core is **opening.** If the part does not fit, the fault is `bad_part`.
4. After the last part, the decided and the confirmed copy become the snapshot, whatever they held. The core is not opening any more. The preview ends. The number for `changes` is forgotten, with everything that is listed, so the next answer is whole. A snapshot that was being read is gone.

The output is empty after each part.

**While a core is opening, every other input has the fault `opening`,** and that changes nothing. After `bad_part` it is still opening, and only part 0 goes on: with it, everything from the parts before is gone. So a damaged snapshot never looks like an empty canvas (P8).

**A part can be read** when its bytes are a part of the schema, its format is 3, nothing in it is unknown, and its list of writers is right: each number is on the list, each author is there once, all are used, and the order is that of the first use. Only the writer of an earlier field, key or point can be 0, and it is 0 exactly when there is no value. An earlier key and an earlier point are never both without one. Each client in it has at least one saved number. It has something, if it says more or if its number is not 0.

**A part fits** when it can be read and all of these are true:

- Its number is 0, or the next one after the last part that fitted. Its position and its highest forgotten run are those of part 0.
- A client or a run that goes on has something that follows.
- Everything is in the order from above, over all parts, and nothing comes twice. Only a client or a run that was cut comes again, as described above.
- No deleted id is the id of an object. No object is above the object limit.
- Each position is from 1 to the position of the snapshot, also those of the last Stops and of the ends of access. A gone position can be 0.
- With the last part, the rule about runs that closed together holds (below), and the objects of all parts are a tree as section 2 says: each parent is one of them, none lies inside itself, and none is on a level above 64. The objects are in the order of their ids, so a child can come before its parent, and nobody can know this earlier.
- Each saved number has its place at the floor or above it. Each client has a time. `load_part` does not compare it with anything.
- The author of a run is an agent, and its run is from 1 to the position of the snapshot. A closed run has the position at which it closed, which is above the number of the run, and an open one has 0. At most 1,000 are closed. When two closed at the same position, both are ended and work for the same person, and the end of access of this person is that position or a later one. An undone run, and one that has given up its earlier values, has none and the size 0. An open run has not given them up.

- **The earlier values of a run can be read as section 2 has them.** An object with a home has no earlier key and no earlier point. A deleted object and its ancestors come together, and only for an id that is among the deleted ones. An own writer stands only in a home, on one side of it, or in a deleted object. The fields of a deleted object are in byte order of the name, and it is not above the object limit.
- **The size of each run is the one that follows from its earlier values,** and it is within the limits of an undo.

The core does not check more. Whether the snapshot is right, only a comparison shows.

### `compare_part`: compare with the confirmed copy

A checker loads the entries up to the position of the snapshot and then gives all parts in order (P2).

1. If the part cannot be read, the fault is `bad_part`. The host has checked the digest before, so the snapshot is then wrong, and not damaged (P2).
2. Part 0 begins a comparison, also while another reading goes on. If the part is neither part 0 nor the next one of the comparison, the fault is `read_interrupted`.
3. The output says whether the part is **equal**. It is, when its position is the head of the confirmed copy and what it holds comes next in the snapshot that this core would give. The last part must also reach the end, and a part that says more must not. The output also says **more,** exactly as the part does, also when it is not equal. Without it, the host cannot see that the last parts are missing, because all parts before them are equal.
4. A part that is not equal ends the comparison, and so does the last part.

So a snapshot is right exactly when each of its parts is equal and the answer to the last one says that no other follows. **Then `load_part` takes the same parts in the same order,** so no checked snapshot is one that a core cannot open. The comparison looks at states and never at bytes: another cut is no difference. The core that compares can also have decided edits. Its refusals do not count.

`compare_part` changes no copy, opens and closes no group, and never ends a preview. It is allowed while a group is open.

## 9. What must always be true

These follow from the sections above. A test can check them without the model.

- While no group is open, the decided and the confirmed copy are equal.
- While a group is open, the confirmed copy does not change.
- The same inputs in the same order give the same answers, entries, faults, views and joined answers to `changes`, on every host that reads each of them to its last page.
- Load all entries from position 1 to the confirmed head into a new core. It then has the same head, objects and deleted ids as the confirmed copy, and the same floor and the same saved numbers for each client. It has no refusals and no answers `undone`. A client without an entry has no record there, and its floor in the confirmed copy is 1.
- While no group is open, the confirmed copy has at most 10,000 refusals and answers `undone`, and each client in it has a settled number.
- `preview` changes nothing that lasts. Add `preview` steps anywhere, but not between two pages of a reading: the answers to clients, the entries, and the views of the decided and the confirmed copy stay the same. The answers to `changes` can differ, because they are about the shown copy.
- `read` changes nothing. Add `read` steps anywhere, but not between two pages of a reading: the answers, the entries, all three views and the answers to `changes` stay the same.
- **The old view with the changes is the new view.** Take the objects that a host has, if it keeps the rules of section 3. Replace or add the objects of the next answer, and take away its removed ids. The result is exactly the view of the shown copy. For a whole answer, start with no objects.
- `changes` changes nothing else. Add `changes` steps anywhere, but not between two pages of a reading: every output of the other inputs stays the same.
- Where the core cuts a reading into pages is free. Fixed are the joined pages and the rules for pages in section 3. For `changes`, the joined pages are the number, whole, the objects with the author of each property, and the removed ids.
- After any input without a fault that is not a `preview`, a `read` or a `changes`, the shown copy is equal to the confirmed one. After a `preview`, it depends only on the confirmed copy and on that `preview`.
- Read the entries alone, from position 1 to the confirmed head, and note who wrote each property. An undo gives back the writers that it names. These are the writers in the view of the confirmed copy. Go on with the entries of the open group, and they are those of the decided copy. The shown copy is a guess, so nothing is promised for it.
- Take the inputs before the first `forget_clients` and the first loaded entry that forgets clients, and give each `decide` another time: all answers and views stay the same, and the entries differ only in the time. After that a time can decide who is forgotten.
- Take a saved change of an agent, except a create, and the copy before its edit. Every property that it wrote had the agent itself as its author, or a position that is not above the `seen_up_to` of the change. If it wrote a field that was not there, or deleted the object, the gone position was not above that number either.
- Take a saved change of an agent, and the copy before its edit. If its object was there, it was not covered by a hold (section 4). If the change put it into a parent that was there, nobody held that parent or an ancestor of it.
- An edit of a person is never refused with `held` or `changed`.
- An agent that is refused with `changed` reads all objects of the edit again. If no entry came in between, a new edit with the same changes and the new positions is not refused with `changed`.
- A core from the entries has the same positions as the confirmed copy. No view shows them, so only later answers can.
- `snapshot`, `stop_snapshot` and `compare_part` change nothing else. Add such steps anywhere, but not between two pages of a reading: every other output stays the same.
- **The joined parts are the confirmed copy at part 0,** whatever came in between. A core that has loaded the entries up to that position gives the same joined parts, and finds each part equal.
- **A core that opens from a snapshot goes on as the one that gave it.** Load the entries after it, and give both the same inputs: they give the same entries, faults, views and answers. Only a number that was refused or answered with `undone` before the snapshot is decided again, and until then the views of the opened core do not have it.
- Change one thing in the joined parts: `compare_part` finds a part that is not equal, or a part that cannot be read.
- If `compare_part` finds every part equal and the last one was there, `load_part` takes the same parts in a new core.
- **A group ends where its work gets too large, and nowhere else.** The entries, the confirmed copy before the group and the edits say where that is.
- Send the edits that a group did not take again, in front of the next ones. Then each edit gets the same answer as in groups that never end early, if nobody holds something new, nothing else comes in between, and no old refusal goes (section 4).
- An edit is saved at most once, if the host looks into the log for each edit (E3). The core alone knows an edit only by its client and number, and only until the client is forgotten. After that, a new edit can have an old number.
- An object id is created at most once. It is there again only after an undo.
- In every copy, also the shown one, each parent is an object of the same copy, nothing lies inside itself, and no level is above 64.
- A saved set point, set order or delete found its object in the parent that the person saw.
- A set point never changes a place, and a set order never changes a point.
- An edit that only deletes one existing object without children is never refused for its size.
- Directly after an undo that a core decided, a property has that run as its writer only if it or its object has a mark, or if the run itself asked for the undo and the object came back elsewhere. A loaded undo can leave others, because the core does not check that its lines are complete (section 6). The undo of another run can bring its work back later, because U4 does not skip undone runs.
- **Nothing that stays is hidden.** Take every property that the run has written in the log. After an undo that a core decided, it went back in a line, or it or its object has a mark, or its object goes, came back elsewhere, or is a deleted one that the run itself had made.
- **An undo loses nobody's work.** Every property that somebody else wrote last has the same value and writer as before. The only exceptions are the place and the point of an object that came back elsewhere. An object that goes had only work of the run in it.
- **If no other entry changed anything between the start and the undo of a run,** a core decided that undo, and nobody held anything at that moment, the objects are the same as before the start, with all values and writers. Their positions are later. In a loaded undo, the core takes what comes back as it is stored (section 6).
- Each object that the run deleted is there after its undo, if a core decided it, except one that the run had also made.
- An undo changes nothing on a covered object, and puts nothing into a held object or into anything inside one.
- An undo is refused only with `run_missing` or `run_too_old`, and for what section 4 says before step 10. No undo of a run that is open is refused with `run_too_old`.
- An edit that is the first one with changes in its run is never refused with `run_full`.
- An undo is within the two limits of section 6, and so are its bytes on the wire.
- No edit is saved whose pass did not allow it, and none whose pass was signed before the access of its person ended.
- Give each edit of a `decide` a pass that allows everything. Then only the edits that had `not_allowed`, and what follows from them, get another answer.
- No edit is refused because access ended. Its person has it open until they come back with a new pass.
- Directly after an end of access that ends runs, no run of this person is open.
- After the last Stop of an agent for a person, no run of this pair starts under a pass from before it.
- The log alone says the last Stop of each pair and the end of access of each person. So does a snapshot.
- At most 1,000 closed runs have a record. A run without one that is not above the highest forgotten run can never be undone, and an edit in it hears `run_ended`.
- In the log, a run has one start before its first edit, at most one end, and at most one undo. No edit of a run comes after its end or its undo.
- Load all entries into a new core. It gives the same answers about every run as the confirmed copy.

## 10. Examples

`A` and `B` are clients, `ann`, `ben` and `bot` are authors, all by hand unless a run is shown. `A1/x` is edit 1 of client A with digest x. The oldest open number is 1 unless it is shown. `top 80` is a place at the top with the order key `80` in hex. An object without a shown place is created at top 80, and one without a shown point at 0, 0. Each `from` is right unless it is shown. `bot` without a run is a person. A change of an agent has seen everything up to the head right before it, unless another number is shown.

**A group with a refusal and a repeat**

| Step | Input                                                                                                                                        | Output                                                                                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `decide`: A1/x by ann creates `card` with `x` = 64. B1/y by bot sets `card.x` = 128 and `card.z` = 1. A2/z by ann creates `card`. A1/x again | To store: entry 1, created `card`. Entry 2, set `x` to 128, replaced 64 by ann, and set `z` to 1, replaced nothing by nobody. A1 at 1, B1 at 2, A2 at 0, A1 at 0 |
| 2    | `decide`: anything. Then `stored` with head 1                                                                                                | Fault `batch_open`. Then fault `wrong_head`                                                                                                                      |
| 3    | `stored` with head 2                                                                                                                         | Answers: A1 saved at 1, B1 saved at 2, A2 refused `object_exists`, A1 saved at 1. To send: entries 1 and 2                                                       |
| 4    | `decide`: A2/z again, A2/q                                                                                                                   | Answers: A2 refused `object_exists`, A2 refused `number_reused`                                                                                                  |
| 5    | `stored` with head 2                                                                                                                         | Fault `no_batch`                                                                                                                                                 |

**A group that ends early.** `c1` to `c17` exist and are saved at 1 to 17. `c1` to `c15` have the largest size, 262,144. `c16` has 200,000 and `c17` has 107,904. A delete makes an entry of 1,024 more than its object, because the objects lie at the top. So the work after 15 deletes is 15 × 525,312 = 7,879,680.

| Step | Input                                                               | Output                                                                                                                       |
| ---- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1    | `decide`: B1 to B17 by ann delete `c1` to `c17`. B18 creates `note` | To store: entries 18 to 34. B1 to B17 are named, and B18 is not. With `c17` the work was 8,388,608, which is not above 8 MiB |
| 2    | `stored` with head 34. `decide`: B18 again                          | Answers: B1 to B17 saved. Then to store: entry 35, B18 at 35                                                                 |
| 1b   | Or `c17` has 107,905 at step 1                                      | To store: entries 18 to 33. B1 to B16 are named. B17 and B18 have no answer, and nothing is settled for them                 |

**A refusal that depended on a dropped entry.** `card` exists and is saved.

| Step | Input                                             | Output                                                                                                   |
| ---- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1    | `decide`: A5/x deletes `card`. B7/y sets `card.x` | To store: one entry, with the whole object. A5 at its position, B7 at 0                                  |
| 2a   | `dropped` with `forget`                           | Nothing. `card` is there again. A5 and B7 are not settled                                                |
| 2b   | or `dropped` with `too_large`                     | Answers: A5 refused `too_large`, B7 refused `too_large`. `card` is there again. Both numbers are settled |

**Who wrote what.** `bot 2/ann` is the agent `bot` in run 2, and ann is responsible for it. Every group is stored at once. The time of each entry is that of its input.

| Step | Input                                                   | Writers of the entry | Its content                                                                                               |
| ---- | ------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------- |
| 1    | At 100, ann creates `card` with `x` = 1 and `y` = 1     | ann                  | Created                                                                                                   |
| 2    | At 100, bot for ann starts a run                        | bot 2/ann            | Run started                                                                                               |
| 3    | At 100, bot 2/ann sets `x` to 2                         | bot 2/ann, ann       | Replaced 1 by 2. Here number 2 is ann                                                                     |
| 4    | At 105, bot for ann starts another run                  | bot 4/ann            | Run started. Run 2 stays open                                                                             |
| 5    | At 105, bot 4/ann sets `x` to 3 and `z` to 1            | bot 4/ann, bot 2/ann | Replaced 2 by 2, and nothing by 0                                                                         |
| 6    | At 105, ben sets `x` to 4, `x` to 5, and deletes `card` | ben, bot 4/ann, ann  | Replaced 3 by 2. Replaced 4 by 1. Deleted: `x` = 5 by 1, `y` = 1 by 3, `z` = 1 by 2, place and point by 3 |

After step 5, the view has `x` = 3 and `z` = 1 by bot 4/ann, and `y` = 1, the place and the point by ann.

**A group changes while others work with it.** Every group is stored at once.

| Step | Input                                                                                  | Answer and entry                                                       |
| ---- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | ann creates `q` at top 80, `p` in `q` 80, and `s` in `q` 90                            | Saved                                                                  |
| 2    | ann sets the order of `s` to 70, from `q`                                              | Saved. Replaced 90 by ann                                              |
| 3    | ben, who has not seen step 2, sets the point of `s` to `x` = 64, from `q`              | Saved. Replaced 0, 0 by ann. `s` keeps the order key 70                |
| 4    | ann moves `p` to top 90 with `x` = 640                                                 | Saved. Replaced `q` 80 and 0, 0, both by ann                           |
| 5    | ben, who has not seen step 4, deletes `p` from `q`, `s` from `q`, and `q` from the top | Refused `moved`. Nothing is deleted                                    |
| 6    | ben deletes `s` from `q`, and `q` from the top                                         | Saved. Deleted `s` with the ancestor `q` at 0, 0, then `q` without one |
| 7    | ann creates `t` in `q`                                                                 | Refused `parent_deleted`                                               |
| 8    | ann creates `r` in `p`, and moves `p` into `r`                                         | Refused `would_loop`. `r` does not exist                               |

**A hold in the tree.** `q` and `r` lie at the top, `p` and `s` in `q`. All are by ann. `bot` works for ben in an open run and has read everything, unless something else is shown. Every group is stored at once.

| Step | Input                                                                                       | Answer                                |
| ---- | ------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1    | bot sets the point of `p`. `p` is held                                                      | `held`                                |
| 2    | bot sets the point of `q`. `p` is held                                                      | `held`, because `p` lies in it        |
| 3    | bot sets the point of `s`. `p` is held                                                      | Saved. It lies beside `p`             |
| 4    | bot creates `t` in `q`. `p` is held                                                         | Saved                                 |
| 5    | bot creates `u` in `p`. `p` is held                                                         | `held`                                |
| 6    | bot moves `r` into `q`. `q` is held                                                         | `held`                                |
| 7    | bot moves `s` from `q` to the top. `q` is held                                              | `held`                                |
| 8    | In one group: ann moves `r` into `q`, then bot sets a field of `r`. `q` is held             | Saved, then `held`                    |
| 9    | bot sets the point of `r`, but has not seen step 8, with the top as `from`. Nothing is held | `changed`, which comes before `moved` |

**A late copy**

| Step | Input                                                            | Output                                       |
| ---- | ---------------------------------------------------------------- | -------------------------------------------- |
| 1    | `decide`: A1/x is saved, then `stored`                           | A1 saved at 1                                |
| 2    | `decide`: A2/y with oldest open number 2 is saved, then `stored` | A2 saved at 2. The answer of A1 is forgotten |
| 3    | `decide`: A1/x again, with oldest open number 1                  | A1 `forgotten`                               |
| 4    | A new core loads entries 1 and 2, then `decide`: A1/x again      | A1 `forgotten`. Entry 2 says so              |

**What moves a floor.** `ann` works in client A. Every group is stored at once.

| Step | Input                                                                             | Answer                        | Oldest open number in the entry | Floor of A |
| ---- | --------------------------------------------------------------------------------- | ----------------------------- | ------------------------------- | ---------- |
| 1    | A1/a creates `card`                                                               | Saved at 1                    | 1                               | 1          |
| 2    | A2/b, with oldest open number 2, sets `x` of `none`                               | Refused with `object_missing` | No entry                        | 1          |
| 3    | A1/a again, with oldest open number 2                                             | Saved at 1, as before         | No entry                        | 1          |
| 4    | A5/c, with oldest open number 9, sets `card.x` to 1. Then `dropped` with `forget` | None                          | Not stored                      | 1          |
| 5    | A5/c, with oldest open number 9, sets `card.x` to 1                               | Saved at 2                    | 5, which is its own number      | 5          |
| 6    | A2/b again                                                                        | `forgotten`                   | No entry                        | 5          |
| 7    | A7/d, with oldest open number 3, sets `card.x` to 2                               | Saved at 3                    | 5, because a floor never sinks  | 5          |
| 8    | A new core loads entries 1 to 3. Then A2/b again, and A5/c again                  | `forgotten`, and saved at 2   | No entry                        | 5          |
| 9    | `load` after position 3: A8/e with the oldest open number 4, and the same with 9  | Fault `bad_entry`, both times |                                 | 5          |

**A guess that turns out wrong.** This core runs in client A. `card` does not exist in its confirmed copy yet.

| Step | Input                                                                             | Output  | Shown copy                                                                   |
| ---- | --------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
| 1    | `preview`: A1/x sets `card.x` = 64                                                | Nothing | No objects. The edit has no effect yet, and A1 is not settled                |
| 2    | `load`: entry 1, B1/y by bot creates `card`                                       | Nothing | `card` without fields                                                        |
| 3    | `preview`: A1/x again                                                             | Nothing | `card` with `x` = 64                                                         |
| 4    | `load`: entry 2, A1/x by ann set `card.x` to 64. Entry 3, B2/z by bot set it to 9 | Nothing | `card` with `x` = 9. The preview is gone, so A1 cannot hide the later change |

With `decide` in place of `preview`, step 1 would settle A1 as refused with `object_missing`, and step 3 would only repeat that refusal.

**Reading only what changed.** This core runs in client A, for ann. Entry 1 created `card` with `x` = 1, entry 2 created `note`, and both are loaded. Every answer fits on one page.

| Step | Input                                                                                          | Output                                                                       |
| ---- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1    | `changes` after 0                                                                              | Number 1, whole: `card` with `x` = 1, `note`                                 |
| 2    | `changes` after 1                                                                              | Number 2: nothing                                                            |
| 3    | `preview`: A1/x sets `card.x` = 5. A2/y creates `pin`. A3/z sets `note.x` = 1 and `gone.x` = 1 | Nothing. A3 is refused in the guess, because `gone` does not exist           |
| 4    | `changes` after 2                                                                              | Number 3: `card` with `x` = 5, `pin`. Not `note`, because A3 changed nothing |
| 5    | `load`: entry 3, A1/x by ann set `card.x` to 5. Entry 4, B1/y by bot deleted `note`            | Nothing. The preview is gone                                                 |
| 6    | `preview`: A1/x and A2/y again                                                                 | Known: A1 saved at 3                                                         |
| 7    | `changes` after 3                                                                              | Number 4: `card` with `x` = 5, `pin`. Removed: `note`                        |
| 8    | `load` after position 0, with no entries                                                       | Fault `wrong_position`                                                       |
| 9    | `changes` after 4. The answer gets lost                                                        | Number 5: nothing                                                            |
| 10   | `changes` after 4 again                                                                        | Number 5, whole: `card` with `x` = 5, `pin`                                  |
| 11   | `preview` with no edits                                                                        | Nothing                                                                      |
| 12   | `changes` after 5                                                                              | Number 6. Removed: `pin`. Not `card`, because that preview did not apply A1  |
| 13   | A new core loads entries 1 to 4. Then `changes` after 6                                        | Number 7, whole: `card` with `x` = 5                                         |

**Reading and faults.** `card` is saved at position 1, and no group is open. Each row goes on from the one before.

| Step | Input                                                    | Output                                                |
| ---- | -------------------------------------------------------- | ----------------------------------------------------- |
| 1    | `preview`: A2/x sets `card.x` = 5                        | Nothing                                               |
| 2    | `read` the shown copy                                    | `card` with `x` = 5                                   |
| 3    | `read` the shown copy again                              | `card` with `x` = 5. Reading does not end the preview |
| 4    | `read` a copy of a kind that this core does not know     | Fault `unreadable`                                    |
| 5    | An input of a kind that this core does not know          | Fault `unreadable`                                    |
| 6    | `dropped` with an answer that this core does not know    | Fault `unreadable`, and not `no_batch`                |
| 7    | `load` after position 0, with no entries                 | Fault `wrong_position`                                |
| 8    | `load` after position 0, with an entry that is cut short | Fault `wrong_position`, and not `bad_entry`           |
| 9    | `load` after position 1, with an entry that is cut short | Fault `bad_entry`, and not `unreadable`               |
| 10   | `load` after position 1, with an entry of format 2       | Fault `bad_entry`                                     |
| 11   | `read` the shown copy                                    | `card` with `x` = 5. No fault has ended the preview   |

**A snapshot while edits go on.** `card` with `x` = 1 by ann is saved at 1 as A1, and `note` without fields at 2 as A2. A3 was refused. Every part here has one object, or all the rest. A real part takes much more.

| Step | Input                                                                 | Output                                                                                                                |
| ---- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1    | `snapshot`, part 0                                                    | Position 2, more: `card` with `x` = 1 by ann, written at 1                                                            |
| 2    | A4 by ann sets `card.x` to 5 and deletes `note`. Then `stored`        | A4 saved at 3                                                                                                         |
| 3    | `snapshot`, part 1                                                    | Position 2, more: `note`, as it was at step 1                                                                         |
| 4    | `snapshot`, part 2                                                    | Position 2, the last one: client A with the floor 1 and the time of A2, A1 saved at 1 and A2 at 2. Not A3, and not A4 |
| 5    | `snapshot`, part 3                                                    | Fault `read_interrupted`                                                                                              |
| 6    | A new core: `load_part` with part 0. Then `read` the confirmed copy   | Nothing. Then fault `opening`                                                                                         |
| 7    | The same core: `load_part` with part 2                                | Fault `bad_part`, because part 1 is missing                                                                           |
| 8    | The same core: `load_part` with parts 0, 1 and 2                      | Nothing. The head is 2                                                                                                |
| 9    | The same core: `load` after position 2, entry 3                       | Nothing. The views are the same as in the first core, except that this one does not know the refusal A3               |
| 10   | A core that has loaded entries 1 and 2: `compare_part` with all parts | Equal, three times. More, more, and no more                                                                           |
| 11   | A core that has loaded entries 1 to 3: `compare_part` with part 0     | Not equal, because its head is 3. More                                                                                |

**The time of a client in a snapshot.** A1 by ann creates `card` and is saved at 1, with the time 1000. A2 is saved at 2, with 2000. B1 by ben is saved at 3, with 3000. Then A1 comes again with the time 4000, and A3 is refused with 5000.

| Step | What                                                       | The time of A | The time of B |
| ---- | ---------------------------------------------------------- | ------------- | ------------- |
| 1    | A snapshot of this core                                    | 2000          | 3000          |
| 2    | A new core opens from it, and gives a snapshot             | 2000          | 3000          |
| 3    | A new core loads entries 1 to 3, and gives a snapshot      | 2000          | 3000          |
| 4    | A new core loads only entry 1, as after a restore          | 1000          | Not in it     |
| 5    | The core of step 2 loads A4, saved at 4 with the time 6000 | 6000          | 3000          |

A part that says 1001 for A in step 4 opens, but `compare_part` says that it is not equal. A part without a time for a client is a `bad_part`.

**`forget_clients` finds the same age, however the core opened.** D is 86,400,000. The cores of steps 1, 2 and 3 above all give these answers:

| `forget_clients` with the time | Output                                |
| ------------------------------ | ------------------------------------- |
| 2000 + D                       | Nothing. A is exactly 24 hours old    |
| 2001 + D                       | To store: forgets up to 2, so only A  |
| 3000 + D                       | To store: forgets up to 2, so only A  |
| 3001 + D                       | To store: forgets up to 3, so A and B |

After step 4, the core finds nobody with 1000 + D, and forgets up to 1 with 1001 + D.

**One click puts a run back.** `card 1` to `card 3` exist with `week` = 10 by ann. `planner` works for ann. Every group is stored at once.

| Step | Input                                                        | Output                                                                                                                                                |
| ---- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | A1 by planner for ann starts "Move by a week", planned 3     | Entry 4, run started. Its author is planner 4/ann. A1 saved at 4, so the run is 4                                                                     |
| 2    | A2 in run 4 sets `week` of the three cards to 11             | Entry 5                                                                                                                                               |
| 3    | B1 by ann sets `week` of `card 3` to 20                      | Entry 6, replaced 11 by planner 4/ann                                                                                                                 |
| 4    | C1 by ben undoes run 4                                       | Entry 7, undo of run 4. Writers: ben, ann. Back: `card 1` and `card 2`, `week` = 10 by ann. Stays: `card 3`, `week`, `changed`, by ann. C1 saved at 7 |
| 5    | B2 by ann undoes run 4                                       | No entry. B2 undone at 7                                                                                                                              |
| 6    | A3 in run 4 sets `week` of `card 1` to 12                    | A3 refused `run_ended`                                                                                                                                |
| 7    | A4 in run 4 undoes run 4                                     | A4 undone at 7                                                                                                                                        |
| 8    | A new core loads entries 1 to 7. Then C1 again, and B2 again | C1 saved at 7. B2 undone at 7                                                                                                                         |

**What comes back.** Two agents work for ann, `red` and `blue`. Every group is stored at once.

| Step | Input                                                          | `card.x` after it                                                                |
| ---- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | ann creates `card` with `x` = 0                                | 0 by ann                                                                         |
| 2    | red starts a run, then blue. They are red 2/ann and blue 3/ann | 0 by ann                                                                         |
| 3    | red 2/ann sets `x` to 1, then blue 3/ann sets it to 2          | 2 by blue 3/ann                                                                  |
| 4    | ann undoes run 3                                               | 1 by red 2/ann                                                                   |
| 5    | red 2/ann sets `x` to 3, replaced 1 by itself                  | 3 by red 2/ann                                                                   |
| 6    | ann undoes run 2                                               | 0 by ann. The write of step 5 replaced its own work, so the one of step 3 counts |

**What an agent has not seen.** `ann` creates `card` at 1 with `week` = 10 and `title` = A. `bot` starts run 2 for ann, and `cat` starts run 3 for ben. Every group is stored at once. All numbers are from the present history.

| Step | Input                                                                  | Answer                                                                  |
| ---- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1    | ann sets `week` to 20                                                  | Saved at 4                                                              |
| 2    | bot 2/ann, seen up to 3, sets `week` to 11                             | `changed`                                                               |
| 3    | bot 2/ann, seen up to 3, sets `title` to B                             | Saved at 5. Nobody else has written the title since                     |
| 4    | bot 2/ann, seen up to 3, deletes `card`                                | `changed`, because of `week`                                            |
| 5    | bot 2/ann, seen up to 5, sets `week` to 21, and in a second edit to 22 | Saved at 6 and 7. The run wrote 21 itself                               |
| 6    | cat 3/ben, seen up to 5, sets `week` to 30                             | `changed`. Another run wrote it                                         |
| 7    | bot 2/ann, seen up to 7, sets the new field `color` to red             | Saved at 8                                                              |
| 8    | ben undoes run 2                                                       | Saved at 9. `week` is 20 and `title` is A, both by ann. `color` is gone |
| 9    | cat 3/ben, seen up to 8, sets `week` to 30                             | `changed`. The undo wrote it at 9                                       |
| 10   | cat 3/ben, seen up to 8, sets `color` to blue                          | `changed`. It saw red                                                   |
| 11   | cat 3/ben, seen up to 8, sets the new field `size` to 1                | `changed`. Once too often: the core does not keep which field went away |
| 12   | cat 3/ben, seen up to 9, sets `size` to 1                              | Saved at 10                                                             |
| 13   | bot 2/ann, seen up to 1, sets `week` to 1                              | `run_ended`, which comes before `changed`                               |

**What somebody holds.** `ann` creates `card` at 1 with `week` = 10 and `title` = A. `bot` starts run 2 for ann. Every group is stored at once. All numbers are from the present history.

| Step | Input                                                                                             | Answer                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | bot 2/ann, seen up to 2, sets `week` to 11. `card` is held                                        | `held`                                                                                                                                |
| 2    | ann sets `week` to 20. `card` is held                                                             | Saved at 3                                                                                                                            |
| 3    | bot 2/ann, seen up to 2, sets `week` to 11. `card` is held                                        | `held`, which comes before `changed`                                                                                                  |
| 4    | The same with a new number. Nothing is held                                                       | `changed`                                                                                                                             |
| 5    | bot 2/ann, seen up to 3, sets `week` to 21 and `title` to B in one edit                           | Saved at 4                                                                                                                            |
| 6    | ann sets `title` to C                                                                             | Saved at 5                                                                                                                            |
| 7    | bot 2/ann deletes `gone`, which does not exist. In a second edit it creates `card`. Both are held | `object_missing`, and `object_exists`                                                                                                 |
| 8    | ben undoes run 2. `card` is held                                                                  | Undone at 6. Writers: ben, ann, bot 2/ann. Stays: `title` with `changed` by ann, and `week` with `held` by bot 2/ann. `week` stays 21 |
| 9    | ben undoes run 2 again. Nothing is held                                                           | `undone`, at 6. `week` stays 21                                                                                                       |

**What a pass allows.** ann creates `card` at 1 as her edit A1. `bot` starts run 2 for ann, and `cat` starts run 3 for ben. "Under view" means that the pass allows only that. A pass without a number has the newest position, and one without a word allows everything.

| Step | Input                                                                                         | Answer                                               |
| ---- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 1    | A1 again, under view                                                                          | Saved at 1                                           |
| 2    | ben sets `week` to 1 as B1, under suggest                                                     | `not_allowed`                                        |
| 3    | B1 again, under edit                                                                          | `not_allowed`. ben needs a new edit                  |
| 4    | ben sets `week` to 1, under admin                                                             | `not_allowed`                                        |
| 5    | ben ends run 2 with `finished`, under view                                                    | `not_allowed`, because it works for ann              |
| 6    | The same with a new number, under admin                                                       | Ended at 4                                           |
| 7    | ben ends run 3 with `stopped`, under view                                                     | Ended at 5. This is the last Stop of cat for ben     |
| 8    | ben ends run 3 again, under view                                                              | `run_ended`                                          |
| 9    | ben undoes run 2                                                                              | Undone at 6. It had ended before, so this is no Stop |
| 10   | ben undoes run 2 again, under view                                                            | `not_allowed`, which comes before `undone`           |
| 11   | cat starts a run for ben, with a pass from 4                                                  | `start_needs_new_pass`                               |
| 12   | cat starts a run for ben, with a pass from 5                                                  | Saved at 7                                           |
| 13   | cat starts a run for ann, with a pass from 4                                                  | Saved at 8                                           |
| 14   | bot starts a run for ann, with a pass from 2                                                  | Saved at 9                                           |
| 15   | ben undoes run 9. Then bot starts a run for ann, with a pass from 9                           | Undone at 10, and `start_needs_new_pass`             |
| 16   | In one group: ben ends run 8 with `stopped`, and cat starts a run for ann with a pass from 10 | Ended at 11, and `start_needs_new_pass`              |

**The end of access.** ann creates `card` at 1. For ben, `bot` starts run 2 and `cat` starts run 3. For ann, `bot` starts run 4.

| Step | Input                                                                           | Output                                                                    |
| ---- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1    | The access of ben ends, with his runs                                           | An entry at 5, without writers. Runs 2 and 3 are ended, and run 4 is open |
| 2    | In one group: ann sets `week` to 1, and ben sets `week` to 2 with a pass from 4 | The fault `access_ended`. Neither has an answer                           |
| 3    | ann sets `week` to 1                                                            | Saved at 6                                                                |
| 4    | bot 2/ben sets `week` to 3, with a pass from 5                                  | `run_ended`                                                               |
| 5    | ben sets `week` to 2, with a pass from 5                                        | Saved at 7                                                                |
| 6    | ann undoes run 2. Then bot starts a run for ben, with a pass from 7             | Undone at 8, and saved at 9. An end of access is no Stop                  |
| 7    | The access of ben ends, without his runs                                        | An entry at 10. Run 9 is open                                             |
| 8    | bot 9/ben sets `week` to 4, with a pass from 9                                  | The fault `access_ended`                                                  |
| 9    | The same edit, with a pass from 10                                              | Saved at 11                                                               |
| 10   | `access_ends`                                                                   | ben at 10, and nobody else                                                |

**An undo in a tree.** ann creates `q` at top 80, `p` in `q` 80 and `r` at top 90, all at 1. `bot 2/ann` works in run 2. ben asks for each undo. Every story begins with this canvas.

| What happens                                                                    | The undo of run 2                                                                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| The run moves `p` to the top. Then it sets the point of `p`                     | `p` is in `q` again, with the place and the point by ann                                                                       |
| The run moves `p` to the top. ben sets the point of `p`                         | `p` stays at the top. Its point stays, with `changed` by ben, and its place with `blocked` by the run                          |
| The run moves `p` to the top. ben holds `q`                                     | `p` stays at the top. Its place and its point stay, with `held` by the run                                                     |
| The run deletes `p`. ben deletes `q`                                            | `p` comes back at the top, elsewhere, by ben. Its point is that of `p` plus that of `q`. Its key is 90000001 in hex, after `r` |
| The run creates `n` in `q`                                                      | `n` goes. Its line has only that                                                                                               |
| The run creates `n` in `q`. ben sets a field of `n`                             | `n` stays, with `in_use` by ben                                                                                                |
| The run creates `n` in `q`. ben moves `r` into `n`                              | `n` stays, with `in_use` by the run, because only `r` keeps it                                                                 |
| The run creates `n` at the top and moves `p` into it. Nobody else does anything | First `p` is in `q` again. Then `n` goes                                                                                       |
| The run moves `p` to the top. ben moves `q` into `p`                            | `p` stays at the top. Its place and its point stay, with `blocked` by the run, because `q` lies in it now                      |

## 11. Not part of this version

- **The host's work.** The core does not know the canvas id, the history id, the fence or the batch id. The rules say what the host does with them.
- **Runs and undo.** Not here: an end after a quiet time, limits on the earlier values of all runs together (#44, #128). What a client does after `moved` and `has_children` (#89). The first position that a start may search from, and the random bytes of each edit (#39). A check that the log still has every entry since the start of the run (U8, #41 and #46).
- **What a restart forgets:** refusals and the answer `undone`. It decides such an edit again, unless its number is below the floor.
- **What the backend knows.** After a restore, an end of access that came after the restore point is gone. The backend keeps its own list (E11).
- **Later issues.** Field types, defaults and limits (#31), forgetting old deleted ids (P9, #39), shared text (T1 to T9). Each adds its reasons and its order of checks to this page before anyone builds it.
