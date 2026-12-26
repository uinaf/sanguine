import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import {
  addTask,
  ask,
  comeIn,
  deadlineMs,
  freePort,
  isSaved,
  knock,
  openTab,
  sees,
  titles,
} from "./harness.ts";

/** A host in a process of its own, with what `host-canvases.ts` has. It ends with the test. */
export type Hosted = {
  /** Everything that it has printed since its last start. */
  readonly said: () => string;
  /** `kill -9`. */
  readonly kill: () => Promise<void>;
  /** Again on the same port and the same files. */
  readonly start: () => Promise<void>;
};

type Tab = Awaited<ReturnType<typeof openTab>>;

const press = (port: number, name: string, origin: string | null = `http://localhost:${port}`) =>
  ask({
    ...{ port, method: "POST", path: `/sanguine/agents/${encodeURIComponent(name)}` },
    ...(origin === null ? null : { origin }),
  });

const weeks = (tab: Tab): Array<number> =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.flatMap(({ name, value: { kind } }) =>
      name === "week" && kind.case === "whole" ? [kind.value] : [],
    ),
  );

const count = (tab: Tab, week: number): number => weeks(tab).filter((each) => each === week).length;

const agentsOf = async (port: number): Promise<string> =>
  (await ask({ port, path: "/sanguine/agents" })).text;

const listed = (working: string, run: number | null): string =>
  JSON.stringify(
    [
      ["Maker", "Make tasks"],
      ["Pretend planner", "Move every task one week later"],
      ["Failing", "Fail"],
      ["Held", "Never end"],
    ].map(([name, task]) => ({
      ...{ name, task, canvas: "weeks" },
      ...{ isWorking: name === working, run: name === working ? run : null },
    })),
  );

const planner = "Pretend planner";
const plannersRun = 33;

/** What every host promises to a page, whatever it runs on. */
export function testHost(name: string, startHost: (port: number) => Promise<Hosted>): void {
  const open = async () => {
    const port = await freePort();

    return { port, ...(await startHost(port)) };
  };

  const planned = async () => {
    const host = await open();
    const tab = await openTab(host.port, "weeks");

    expect((await press(host.port, "Maker")).status).toBe(202);
    await sees(() => host.said().includes("Maker is done. 30 edits saved."), true);
    await sees(() => count(tab, 1), 30);
    expect((await press(host.port, planner)).status).toBe(202);
    await expect
      .poll(() => count(tab, 2), { timeout: deadlineMs, interval: 10 })
      .toBeGreaterThan(3);

    return { ...host, tab };
  };

  test(`${name}: an edit that is saved survives a kill, and the page goes on with the next server`, async () => {
    const { port, kill, start } = await open();
    const tab = await openTab(port);

    await sees(() => tab.picture().connection, "live");
    await addTask(tab, "one");
    await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
    await kill();
    await addTask(tab, "two");
    await start();

    const other = await openTab(port);

    await sees(() => titles(other).toSorted(), ["one", "two"]);
  });

  test(`${name}: only a page of this server comes in, each canvas has its own path, and nobody finds another one`, async () => {
    const { port, said } = await open();
    const origin = `http://localhost:${port}`;

    expect(await comeIn({ port, origin })).toBe("open");
    expect(await comeIn({ port, origin, path: "/sanguine/canvas/a%20plan%2F2" })).toBe("open");
    expect(await comeIn({ port, origin, path: "/sanguine/canvas/other" })).toBe("refused with 403");
    expect(await comeIn({ port, origin, path: "/other" })).toBe("refused with 403");
    expect((await ask({ port, path: "/sanguine/other" })).status).toBe(404);

    for (const wrong of [null, "null", "http://evil.example", `https://localhost:${port}`]) {
      expect(await comeIn({ port, ...(wrong === null ? null : { origin: wrong }) })).toBe(
        "refused with 403",
      );
      expect((await press(port, "Maker", wrong)).status).toBe(403);
    }

    expect((await press(port, "Nobody")).status).toBe(404);
    expect(said()).not.toContain("Maker started");
  });

  test(`${name}: the host answers the question of a quiet page, and closes on every other text`, async () => {
    const { port } = await open();
    const socket = knock({ port, origin: `http://localhost:${port}` });
    const heard: Array<string> = [];

    socket.on("message", (data) => {
      heard.push(String(data));
    });
    socket.on("close", () => {
      heard.push("closed");
    });
    await once(socket, "open");
    socket.send("ping");
    await sees(() => heard, ["pong"]);
    socket.send("ping ");
    await sees(() => heard, ["pong", "closed"]);
  });

  test(`${name}: an agent works once at a time, and the list says so`, async () => {
    const { port, tab, said } = await planned();

    expect((await press(port, planner)).status).toBe(409);
    expect(await agentsOf(port)).toBe(listed(planner, plannersRun));
    await sees(() => said().includes(`${planner} is done and returned 30. 30 edits saved.`), true);
    expect(await agentsOf(port)).toBe(listed("", null));
    expect(count(tab, 2)).toBe(30);
  });

  test.for([
    ["was stopped on the page", { kind: "end", target: plannersRun, reason: "stopped" }],
    ["was undone", { kind: "undo", target: plannersRun }],
  ] as const)(
    `${name}: a person ends the run of a working agent, and it %s`,
    async ([how, work]) => {
      const { tab, port, said } = await planned();

      await tab.add(work);
      await sees(() => said().includes(`${planner} ${how}.`), true);
      await sees(
        () => tab.picture().runs[0]?.state.case,
        work.kind === "undo" ? "undone" : "ended",
      );

      const moved = count(tab, 2);

      if (work.kind === "undo") {
        expect(moved).toBe(0);
      } else {
        expect(moved).toBeLessThan(30);
      }

      await sleep(200);
      expect(count(tab, 2)).toBe(moved);
      expect((await press(port, planner)).status).toBe(202);
    },
  );

  test(`${name}: after a kill nothing starts the agent again, and a person can undo its open run`, async () => {
    const { tab, port, kill, start } = await planned();

    await kill();
    await start();

    const other = await openTab(port, "weeks");

    await sees(() => count(other, 2) > 3, true);

    const moved = count(other, 2);

    await sleep(500);
    expect(count(other, 2)).toBe(moved);
    expect(other.picture().runs[0]?.state.case).toBe("open");
    expect(await agentsOf(port)).toBe(listed("", null));
    await other.add({ kind: "undo", target: plannersRun });
    await sees(() => [count(tab, 1), count(other, 1)], [30, 30]);
  });

  test(`${name}: an agent that fails says why, and one that does not listen can be asked again`, async () => {
    const { port, said } = await open();
    const tab = await openTab(port, "weeks");

    await press(port, "Failing");
    await sees(() => said().includes("Failing failed: the plan is too hard. 1 edit saved"), true);
    await sees(() => weeks(tab), [1]);
    await press(port, "Held");
    await sees(() => tab.picture().runs[0]?.name, "Never end");
    await tab.add({ kind: "end", target: tab.picture().runs[0]?.number ?? 0, reason: "stopped" });
    await sees(() => said().includes("Held was stopped on the page. 0 edits saved."), true);
    expect((await press(port, "Held")).status).toBe(202);
  });
}
