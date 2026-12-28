import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Entry, Value } from "@sanguine.build/proto/v1";
import type { BrowserContext, Page } from "playwright";

import { launchBrowser } from "../../tools/launch.ts";
import { viewObjects } from "../../model/src/document.ts";
import { newState, step } from "../../model/src/model.ts";
import { readEntries } from "../../packages/core/test/words.ts";
import { bytesIn, type Lab, later, newLab } from "./lab.ts";
import { evidence } from "./people.ts";

const deadlineMs = 15_000;

/** The week of each card, by its id. */
export type Weeks = Readonly<Record<string, number>>;

export type BoardTab = {
  page: Page;
  weeks: () => Promise<Weeks>;
  status: () => Promise<string>;
  /** What stands below the button that asks the planner. */
  note: () => Promise<string>;
  button: (id: "ask" | "undo") => Promise<"on" | "off">;
  clicks: (name: string) => Promise<void>;
  sets: (card: number, week: number) => Promise<void>;
  /** Nothing more arrives on the connection of this moment. The next one hears again. */
  goesDeaf: () => Promise<void>;
};

export type Story = {
  lab: Lab;
  /** The page can be prepared before it loads. */
  opens: (prepare?: (page: Page) => Promise<void>) => Promise<BoardTab>;
  /** The entries in the storage itself, read without the server. */
  saved: () => Promise<Log>;
};

function letGoDeaf(): void {
  globalThis.WebSocket = class extends WebSocket {
    constructor(url: string | URL) {
      super(url);

      let isDeaf = false;

      addEventListener(
        "go deaf",
        () => {
          isDeaf = true;
        },
        { once: true },
      );
      this.addEventListener("message", (event) => {
        if (isDeaf) {
          event.stopImmediatePropagation();
        }
      });
    }
  };
}

/** Looks until it finds what is wanted, and gives what it saw last. */
export async function look<T>(read: () => Promise<T> | T, isWanted: (seen: T) => boolean) {
  const deadline = performance.now() + deadlineMs;
  let seen = await read();

  while (!isWanted(seen) && performance.now() < deadline) {
    await sleep(20);
    seen = await read();
  }

  return seen;
}

export const lookFor = (read: () => Promise<string> | string, wanted: string): Promise<string> =>
  look(read, (seen) => seen === wanted);

/** Such as `35 on week 10, 5 on week 20`. */
export function countWeeks(weeks: Weeks): string {
  const counts = new Map<number, number>();

  for (const week of Object.values(weeks)) {
    counts.set(week, (counts.get(week) ?? 0) + 1);
  }

  return [...counts]
    .toSorted(([one], [other]) => one - other)
    .map(([week, count]) => `${count} on week ${week}`)
    .join(", ");
}

type Named = { readonly name: string; readonly value: Value };

const weekOf = ({ fields }: { readonly fields: ReadonlyArray<Named> }): number => {
  const kind = fields.find(({ name }) => name === "week")?.value.kind;

  return kind?.case === "whole" ? kind.value : 0;
};

type Log = ReadonlyArray<Uint8Array>;

/** What the model makes of the log alone. No code of the core, the room or the page has a part in it. */
export function weeksOf(log: Log): Weeks {
  const { state, output } = step(newState, {
    kind: { case: "load", value: { after: 0, entries: [...log] } },
  });

  if (output.case !== "done") {
    throw new Error(`the model does not read the log: ${output.case}`);
  }

  return Object.fromEntries(
    viewObjects(state.confirmed.document).map((object) => [object.id, weekOf(object)]),
  );
}

export const weeksInFile = (lab: Lab): Weeks => weeksOf(bytesIn(lab));

const writerOf = ({ writers: [author] }: Entry): string =>
  author?.agent === undefined
    ? (author?.id ?? "nobody")
    : `the ${author.id} in run ${author.agent.run} for ${author.agent.personId}`;

const changesIn = ({ kind }: Entry) => (kind.case === "edit" ? kind.value.changes : []);

export type Move = { writer: string; card: string; week: number };

/** Each change of a week in the log, in order. */
export const movesOf = (log: Log): Array<Move> =>
  readEntries([...log]).flatMap((entry) =>
    changesIn(entry).flatMap(({ kind }): Array<Move> =>
      kind.case === "fieldSet" && kind.value.field.value.kind.case === "whole"
        ? [
            {
              writer: writerOf(entry),
              card: kind.value.objectId,
              week: kind.value.field.value.kind.value,
            },
          ]
        : [],
    ),
  );

export const movesIn = (lab: Lab): Array<Move> => movesOf(bytesIn(lab));

const cardId = (card: number): string => `card-${String(card).padStart(2, "0")}`;

async function openTab(
  context: BrowserContext,
  lab: Lab,
  notes: Array<string>,
  prepare?: (page: Page) => Promise<void>,
): Promise<BoardTab> {
  const page = await context.newPage();

  page.setDefaultTimeout(deadlineMs);
  page.on("console", (message) => notes.push(`${message.type()}: ${message.text()}`));
  page.on("pageerror", (error) => notes.push(`error in the page: ${error.message}`));
  await page.addInitScript(letGoDeaf);
  await prepare?.(page);
  await page.goto(`http://127.0.0.1:${lab.port}/board`);

  return {
    page,
    weeks: async () =>
      Object.fromEntries(
        await page
          .locator("#cards li")
          .evaluateAll((rows) =>
            rows.map((row): [string, number] => [
              row.id,
              Number(row.querySelector("select")?.value),
            ]),
          ),
      ),
    status: async () => (await page.locator("#status").textContent()) ?? "",
    note: async () => (await page.locator("#ask-note").textContent()) ?? "",
    button: async (id) => ((await page.locator(`#${id}`).isEnabled()) ? "on" : "off"),
    clicks: (name) => page.getByRole("button", { name }).click(),
    sets: async (card, week) => {
      await page.locator(`#${cardId(card)} select`).selectOption(String(week));
    },
    goesDeaf: () =>
      page.evaluate(() => {
        dispatchEvent(new Event("go deaf"));
      }),
  };
}

/** The board in real tabs, with a real server and a real storage. A failure keeps what they had. */
export async function withBoard<T>(
  name: string,
  play: (story: Story) => Promise<T>,
  env: Record<string, string> = {},
  savedIn = async (lab: Lab): Promise<Log> => bytesIn(lab),
): Promise<T> {
  const lab = await newLab(undefined, undefined, env);
  const saved = () => savedIn(lab);
  const browser = await launchBrowser();

  later(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 1000, height: 760 } });
  const notes: Array<string> = [];
  const wire: Array<string> = [];

  context.on("page", (page) => {
    const who = `tab ${context.pages().length}`;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        wire.push(`${who} -> ${Buffer.isBuffer(payload) ? payload.toString("hex") : payload}`);
      });
    });
  });

  try {
    await lab.start();

    return await play({
      lab,
      saved,
      opens: (prepare) => openTab(context, lab, notes, prepare),
    });
  } catch (error) {
    const folder = join(evidence, name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-"));

    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "console.txt"), `${notes.join("\n")}\n`);
    await writeFile(join(folder, "wire.txt"), `${wire.join("\n")}\n`);
    await writeFile(
      join(folder, "stored.json"),
      JSON.stringify(await saved().then(movesOf, String), undefined, 2),
    );

    for (const [index, page] of context.pages().entries()) {
      await page.screenshot({ path: join(folder, `tab-${index + 1}.png`), fullPage: true });
    }

    const failure = Error.isError(error) ? error : new Error(String(error));

    failure.message += `\nWhat the tabs had is in ${folder}`;
    throw failure;
  }
}
