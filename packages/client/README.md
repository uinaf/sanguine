# @sanguine.build/client

Keeps one open page in step with its server, and keeps each edit on the device until it is settled.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry     | What it has                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `.`       | `openClient`, the client of one page. The app brings the network, the clock and the storage                                     |
| `/page`   | `openPage`, the same with the work that closed pages left on this device                                                        |
| `/canvas` | The type `OpenCanvas`: `get`, `list` and `leftOut`, in the words of a definition from `@sanguine.build/core/define`             |
| `/agent`  | `defineAgent`, an agent with the canvas that it works on                                                                        |
| `/inside` | `openOn`, the client of one canvas as an `OpenCanvas`, with `loaded`, `subscribe` and `saveState`. For our own hooks and server |

- **An empty list says nothing before `loaded`.** Wait for it before an agent starts, or the agent takes a full canvas for an empty one. When the network never comes, close the canvas: `loaded` then rejects.
- **After that, look at `leftOut()` too.** It counts the saved nodes that do not fit the definition. `list` and `get` do not show them.

## One list for all work

`add(work)` takes what a person or an agent asks for. It shows at once, and `add` gives its key when the device has it, too. From then on, `picture().list` has an item with that key, and its `state` says how far the work is. The item stays until your app calls `seen(key)`, also when the work is saved. A reload can take saved work off the list. While the device still writes, the item has another key.

```ts
const key = await client.add({ kind: "changes", changes });
const item = client.picture().list.find((each) => each.key === key);
```

- **Look at `work.kind`.** It is always `changes` now. An undo and a stop come with [#44](https://github.com/uinaf/sanguine/issues/44).
- **`add` rejects** before the first welcome, when a change is not allowed, and when the device did not keep the work. The list then has the work as `refused` with the reason `not kept`.
- **`isFromBefore`** says that the canvas was restored after the click. It is `false` when the page did not know the history at the click.
- **`picture().tooOld` is `page`** when the server has a newer protocol. The page stops trying and never reloads by itself, so ask the person to reload it. Its open work stays on the device and goes out after that. Do not offer the reload while an item is at the step `keeping` or `refused` as `not kept`, because only the page has it. With `openOn` this is `saveState().why`, which is `page_too_old`.
- **It is `server`** when the server has the older protocol. The page goes on trying.
- **`picture().you`** is who this page is for the server. It is absent before the first welcome.
