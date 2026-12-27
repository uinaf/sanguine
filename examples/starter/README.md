# Sanguine starter

A canvas with cards that you and an agent change at the same time. The agent is a script, so you need no account, no key and no Docker.

**The packages are not on npm yet,** so for now it starts only inside our repository. You need [Node](https://nodejs.org), in the version of [`.node-version`](https://github.com/uinaf/sanguine/blob/main/.node-version), and [pnpm](https://pnpm.io/installation):

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm starter
```

The first start takes longer, because it installs and builds everything. Later, a copy of this folder needs only `npm install` and `npm start`.

## The first shared edit

1. Open <http://localhost:4000> in two tabs of the same browser profile. Both tabs are the same person, `you`.
2. Press **Add 12 cards** in one tab. Press **+** on a card to change its week in one tab. Wait until that tab says **Saved**, then look at the other tab. It shows the same week.
3. Press **Move every task one week later**. When the run finishes, change the week of another card in the other tab and wait for **Saved**. Both tabs show both changes.
4. Press **Undo** beside the planner's run. Both tabs show the planner's weeks back, your week stays, and the run lists the card that stayed. **Undo** is final: you cannot take it back.
5. Press Ctrl+C in the terminal. Start again with `pnpm starter`. Every saved card is there, and the planner does not go on by itself.

Both tabs share the same first 12 cards, even if both add them while offline.

## Where each part lives

| Part                              | File and reference                                                                                                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The card and canvas definition    | [`plan.ts`](plan.ts), [`@sanguine.build/core`](https://github.com/uinaf/sanguine/blob/main/packages/core/README.md)                                                                           |
| The server and the scripted agent | [`server.ts`](server.ts), [`planner.ts`](planner.ts), [`@sanguine.build/server`](https://github.com/uinaf/sanguine/blob/main/packages/server/README.md#agents)                                |
| The React binding                 | [`page/main.tsx`](page/main.tsx), [`page/TaskCard.tsx`](page/TaskCard.tsx), [`@sanguine.build/react`](https://github.com/uinaf/sanguine/blob/main/packages/react/README.md)                   |
| Making an edit                    | [`page/TaskCard.tsx`](page/TaskCard.tsx), [Saving a change](https://github.com/uinaf/sanguine/blob/main/packages/client/README.md#saving-a-change)                                            |
| Save state and unsaved work       | [`page/Bar.tsx`](page/Bar.tsx), [`page/Unsaved.tsx`](page/Unsaved.tsx), [What was not saved](https://github.com/uinaf/sanguine/blob/main/packages/react/README.md#what-was-not-saved)         |
| Runs, Stop and Undo               | [`page/Runs.tsx`](page/Runs.tsx), [Stopping and undoing the work of an agent](https://github.com/uinaf/sanguine/blob/main/packages/react/README.md#stopping-and-undoing-the-work-of-an-agent) |

Links to repository files use GitHub, so they also work in a copied starter folder outside the checkout.

## Limits you will see

- **Undo puts back only changed fields.** A run that moved, created or removed a node cannot be undone yet. The server refuses the whole undo, and the page says to put it back by hand ([#46](https://github.com/uinaf/sanguine/issues/46)). An undo is one entry: at most 2,034 objects with one short field each fit today, so undoing 10,000 changes waits for the same issue.
- **"Send again" can store an edit twice when the page says a change may be saved.** Nobody can tell whether the old change was saved, so the page sends it as a new edit with a new id. Making the change again by hand also makes a new edit, and both can store it twice. After the device went back to an older copy, the page can also offer "Send again" for an edit that is already saved in two cases: an open tab took over a closed tab and has not read the log again yet, or the person tried it before and the device could not keep the new edit. The page then shows "not kept" and does not say that the first one is saved ([#39](https://github.com/uinaf/sanguine/issues/39)).
- **The page does not send or show live drags yet.** The server can relay drags from a client that sends them, and its tests cover that relay (W9 in [the rules](https://github.com/uinaf/sanguine/blob/main/docs/rules.md#10-not-proven-yet)). The starter has no drag.
- **Agent discovery assumes one origin.** The page finds and starts agents by fetching `/sanguine/agents` on its own origin. The page and the server must share an origin, as `startLocalServer` does.
- **The starter does not hold cards.** While you type a title, the agent can change the same card. See how [the demo holds a card](https://github.com/uinaf/sanguine/blob/main/examples/main-demo/page/TaskCard.tsx) and [its planner retries](https://github.com/uinaf/sanguine/blob/main/examples/main-demo/planner.ts).
- **It is for your own computer.** There is no login, and the server answers only to this computer.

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

## What proves it

[tools/pack/test/starter.test.ts](https://github.com/uinaf/sanguine/blob/main/tools/pack/test/starter.test.ts) copies this folder into an empty folder, installs the packed packages and runs the two-tab edit, planner and undo in a real browser. A deliberate break that drops an update must fail it ([the break](https://github.com/uinaf/sanguine/blob/main/lab/guard/breaks/the-other-tab-gets-no-update.patch)). The guide example is the same one to use in the docs ([#105](https://github.com/uinaf/sanguine/issues/105)).
