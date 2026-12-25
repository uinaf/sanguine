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
