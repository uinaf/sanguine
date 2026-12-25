# @sanguine.build/client

Keeps one open page in step with its server, and keeps each edit on the device until it is settled.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry   | What it has                                                                                 |
| ------- | ------------------------------------------------------------------------------------------- |
| `.`     | `openClient`, the client of one page. The app brings the network, the clock and the storage |
| `/page` | `openPage`, the same with the work that closed pages left on this device                    |
