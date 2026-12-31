import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { create, edit, newCore } from "../../packages/core/test/words.ts";
import {
  becomes,
  hears,
  joined,
  newClock,
  openWorld,
  restore,
  settle,
} from "../../packages/room/test/harness.ts";
import { openAgent } from "../agent.ts";
import { planner } from "../authors.ts";

const waitMs = 30_000;
const pauseMs = 5000;

async function working(miss?: "start" | "move" | "end") {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(
    edit("A1/x", "ann", [
      create("one", { title: "Choose the date", week: 10 }),
      create("two", { title: "Find a stage", week: 20 }),
    ]),
  );
  await hears(ann, "A1 saved");

  const clock = newClock();
  const problems: Array<Error> = [];
  const moves: Array<string> = [];
  const welcomes: Array<string> = [];
  let isWaiting = false;
  let openings = 0;
  let pauses = 0;
  const go = Promise.withResolvers<void>();

  const agent = openAgent({
    pauseMs,
    waitMs,
    clock: {
      ...clock,
      sleep: async (ms, stopped) => {
        if (ms === pauseMs) {
          pauses += 1;
          await go.promise;
        } else {
          await clock.sleep(ms, stopped);
        }
      },
    },
    join: (peer) => {
      let isSilent = false;

      const seat = here.rooms.join("canvas", {
        ...peer,
        sender: planner,
        send: (bytes) => {
          if (!isSilent) {
            const message = decodeServerMessage(bytes);

            expect.assert(message.ok);

            if (message.value.kind.case === "welcome") {
              welcomes.push(message.value.kind.value.historyId);
            }

            peer.send(bytes);
          }
        },
      });

      return {
        ...seat,
        receive: (bytes) => {
          const message = decodeClientMessage(bytes);

          expect.assert(message.ok);

          if (message.value.kind.case === "edit") {
            const request = message.value.kind.value.request?.kind.case;
            const what = request === "startRun" ? "start" : request === "endRun" ? "end" : "move";

            moves.push(what);

            if (!isWaiting && what === miss) {
              isSilent = isWaiting = true;
            }
          }

          seat.receive(bytes);
        },
      };
    },
    openCore: async () => {
      openings += 1;

      return newCore();
    },
    report: (error) => {
      problems.push(error);
    },
  });

  onTestFinished(() => {
    agent.close();
    go.resolve();
  });

  const answer = agent.ask();

  if (miss === "end") {
    go.resolve();
  }

  await becomes(() => (miss === undefined ? pauses > 0 : isWaiting), true);
  await becomes(() => here.batches.length, 1 + moves.length);

  return {
    ...{ answer, moves, problems, clock },
    reconnect: async (restored: boolean) => {
      const before = openings;

      await here.rooms.reopen("canvas");

      if (restored) {
        restore(here, 1 + moves.length);
      }

      await settle();
      clock.pass(2000);
      await becomes(() => welcomes, ["history", restored ? "restored" : "history"]);

      if (restored) {
        await becomes(() => openings > before, true);
      }

      go.resolve();
    },
  };
}

test.each([
  ["between two moves", undefined, ["start", "move"]],
  ["at the start", "start", ["start"]],
  ["during a move", "move", ["start", "move"]],
  ["at the end", "end", ["start", "move", "move", "end"]],
] as const)("a restore %s ends the planner without a failure or a count", async (_, miss, sent) => {
  const { reconnect, answer, problems, moves } = await working(miss);

  await reconnect(true);
  expect(await answer).toBe("restored");
  expect(moves).toEqual(sent);
  expect(problems).toEqual([]);
});

test("the planner finishes after a reconnect to the same board between two moves", async () => {
  const { reconnect, answer, problems, moves } = await working();

  await reconnect(false);
  expect(await answer).toBe(2);
  expect(moves).toEqual(["start", "move", "move", "end"]);
  expect(problems).toEqual([]);
});

test("a missing answer without a restore still reports the planner's failure", async () => {
  const { clock, answer, problems } = await working("start");

  clock.pass(waitMs);
  expect(await answer).toBe("failed");
  expect(problems).toMatchObject([
    {
      message: "the agent did not finish",
      cause: { message: expect.stringContaining("did not answer") },
    },
  ]);
});
