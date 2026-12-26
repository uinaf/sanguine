import { execFileSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { any, array, boolean, object, parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { judge, type Seen } from "./src/check.ts";
import { askToWork } from "./src/door.ts";
import { type Host, openNode, openWorkerd } from "./src/hosts.ts";
import { agentName, faults, goal, ownersOf, type Plan, tiny } from "./src/load.ts";
import { startPart } from "./src/part.ts";
import { describe } from "./src/report.ts";
import { readAgents } from "./src/said.ts";
import {
  CrowdWork,
  Filled,
  Head,
  Settled,
  type Setting,
  TimedSeen,
  TimedWork,
} from "./src/told.ts";

const usage = `node lab/crowd/main.ts node|workerd [options]

  --cards 10000        how many cards the canvas has
  --card-bytes 24      how long the text of each is
  --seconds 600        how long everybody works. A shorter run says less about the slowest edits
  --seed 42            which list of edits. The same number gives the same edits
  --agents inside      or outside: whether the 20 agents work in the server or come in like a page
  --tiny               3 people, 1 agent and 4 viewers for 5 seconds. It judges no time
  --fault silent       plants a mistake that the crowd has to find: silent, idle or small in an agent,
                       away or late in the viewers, drop or refuse in the server on node`;

const Agents = array(object({ isWorking: boolean() }));
const Nothing = any();

const settleMs = 1500;

const patienceMs = 180_000;

const count = (text: string | undefined, other: number): number => {
  const value = text === undefined ? other : Number(text);

  if (!Number.isSafeInteger(value) || value < 1) {
    throw new CouldNotRun(`"${text}" is not a whole number above 0\n\n${usage}`);
  }

  return value;
};

function readCommand(): Plan {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      cards: { type: "string" },
      "card-bytes": { type: "string" },
      seconds: { type: "string" },
      seed: { type: "string" },
      agents: { type: "string" },
      tiny: { type: "boolean", default: false },
      fault: { type: "string" },
    },
  });

  const [host] = positionals;
  const { agents = "inside" } = values;
  const plan = values.tiny ? tiny : goal;
  const fault = faults.find((each) => each === values.fault);
  const cards = count(values.cards, plan.cards);
  const agentFaults = ["idle", "silent", "small"];

  if (
    (host !== "node" && host !== "workerd") ||
    (agents !== "inside" && agents !== "outside") ||
    fault !== values.fault ||
    (host === "workerd" && (fault === "drop" || fault === "refuse")) ||
    positionals.length !== 1
  ) {
    throw new CouldNotRun(usage);
  }

  if (fault !== undefined && agentFaults.includes(fault) && agents === "outside") {
    throw new CouldNotRun(
      `the planted mistake "${fault}" works only with agents inside the server, not with --agents outside\n\n${usage}`,
    );
  }

  if (cards < plan.agentCards[1]) {
    throw new CouldNotRun(
      `--cards must be at least ${plan.agentCards[1]}, the most cards that one agent edit moves\n\n${usage}`,
    );
  }

  return {
    ...{ ...plan, host, agentsAre: agents, fault },
    cards,
    cardBytes: count(values["card-bytes"], plan.cardBytes),
    seconds: count(values.seconds, plan.seconds),
    seed: count(values.seed, plan.seed),
  };
}

const divided =
  process.platform === "linux" && availableParallelism() >= 4
    ? {
        server: "0,1",
        crowd: 2,
        timed: 3,
        text: "2 for the server, 1 for the crowd, 1 for the timed people",
      }
    : undefined;

async function isAnyoneWorking({ doors }: Host): Promise<boolean> {
  const [door] = doors;

  const answer = await fetch(`${door?.origin}/sanguine/agents`, {
    headers: door?.headers ?? {},
    signal: AbortSignal.timeout(patienceMs),
  });

  return parse(Agents, await answer.json()).some(({ isWorking }) => isWorking);
}

const say = (what: string) => {
  console.error(`${new Date().toISOString().slice(11, 19)} ${what}`);
};

async function run(): Promise<number> {
  const plan = readCommand();

  const divide = plan.isTiny ? undefined : divided;

  if (divide !== undefined) {
    execFileSync("taskset", ["-a", "-p", "-c", divide.server, String(process.pid)]);
  }

  await using host = await (plan.host === "node" ? openNode(plan) : openWorkerd(plan));
  await using timed = startPart("timed.ts", divide?.timed);
  await using crowd = startPart("crowd.ts", divide?.crowd);

  const setting: Setting = {
    plan: { ...plan, agentCards: [...plan.agentCards] },
    doors: host.doors.map(({ origin, headers }) => ({ origin, headers })),
  };

  say(`makes ${plan.cards} cards`);

  const filled = await timed.ask("begin", Filled, setting);

  say("everybody comes in");
  await timed.ask("enter", Nothing);
  await crowd.ask("enter", Nothing, { ...setting, ...filled });

  if (plan.agentsAre === "inside") {
    for (const [at, owner] of ownersOf(plan).entries()) {
      const door = host.doors[owner];

      if (door !== undefined) {
        await askToWork(door, agentName(at));
      }
    }
  }

  const from = Date.now() + settleMs;
  const workMs = plan.seconds * 1000 + patienceMs;

  await timed.ask("sign", Nothing, `work ${from}`);
  say(`everybody works for ${plan.seconds} seconds`);

  const [timedWork, crowdWork] = await Promise.all([
    timed.ask("work", TimedWork, { from }, workMs),
    crowd.ask("work", CrowdWork, { from }, workMs),
  ]);

  const patience = Date.now() + patienceMs;

  while ((await isAnyoneWorking(host)) && Date.now() < patience) {
    await sleep(200);
  }

  const head = await timed.ask("head", Head);

  say("compares what everybody has");

  const [crowdSettled, timedSettled] = await Promise.all([
    crowd.ask("settle", Settled, head),
    timed.ask("settle", Settled, head),
  ]);

  const others = [...crowdWork.made, ...readAgents(host.said())];

  await crowd[Symbol.asyncDispose]();
  say("kills the server and looks again");
  await host.restart();

  const end = await timed.ask("look", TimedSeen);

  const seen: Seen = {
    ...{ plan, from, timed: timedWork, others, end },
    ...{ head: head.position, settled: [timedSettled, crowdSettled] },
    samples: [timedWork.samples, crowdWork.samples],
  };

  const verdict = judge(seen);

  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    ...{ cwd: import.meta.dirname, encoding: "utf8" },
  }).trim();

  console.log(
    describe(
      seen,
      {
        ...{
          commit,
          host: host.title,
          cores: divide?.text ?? "",
          snapshots: host.snapshots(),
        },
      },
      verdict,
    ),
  );

  if (verdict.broken.length > 0) {
    return exit.promiseBroken;
  }

  if (verdict.unsure.length > 0) {
    return exit.couldNotRun;
  }

  return verdict.slow.length > 0 ? exit.failed : exit.ok;
}

await runMain(run);
