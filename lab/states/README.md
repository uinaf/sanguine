# Every state on one page

```sh
node lab/states/main.ts    # http://localhost:4100, or PORT
```

It shows each state of `LiveCanvas` and of the components of [the main demo](../../examples/main-demo/README.md) in a frame of its own. `?state=why-offline` shows one alone. It never ships.

- **The server is scripted,** because no real one stays at "sent, and no answer yet". [`src/script.ts`](src/script.ts) builds each message with the types of `proto/`. The client, the core, the hooks and the storage of the browser are the real ones.
- **So a row proves nothing about a room.** Each row names the test in which the real room gets there, or says that there is none: a gap.
- **Four states blink after about 10 seconds:** `before-opening`, `state-saving`, `why-loading` and `why-too_many_unsaved`. The page leaves a server that stays silent for so long, and comes back.
- **A new `why` needs a row** in [`src/states.ts`](src/states.ts), or the types do not fit.

[The test](test/states.test.ts) opens each state alone. It compares the words, presses each button with the keyboard, and looks for words that are cut off at 390 px. What a screen reader says comes from the rules for `aria-live`. No real one has a part in it, and what stands there from the first moment is not asked for.
