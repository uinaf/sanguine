import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { object, optional, parse, string, unknown } from "valibot";

import { thisCheckout } from "../../tools/checkout.ts";
import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { labAddress } from "../../tools/lab-process.ts";
import { commands } from "./src/commands.ts";
import { openPanel } from "./src/panel.ts";

const usage = `pnpm panel              start the lab and its panel
pnpm panel <command>    do what a button does, in the panel that runs

${commands.map(({ name, says }) => `  ${name.padEnd(16)}${says}`).join("\n")}
  ${"replay <token>".padEnd(16)}Shows a session that the simulator saved.
  ${"sight".padEnd(16)}Prints what is true right now.`;

const Problem = object({ problem: string() });

async function start(): Promise<number> {
  const checkout = thisCheckout();

  execFileSync("pnpm", ["run", "prelab"], { cwd: checkout.root, stdio: "inherit" });

  const panel = await openPanel({
    ...{ checkout: checkout.id, port: checkout.port, commands },
    storage: join(checkout.state, "panel"),
  }).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "EADDRINUSE") {
      throw new CouldNotRun(
        `another program uses port ${checkout.port}, maybe the lab. Stop it with: pnpm run teardown`,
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

async function ask(path: string, body?: string): Promise<unknown> {
  const { id, port } = thisCheckout();
  const address = labAddress(port);

  const answer = async (url: string, init: RequestInit): Promise<unknown> => {
    const response = await fetch(url, init).catch((cause: unknown) => {
      throw new CouldNotRun("no panel runs in this checkout. Start it with: pnpm panel", { cause });
    });

    const said: unknown = await response.json().catch(() => ({ problem: "this is not the panel" }));

    if (!response.ok) {
      throw new CouldNotRun(parse(Problem, said).problem);
    }

    return said;
  };

  const { checkout } = parse(
    object({ checkout: optional(string()) }),
    await answer(`${address}/panel/sight`, {}),
  );

  if (checkout !== id) {
    throw new CouldNotRun("the panel on this port belongs to another checkout");
  }

  return path === "sight"
    ? answer(`${address}/panel/sight`, {})
    : answer(`${address}/panel/${path}`, { method: "POST", body: body ?? "" });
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

  const said = await ask(isReplay ? "replay" : name === "sight" ? name : `do/${name}`, token);

  console.log(JSON.stringify(parse(unknown(), said), null, 2));

  return exit.ok;
});
