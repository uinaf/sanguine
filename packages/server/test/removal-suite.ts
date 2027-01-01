import { signAgentPass, signPass } from "@sanguine.build/access";
import type { Clock } from "@sanguine.build/client";
import { openOn } from "@sanguine.build/client/inside";
import { decodeServerMessage } from "@sanguine.build/proto/v1";
import type { EndAccess, EndResult, Reached } from "@sanguine.build/room";
import { expect, onTestFinished, test } from "vite-plus/test";

import { secret } from "../../access/test/by-hand.ts";
import { openPasses } from "../../client/src/passes.ts";
import { newTab } from "../../testing/src/tab.ts";
import { freePort, newDevice, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

/** A host with the canvas `weeks` that checks passes signed with `secret`. */
export type PassHost = {
  readonly reached: () => Promise<Reached>;
  readonly endAccess: (request: EndAccess) => Promise<EndResult>;
  readonly restart: () => Promise<void>;
  /** Asked last, because a host may stop for it. */
  readonly countEntries: () => Promise<number>;
};

const canvas = "weeks";

export const removal: EndAccess = {
  personId: "ben",
  by: "owner",
  endsRuns: true,
  requestId: new Uint8Array(16).fill(7),
};

const impatient = (clock: Clock): Clock => ({
  ...clock,
  sleep: (ms, stopped) => clock.sleep(Math.min(ms, 1000), stopped),
});

async function openTeam(open: (port: number) => Promise<PassHost>) {
  const port = await freePort();
  const barred = new Set<string>();
  const host = await open(port);

  const sign = async (name: string, agent?: string): Promise<string> => {
    const pass = await signPass({
      ...{ secrets: [secret], canvas, person: { id: name, name }, can: ["view", "edit"] },
      ...(await host.reached()),
    });

    return agent === undefined
      ? pass
      : signAgentPass({ secrets: [secret], from: pass, agent: { id: agent, name: agent } });
  };

  const comeIn = async (
    name: string,
    { agent = "", keepsPass = false, device = newDevice() } = {},
  ) => {
    const tab = newTab(() => `http://localhost:${port}`, canvas);
    const heard: Array<string> = [];
    const ends = new Set<() => void>();
    let isOffline = false;
    let lost: "edits" | "answers" | undefined;
    let first: Promise<string> | undefined;

    const passes = openPasses({
      ...tab,
      clock: keepsPass ? impatient(tab.clock) : tab.clock,
      report: () => {},
      getPass: async () => {
        if (keepsPass) {
          first ??= sign(name, agent || undefined);

          return first;
        }

        return barred.has(name) ? null : sign(name, agent || undefined);
      },
    });

    const live = await openOn(Weeks, canvas, {
      ...{ ...tab, passes, device },
      connect: (events) => {
        if (isOffline) {
          queueMicrotask(events.closed);

          return { send: () => {}, ask: () => {}, close: () => {} };
        }

        const line = tab.connect({
          ...events,
          received: (bytes) => {
            const message = decodeServerMessage(bytes);

            const kind = message.ok ? (message.value.kind.case ?? "nothing") : "unreadable";

            heard.push(kind);

            if (lost !== "answers" || kind === "reconnect") {
              events.received(bytes);
            }
          },
        });

        ends.add(line.close);

        return {
          ...line,
          send: (...sent: Parameters<typeof line.send>) => {
            if (lost !== "edits") {
              line.send(...sent);
            }
          },
        };
      },
    });

    onTestFinished(() => live[Symbol.asyncDispose]());
    await live.loaded;

    return {
      ...{ live, heard, device },
      titles: () =>
        live
          .list(Task)
          .map(({ title }) => title)
          .toSorted(),
      add: (title: string) => live.edit(Task.create({ title, week: 1 })),
      goOffline: () => {
        isOffline = true;
        ends.forEach((end) => {
          end();
        });
        ends.clear();
      },
      goOnline: () => {
        isOffline = false;
      },
      lose: (what: "edits" | "answers") => {
        lost = what;
      },
    };
  };

  return {
    comeIn,
    remove: () => {
      barred.add("ben");

      return host.endAccess(removal);
    },
    letBack: () => barred.delete("ben"),
    restart: host.restart,
    countEntries: host.countEntries,
  };
}

export function testRemoval(where: string, open: (port: number) => Promise<PassHost>): void {
  test(`${where}, whoever is removed receives and saves nothing in any tab, also after a restart`, async () => {
    const team = await openTeam(open);
    const ann = await team.comeIn("ann");
    const ben = await team.comeIn("ben");
    const copied = await team.comeIn("ben", { keepsPass: true });
    const asleep = await team.comeIn("ben");
    const agent = await team.comeIn("ben", { agent: "Helper", keepsPass: true });
    const all = [ben, copied, asleep, agent];

    expect((await ben.add("before")).status).toBe("saved");
    await sees(
      () => all.map(({ titles }) => titles()),
      all.map(() => ["before"]),
    );
    asleep.goOffline();
    void asleep.add("made offline");
    await sees(() => asleep.live.saveState().state, "on_this_device");

    expect(await team.remove()).toMatchObject({ tag: "stored", position: 2 });

    const counts = all.map(({ heard }) => heard.length);
    const heardSince = () => all.map(({ heard }, at) => new Set(heard.slice(counts[at])));
    const onlySentAway = new Set(["reconnect"]);

    asleep.goOnline();
    void copied.add("with the copied pass");
    expect((await ann.add("after the removal")).status).toBe("saved");
    await sees(
      () => [ben, asleep].map(({ live }) => live.saveState().why),
      ["no_access", "no_access"],
    );
    await sees(
      () => [copied, agent].map((tab) => heardSince()[all.indexOf(tab)]),
      [onlySentAway, onlySentAway],
    );

    await team.restart();
    const beforeRestart = [copied, agent].map(({ heard }) => heard.length);
    expect((await ann.add("after the restart")).status).toBe("saved");
    await sees(
      () => [copied, agent].map(({ heard }, at) => heard.length > (beforeRestart[at] ?? 0)),
      [true, true],
    );

    expect(
      heardSince()
        .flatMap((kinds) => [...kinds])
        .filter((kind) => kind !== "reconnect"),
    ).toEqual([]);
    expect(
      all.flatMap(({ titles }) => titles()).filter((title) => title.startsWith("after")),
    ).toEqual([]);
    expect(asleep.live.saveState()).toMatchObject({ state: "on_this_device", waiting: 1 });
    expect(ann.titles()).toEqual(["after the removal", "after the restart", "before"]);
    expect(await team.countEntries()).toBe(4);
  });

  test.each([
    { lost: "edits", saved: [] },
    { lost: "answers", saved: ["on its way"] },
  ] as const)(
    `${where}, with lost $lost, a removed person keeps the open edit, and it is saved once after the return`,
    async ({ lost, saved }) => {
      const team = await openTeam(open);
      const ann = await team.comeIn("ann");
      const ben = await team.comeIn("ben");

      ben.lose(lost);
      void ben.add("on its way");
      await sees(() => ben.live.saveState().waiting, 1);
      await sees(ann.titles, [...saved]);

      expect(await team.remove()).toMatchObject({ tag: "stored" });
      await sees(() => ben.live.saveState().why, "no_access");
      expect(ben.live.saveState().waiting).toBe(1);

      expect((await ann.add("after the removal")).status).toBe("saved");
      expect(ann.titles()).toEqual(["after the removal", ...saved]);

      await ben.live[Symbol.asyncDispose]();
      team.letBack();

      const back = await team.comeIn("ben", { device: ben.device });

      await sees(() => back.live.saveState().waiting, 0);
      await sees(ann.titles, ["after the removal", "on its way"]);
      expect(back.titles()).toEqual(["after the removal", "on its way"]);
      expect(await team.countEntries()).toBe(3);
    },
  );
}
