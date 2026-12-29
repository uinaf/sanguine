# Artist Worker trial

Run `pnpm exec vp test apps/artists` after setup. The Worker trial listens on loopback.
There is no website route, deploy target or remote provider.

`openWorkerdArtist` in `src/workerd.ts` creates the OpenCode host. Call it once inside
`blockConcurrencyWhile` with the object's storage, system instructions, a trusted room callback
and an OpenAI-compatible provider (`baseURL`, `model`, `send`). The SDK has no default outbound
transport here. `test/artist.ts` supplies the isolated fixture, its placeholder key and the
crash probes. `src/local.ts` runs the separate procedural rehearsal without OpenCode.

Call `run({ grant, expiresAt, signal }, text)` with a room-issued grant and an absolute deadline
in milliseconds. It returns true only after the room confirms `finish`. The room callback gets
the grant, deadline, session ID and cancellation signal on each call. `model` requires `allowed`;
Each tool call carries the OpenCode message and call IDs alongside the session ID. Use all three
within the room grant to identify a repeated operation. `draw` builds `ink` from validated
endpoints and a color. The room must check authority at commit and refuse stale work.
Cancellation cannot retract an already delivered write. This adapter does not provide durable
run fencing, receipt reconciliation or an automatic switch to procedural drawing.

Only the local host can admit a verified visitor to the procedural rehearsal. Its membership
and artist reservations disappear on restart. The visitor reserves blank nodes before the
artist writes ink because only field changes support run undo. `done` means the worker
exited. Check the room's run state to learn what was saved.

The room and artist run in separate workerd Workers with separate SQLite Durable Objects.
The room here is a test double: it grants one trial, validates one line format and records calls
and ink. It cannot establish recovery or undo for the shared Sanguine room.

Each artist object retains one OpenCode host. Only the session of a newly granted trial can use
the tools. The SDK's fetch handler answers a single Chat Completions URL in memory. The API key
is a literal fixture value. Each Durable Object also makes a global `fetch` to a loopback URL.
The test requires the local denial Worker's 403 and a message naming that exact URL.
The test inspects every offered tool list, asks for the unavailable `execute` tool, then tries
both a malformed and a valid path. Finish blocks the SDK's request for a closing message.

An abort before the first prompt leaves an idle session. A second test aborts after the room
commits the feather but before the tool replies. The room saves a human stroke. On restart,
OpenCode tries to continue the turn in the background. `sessions.wait` can return before
OpenCode registers that work, so the test first waits for the SDK's request
with the interrupted `draw` result (`call4`) and checks that the artist refused it with a 403.
The driver's 15-second request timeout bounds the wait. The room must see no further model
or tool calls and retain both strokes exactly once. The pressure test intentionally triggers
workerd's memory warning for the artist and checks a human save in the room.

## Build

The Worker uses the workspace version of `valibot`. Tests use `vite-plus` from the workspace root. Workspace installs, including
the website workflow, also pull in OpenCode and its platform packages. The shared lockfile
resolves Astro's `unstorage` with the optional `aws4fetch@1.0.20` peer brought in by OpenCode.
Adding `esbuild@0.28.2` for this trial also satisfies the optional `esbuild` peer of
`@voidzero-dev/vite-plus-core` across the workspace.

The workspace overrides target OpenCode 2.6.7. The Worker has no terminal and uses
bundled plugins only. Omitting OpenTUI from the simulation package avoids its native LGPL
libraries. Omitting Arborist, npm configuration and pacote from the utility package removes
the runtime installer and its dependency on CC-BY-3.0 license data. The bundler routes their
dynamic imports to a module that throws. Recheck these imports and licenses on SDK upgrades.
The test uses the platform esbuild binary and the repository's pinned workerd. Neither esbuild
nor the unused native file watcher needs an install script.

The driver reports the minified bundle size and elapsed time from the first local request
until the host is ready. Two local Linux runs gave these results:

| Revision                                 | Minified bytes | Gzip bytes | First ready response |
| ---------------------------------------- | -------------: | ---------: | -------------------: |
| `8d597731c` (initial trial)              |      9,454,626 |  3,223,004 |                70 ms |
| `c4b285877` (replay and outbound checks) |      9,455,372 |  3,223,182 |                52 ms |

Only the initial trial has a memory measurement. Sampling `VmHWM` every 10 ms during the
drawing test gave 249,968 KiB for the workerd process, including the runtime and both Workers.
The 128 MiB limit in the test applies separately to the artist isolate. These local observations
do not establish hosted performance.
