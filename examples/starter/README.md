# Sanguine starter

A canvas with cards that you and an agent change at the same time. The agent is a script, so you need no account, no key and no Docker.

```sh
npm install
npm start
```

Open <http://localhost:4000>, add the cards and press **Move every task one week later**. Change a title while the agent works. Open a second tab to see both.

**The packages are not on npm yet,** so `npm install` works only inside [our repository](https://github.com/uinaf/sanguine) for now.

## Where to begin

| You want to                        | Change                                   |
| ---------------------------------- | ---------------------------------------- |
| Give a card another field          | `plan.ts`, then `page/TaskCard.tsx`      |
| Let the agent do something else    | `planner.ts`, also with a model of yours |
| Change what stands above the cards | `page/Bar.tsx`                           |

- **Ctrl+C stops it.** Your cards are in `.sanguine/canvas.db`, and they are there at the next start. Delete the folder `.sanguine` to begin with an empty canvas.
- **Give a new field a value in `defaults`.** Without it, the cards that you have do not fit any more and are not shown.
- **You cannot stop the agent or undo its work yet.** Both come with [#44](https://github.com/uinaf/sanguine/issues/44) and [#46](https://github.com/uinaf/sanguine/issues/46).
- **It is for your own computer.** There is no login, and the server answers only to this computer.
