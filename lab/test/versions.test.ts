import { setTimeout as sleep } from "node:timers/promises";

import { decodeClientMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import type { Page } from "playwright";
import { afterEach, expect, test } from "vite-plus/test";

import { patience } from "../../packages/client/src/budget.ts";
import { type BoardTab, look, lookFor, movesIn, type Story, withBoard } from "./board.ts";
import { cleanUp, type Lab } from "./lab.ts";
import { fillDevice } from "./people.ts";

afterEach(cleanUp);

const limitMs = 60_000;
const tooOld = "This page is too old. Reload it to go on";
const reload = "Load the page again";

type Version = { isOld: boolean; hellos: number };

const speaking =
  (version: Version) =>
  (page: Page): Promise<void> =>
    page.routeWebSocket(/\/board\/canvas$/u, (socket) => {
      const server = socket.connectToServer();

      socket.onMessage((data) => {
        const message = decodeClientMessage(new Uint8Array(Buffer.from(data)));

        if (!message.ok) {
          throw new Error("the page sent a message that the schema refuses");
        }

        const { kind, oldestOpenEdit } = message.value;

        if (kind.case !== "hello") {
          server.send(data);

          return;
        }

        const protocol = version.isOld ? 1 : kind.value.protocol;
        const hello = { case: "hello", value: { ...kind.value, protocol } } as const;
        const changed = encodeClientMessage({ oldestOpenEdit, kind: hello });

        if (!changed.ok) {
          throw new Error("the schema refuses the changed hello");
        }

        version.hellos += 1;
        server.send(Buffer.from(changed.bytes));
      });
    });

const weeksOfAnn = (lab: Lab): Array<string> =>
  movesIn(lab)
    .filter(({ writer }) => writer === "ann")
    .map(({ card, week }) => `${card} on ${week}`);

test(
  "a page that is too old says so, stops trying, and loses no edit in the reload",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const version = { isOld: false, hellos: 0 };
      const ann = await opens(speaking(version));
      const button = ann.page.getByRole("button", { name: reload });

      await ann.clicks("Add 40 cards");
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");
      await lab.kill();
      await ann.sets(1, 20);
      expect(await lookFor(ann.status, "Not saved yet. No connection")).toBe(
        "Not saved yet. No connection",
      );

      version.isOld = true;
      await lab.start();
      expect(await lookFor(ann.status, `Not saved yet. ${tooOld}`)).toBe(
        `Not saved yet. ${tooOld}`,
      );
      expect(await button.isVisible(), "the button that reloads").toBe(true);

      const { hellos } = version;

      await ann.sets(2, 20);
      await sleep(2 * patience.longestPauseMs);
      expect(version.hellos, "how often it said hello").toBe(hellos);
      expect(await ann.status()).toBe(`Not saved yet. ${tooOld}`);
      expect(weeksOfAnn(lab), "before the reload").toEqual([]);

      version.isOld = false;
      await button.click();
      expect(await lookFor(() => weeksOfAnn(lab).join(), "card-01 on 20,card-02 on 20")).toBe(
        "card-01 on 20,card-02 on 20",
      );
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    }),
);

async function getsOld({ lab, opens }: Story): Promise<{ ann: BoardTab; version: Version }> {
  const version = { isOld: false, hellos: 0 };
  const ann = await opens(speaking(version));

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await lab.kill();
  version.isOld = true;
  await lab.start();
  await ann.sets(1, 20);
  expect(await lookFor(ann.status, `Not saved yet. ${tooOld}`)).toBe(`Not saved yet. ${tooOld}`);

  return { ann, version };
}

test(
  "a page that is too old offers no reload while only the page has a change",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async (story) => {
      const { ann } = await getsOld(story);
      const button = ann.page.getByRole("button", { name: reload });
      const warning = "Needs your answer. This page is too old. Do not reload it yet";

      await ann.page.evaluate(fillDevice, { how: "throws at once", isLimited: true } as const);
      await ann.sets(2, 20);
      expect(await lookFor(ann.status, warning)).toBe(warning);
      expect(await button.isVisible(), "while the device is full").toBe(false);

      await ann.page.evaluate(() => {
        dispatchEvent(new Event("the device is free"));
      });
      await ann.clicks("Try again");
      expect(await lookFor(ann.status, `Not saved yet. ${tooOld}`)).toBe(
        `Not saved yet. ${tooOld}`,
      );
      expect(await button.isVisible(), "once the device has it").toBe(true);
    }),
);

const swapKept = (bytes: Array<number>): Promise<Array<number>> =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open("sanguine board");

    opening.addEventListener("error", () => {
      reject(new Error("the device does not open", { cause: opening.error }));
    });
    opening.addEventListener("success", () => {
      const writing = opening.result.transaction("tabs", "readwrite");
      const tabs = writing.objectStore("tabs");
      const cursor = tabs.openCursor();
      let before: Array<number> = [];

      cursor.addEventListener("success", () => {
        const record: { edits: Array<{ edit: Uint8Array }> } | undefined = cursor.result?.value;
        const [first] = record?.edits ?? [];

        if (first === undefined) {
          cursor.result?.continue();
        } else {
          before = [...first.edit];
          first.edit = new Uint8Array(bytes);
          cursor.result?.update(record);
        }
      });
      writing.addEventListener("complete", () => {
        opening.result.close();
        resolve(before);
      });
    });
  });

