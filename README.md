![Skeletons and old computers draw a heart together on one shared sheet.](assets/hero.webp)

# sanguine

Open-source infrastructure for building collaborative canvases that people and agents edit together.

**Under construction.** There is no installable build yet. Follow the work in [the root issue](https://github.com/uinaf/sanguine/issues/1), and read [the rules](docs/rules.md) for how it keeps everyone's edits safe. Agents write much of the code.

## Work on it

Install Node, in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). Then run one of these. CI proves both on Linux with x86-64. They are made for Linux on ARM and a Mac with Apple silicon too, but no check runs there. On a small Linux, Chromium can miss system packages, and then neither starts. The message names the command that adds them, and that command needs root.

```sh
pnpm verify # install everything and run every check, about 5 minutes on 4 cores
pnpm lab    # start the lab: one card that every tab shows
```

[AGENTS.md](AGENTS.md) has the other commands and says how a change gets in.
