![Skeletons and old computers draw a heart together on one shared sheet.](assets/hero.webp)

# sanguine

Open-source infrastructure for building collaborative canvases that people and agents edit together.

**Try the starter.** Change cards while a script moves them. Undo the script’s work and see which changes stay. You need no account, key or Docker.

You need [Node](https://nodejs.org), in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). In a new clone:

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm starter
```

The first start takes longer, because it installs and builds everything. [The starter guide](examples/starter/README.md) shows what to try.

**Try the board.** Move cards and draw together while a script organizes the cards. [The board guide](examples/board/README.md) shows what to try.

**Under construction.** There is no installable build yet. To build an app, start with [the starter](examples/starter/README.md) and the README in each package under [`packages/`](packages/). Follow the work in [the root issue](https://github.com/uinaf/sanguine/issues/1). [The rules](docs/rules.md) and [what we promise](docs/promises.md) are for people who change or audit Sanguine; the promises page links each promise to its test and to a mistake that the test caught, and names every rule that is partly built, not built or a definition without a separate test. [CI](.github/workflows/ci.yml) runs the quick checks on each change. [The full checks](.github/workflows/full.yml) run all of `pnpm verify` and the deliberate breaks after merges to main and before each release, and [the daily workflow](.github/workflows/daily.yml) runs longer searches and tests other browsers and platforms. [AGENTS.md](AGENTS.md#which-check-proves-which-change) maps each change to its check. Agents write much of the code.

## Known limits

- **Undo puts back what the run changed, and keeps what somebody else changed later.** It brings back nodes that the run deleted, moves nodes home, and removes nodes that the run made when nobody else changed them, holds them or put anything inside. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items, and an edit that would make a run full is refused with `run_full`, so every saved run can be undone.
- **"Send again" can store an edit twice.** When the page cannot tell whether an edit was saved, it starts a new edit with a new id. Making the change again by hand is a manual resubmission and can also store it twice. After the device went back to an older copy, the page can also offer "Send again" for an edit that is already stored, in two cases: a page that is already open took over a closed tab and has not read the log again yet, or the person tried it before and the device could not keep the new edit. The page then shows "not kept" and does not say that the first one is saved. [#39](https://github.com/uinaf/sanguine/issues/39) has to close this.
- **Live drags work in shared drawings.** Other people can see up to 32 marks move together before the drop. A larger selection moves on their screens when the edit arrives. The board and the main demo still show only the drop for cards (W9 in [the rules](docs/rules.md#10-not-proven-yet)).
- **Cloudflare is tested only in local `workerd` today.** An early version was tried once on a real account, and those measurements are labelled where they appear. The current version has not been run on a real account ([#75](https://github.com/uinaf/sanguine/issues/75)).
- **Agent discovery assumes one origin.** The page fetches `/sanguine/agents` on its own origin, so a separate front-end origin cannot discover or start agents without a same-origin route.
- **A server opens a canvas from a snapshot, and a page still reads the whole log.** When a page opens from one too, it must still learn after it was set back that its edit is stored. [#40](https://github.com/uinaf/sanguine/issues/40) says what that needs.

## Other commands

From the clone, run one of these. CI runs their tests on Linux with x86-64, and runs most of them once a day on Linux on ARM. They are made for a Mac with Apple silicon too, but no check runs there. On a small Linux, Chromium can miss system packages, and then `pnpm verify` does not start. The message names the command that adds them, and that command needs root.

```sh
pnpm demo    # start the main demo: an agent changes 40 cards, and one click undoes it
pnpm board   # start the board: cards and ink that people and an agent change together
pnpm verify  # install everything and run every check, about 5 minutes on 4 cores
pnpm lab     # start the lab: one card that every tab shows, and 40 cards at /board
```

[AGENTS.md](AGENTS.md) has the other commands, and says which check proves which change.

[MIT](LICENSE)