test(
  "a page opens without a kept change that it cannot read, says so, and leaves it on the device",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async (story) => {
      const { ann, version } = await getsOld(story);

      const cannot =
        "A closed tab has changes that this page cannot read. They stay on this device";

      const ofLaterVersion = [255, 255];
      const kept = await ann.page.evaluate(swapKept, ofLaterVersion);

      version.isOld = false;
      await ann.clicks(reload);
      expect(await lookFor(ann.status, cannot)).toBe(cannot);
      expect(Object.keys(await ann.weeks()), "the cards on the page").toHaveLength(40);
      await ann.sets(2, 20);
      expect(await lookFor(() => weeksOfAnn(story.lab).join(), "card-02 on 20")).toBe(
        "card-02 on 20",
      );

      await ann.page.reload();
      expect(await lookFor(ann.status, cannot), "after one more reload").toBe(cannot);
      expect(await ann.page.evaluate(swapKept, kept), "what the device has").toEqual(
        ofLaterVersion,
      );

      expect(await lookFor(ann.status, "Needs your answer")).toBe("Needs your answer");
      await ann.clicks("Try again");
      expect(await lookFor(() => weeksOfAnn(story.lab).join(), "card-02 on 20,card-01 on 20")).toBe(
        "card-02 on 20,card-01 on 20",
      );
    }),
);

const endAsBefore = (mustChange: boolean): Promise<Array<string>> =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open("sanguine board");

    opening.addEventListener("error", () => {
      reject(new Error("the device does not open", { cause: opening.error }));
    });
    opening.addEventListener("success", () => {
      const writing = opening.result.transaction("tabs", "readwrite");
      const cursor = writing.objectStore("tabs").openCursor();
      const ends: Array<string> = [];

      cursor.addEventListener("success", () => {
        const record:
          | {
              id: string;
              historyId: string;
              edits: Array<{ edit: Uint8Array }>;
              unseen: Array<{ edit: Uint8Array; how: { reason?: unknown }; historyId: string }>;
            }
          | undefined = cursor.result?.value;

        const [first] = record?.edits ?? [];

        if (mustChange && record !== undefined && first !== undefined) {
          const how = { state: "refused", reason: "not sent" };

          record.id = "";
          record.edits = [];
          record.unseen = [{ edit: first.edit, how, historyId: record.historyId }];
          cursor.result?.update(record);
        }

        ends.push(...(record?.unseen ?? []).map(({ how }) => String(how.reason)));
        cursor.result?.continue();
      });
      writing.addEventListener("complete", () => {
        opening.result.close();
        resolve(ends);
      });
    });
  });

test(
  "a page opens beside a record from before edit ids, and does not call its change saved",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async (story) => {
      const { ann, version } = await getsOld(story);

      const cannot =
        "A closed tab has changes that this page cannot read. They stay on this device";

      expect(await ann.page.evaluate(endAsBefore, true)).toEqual(["not sent"]);
      version.isOld = false;
      await ann.clicks(reload);
      expect(await lookFor(ann.status, cannot)).toBe(cannot);
      expect(Object.keys(await ann.weeks()), "the cards on the page").toHaveLength(40);
      expect(await ann.page.evaluate(endAsBefore, false), "what the device has").toEqual([
        "not sent",
      ]);
      expect(weeksOfAnn(story.lab)).toEqual([]);
    }),
);

test(
  "a page says that it cannot read what a closed tab left, and takes over the other closed tab",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const cannot =
        "A closed tab has changes that this page cannot read. They stay on this device";

      const offline = "Not saved yet. No connection";
      const ofLaterVersion = [255, 255];
      const [one, two] = [await opens(), await opens()];

      await one.clicks("Add 40 cards");
      expect(await lookFor(one.status, "Saved")).toBe("Saved");
      expect(await lookFor(async () => String(Object.keys(await two.weeks()).length), "40")).toBe(
        "40",
      );
      await lab.kill();
      await one.sets(1, 20);
      await two.sets(2, 20);
      expect(await lookFor(one.status, offline)).toBe(offline);
      expect(await lookFor(two.status, offline)).toBe(offline);

      const kept = await two.page.evaluate(swapKept, ofLaterVersion);

      await one.page.close();
      await two.page.close();
      await lab.start();

      let hold = false;
      const release = Promise.withResolvers<() => void>();

      const three = await opens((page) =>
        page.routeWebSocket(/\/board\/canvas$/u, (socket) => {
          const server = socket.connectToServer();
          socket.onMessage((data) => {
            const message = decodeClientMessage(new Uint8Array(Buffer.from(data)));

            if (hold && message.ok && message.value.kind.case === "question") {
              release.resolve(() => server.send(data));

              return;
            }

            server.send(data);
          });
        }),
      );

      expect(await lookFor(three.status, "Needs your answer")).toBe("Needs your answer");
      await three.clicks("Try again");
      expect(
        await look(
          () => weeksOfAnn(lab),
          (moves) => moves.length > 0,
        ),
      ).toHaveLength(1);
      expect(await lookFor(three.status, cannot)).toBe(cannot);
      hold = true;
      expect(await three.page.evaluate(swapKept, kept), "what the device has").toEqual(
        ofLaterVersion,
      );
      expect(await lookFor(three.status, "Needs your answer")).toBe("Needs your answer");
      const send = await release.promise;
      expect(await three.page.getByRole("button", { name: "Try again" }).isDisabled()).toBe(true);
      hold = false;
      send();
      await three.clicks("Try again");
      expect(
        await look(
          () => weeksOfAnn(lab).toSorted(),
          (moves) => moves.length > 1,
        ),
      ).toEqual([...["card-01 on 20", "card-02 on 20"]]);
      expect(await lookFor(three.status, "Saved")).toBe("Saved");
    }),
);
