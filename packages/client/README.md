# @sanguine.build/client

Keeps one open page in step with its server, and keeps each edit on the device until it is settled.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry   | What it has                                                                                 |
| ------- | ------------------------------------------------------------------------------------------- |
| `.`     | `openClient`, the client of one page. The app brings the network, the clock and the storage |
| `/page` | `openPage`, the same with the work that closed pages left on this device                    |

## One list for all work

`add(work)` takes what a person or an agent asks for. It shows at once, and `add` gives its key when the device has it, too. From then on, `picture().list` has an item with that key, and its `state` says how far the work is. The item stays until your app calls `seen(key)`, also when the work is saved. After a reload, saved work is not in the list any more. While the device still writes, the item has another key.

```ts
const key = await client.add({ kind: "changes", changes });
const item = client.picture().list.find((each) => each.key === key);
```

- **Look at `work.kind`.** It is always `changes` now. An undo and a stop come with [#44](https://github.com/uinaf/sanguine/issues/44).
- **`add` rejects** before the first welcome, when a change is not allowed, and when the device did not keep the work. The list then has the work as `refused` with the reason `not kept`.
- **`isFromBefore`** says that the canvas was restored after the click. It is `false` when the page did not know the history at the click.
- **`picture().you`** is who this page is for the server. It is absent before the first welcome.
