# Sanguine starter

A canvas with cards that you and an agent change at the same time. The agent is a script, so you need no account, no key and no Docker.

**The packages are not on npm yet,** so for now it starts only inside our repository. You need [Node](https://nodejs.org), in the version of [`.node-version`](https://github.com/uinaf/sanguine/blob/main/.node-version), and [pnpm](https://pnpm.io/installation):

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm starter
```

The first start takes longer, because it installs and builds everything. Later, a copy of this folder will need only `npm install` and `npm start`.

Open <http://localhost:4000>, add the cards and press **Move every task one week later**. When the agent has finished, change a week, and then press **Undo**: your change stays. Open a second tab to see both. Add cards in one tab only to avoid [duplicate sets](https://github.com/uinaf/sanguine/issues/617).

## Use Effect instead

The default starter uses Promises and installs no Effect. Once the packages are on npm, start with a fresh copy of this folder.

Copy `plan.ts`, `planner.ts` and `server.ts` from `effect` into the top folder of your copy. Replace the three files with the same names. In that top folder, run:

```sh
npm install @sanguine.build/effect "effect@^4.2.0"
npm start
```

The same React page opens the Promise client with the Effect definitions.

## Where to begin

| You want to                               | Change                                   |
| ----------------------------------------- | ---------------------------------------- |
| Give a card another field                 | `plan.ts`, then `page/TaskCard.tsx`      |
| Let the agent do something else           | `planner.ts`, also with a model of yours |
| Change what stands above the cards        | `page/Bar.tsx`                           |
| Show the work of the agent in another way | `page/Runs.tsx`                          |

- **Ctrl+C stops it.** Your cards are in `.sanguine/canvas.db` at the next start. To start over, copy any unsaved edits first. Stop the server and move the whole `.sanguine` folder aside. Use a fresh browser profile so old edits cannot reach the new canvas.
- **Give a new field a value in `defaults`.** Without it, the cards that you have do not fit any more and are not shown.
- **An undo is final.** You cannot take it back. It leaves alone what somebody changed after the agent.
- **The starter does not hold cards.** While you type a title, the agent can change the same card. See how [the demo holds a card](../main-demo/page/TaskCard.tsx) and [its planner retries](../main-demo/planner.ts).
- **It is for your own computer.** There is no login, and the server answers only to this computer.
