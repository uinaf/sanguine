# Sanguine starter

A canvas with cards that you and an agent change at the same time. The agent is a script, so you need no account, no key and no Docker.

**From a clone.** Use this path with the public npm registry. The Sanguine packages are not published there yet. You need [Node](https://nodejs.org), in the version of [`.node-version`](https://github.com/uinaf/sanguine/blob/main/.node-version), and [pnpm](https://pnpm.io/installation):

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm starter
```

The first start takes longer, because it installs and builds everything.

**From a copy of the starter.** Use this path if your npm registry already has the Sanguine packages. In the folder with `server.ts` and `package.json`, use a Node version from the `engines` field of [the journal package](https://github.com/uinaf/sanguine/blob/main/packages/journal/package.json):

```sh
npm install
npm start
```

## The first shared edit

1. Wait for `Canvas "plan"` in the terminal. Leave it running. Open the address on that line (normally <http://localhost:4000>) in two tabs of the same browser profile. Both tabs act as the same person, shown as `you` in the run history.
2. When you see **No cards yet**, press **Add 12 cards** in the first tab. Wait for both tabs to show the cards. **Talk to five customers** starts at week 1 and **Sketch the first screen** at week 2. Press **+** once on **Talk to five customers**. Wait for **Saved** beside **Plan**. Both tabs should show week 2 for that card without a refresh.
3. In the first tab, press **Move every task one week later**. Even if **Undo** appears, wait for the **Pretend planner** run to say **Finished** in both tabs. The “at work” message can take a moment to clear. Both cards now show week 3.
4. In the second tab, press **+** on **Sketch the first screen**. Wait for **Saved**. Check both tabs: **Talk to five customers** shows week 3 and **Sketch the first screen** shows week 4.
5. In the first tab, press **Undo** beside the run. **Undo** is final. Both tabs say **Its changes to 11 cards are undone**. **Talk to five customers** returns to week 2. **Sketch the first screen** stays at week 4 because you changed it after the planner. Look directly below the run for **Sketch the first screen: week 4, by you**.
6. Press Ctrl+C in the terminal. The tabs lose their connection while the server is stopped. When the prompt returns, restart in the same folder with `npm start` in a copy or `pnpm starter` in a clone. Wait for the address and reload both tabs. Check for all 12 cards, weeks 2 and 4, and the undone run. Open the address in a fresh browser profile to check that the server saved them.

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

- **Undo puts back everything the run changed, and keeps what somebody else changed later.** It also brings back deleted nodes and removes nodes that the run made. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items; an edit that would make a run full is refused with `run_full`, so every saved run can be undone.
- **"Send again" can store an edit twice when the page says a change may be saved.** Nobody can tell whether the old change was saved, so the page sends it as a new edit with a new id. Making the change again by hand also makes a new edit, and both can store it twice. After the device went back to an older copy, the page can also offer "Send again" for an edit that is already saved in two cases: an open tab took over a closed tab and has not read the log again yet, or the person tried it before and the device could not keep the new edit. The page then shows "not kept" and does not say that the first one is saved ([#39](https://github.com/uinaf/sanguine/issues/39)).
- **The starter has no drag.** The canvas editor does drag cards; in the shared drawing editor, people can see each other drag up to 32 marks at once (W9 in [the rules](https://github.com/uinaf/sanguine/blob/main/docs/rules.md#11-what-is-on-its-way-to-a-reader)).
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
