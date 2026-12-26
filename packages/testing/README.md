# @sanguine.build/testing

Tests your own app on canvases: its agents, a crash of its server, and a journal that you wrote.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

## Test your app

```ts
import { startApp } from "@sanguine.build/testing";
import { expect, test } from "vitest";
import { Plan, Task } from "./plan.ts";

test("a crash in the middle of the agent's work loses nothing", async () => {
  await using app = await startApp("server.ts");
  const ann = await app.openTab(Plan);
  const countMoved = () => ann.list(Task, ({ week }) => week === 11).length;

  await ann.edit(Array.from({ length: 10 }, () => Task.create({ title: "Paint", week: 10 })));
  await app.startAgent("Planner");
  await expect.poll(countMoved, { timeout: 10_000 }).toBeGreaterThan(2);
  await app.kill();

  const late = ann.edit(Task.create({ title: "Sand", week: 20 }));

  await app.start();
  expect(await late).toMatchObject({ status: "saved" });
  expect((await app.openTab(Plan)).list(Task)).toHaveLength(11);
});
```

- **`startApp` runs your own server file,** in a process of its own and with all rights of your test. The file calls `startLocalServer`, takes its port from `PORT`, and saves in the folder where it runs. That folder is new for each app.
- **`openTab` gives the canvas that a page has,** without a browser. With several `people`, name one: `openTab(Plan, "Ada")`.
- **`kill` is a real `kill -9`.** Open tabs wait for the next `start`, as a page does.
- **`await using` ends the app,** also when the test fails. Without it, the app ends when the test runner ends, also after Ctrl+C or a kill.
- **An action needs no tool.** It is your function that returns changes, so give them to `edit`: `await ann.edit(moveLater(ann.list(Task)))`.
- **An agent that asks a model** needs a second server file for the test, which gives it a pretend model.
- **It needs no test runner of its own.** We have tried only Vitest.

## Test a journal

[The journal](https://github.com/uinaf/sanguine/blob/main/packages/journal/README.md#a-journal-of-your-own) shows how a server uses yours.

**A green suite does not say that your journal is safe on a crash or a power loss.** With only `newStore`, no test kills anything. With `secondProcess`, the suite kills a process inside a commit. No test here takes the power away: whether a confirmed save has reached the disk is for you to prove.

**Not settled yet:** the interface can still change while the rest of the takeover is built ([#38](https://github.com/uinaf/sanguine/issues/38)).

```ts
import { testJournal } from "@sanguine.build/testing/journal";

testJournal({
  newStore: async () => {
    const database = await openEmptyDatabase();

    return {
      open: async () => openMyJournal(database),
      clients: async () => openMyClients(database),
      close: () => database.close(),
    };
  },
});
```

- **It needs Vitest,** and adds one test for each promise of a journal.
- **Only `newStore` is needed.** It gives a new and empty store for each test: the journal, and beside it the client ids that the server gave out.
- **The others are skipped without your help,** and the output says which: `secondProcess` kills a writer inside a commit, `damage` takes entries away, `time` lets a claim run out, and `restore` goes back to an older state.
