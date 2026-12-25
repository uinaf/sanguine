import { describe, expect, onTestFinished, test } from "vite-plus/test";

import { decodeClientMessage } from "../../../proto/gen/v1.ts";
import type { Tab } from "../../client/src/client.ts";
import { newAgentTabs } from "../../server/test/harness.ts";
import { sdks } from "./sdks.ts";

const isEdit = (bytes: Uint8Array): boolean => {
  const message = decodeClientMessage(bytes);

  return message.ok && message.value.kind.case === "edit";
};

function onSlowLine(tab: Tab) {
  const waiting: Array<() => void> = [];
  let isHeld = false;

  return {
    tab: {
      ...tab,
      connect: (listener) => {
        const line = tab.connect(listener);

        return {
          ...line,
          send: (bytes) => {
            if (isHeld && isEdit(bytes)) {
              waiting.push(() => {
                line.send(bytes);
              });
            } else {
              line.send(bytes);
            }
          },
        };
      },
    } satisfies Tab,
    waiting,
    hold: () => {
      isHeld = true;
    },
    letGo: () => {
      isHeld = false;

      for (const send of waiting.splice(0)) {
        send();
      }
    },
  };
}

describe.each(sdks)("$name, with a real room and SQLite", ({ Task, open, runAgent }) => {
  async function openRun() {
    const { openTab, readLog } = await newAgentTabs();

    const openPage = async () => {
      const line = onSlowLine(openTab("plan", { id: "ann" }));
      const page = await open(line);

      onTestFinished(page.close);
      await page.loaded();

      return { ...line, page };
    };

    const ann = await openPage();

    expect(await ann.page.edit(Task.create({ title: "one", week: 1 }))).toMatchObject({
      status: "saved",
    });

    const line = onSlowLine(openTab("plan", { id: "Planner", agent: { personId: "ann" } }));
    const agent = await runAgent(line);

    onTestFinished(agent.close);
    await agent.loaded;

    const { number, work } = await agent.startRun();
    const weeks = async () => (await ann.page.list()).map(({ week }) => week);

    return { ann, line, number, work, weeks, openPage, readLog };
  }

  test.each(["stop", "undo"] as const)(
    "a change of the agent that comes after the %s is not saved",
    async (how) => {
      const { ann, line, number, work, weeks, readLog } = await openRun();

      line.hold();

      const late = work(new AbortController().signal);

      await expect.poll(() => line.waiting.length).toBe(1);
      expect(await ann.page[how](number)).toEqual({ status: "saved" });
      line.letGo();
      expect(await late, "saved edits of the agent").toBe(0);
      expect(await weeks()).toEqual([1]);
      expect(await readLog(), "the card, the start and the click").toHaveLength(3);
    },
  );

  test("two tabs that click before either has an answer undo a run once", async () => {
    const { ann, number, work, weeks, openPage, readLog } = await openRun();

    expect(await work(new AbortController().signal)).toBe(1);

    const other = await openPage();

    for (const { page, hold } of [ann, other]) {
      await expect.poll(async () => (await page.runs())[0]?.canUndo).toBe(true);
      hold();
    }

    const undoing = Promise.all([ann.page.undo(number), other.page.undo(number)]);

    await expect.poll(() => [ann.waiting.length, other.waiting.length]).toEqual([1, 1]);
    ann.letGo();
    other.letGo();
    expect(await undoing).toEqual([{ status: "saved" }, { status: "saved" }]);
    await expect.poll(weeks).toEqual([1]);
    expect(await readLog()).toHaveLength(4);
  });
});
