# @sanguine.build/core

Decides edits on the server and previews them in the page. It knows no clock, network or disk.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry        | What it has                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `.`          | `openCore` takes the compiled module and gives one canvas                                                        |
| `/core.wasm` | The module, not compressed. Send it to a browser with brotli or gzip, which makes it three to four times smaller |

What each input does is in [the specification](https://github.com/uinaf/sanguine/blob/main/model/SPEC.md).
