# The main demo

An agent changes 40 cards and a person changes five of them. The server can be killed and come back, and one click undoes the work of the agent, keeps the five and lists them.

You need [Node](https://nodejs.org), in the version of [`.node-version`](../../.node-version), and [pnpm](https://pnpm.io/installation):

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm demo
```

The first start takes longer, because it installs and builds everything. It uses only the public packages, on SQLite.

Press Tab to focus a card. Each arrow key moves it 10 pixels. Tab again to edit the title, then again to choose a week. Enter saves the title. Escape discards your typing.

1. Open <http://localhost:4000> in two tabs. Press **Add 40 cards**. Both tabs share the same first 40 cards, even if both add them while offline.
2. Press **Move every task one week later**. Wait until it has finished. That takes about three seconds. Then choose another week for five cards in the second tab.
3. Press **Undo** beside the work of the agent. Its changes go back, your five weeks stay, and the page lists them. Undo puts back everything the run changed, including created, moved and deleted cards, and keeps what somebody else changed later. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items; an edit that would make a run full is refused with `run_full`, so every saved run can be undone.
4. Ask the agent again, and stop the server with Ctrl+C while it works. Ctrl+C is a planned stop: the agent is told to stop, and its run ends as stopped. Start it with `pnpm demo`: every saved card is there, and the agent does not go on by itself. If the server is killed with `kill -9` while the agent works instead, its run stays open, and Stop or Undo on the page still ends it.

The agent skips a card if somebody changes its week between the read and the edit. While you type a title or drag a card with the mouse, the agent waits for that card. A drag here is a local preview; the move is saved on drop, and the page does not send or display live drags from other tabs yet (W9 in [the rules](../../docs/rules.md#10-not-proven-yet)). After three attempts the agent skips the card. The terminal lists skipped cards when the run ends. On a touch screen the browser can scroll and cancel the drag.

The known limits of saving and undo, such as "Send again" after the device went back to an older copy, are in [the README](../../README.md#known-limits).

**To start over**, copy any unsaved edits first. With SQLite, stop the server and move the whole `examples/main-demo/.sanguine` folder aside. With Postgres, point `DATABASE_URL` at a fresh database. Cloudflare tests use temporary storage. Resetting the server leaves browser data intact. Use a fresh browser profile to avoid sending old edits to the new canvas.

Everybody who opens the page is you. Another person would appear with an id and no name, until passes come ([#47](https://github.com/uinaf/sanguine/issues/47)).

After a change in the code, reload the page. For a change in the canvas, the agent or the server, start the server again. The page does not reload itself, so that you can see it live through a server that stops.

## With Effect, and on Postgres

These start in this folder, after the first `pnpm demo`:

| Command                                               | SDK     | Store                  |
| ----------------------------------------------------- | ------- | ---------------------- |
| `npm start`                                           | Promise | SQLite, as `pnpm demo` |
| `npm run effect`                                      | Effect  | SQLite                 |
| `DATABASE_URL=postgres://... npm run postgres`        | Promise | A Postgres of your own |
| `DATABASE_URL=postgres://... npm run effect:postgres` | Effect  | A Postgres of your own |

With Effect, the canvas, the agent and the server are in [`effect/`](effect), and the page is the same.

## On Cloudflare

[`cloudflare.ts`](cloudflare.ts) is the Worker of the demo, and [`effect/cloudflare.ts`](effect/cloudflare.ts) is the one with Effect. No command here starts them: the tests run both in `workerd`, the server that Cloudflare publishes. [The package](../../packages/cloudflare/README.md) says which settings a Worker needs, and what is still missing. **Do not deploy them as they are.** Everybody who has the address would be you, and could change everything.

## What proves it

[`test/steps.ts`](test/steps.ts) plays all nine steps in two real tabs, and [`test/kill.test.ts`](test/kill.test.ts) kills the server with `kill -9` in the middle of the agent's work. [`test/commits.test.ts`](test/commits.test.ts) kills it before, during and after every single commit, without a browser. Each day, [`test/seeds.ts`](test/seeds.ts) does that in 200 random stories for each pair.

The nine steps and the kill run with both SDKs, on SQLite, on Postgres and on Cloudflare. On Cloudflare a kill ends the process of `workerd`, and with it the object. To see it yourself, in a new clone:

```sh
pnpm install
pnpm run setup
pnpm exec vp run @sanguine.build/blood#build
pnpm exec vp test run examples/main-demo -t "on Cloudflare"
```

Each step compares what both tabs show with what the log has, and a second program reads the log: [the model](../../model/README.md), which shares no code with the server. Not everything runs on Cloudflare:

- **A kill at every single commit** runs with the Promise SDK on SQLite. Each other pair has the kill before, during and after the undo.
- **What a person holds** is tested here on SQLite, and in `packages/cloudflare` for the object.
- **What one page does alone,** and two people with names, runs once, on SQLite.
- **A card that Ann changes while the agent saves it** needs a database outside of the server, so it runs on Postgres.
