import { connect, createServer, type Socket } from "node:net";

import { signAgentPass, signPass } from "@sanguine.build/access";
import { type LiveCanvas, openOn, startRun } from "@sanguine.build/client/inside";
import { instance, number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";
import { WebSocketServer } from "ws";

import { secret } from "../../access/test/by-hand.ts";
import { openPasses } from "../../client/src/passes.ts";
import { newTab } from "../../testing/src/tab.ts";
import { newAgentTabs, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const secrets = [secret] as const;
const Address = object({ port: number() });

async function openHost() {
  const { rooms, readLog } = await newAgentTabs(undefined, {
    passes: { secrets, watches: true, reach: "this_computer" },
  });

  const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0 });

  onTestFinished(() => {
    sockets.clients.forEach((socket) => {
      socket.terminate();
    });
    sockets.close();
  });
  sockets.on("connection", (socket) => {
    const { receive, leave } = rooms.join("weeks", {
      send: (message) => {
        socket.send(message);
      },
      close: () => {
        socket.close();
      },
    });

    socket.binaryType = "arraybuffer";
    socket.on("message", (message) => {
      receive(new Uint8Array(parse(instance(ArrayBuffer), message)));
    });
    socket.on("close", leave);
    socket.on("error", leave);
  });
  await new Promise((resolve) => {
    sockets.once("listening", resolve);
  });

  const { port } = parse(Address, sockets.address());

  const comeIn = async (at: number, agent?: string): Promise<LiveCanvas<typeof Weeks>> => {
    const tab = newTab(() => `http://127.0.0.1:${at}`, "weeks");

    const getPass = async () => {
      const place = await rooms.reached("weeks");
      const person = { id: "ann", name: "Ann" };

      const pass = await signPass({
        secrets,
        canvas: "weeks",
        person,
        can: ["view", "edit"],
        ...place,
      });

      return agent === undefined
        ? pass
        : signAgentPass({ secrets, from: pass, agent: { id: agent, name: agent } });
    };

    const canvas = await openOn(Weeks, "weeks", {
      ...tab,
      passes: openPasses({ ...tab, getPass }),
    });

    onTestFinished(() => canvas[Symbol.asyncDispose]());
    await canvas.loaded;

    return canvas;
  };

  return { port, comeIn, readLog };
}

async function openLine(port: number) {
  const onItsWay: Array<() => void> = [];
  const ends = new Set<Socket>();
  let [isSlow, isDown] = [false, false];

  const line = createServer((agent) => {
    if (isDown) {
      agent.destroy();

      return;
    }

    const server = connect(port, "127.0.0.1");

    for (const [end, other] of [
      [agent, server],
      [server, agent],
    ] as const) {
      ends.add(end);
      end.on("error", () => {});
      end.on("close", () => {
        other.destroy();
      });
    }

    server.pipe(agent);
    agent.on("data", (bytes) => {
      const pass = () => {
        server.write(bytes);
      };

      if (isSlow) {
        onItsWay.push(pass);
      } else {
        pass();
      }
    });
  });

  const cut = () => {
    ends.forEach((end) => {
      end.destroy();
    });
    ends.clear();
    onItsWay.length = 0;
  };

  onTestFinished(() => {
    cut();
    line.close();
  });
  await new Promise<void>((resolve) => {
    line.listen(0, "127.0.0.1", resolve);
  });

  return {
    port: parse(Address, line.address()).port,
    onItsWay: () => onItsWay.length > 0,
    slowDown: () => {
      isSlow = true;
    },
    arrive: () => {
      isSlow = false;
      onItsWay.splice(0).forEach((pass) => {
        pass();
      });
    },
    breakDown: () => {
      isDown = true;
      cut();
    },
    repair: () => {
      [isSlow, isDown] = [false, false];
    },
  };
}

const lines = [
  { late: "arrives", before: "slowDown", after: "arrive" },
  { late: "is lost on its way and sent again", before: "breakDown", after: "repair" },
] as const;

const clicks = [
  { click: "a Stop", ends: "finds a stopped run", week: 2 },
  { click: "an Undo", ends: "finds an undone run", week: 1 },
  { click: "nothing", ends: "is saved", week: 3 },
] as const;

const cases = lines.flatMap((line) => clicks.map((click) => ({ ...line, ...click })));

test.for(cases)(
  "an edit of an outside agent that $late after $click $ends",
  async ({ before, after, click, week }) => {
    const { port, comeIn, readLog } = await openHost();
    const line = await openLine(port);
    const ann = await comeIn(port);
    const outside = await comeIn(line.port, "Outside agent");
    const weeks = () => ann.list(Task).map((task) => task.week);

    await ann.edit(Task.create({ title: "Paint the stage", week: 1 }));
    await sees(() => outside.list(Task).length, 1);

    const { canvas, number: run } = await startRun(outside, { name: "Move every task" });

    const move = async (to: number) => {
      const [task = expect.fail("there is no task")] = canvas.list(Task);

      return canvas.edit(Task.update(task, { week: to }));
    };

    expect((await move(2)).status).toBe("saved");
    await sees(() => ann.runs()[0]?.canUndo, true);

    line.slowDown();

    const late = move(3);

    await sees(line.onItsWay, true);
    line[before]();

    if (click !== "nothing") {
      expect(await (click === "a Stop" ? ann.stop(run) : ann.undo(run))).toEqual({
        status: "saved",
      });
    }

    line[after]();

    expect(await late).toMatchObject(
      click === "nothing"
        ? { status: "saved" }
        : { status: "refused", message: expect.stringContaining("a run that has ended") },
    );
    await sees(weeks, [week]);

    const log = await readLog();

    expect(log.slice(3)).toEqual(
      {
        "a Stop": [`4: ann undefined for undefined ends 2, stopped`],
        "an Undo": [`4: ann undefined for undefined, undo`],
        nothing: [`4: Outside agent 2 for ann, edit`],
      }[click],
    );
  },
);
