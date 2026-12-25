# @sanguine.build/proto

The messages between a page and its server, and the entries that a log keeps, with their limits.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry             | What it has                                                       |
| ----------------- | ----------------------------------------------------------------- |
| `/v1`             | The types, the limits, and a reader and a writer for each message |
| `/v1/json`        | Reads and writes the same messages as JSON                        |
| `/v1/open`        | Opens a message from the server, compressed or not                |
| `/v1/pack`        | Packs a part of a snapshot, and unpacks it up to its limit        |
| `/v1/parts`       | Reads and writes parts of a message                               |
| `/v1/schema.json` | The same messages as JSON Schema                                  |

## Messages as JSON

```ts
import { readEditJson, writeEditJson } from "@sanguine.build/proto/v1/json";

const read = readEditJson(JSON.parse(text));

if (!read.ok) {
  console.log(read.refusal); // { reason: "too_long", path: ["changes", 0, "kind", "value", "objectId"] }
}
```

- **It takes what `JSON.parse` gave,** and never throws for a wrong message.
- **A key that the protocol lacks is refused,** with the path of that key.
- **A limit of the whole message has no exact place.** Then `path` ends at that message, and `field` has the name that the codec gives.
- **The writer refuses what the codec refuses.** Bytes are base64.
- It needs no other package. A page that does not import it does not load it.
