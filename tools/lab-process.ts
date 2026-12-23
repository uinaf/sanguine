import { execFile } from "node:child_process";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { Checkout } from "./checkout.ts";
import { CouldNotRun } from "./exit.ts";

const run = promisify(execFile);
const politeStopMs = 5000;
const forcedStopMs = 2000;
const pollMs = 50;

export type LabRecord = { pid: number; started: string; port: number };

type Process = { pid: number; group: number; dead: boolean; started: string };

export function labAddress(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export async function askHealth(port: number): Promise<string | undefined> {
  try {
    const response = await fetch(`${labAddress(port)}/health`, {
      signal: AbortSignal.timeout(1000),
    });

    return response.ok ? await response.text() : undefined;
  } catch {
    return undefined;
  }
}

function recordFile(checkout: Checkout): string {
  return join(checkout.state, "lab.pid");
}

function parseRecord(text: string): LabRecord | undefined {
  const fields = /^pid=(?<pid>[1-9]\d*) port=(?<port>\d+) started=(?<started>.+)\n$/u.exec(
    text,
  )?.groups;

  return fields?.["started"] === undefined
    ? undefined
    : { pid: Number(fields["pid"]), port: Number(fields["port"]), started: fields["started"] };
}

export async function readRecord(checkout: Checkout): Promise<LabRecord | undefined> {
  const file = recordFile(checkout);
  const text = await readFile(file, "utf8").catch(() => undefined);

  if (text === undefined) {
    return undefined;
  }

  const record = parseRecord(text);

  if (record === undefined) {
    throw new CouldNotRun(`${file} is damaged. Stop the lab by hand, then delete the file`);
  }

  return record;
}

export async function writeRecord(checkout: Checkout, record: LabRecord): Promise<void> {
  await writeFile(
    recordFile(checkout),
    `pid=${record.pid} port=${record.port} started=${record.started}\n`,
    { flag: "wx" },
  );
}

export async function removeRecord(checkout: Checkout, record: LabRecord): Promise<void> {
  const current = await readRecord(checkout);

  if (current?.pid === record.pid && current.started === record.started) {
    await rm(recordFile(checkout), { force: true });
  }
}

async function listLinux(): Promise<Array<Process>> {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/u.test(name));

  const processes = await Promise.all(
    pids.map(async (pid): Promise<Array<Process>> => {
      const text = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
      const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
      const [state, , group] = fields;
      const started = fields[19];

      return group === undefined || started === undefined
        ? []
        : [{ pid: Number(pid), group: Number(group), dead: state === "Z", started }];
    }),
  );

  return processes.flat();
}

async function listMac(): Promise<Array<Process>> {
  const { stdout } = await run("ps", ["-A", "-o", "pid=,pgid=,stat=,lstart="], {
    env: { LC_ALL: "C" },
    maxBuffer: 16 * 1024 * 1024,
  });

  return stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, group, state = "", ...started] = line.trim().split(/\s+/u);

      return {
        pid: Number(pid),
        group: Number(group),
        dead: state.startsWith("Z"),
        started: started.join(" "),
      };
    });
}

async function listProcesses(): Promise<Array<Process>> {
  return process.platform === "darwin" ? listMac() : listLinux();
}

export async function identify(pid: number): Promise<string | undefined> {
  return (await listProcesses()).find((candidate) => candidate.pid === pid)?.started;
}

export async function isRunning(record: LabRecord): Promise<boolean> {
  const processes = await listProcesses();
  const leader = processes.find(({ pid }) => pid === record.pid);

  return (
    (leader === undefined || leader.started === record.started) &&
    processes.some(({ group, dead }) => group === record.pid && !dead)
  );
}

async function waitUntilStopped(record: LabRecord, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs;

  while (await isRunning(record)) {
    if (Date.now() > deadline) {
      return false;
    }

    await sleep(pollMs);
  }

  return true;
}

function signalGroup(record: LabRecord, signal: NodeJS.Signals): void {
  try {
    process.kill(-record.pid, signal);
  } catch {}
}

export async function stopLab(
  checkout: Checkout,
  record: LabRecord,
): Promise<"stopped" | "was not running" | "still running"> {
  if (!(await isRunning(record))) {
    await removeRecord(checkout, record);

    return "was not running";
  }

  signalGroup(record, "SIGTERM");

  if (!(await waitUntilStopped(record, politeStopMs))) {
    signalGroup(record, "SIGKILL");

    if (!(await waitUntilStopped(record, forcedStopMs))) {
      return "still running";
    }
  }

  await removeRecord(checkout, record);

  return "stopped";
}
