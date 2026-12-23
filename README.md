![Skeletons and old computers draw a heart together on one shared sheet.](assets/hero.webp)

# sanguine

Open-source infrastructure for building collaborative canvases that people and agents edit together.

**Under construction.** There is no installable build yet. Follow the work in [the root issue](https://github.com/uinaf/sanguine/issues/1), and read [the rules](docs/rules.md) for how it keeps everyone's edits safe. Agents write much of the code.

## Work on it

Install Node, in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). Then run one of these. It works on Linux and on a Mac with Apple silicon. On a small Linux, Chromium can miss system packages. `pnpm run doctor` then names the command that adds them.

```sh
pnpm verify # install everything and run every check
pnpm lab    # start the lab, only a placeholder page for now
```

[AGENTS.md](AGENTS.md) has the other commands and says how a change gets in.
