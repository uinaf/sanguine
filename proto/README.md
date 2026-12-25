# @sanguine.build/proto

The messages between a page and its server, and the entries that a log keeps, with their limits.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry             | What it has                                                       |
| ----------------- | ----------------------------------------------------------------- |
| `/v1`             | The types, the limits, and a reader and a writer for each message |
| `/v1/open`        | Opens a message from the server, compressed or not                |
| `/v1/parts`       | Reads and writes parts of a message                               |
| `/v1/schema.json` | The same messages as JSON Schema                                  |
