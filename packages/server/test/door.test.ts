import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { type Permission, signPass } from "@sanguine.build/access";
import { openClient } from "@sanguine.build/client";
import type { Problem } from "@sanguine.build/room";
import { expect, onTestFinished, test } from "vite-plus/test";

import { otherSecret, readByHand, secret } from "../../access/test/by-hand.ts";
import { openPasses } from "../../client/src/passes.ts";
import { newTab } from "../../testing/src/tab.ts";
import { openAccess } from "../src/access.ts";
import { openDoor, questions } from "../src/door.ts";
import { openHost } from "../src/host.ts";
import { listen } from "../src/listen.ts";
import {
  addTask,
  ask,
  comeIn,
  freePort,
  isSaved,
  newFolder,
  readLog,
  sees,
  start,
  titles,
} from "./harness.ts";

const canvas = "Plan / Übersicht 100%";
const page = `/sanguine/canvas/${encodeURIComponent(canvas)}`;
const elsewhere = "https://app.example";

async function openTeam(reportProblem?: (problem: Problem | Error) => void) {
  const problems: Array<string> = [];
  const file = join(newFolder(), "canvas.db");

  const report =
    reportProblem ??
    ((problem: Problem | Error) => {
      problems.push(Error.isError(problem) ? problem.message : problem.error.message);
    });

  await using parts = new AsyncDisposableStack();

  const access = openAccess({ secrets: [secret], now: Date.now, report });

  const host = parts.use(
    await openHost({
      ...{ file, report, note: () => {} },
      passes: { ...access.passes, reach: "this_computer" },
    }),
  );

  const door = openDoor(host, access);
  const { port, close } = await listen(door, await freePort());

  parts.defer(() => {
    close();
    door.closeAllConnections();
  });

  const open = parts.move();

  onTestFinished(() => open.disposeAsync());

  const sign = (can: ReadonlyArray<Permission>, key = secret) =>
    signPass({
      ...{ url: `http://localhost:${port}`, secrets: [key], canvas, can },
      person: { id: "ann", name: "Ann" },
    });

  const openPage = async (can: ReadonlyArray<Permission>) => {
    const tab = newTab(() => `http://localhost:${port}`, canvas);

    const passes = openPasses({
      ...{ clock: tab.clock, random: Math.random, report: tab.report },
      getPass: () => sign(can),
    });

    const client = await openClient({ ...tab, passes }, () => {});

    onTestFinished(async () => {
      await client.close();
      passes.close();
    });

    return client;
  };

  return { host, port, file, problems, sign, openPage, stop: () => open.disposeAsync() };
}

test("a page with a pass of its own backend edits, and the next pass knows what is stored", async () => {
  const { openPage, sign, problems, file, stop } = await openTeam();

  expect(readByHand(await sign(["view"])).claims).toMatchObject({ canvas, position: 0 });

  const ann = await openPage(["view", "edit"]);

  await sees(() => ann.picture().connection, "live");
  await addTask(ann, "from the page");
  await sees(() => isSaved(ann), true);
  expect(titles(ann)).toEqual(["from the page"]);
  expect(readByHand(await sign(["view"])).claims).toMatchObject({ canvas, position: 1 });
  expect(problems).toEqual([]);
  await ann.close();
  await stop();
  expect(readLog(file)).toHaveLength(1);
});

test.each(questions)("without a proof, %s says nothing and opens nothing", async (question) => {
  const { host, port, sign } = await openTeam();

  expect(await ask({ port, method: "POST", path: `${page}/${question}` })).toEqual({
    ...{ status: 401, text: "" },
  });
  await expect(sign(["view"], otherSecret)).rejects.toThrow("did not say where the canvas stands");
  expect(host.rooms.state(canvas)).toBe("closed");
});

test.each([
  ["GET", "/"],
  ["GET", page],
  ["GET", `${page}/position`],
  ["POST", page],
  ["POST", `${page}/position?canvas=other`],
  ["POST", `${page}/constructor`],
  ["POST", "/sanguine/canvas/%E0%A4%A/position"],
  ["POST", "/sanguine/canvas//position"],
  ["GET", "/sanguine/agents"],
])("%s %s is no address", async (method, path) => {
  const { port } = await openTeam();

  expect(await ask({ port, method, path })).toEqual({ status: 404, text: "" });
});

test.each([`${page}/position`, `${page}?pass=x`, "/", "/sanguine/canvas/%E0%A4%A"])(
  "no page comes in at %s",
  async (path) => {
    const { port } = await openTeam();

    expect(await comeIn({ port, path })).toBe("refused with 404");
  },
);

test("a reporter that throws still ends a refused question, and the next one works", async () => {
  const { port, sign, stop } = await openTeam(() => {
    throw new Error("the operator's report broke");
  });

  expect(await ask({ port, method: "POST", path: `${page}/position` })).toEqual({
    ...{ status: 503, text: "" },
  });
  expect(readByHand(await sign(["view"])).claims).toMatchObject({ canvas, position: 0 });
  await stop();
});

test("a rejected question leaves the process up, and it closes cleanly", async () => {
  const folder = newFolder();
  const file = join(folder, "canvas.db");
  const port = await freePort();
  const running = start("team-door-host.ts", folder, [String(port), file, secret]);

  onTestFinished(() => {
    running.kill("SIGKILL");
  });

  await sees(() => running.texts.output.includes("Ready."), true);

  const answer = await Promise.race([
    ask({ port, method: "POST", path: `${page}/position` }).catch(() => "rejected"),
    sleep(2000).then(() => "no answer"),
  ]);

  expect(answer).toEqual({ status: 503, text: "" });
  expect(running.isOver()).toBe(false);
  expect(
    readByHand(
      await signPass({
        ...{ url: `http://localhost:${port}`, secrets: [secret], canvas, can: ["view"] },
        person: { id: "ann", name: "Ann" },
      }),
    ).claims,
  ).toMatchObject({ canvas, position: 0 });
  expect(running.isOver()).toBe(false);
  running.kill("SIGTERM");
  expect(await running.ended).toEqual({ code: 0, signal: null });
  expect(running.texts.problems).toBe("");
});

test("a page of another site may knock, and without a pass no canvas opens", async () => {
  const { host, port } = await openTeam();

  expect(await comeIn({ port, path: page, host: "canvas.example", origin: elsewhere })).toBe(
    "open",
  );
  expect(host.rooms.state(canvas)).toBe("closed");
});
