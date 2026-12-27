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

**Under construction.** There is no installable build yet. Follow the work in [the root issue](https://github.com/uinaf/sanguine/issues/1), and read [the rules](docs/rules.md) for how it keeps everyone's edits safe. [What we promise](docs/promises.md) links each promise to its test and to a mistake that the test caught. Agents write much of the code.

## Known limits

- **"Send again" can store an edit twice after the device went back to an older copy.** The page can offer it for an edit that is already stored, in two cases: a page that is already open took over a closed tab and has not read the log again yet, or the person tried it before and the device could not keep the new edit. The page then shows "not kept" and does not say that the first one is saved. [#39](https://github.com/uinaf/sanguine/issues/39) has to close this.
- **A server opens a canvas from a snapshot, and a page still reads the whole log.** When a page opens from one too, it must still learn after it was set back that its edit is stored. [#40](https://github.com/uinaf/sanguine/issues/40) says what that needs.

## Other commands

From the clone, run one of these. CI runs their tests on Linux with x86-64, and runs most of them once a day on Linux on ARM. They are made for a Mac with Apple silicon too, but no check runs there. On a small Linux, Chromium can miss system packages, and then `pnpm verify` does not start. The message names the command that adds them, and that command needs root.

```sh
pnpm demo    # start the main demo: an agent changes 40 cards, and one click undoes it
pnpm verify  # install everything and run every check, about 5 minutes on 4 cores
pnpm lab     # start the lab: one card that every tab shows, and 40 cards at /board
```

[AGENTS.md](AGENTS.md) has the other commands, and says which check proves which change.

[MIT](LICENSE)
