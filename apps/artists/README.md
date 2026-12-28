# Artist Worker trial

Run `pnpm exec vp test apps/artists` after setup. Everything in this package is a local test.
There is no website route, deploy target or remote provider. The listener is on loopback.

The room and artist run in separate workerd Workers with separate SQLite Durable Objects.
The room here is a test double: it grants one trial, validates one line format and records calls
and ink. It cannot establish recovery or undo for the shared Sanguine room.

Each artist object retains one OpenCode host. Only the session of a newly granted trial can use
the tools. The SDK's fetch handler answers a single Chat Completions URL in memory. The API key
is a literal fixture value. Both Workers route other outbound traffic to a local denial Worker.
The test inspects every offered tool list, asks for the unavailable `execute` tool, then tries
both a malformed and a valid path. Finish blocks the SDK's request for a closing message.

Two tests abort the artist before prompting and after a commit. They reopen its persisted
session and check the room's call log for unexpected work. The pressure test intentionally
triggers workerd's memory warning for the artist and checks a human save in the room.

## Build

The workspace overrides apply only to OpenCode 2.6.7. The Worker has no terminal and uses
bundled plugins only. Omitting OpenTUI from the simulation package avoids its native LGPL
libraries. Omitting Arborist, npm configuration and pacote from the utility package removes
the runtime installer and its dependency on CC-BY-3.0 license data. The bundler routes their
dynamic imports to a module that throws. Recheck these imports and licenses on SDK upgrades.
The test uses the platform esbuild binary and the repository's pinned workerd. Neither esbuild
nor the unused native file watcher needs an install script.

The driver reports the minified bundle size and elapsed time from the first local request
until the host is ready. One Linux run measured 9,454,626 bytes (3,223,004 gzip) and 70 ms.
Sampling `VmHWM` every 10 ms for the workerd process during the drawing test gave 249,968 KiB.
That includes the runtime and both Workers. The 128 MiB limit in the test applies separately
to the artist isolate. These local observations do not establish hosted performance.
