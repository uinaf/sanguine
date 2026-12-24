![Skeletons and old computers draw a heart together on one shared sheet.](assets/hero.webp)

# sanguine

Open-source infrastructure for building collaborative canvases that people and agents edit together.

**Under construction.** There is no installable build yet. Follow the work in [the root issue](https://github.com/uinaf/sanguine/issues/1), and read [the rules](docs/rules.md) for how it keeps everyone's edits safe. Agents write much of the code.

## Known limits

- **"Send again" can store an edit twice after the device went back to an older copy.** The page can offer it for an edit that is already stored, in two cases: a page that is already open took over a closed tab and has not read the log again yet, or the person tried it before and the device could not keep the new edit. The page then shows "not kept" and does not say that the first one is saved. [#39](https://github.com/uinaf/sanguine/issues/39) has to close this.
- **Snapshots do not exist yet.** With them, a page that was set back must still learn that its edit is stored. [#40](https://github.com/uinaf/sanguine/issues/40) says what that needs.

## Work on it

Install Node, in the version of [`.node-version`](.node-version), and [pnpm](https://pnpm.io/installation). Then run one of these. It works on Linux and on a Mac with Apple silicon. On a small Linux, Chromium can miss system packages. `pnpm run setup` then names the command that adds them.

```sh
pnpm verify # install everything and run every check
pnpm lab    # start the lab: one card that every tab shows
```

[AGENTS.md](AGENTS.md) has the other commands and says how a change gets in.
