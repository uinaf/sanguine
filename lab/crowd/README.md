# The crowd

Puts the crowd of [#42](https://github.com/uinaf/sanguine/issues/42) on one canvas, and says how long people wait for "saved" and whether anything was lost: 50 people, 20 agents and 200 viewers on 10,000 cards.

```sh
node lab/crowd/main.ts node                  # the local server, with SQLite
node lab/crowd/main.ts workerd               # a Durable Object in the server that Cloudflare publishes
node lab/crowd/main.ts node --tiny           # a few seconds, only to see that it works
```

`--cards`, `--card-bytes`, `--seconds`, `--seed` and `--agents outside` change the crowd. The seed decides who moves which cards where and when, before anybody connects. Ten minutes is the default. Take a Linux machine with 4 processors or more, and run nothing else there.

## Who is there

- **The plan** gives every author a part of the aggregate totals over the duration: 38 edits a second from all 50 people together, and 44 from all 20 agents together, split over the seconds without rounding down. Each person edit moves one card; each agent edit moves 20 to 80 cards. Every agent belongs to one of the 50 people.
- **200 viewers** read everything.
- **5 of the people are timed.** They run the shipped client in a process of their own, on a processor of its own, because a busy process measures itself. Three of them have an agent and two do not.
- **A witness** keeps every entry that the server sends.

Most of the others only speak the messages and have no core, so one computer can carry them.

## What it checks

The list of edits gives each edit a place that no other edit uses, and its cards go there. At the end, the crowd kills the server, starts it again and reads the whole log.

- Each edit that a page heard as saved is in the log once, with all its cards, each once, at the edit’s mark and at its planned y. A refused one is not.
- The log is the same that the witness got before the kill, entry for entry, with no entry missing or added; and it ends at the last edit before the kill. A witness that heard fewer entries proves nothing; a log shorter than what the witness heard is broken.
- Every page with a core shows what the log gives at the entry its own client has applied, also a page that comes in at the end. What it shows is compared with the exact prefix of the restarted log at that entry; a repeated picture does not hide a missing entry. A page that shows anything else is broken. A page that has not applied the last edit, or one that received more than it applied, proves nothing; it is never a pass.
- The last edit before the kill is in the log where the server said it is.

A run counts only when everybody did all of it:

- Each person and each agent saved something in the last minute, or in the second half of a shorter run.
- Everybody made each edit of the list, with as many cards as the list says, and all were saved. Only what began while everybody had to work counts.
- A timed edit is in time when the server’s answer that saved it reached the page within 250 ms after its planned moment. This is the wire answer, not when the client’s promise resolved. So whatever holds it back counts, a busy crowd too. A refused edit, one without an answer and one that nobody made are not in time.
- A timed edit that the client settled from its log entry, but whose answer never arrived, has no answer and makes the run prove nothing.

The report says how many planned edits of everybody, of the people, of the agents and of the timed people were saved within 250 ms, and each of these four needs 99 of 100. In a tiny run (`--tiny`) the report still gives these numbers, but only completeness is judged: a late answer does not make a tiny run slow.

## Saved, and seen by others

These are four different things, and only the first has a limit:

- **Saved:** from the planned moment until the server says it.
- **Own page has it:** from there until the page of the author has applied the entry to its client state. A page with a core reports what its client has applied, not what arrived on its wire. Applied means the client's confirmed state after the last page of its core's `changes` response was read, inside the client's own turn; it says nothing about what a browser painted on screen.
- **Others see it:** once a second, the report compares what each connection had applied with the head of the log at that moment. The exact time a batch was committed is not recorded, so the lag is given in bounds:
  - **At most:** the moment minus `saved_at` of the oldest entry the connection had not applied. The server assigns `saved_at` before it decides and commits, so it is at or before the commit.
  - **At least:** the moment minus the arrival of the first answer that showed the entry was saved. An answer comes only after the commit.
  - The same bounds are given for how many entries the connection was behind. A simple reader applies as it receives; only a page with a core can have entries received on the wire before its core applied them.

The bounds assume every process uses the same host clock, which does not jump (neither back nor forward): the server’s `saved_at` (it never gives an older time than in the entry before) and the timestamps of the crowd processes. A clock that jumps, or a remote address on another clock, would shift both bounds.

An agent inside the server prints when an edit begins and when it has an answer. So an edit that never gets one is found too.

The planned times of every author end a little before the end of the run (at most 200 ms, less in a shorter run), so a timer that wakes 1 ms late cannot turn a planned edit into one that began after the work.

In the report, “planned until sent” is the wire send for pages and simple readers; for agents inside the server it is not seen and shown as `-`.

“Client settled” is how long after the wire answer the timed client's promise resolved; it can be below zero when the client settled the edit from its entry first. It is reported apart from the server answer, from the own page applied and from what others saw.

`--fault` plants a mistake that the crowd has to find, and the tests play all of them: `drop` and `refuse` in the server on Node, `silent`, `idle` and `small` in an agent, `away` in a viewer, `late` in the reader of the log and in the viewers with a core.

The crowd must confirm that everybody has the last edit within 30 seconds of its answer (10 seconds in a tiny run). If the first check that finds everybody caught up comes too late, the run is incomplete. Only a check that finds somebody behind at or after the deadline counts as evidence of lag. Everybody has to stay connected until the canvases are compared. Whoever loses the connection makes the run prove nothing, also when they catch up. The kill comes after that and does not count.

## How it ends

| Code | It means                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------- |
| 0    | Nothing was lost, and 99 of 100 edits were saved within 250 ms (a tiny run judges none of the times) |
| 1    | Nothing was lost, but it was too slow                                                                |
| 2    | It proves nothing: the crowd itself was too slow, or somebody did less than the list says            |
| 20   | An edit was lost, doubled or changed, or two pages show another canvas                               |

The report names what the run did not have, for example a slow link. Say it with every number that you quote.
