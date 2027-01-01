import { open, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { protocol } from "@sanguine.build/proto/protocol";
import { parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { DrawingFile, readDrawing } from "./drawing-file.ts";
import { takeDrawing } from "./take-drawing.ts";

const usage = `node apps/www/export/main.ts take --from <site> --to <file> [--protocol <n>]
node apps/www/export/main.ts read <file>

take needs ACCESS_TOKEN, the token of Cloudflare Access. read prints one line of JSON for each stroke.`;

async function isInCheckout(folder: string): Promise<boolean> {
  const found = await stat(join(folder, ".git")).catch(() => undefined);

  return (
    found !== undefined || (folder !== dirname(folder) && (await isInCheckout(dirname(folder))))
  );
}

const readBack = async (file: string) =>
  readDrawing(parse(DrawingFile, JSON.parse(await readFile(file, "utf8"))));

async function writeNew(file: string, text: string): Promise<void> {
  const opened = await open(file, "wx", 0o600);

  try {
    await opened.writeFile(text);
    await opened.sync();
  } catch (error) {
    await rm(file);
    throw error;
  } finally {
    await opened.close();
  }
}

async function take(from: string, to: string, speaks: number): Promise<number> {
  const folder = await realpath(dirname(to));
  const file = join(folder, basename(to));
  const accessToken = process.env["ACCESS_TOKEN"];

  if (accessToken === undefined || accessToken === "") {
    throw new CouldNotRun("ACCESS_TOKEN is missing");
  }

  if (await isInCheckout(folder)) {
    throw new CouldNotRun(
      "the drawing belongs to its testers, so keep it out of every Git checkout",
    );
  }

  const drawing = await takeDrawing({ from, accessToken, protocol: speaks });

  await writeNew(file, `${JSON.stringify(drawing)}\n`);

  const strokes = await readBack(file);

  process.stdout.write(
    `${strokes.length} strokes from ${drawing.entries.length} entries, read back\n`,
  );

  return exit.ok;
}

await runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string" },
      to: { type: "string" },
      protocol: { type: "string", default: String(protocol) },
    },
  });

  const [command, file] = positionals;
  const { from, to } = values;

  if (command === "take" && from !== undefined && to !== undefined) {
    return take(from, to, Number(values.protocol));
  }

  if (command === "read" && file !== undefined) {
    for (const stroke of await readBack(file)) {
      process.stdout.write(`${JSON.stringify(stroke)}\n`);
    }

    return exit.ok;
  }

  throw new CouldNotRun(usage);
});
