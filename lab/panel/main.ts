import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { type GenericSchema, type InferOutput, is, literal, object, parse } from "valibot";

import { thisCheckout } from "../../tools/checkout.ts";
import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { labAddress } from "../../tools/lab-process.ts";
import { commands } from "./src/commands.ts";
import { openPanel } from "./src/panel.ts";
import { Problem, Replayed, Sight } from "./src/schemas.ts";

const usage = `pnpm panel              start the lab and its panel
pnpm panel <command>    do what a button does, in the panel that runs

${commands.map(({ name, says }) => `  ${name.padEnd(16)}${says}`).join("\n")}
  ${"replay <token>".padEnd(16)}Shows a session that the simulator saved.
  ${"sight".padEnd(16)}Prints what is true right now.`;

const PortTaken = object({ code: literal("EADDRINUSE") });

async function start(): Promise<number> {
  const checkout = thisCheckout();

  execFileSync("pnpm", ["run", "prelab"], { cwd: checkout.root, stdio: "inherit" });

  const panel = await openPanel({
    ...{ checkout: checkout.id, port: checkout.port, commands },
    storage: join(checkout.state, "panel"),
  }).catch((cause: unknown) => {
    if (is(PortTaken, cause)) {
      throw new CouldNotRun(
        `port ${checkout.port} is taken. Stop another panel with Ctrl+C, and the lab with: pnpm run teardown`,
        { cause },
      );
    }

    throw cause;
  });

  console.log(`The panel is at ${panel.address}/panel`);
  console.log(`The lab is at ${panel.address}`);

  const asked = new AbortController();

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      asked.abort();
    });
  }

  await once(asked.signal, "abort");
  await panel.close();

  return exit.ok;
}

async function ask<T extends GenericSchema>(
  schema: T,
  path: string,
  init: RequestInit = {},
): Promise<InferOutput<T>> {
  const address = `${labAddress(thisCheckout().port)}/panel/${path}`;

  const response = await fetch(address, init).catch((cause: unknown) => {
    throw new CouldNotRun("no panel runs in this checkout. Start it with: pnpm panel", { cause });
  });

  const said: unknown = await response.json().catch(() => ({ problem: "this is not the panel" }));

  if (!response.ok) {
    throw new CouldNotRun(parse(Problem, said).problem);
  }

  return parse(schema, said);
}

async function requireOwnPanel(): Promise<void> {
  const { checkout } = await ask(Sight, "sight");

  if (checkout !== thisCheckout().id) {
    throw new CouldNotRun("the panel on this port belongs to another checkout");
  }
}

await runMain(async () => {
  const [name, token, ...rest] = process.argv.slice(2);

  if (name === undefined) {
    return start();
  }

  if (name === "--help") {
    console.log(usage);

    return exit.ok;
  }

  const isReplay = name === "replay";
  const isKnown = isReplay || name === "sight" || commands.some((command) => command.name === name);

  if (!isKnown || rest.length > 0 || isReplay !== (token !== undefined)) {
    throw new CouldNotRun(`the panel does not know this command\n\n${usage}`);
  }

  await requireOwnPanel();

  const said = isReplay
    ? await ask(Replayed, "replay", { method: "POST", body: token ?? "" })
    : await ask(Sight, name === "sight" ? name : `do/${name}`, {
        method: name === "sight" ? "GET" : "POST",
      });

  console.log(JSON.stringify(said, null, 2));

  return exit.ok;
});
