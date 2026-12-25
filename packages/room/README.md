# @sanguine.build/room

Holds the open canvases of one server. It decides edits in groups, stores them, and only then says "saved".

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

`openRooms` is the only entry. The host brings the journal, the clock, the connections and `nextTurn`. That lets it read its other connections before the room goes on with a busy one. It also brings `newMark`, eight random bytes from a secure source. The room gives them to a page and gets them back, so it knows what arrived ([W5](../../docs/rules.md)). At most 32 KiB are on their way to a page that has not confirmed them, and 1 MiB while it opens the canvas. Answers to its edits come on top, at most 64. 16 pages have the larger one at once. A host with less memory gives smaller numbers in `windows`. A page that is silent for 10 seconds has to connect again. It needs Node 24.15 or newer, but not 25.0 to 25.7.

With `snapshots`, the room also takes snapshots of a canvas ([P1, P2, P7](../../docs/rules.md)). The host brings their journal and a check that runs in another core, such as [`@sanguine.build/checker`](../checker/README.md). One canvas of a server takes or checks at a time. The room looks only after it has stored edits, so an opening and a quiet canvas cost nothing. After a failure it waits at least 1 minute, then 2, up to an hour, and `report` hears of each kind of failure once. After two wrong ones it takes no more until the operator calls `allowSnapshots` of the journal. It sees that within a minute, with the next stored edit. No canvas opens from a snapshot yet ([#41](https://github.com/uinaf/sanguine/issues/41)).
