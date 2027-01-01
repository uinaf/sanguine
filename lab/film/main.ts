import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { startApp } from "@sanguine.build/testing";
import { chromium, type Locator } from "playwright";

const run = promisify(execFile);
const size = { width: 1100, height: 1020 };
const sharpness = 1.5;
const askPlanner = "Move every task one week later";

const five = [
  "Find a stage",
  "Borrow the tents",
  "Name a lead helper",
  "Design the poster",
  "Buy the prizes",
];

const target = resolve(process.argv[2] ?? ".sanguine/film/main-demo.mp4");

await run("ffmpeg", ["-version"]).catch(() => {
  throw new Error("The film needs ffmpeg. Install it, and run this again.");
});

await using parts = new AsyncDisposableStack();

const folder = await mkdtemp(join(tmpdir(), "sanguine-film-"));

parts.defer(() => rm(folder, { recursive: true, force: true }));

const app = parts.use(
  await startApp(new URL("../../examples/main-demo/server.ts", import.meta.url)),
);

const browser = await chromium.launch({ args: [`--force-device-scale-factor=${sharpness}`] });

parts.defer(() => browser.close());

const context = await browser.newContext({
  viewport: size,
  deviceScaleFactor: sharpness,
  colorScheme: "light",
  locale: "en-GB",
});

const page = await context.newPage();

page.setDefaultTimeout(15_000);

const { screencast } = page;
const status = page.locator(".bar [role=status]");
const button = (name: string) => page.getByRole("button", { name }).first();
const week = (title: string) => page.getByLabel(`Week of ${title}`, { exact: true });

const sees = (words: string) => page.getByText(words).first().waitFor();

const cardsOnWeek = async (wanted: number, count: number) => {
  const deadline = performance.now() + 15_000;

  const counted = () =>
    page
      .locator("article select")
      .evaluateAll(
        (all, value) => all.filter((one) => "value" in one && one.value === String(value)).length,
        wanted,
      );

  while ((await counted()) !== count) {
    if (performance.now() > deadline) {
      throw new Error(`${await counted()} cards are on week ${wanted}, and not ${count}`);
    }

    await sleep(20);
  }
};

let caption: AsyncDisposable | undefined;

const says = async (words: string) => {
  const last = caption;

  caption = await screencast.showOverlay(
    `<div style="position:fixed;inset:auto 0 0;padding:14px 24px;background:#111;color:#fff;font:600 24px/1.3 system-ui,sans-serif">${words}</div>`,
  );
  await last?.[Symbol.asyncDispose]();
};

const marks = async (thing: Locator, color: string) => {
  const box = await thing.boundingBox();

  if (box === null) {
    throw new Error("The page does not show what the film points at");
  }

  return screencast.showOverlay(
    `<div style="position:fixed;left:${box.x - 6}px;top:${box.y - 4}px;width:${box.width + 12}px;height:${box.height + 8}px;box-sizing:border-box;border:3px solid ${color};border-radius:8px"></div>`,
  );
};

const frames: Array<{ readonly file: string; readonly at: number }> = [];
const writes: Array<Promise<void>> = [];

await page.goto(app.url);

await button("Add 40 cards").waitFor();

await screencast.start({
  size: { width: size.width * sharpness, height: size.height * sharpness },
  quality: 92,
  onFrame: ({ data, timestamp }) => {
    const file = join(folder, `${frames.length}.jpg`);

    frames.push({ file, at: timestamp });

    const writing = writeFile(file, data);

    writing.catch(() => {});
    writes.push(writing);
  },
});

await screencast.showActions({
  duration: 700,
  style: { title: "display:none", highlight: "outline:3px solid #06f;border-radius:6px" },
});

await says("A plan for a street party");

await sleep(1500);

await button("Add 40 cards").click();

await cardsOnWeek(10, 40);

await sleep(1500);

await says("An agent moves all 40 cards one week later");

await sleep(1500);

await button(askPlanner).click();

await cardsOnWeek(11, 40);

await sees("40 cards. Finished");

await sleep(1500);

await says("You set five of them to week 20");

await sleep(1000);

const changed = new AsyncDisposableStack();

for (const title of five) {
  await week(title).hover();
  await sleep(500);
  await week(title).selectOption("20");
  changed.use(await marks(week(title), "#06f"));
  await sleep(400);
}

await cardsOnWeek(20, 5);

await sees("Saved");

await sleep(1200);

await changed.disposeAsync();

await says("The server is killed: kill -9");

await sleep(1200);

await app.kill();

await sees("No connection");

const mark = await marks(status, "#d22");

await sleep(3000);

await mark[Symbol.asyncDispose]();

await says("It starts again. Nothing is lost");

await app.start();

await status.getByText("Saved", { exact: true }).waitFor();

await cardsOnWeek(11, 35);

await cardsOnWeek(20, 5);

const back = await marks(status, "#180");

await sleep(2500);

await back[Symbol.asyncDispose]();

await says("One click undoes the work of the agent");

await sleep(1800);

await button("Undo").click();

await sees("Its changes to 35 cards are undone. 5 cards stay as they are:");

await cardsOnWeek(10, 35);

await cardsOnWeek(20, 5);

await sleep(1500);

await says("Your five changes stay, and the page names them");

for (const title of five) {
  await sees(`${title}: week 20, by you`);
  await marks(week(title), "#06f");
}

await sleep(7000);

await screencast.stop();

const end = Date.now();

await Promise.all(writes);

const list = frames.flatMap(({ file, at }, index) => {
  const next = frames[index + 1]?.at ?? Math.max(end, at + 40);

  return [`file '${file}'`, `duration ${((next - at) / 1000).toFixed(3)}`];
});

const last = frames.at(-1);

if (last === undefined) {
  throw new Error("The browser gave no picture");
}

await writeFile(join(folder, "list.txt"), [...list, `file '${last.file}'`, ""].join("\n"));

await mkdir(dirname(target), { recursive: true });

const finished = join(folder, "film.mp4");

await run("ffmpeg", [
  ...["-y", "-loglevel", "error", "-f", "concat", "-safe", "0"],
  ...[
    "-i",
    join(folder, "list.txt"),
    "-vf",
    "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,format=yuv420p",
  ],
  ...["-c:v", "libx264", "-crf", "20", "-preset", "slow", "-color_range", "tv"],
  ...["-movflags", "+faststart", finished],
]);

await rename(finished, target).catch(async (error: unknown) => {
  if (!Error.isError(error) || !("code" in error) || error.code !== "EXDEV") {
    throw error;
  }

  await copyFile(finished, target);
});

console.log(target);
