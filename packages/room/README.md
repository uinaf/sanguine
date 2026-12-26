# @sanguine.build/room

Holds the open canvases of one server. It decides edits in groups, stores them, and only then says "saved".

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

`openRooms` is the only entry. The host brings the journal, the clock, the connections and `nextTurn`. That lets it read its other connections before the room goes on with a busy one. It also brings `newMark`, eight random bytes from a secure source. The room gives them to a page and gets them back, so it knows what arrived ([W5](../../docs/rules.md)). At most 32 KiB are on their way to a page that has not confirmed them, and 1 MiB while it opens the canvas. Answers to its edits come on top, at most 64. 16 pages have the larger one at once. A host with less memory gives smaller numbers in `windows` and `memory`. `smallHost` has both for one canvas in 128 MB, and `coreBytes` for `openCore`. A page that is silent for 10 seconds has to connect again. It needs Node 24.15 or newer, but not 25.0 to 25.7.

**While its claim is not sure, a room is quiet** ([O3, O7](../../docs/rules.md)). `Kept.mayShow` of the host decides that, and the room asks it right before each message. A quiet room keeps its connections, goes on saving and tells a page after 2 seconds why its edits wait. After 30 seconds it sends its pages away, and it speaks again as soon as the claim is extended.

**For an app that drags more, turn `dragBytes` in [`src/budget.ts`](src/budget.ts).** It is what all drags of one round (60 ms) may send to one reader. 8 KiB are 32 small objects, so a step of 100 objects takes four rounds, or about 240 ms. With 16 KiB it takes two. The window has to grow with it, because an edit must still fit behind a full round: `windows.bytes` then needs 38,144 or more, and the room refuses a smaller one when it starts. Above 112 connections `dragRoomBytes` is the smaller limit, 896 KiB for all readers together. A higher one costs the server time in each round. The host cannot set these two yet.

**When a saved entry stops the core, the canvas can only be read** ([R4](../../docs/rules.md)), and `report` names the entry. After the repair, open it again. The pages connect again by themselves:

```ts
process.on("SIGHUP", () => void rooms.reopen("Plan"));
```

With `snapshots`, the room also takes snapshots of a canvas ([P1, P2, P7](../../docs/rules.md)). The host brings their journal and a check that runs in another core, such as [`@sanguine.build/checker`](../checker/README.md). One canvas of a server takes or checks at a time. Below the log limit, stored edits trigger this work. After a failure the default pause doubles from one minute up to an hour. The host can supply its own pause. `report` hears of each kind of failure once. After two wrong verdicts the room takes no more snapshots until the operator calls `allowSnapshots` of the journal.

When the entries or bytes since the newest checked snapshot reach `longestLog`, new edits wait until a checked snapshot brings the log below both thresholds ([P11](../../docs/rules.md)). Stop and undo can take the log past either threshold. The first waiting edit requests a snapshot. While edits wait, the room caps the pause after a failure at one minute. It can still wait for another canvas to release the shared place or for storage. `note` hears when saving resumes.
