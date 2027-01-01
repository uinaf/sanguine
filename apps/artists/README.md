# Artist Worker

This package runs OpenCode inside a Durable Object, so that a model can draw in a room. It has no
website route, no deployment and no provider of its own. The tests answer for the model from
[a fixed script](test/provider.ts). No model takes part in them.

```sh
pnpm exec vp test apps/artists lab/test/artist.test.ts
```

## Use it

Call `openWorkerdArtist` from `@sanguine.build/artists/workerd` once, inside `blockConcurrencyWhile`.
It takes the storage of the object, the system instructions, a `room` callback and a provider that
speaks the OpenAI protocol (`baseURL`, `model`, `send`). OpenCode gets a `fetch` that passes only the
model requests of a live run to `send` and answers all others with a 403.

That covers only code that uses this `fetch`. The global `fetch` of the Worker stays open, and this
package cannot close it. The denied tools do not close it either: they limit what the model can ask
for, not what the code in the Worker can reach. So the host that you deploy to must block it too.

- In workerd, set `globalOutbound` to a Worker that refuses every request, as
  [the test server](test/server.ts) does. Give `send` and `room` a binding each for what they need.
- On another host, find the setting that does the same. Before you add a real key, check there that a
  global `fetch` from this Worker fails. The tests here prove it only for local workerd.

Then call `run({ grant, expiresAt, signal }, text)`. The room issues the grant, and `expiresAt` is a
time in milliseconds. One run works at a time. It answers `true` only after the room confirmed
`finish`.

The model has four tools: `observe`, `inspect`, `draw` and `finish`. `draw` takes 2 to 24 points and
makes one path through all of them. A turn of more than 100 degrees stays pointed.

One drawing has at most 12 model steps, and OpenCode runs no tools on the last one. With one call per
reply, 11 calls are left: `observe`, nine strokes and `finish`. Each `inspect` and each refused call
takes one of them. The number of strokes belongs to your room, which names it in its answer to
`observe`. This package does not check it. So allow at most nine, and fewer to leave room for mistakes.
Without `finish`, `run` answers `false`, the saved strokes stay, and the grant stays open in your room.

## What the room must do

The callback gets each tool call, and `model` before each request to the provider. `model` needs
the answer `allowed`. The answers `disabled` and `denied` end the run, and so does an error.

- Check the grant again when you save. A cancelled run cannot take back a write that already left.
- Use the grant, `sessionID`, `messageID` and `callID` together as the name of an operation. Save a
  repeated operation once, and refuse it when its content changed.

After a restart, OpenCode tries to continue an interrupted session. The artist refuses its requests,
because only a new `run` opens the tools. It does not resume a drawing, and it does not look up
whether a save with a lost answer arrived. Old sessions stay in the storage of the object.

## Dependencies

The overrides in `pnpm-workspace.yaml` belong to the OpenCode version in [`package.json`](package.json). They leave out OpenTUI with its
LGPL libraries, and the package installer with its CC-BY-3.0 data. A bundler must send the imports
of `@npmcli/arborist`, `@npmcli/config` and `pacote` to a module that throws, as
[the test server](test/server.ts) does. Check these imports and licenses again with each new version.
