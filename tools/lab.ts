import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { type Checkout, thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import {
  askHealth,
  identify,
  isRunning,
  labAddress,
  type LabRecord,
  readRecord,
  removeRecord,
  stopLab,
  writeRecord,
} from "./lab-process.ts";

const startLimitMs = 30_000;
const pollMs = 50;
const parentPollMs = 250;

async function requireFreePort(port: number): Promise<void> {
  const probe = createServer();

  probe.listen(port, "127.0.0.1");

  try {
    await once(probe, "listening");
  } catch (error) {
    throw new CouldNotRun(
      `another program uses port ${port}. Stop it, or choose a port with SANGUINE_PORT`,
      { cause: error },
    );
  }

  probe.close();
  await once(probe, "close");
}

async function requireStopped(checkout: Checkout): Promise<void> {
  const record = await readRecord(checkout);

  if (record === undefined) {
    return;
  }

  if (await isRunning(record)) {
    throw new CouldNotRun(
      `the lab of this checkout already runs at ${labAddress(record.port)}. Stop it with: pnpm run teardown`,
    );
  }

  await removeRecord(checkout, record);
}

async function start(
  checkout: Checkout,
  whenEnded: () => void,
): Promise<{ child: ChildProcess; record: LabRecord }> {
  await mkdir(checkout.storage, { recursive: true });

  const child = spawn(process.execPath, [join(checkout.root, "lab/server.ts")], {
    cwd: checkout.root,
    detached: true,
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      SANGUINE_CHECKOUT: checkout.id,
      SANGUINE_PORT: String(checkout.port),
      SANGUINE_STORAGE: checkout.storage,
    },
  });

  child.once("exit", whenEnded);

  if (child.pid === undefined) {
    throw new CouldNotRun("could not start the lab server", {
      cause: await once(child, "error"),
    });
  }

  const record = {
    pid: child.pid,
    started: (await identify(child.pid)) ?? "ended at once",
    port: checkout.port,
  };

  try {
    await writeRecord(checkout, record);
  } catch (error) {
    child.kill("SIGKILL");

    throw new CouldNotRun("another lab of this checkout started at the same time", {
      cause: error,
    });
  }

  return { child, record };
}

async function waitUntilReady(checkout: Checkout, ended: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + startLimitMs;

  while (!ended.aborted && Date.now() < deadline) {
    if ((await askHealth(checkout.port)) === checkout.id) {
      return true;
    }

    await sleep(pollMs);
  }

  return false;
}

await runMain(async () => {
  const checkout = thisCheckout();
  const asked = new AbortController();
  const ended = new AbortController();

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      asked.abort();
      ended.abort();
    });
  }

  const parent = process.ppid;

  setInterval(() => {
    if (process.ppid !== parent) {
      asked.abort();
      ended.abort();
    }
  }, parentPollMs).unref();

  await requireStopped(checkout);
  await requireFreePort(checkout.port);

  const { child, record } = await start(checkout, () => {
    ended.abort();
  });

  const ready = await waitUntilReady(checkout, ended.signal);

  if (ready) {
    console.log(`The lab is ready at ${labAddress(checkout.port)}`);
    console.log(`Its storage is ${checkout.storage}`);

    if (!ended.signal.aborted) {
      await once(ended.signal, "abort");
    }
  } else if (!asked.signal.aborted) {
    console.error("The lab server did not become ready");
  }

  const result = await stopLab(checkout, record);

  if (result === "still running") {
    console.error(`The lab server ${record.pid} is still running`);

    return exit.failed;
  }

  if (asked.signal.aborted || (ready && child.exitCode === 0)) {
    console.log("The lab is stopped");

    return exit.ok;
  }

  console.error("The lab server ended by itself");

  return exit.failed;
});
