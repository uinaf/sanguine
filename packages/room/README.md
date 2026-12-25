# @sanguine.build/room

Holds the open canvases of one server. It decides edits in groups, stores them, and only then says "saved".

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

`openRooms` is the only entry. The host brings the journal, the clock, the connections and `nextTurn`. That lets it read its other connections before the room goes on with a busy one. It needs Node 24.15 or newer, but not 25.0 to 25.7.
