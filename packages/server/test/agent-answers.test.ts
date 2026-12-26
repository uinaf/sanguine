import { defineAgent } from "@sanguine.build/client/agent";
import { decodeServerMessage, encodeServerMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { openRuns } from "../src/runs.ts";
import { newAgentTabs, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

test("E5: an unknown answer stays on the agent's device after a later refusal", async () => {
  const { openTab } = await newAgentTabs();
  const notes: Array<string> = [];

  const agent = defineAgent(Weeks, {
    name: "Planner",
    task: "Update a removed task twice",
    run: async (canvas) => {
      await canvas.edit(Task.create({ title: "gone", week: 1 }));
      const [one] = canvas.list(Task);

      if (one === undefined) {
        throw new Error("the task is missing");
      }

      await canvas.edit(Task.remove(one));
      const change = Task.update(one, { week: 2 });
      const first = await canvas.edit(change);
      const second = await canvas.edit(change);

      return [first.status, second.status];
    },
  });

  const tab = openTab(Weeks.name, { id: agent.name, agent: { personId: "you" } });
  let changed = false;

  await using runs = openRuns({
    agents: [agent],
    canvases: [Weeks],
    note: (line) => notes.push(line),
    openTab: () => ({
      ...tab,
      connect: (listener) =>
        tab.connect({
          ...listener,
          received: (bytes) => {
            const message = decodeServerMessage(bytes);
            const kind = message.ok && message.value.kind;

            if (
              !changed &&
              kind &&
              kind.case === "answer" &&
              kind.value.outcome.case === "refused"
            ) {
              const value = { ...kind.value, outcome: { case: "cannotTell", value: {} } } as const;
              const unknown = encodeServerMessage({ kind: { case: "answer", value } });

              if (!unknown.ok) {
                throw new Error(unknown.refusal.field);
              }

              changed = true;
              listener.received(unknown.bytes);
            } else {
              listener.received(bytes);
            }
          },
        }),
    }),
  });

  runs.start(agent, "you");
  await sees(() => runs.isWorking(agent), false);
  expect(notes[1]).toContain("[ 'undecided', 'refused' ]. 2 edits saved, 2 not:");
  expect((await tab.device.load())?.unseen.map(({ how }) => how.state)).toEqual(["unknown"]);
});
