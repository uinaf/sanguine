import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  decodeClientMessage,
  decodeServerMessage,
  type Change,
  type Edit,
  type SavedEdit,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";
import type { Page } from "playwright";
import { object, parse, string } from "valibot";
import { expect, vi } from "vite-plus/test";

import { browserName } from "../../tools/browser.ts";
import { launchBrowser } from "../../tools/launch.ts";
import { watchFile } from "../watch.ts";
import { wordsOf } from "../../packages/room/test/harness.ts";
import { type Lab, later, newLab, storedIn } from "./lab.ts";

const deadlineMs = 15_000;
const answerLimitMs = 20_000;
const unit = 64;
export const evidence = join(import.meta.dirname, "../../.sanguine/evidence");

const Sight = object({ card: string(), text: string(), status: string(), question: string() });

type Sight = { card: string; text: string; status: string; question: string };

const withoutText = "Move me";

type Claim = {
  edit: "in the file" | "not in the file" | "never sent";
  file: string;
  server: "said saved" | "said nothing";
};

type Move = {
  who: string;
  place: string;
  sent?: { client: string; number: number; name: string };
  isConfirmed?: boolean;
};

export type FullDevice = "fails later" | "throws at once";

export type Person = {
  /** Waits until the person sees this, up to a deadline. A "Saved" that is too early ends it. */
  sees: (wanted: Partial<Sight>) => Promise<void>;
  drags: (right: number, down: number) => Promise<void>;
  /** Starts to drag and keeps the button down. */
  grabs: (right: number, down: number) => Promise<void>;
  drops: () => Promise<void>;
  /** The browser takes the drag away, as it does when a touch becomes a scroll. */
  cancels: () => Promise<void>;
  /** Puts this text in place of the one before. */
  writes: (text: string) => Promise<void>;
  clicks: (button: string) => Promise<void>;
  enabled: (button: string) => Promise<boolean>;
  /** Gives one answer to every question of the page, and says what the questions were. */
  answersAll: (button: string) => Promise<Array<string>>;
  /** From then on, the script runs before each page of this tab. */
  reloads: (script?: () => void) => Promise<void>;
  closes: () => Promise<void>;
  /** Opens an empty tab from this one. The browser copies the session storage into it. */
  opensEmptyTab: (name: string) => Promise<EmptyTab>;
  /** From now on, the digest of a move waits until the test lets it go. */
  digestsWait: () => Promise<void>;
  digestsGoOn: (howMany: number) => Promise<void>;
  /** A browser takes the write that the full disk has no room for, and ends it later. */
  fillsDevice: (how?: FullDevice) => Promise<void>;
  freesDevice: () => Promise<void>;
  /** Waits until the device of this browser has no edit that is still open. */
  endsAll: () => Promise<void>;
  /**
   * Waits until the server had its chance to confirm the last edit, while the test keeps it from being
   * stored. The page asks behind an open edit, on the same connection. If "saved" comes before that
   * answer, this waits until the page shows it.
   */
  staysOpen: () => Promise<void>;
  /** Nothing from the server reaches the tab any more, until it loads again. */
  stopsHearing: () => Promise<void>;
  /** Presses a button and keeps it down. */
  presses: (button: string, how: Press) => Promise<void>;
  /** Lets go. A mouse is over the first answer of that moment by then. */
  releases: (how: Press) => Promise<void>;
  /** The open question once the page has drawn everything that happened so far. */
  question: () => Promise<string>;
  /** The button that would get the next key, or nothing. */
  focus: () => Promise<string>;
  /** Whether the page takes an answer to its question now. */
  answering: () => Promise<"waits" | "can answer">;
  /** Every status that the person saw since the tab opened. */
  statuses: () => Array<string>;
  /** No new core opens, until the tab loads again. */
  losesCores: () => Promise<void>;
};

export type Press = "mouse" | "keyboard";

export type EmptyTab = { opensLab: () => Promise<Person> };

export type Scene = {
  lab: Lab;
  opensTab: (name: string, script?: () => void) => Promise<Person>;
  /** The same, but nothing can be saved before the test lets its digests go. */
  opensWaitingTab: (name: string) => Promise<Person>;
};

function watch(): void {
  let last = "";

  new MutationObserver(() => {
    const card = document.querySelector<HTMLElement>("#card");
    const status = document.querySelector("#status")?.textContent;
    const question = document.querySelector("#question-text")?.textContent;

    if (card === null || status === undefined || question === undefined) {
      return;
    }

    const place = card.hidden ? "nowhere" : card.style.translate.replaceAll("px", "");
    const sight = JSON.stringify({ card: place, text: card.textContent, status, question });

    if (sight !== last) {
      last = sight;
      console.debug(sight);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

function holdDigests(): void {
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const held: Array<() => void> = [];
  let isWaiting = false;

  Object.defineProperty(crypto.subtle, "digest", {
    value: async (...given: Parameters<SubtleCrypto["digest"]>) => {
      if (isWaiting) {
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      }

      return digest(...given);
    },
  });
  addEventListener("digests wait", () => {
    isWaiting = true;
  });
  addEventListener("one digest", () => {
    held.shift()?.();
  });
  addEventListener("all digests", () => {
    isWaiting = false;

    for (const go of held.splice(0)) {
      go();
    }
  });
}

const hasLimit = browserName() === "chromium";

export function fillDevice({ how, isLimited }: { how: FullDevice; isLimited: boolean }): void {
  const { put } = Object.getOwnPropertyDescriptors(IDBObjectStore.prototype);

  Object.defineProperty(IDBObjectStore.prototype, "put", {
    ...put,
    value(
      this: IDBObjectStore,
      ...record: Parameters<IDBObjectStore["put"]>
    ): IDBRequest | undefined {
      if (how === "throws at once") {
        this.transaction.abort();
        throw new DOMException("the disk is full", "QuotaExceededError");
      }

      const request = put.value?.apply(this, record);

      if (!isLimited) {
        request?.addEventListener("success", () => {
          this.transaction.abort();
        });

        return request;
      }

      put.value?.call(this, new Uint8Array(4 * 1024 * 1024), "more than the disk has room for");

      return request;
    },
  });
  addEventListener("the device is free", () => {
    Object.defineProperty(IDBObjectStore.prototype, "put", put);
  });
}

const hasNoOpenEdit = (): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open("sanguine lab");

    opening.addEventListener("error", () => {
      reject(new Error("the device does not open", { cause: opening.error }));
    });
    opening.addEventListener("success", () => {
      const store = opening.result;
      const reading = store.transaction("tabs").objectStore("tabs").getAll();

      reading.addEventListener("success", () => {
        const records: ReadonlyArray<{ edits?: ReadonlyArray<object> }> = reading.result;

        store.close();
        resolve(records.length > 0 && records.every(({ edits }) => edits?.length === 0));
      });
    });
  });

function dropMessages(): void {
  let isDeaf = false;

  addEventListener("hear nothing", () => {
    isDeaf = true;
  });
  globalThis.WebSocket = class extends WebSocket {
    constructor(url: string | URL) {
      super(url);
      this.addEventListener("message", (event) => {
        if (isDeaf) {
          event.stopImmediatePropagation();
        }
      });
    }
  };
}

/** A script for a tab that never hears its server. */
export function hearNothing(): void {
  dispatchEvent(new Event("hear nothing"));
}

/** A script for a tab whose server says that an edit stopped its core, where it was only too large. */
export function hearTrapped(): void {
  const tooLarge = [0x22, 2, 8, 11];
  const Real = globalThis.WebSocket;

  globalThis.WebSocket = class extends Real {
    constructor(url: string | URL) {
      super(url);
      this.addEventListener("message", ({ data }) => {
        const bytes = new Uint8Array(data);

        if (tooLarge.every((byte, index) => bytes.at(index - tooLarge.length) === byte)) {
          bytes[bytes.length - 1] = 12;
        }
      });
    }
  };
}

/** A script for a tab whose browser does not keep anything. */
export function blockStorage(): void {
  IDBFactory.prototype.open = () => {
    throw new DOMException("the storage is blocked", "SecurityError");
  };
}

/** A script for a tab whose browser does not answer about its storage until the page loads again. */
export function stallStorage(): void {
  if (sessionStorage.getItem("stalled") !== null) {
    return;
  }

  sessionStorage.setItem("stalled", "once");
  Object.defineProperty(IDBFactory.prototype, "open", { value: () => new EventTarget() });
}

/** A script for a page that says "Saved" at the moment of a drop. */
export function saySavedAtDrop(): void {
  addEventListener("pointerup", () => {
    const status = document.querySelector("#status");

    if (status !== null) {
      status.textContent = "Saved";
    }
  });
}

function loseCores(): void {
  WebAssembly.instantiate = async () => {
    throw new RangeError("no memory for a core");
  };
}

const placed = ({ kind }: StoredChange): Array<[string, number]> => {
  const fields =
    kind.case === "created"
      ? kind.value.fields
      : kind.case === "fieldSet" && kind.value.field !== undefined
        ? [kind.value.field]
        : [];

  return fields.flatMap(({ name, value }) =>
    value.kind.case === "whole" ? [[name, value.kind.value / unit]] : [],
  );
};

const written = (fields: ReadonlyArray<{ name: string; value: Value }>): string | undefined =>
  fields
    .map(({ name, value }) =>
      name === "text" && value.kind.case === "text" ? value.kind.value : undefined,
    )
    .findLast((text) => text !== undefined);

/** Each text that the file has, in the order in which it was stored. */
export const textsIn = (lab: Lab): Array<string> => textsOf(storedIn(lab));

const textsOf = (entries: ReadonlyArray<SavedEdit>): Array<string> =>
  entries.flatMap(({ changes }) =>
    changes.flatMap(({ kind }) => {
      const text = kind.case === "fieldSet" ? written([kind.value.field]) : undefined;

      return text === undefined ? [] : [text];
    }),
  );

const sayText = (text: string): string => `the text "${text}"`;

const sayCard = (place: string, text: string): string =>
  text === withoutText ? place : `${place} with ${sayText(text)}`;

function storedPlace(entries: ReadonlyArray<SavedEdit>): string {
  const { x, y } = Object.fromEntries(entries.flatMap(({ changes }) => changes.flatMap(placed)));

  return x === undefined || y === undefined ? "nowhere" : `${x} ${y}`;
}

/** The place of the card after each entry of the file. */
export const placesIn = (lab: Lab): Array<string> =>
  storedIn(lab).map((_, index, entries) => storedPlace(entries.slice(0, index + 1)));

const nameOf = (client: string, number: number, digest: Uint8Array): string =>
  `${client}/${number}/${Buffer.from(digest).toString("hex")}`;

const namesIn = (entries: ReadonlyArray<SavedEdit>): ReadonlySet<string> =>
  new Set(entries.map(({ clientId, number, digest }) => nameOf(clientId, number, digest)));

const isIn = (names: ReadonlySet<string>, { sent }: Move): boolean =>
  sent !== undefined && names.has(sent.name);

const targetOf = (changes: ReadonlyArray<Change>): string | undefined => {
  const text = written(
    changes.flatMap(({ kind }) => (kind.case === "setField" ? [kind.value.field] : [])),
  );

  const { x, y } = Object.fromEntries(
    changes.flatMap(({ kind }) =>
      kind.case === "setField" && kind.value.field?.value.kind.case === "whole"
        ? [[kind.value.field.name, kind.value.field.value.kind.value / unit]]
        : [],
    ),
  );

  if (text !== undefined) {
    return sayText(text);
  }

  return x === undefined || y === undefined ? undefined : `${x} ${y}`;
};

const placeAsked = (question: string): string | undefined =>
  /a move to (-?\d+ -?\d+)/u.exec(question)?.[1];

function wordsOfClient(message: ReturnType<typeof decodeClientMessage>): string {
  if (!message.ok) {
    return `unreadable: ${message.refusal.reason}`;
  }

  const { kind } = message.value;

  switch (kind.case) {
    case "hello":
      return `hello from "${kind.value.clientId}" at ${kind.value.position}`;
    case "edit":
      return `edit ${kind.value.clientId}${kind.value.number}`;
    default:
      return kind.case;
  }
}

function wordsOfServer(message: ReturnType<typeof decodeServerMessage>): string {
  return message.ok ? wordsOf(message.value).join(", ") : `unreadable: ${message.refusal.reason}`;
}

const saysSaved = (words: string, edit: string | undefined): boolean =>
  words.split(", ").some((each) => each === `${edit} saved` || each.endsWith(` is ${edit}`));

function describeStored(lab: Lab): Array<string> {
  try {
    return storedIn(lab).map(
      (entry, index) =>
        `${index + 1}  ${entry.clientId}${entry.number}  ${JSON.stringify(Object.fromEntries(entry.changes.flatMap(placed)))}`,
    );
  } catch (error) {
    return [`the file cannot be read: ${String(error)}`];
  }
}

/** Real tabs with a real server and a real file. A failure keeps what all three had. */
export async function withPeople(name: string, play: (scene: Scene) => Promise<void>) {
  const lab = await newLab();
  const browser = await launchBrowser();

  later(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
  const started = performance.now();
  const pages = new Map<string, Page>();
  const seen: Array<string> = [];
  const wire: Array<string> = [];
  const lookers = new Set<() => void>();
  const sights = new Map<string, Sight>();
  const statuses = new Map<string, Array<string>>();
  const lastSent = new Map<string, string>();
  const moves: Array<Move> = [];
  let history = "";
  const confirmed = new Set<string>();
  const pings = new Map<string, "sent" | "answered">();
  let lie: { who: string; wanted: Claim; got: Claim } | undefined;

  const noteAt = (at: number, list: Array<string>, line: string) => {
    list.push(`${String(Math.round(at - started)).padStart(6)} ms  ${line}`);
  };

  const note = (list: Array<string>, line: string) => {
    noteAt(performance.now(), list, line);
  };

  function findClaimed(who: string, entries: ReadonlyArray<SavedEdit>): Claim["edit"] {
    const claimed = moves.filter((move) => move.who === who);
    const names = namesIn(entries);

    if (claimed.length === 0 || claimed.some(({ sent }) => sent === undefined)) {
      return "never sent";
    }

    return claimed.every((move) => isIn(names, move)) ? "in the file" : "not in the file";
  }

  function takeOver(who: string, isMeant: (move: Move) => boolean): void {
    for (const move of moves) {
      if (!pages.has(move.who) && isMeant(move)) {
        move.who = who;
      }
    }
  }

  function letGo(who: string, place: string): void {
    moves.push({ who, place });
    lastSent.delete(who);
    confirmed.delete(who);
    pings.delete(who);
  }

  function send(who: string, { clientId, number, digest, changes }: Edit): void {
    const place = targetOf(changes);
    const sentName = nameOf(clientId, number, digest);

    lastSent.set(who, `${clientId}${number}`);
    confirmed.delete(who);
    pings.delete(who);

    if (place === undefined || moves.some(({ sent }) => sent?.name === sentName)) {
      return;
    }

    const open = moves.filter((move) => move.sent === undefined && move.place === place);
    const own = open.find((move) => move.who === who);
    const move = own ?? open.find((each) => !pages.has(each.who));
    const edit = { who, place, sent: { client: clientId, number, name: sentName } };

    if (move === undefined) {
      moves.push(edit);
    } else {
      Object.assign(move, edit);
    }
  }

  function endAsked(who: string, question: string): void {
    const names = namesIn(storedIn(lab));

    const wasSent = /^(The server refused|Nobody can tell)/u.test(question);

    const open = moves
      .filter((move) => move.place === placeAsked(question) && !isIn(names, move))
      .toSorted(
        (one, other) =>
          Number((other.sent !== undefined) === wasSent) -
          Number((one.sent !== undefined) === wasSent),
      );

    const asked =
      open.find((move) => move.who === who) ?? open.find((move) => !pages.has(move.who));

    if (asked !== undefined) {
      moves.splice(moves.indexOf(asked), 1);
    }
  }

  function hear(bytes: Uint8Array): string {
    const message = decodeServerMessage(bytes);
    const words = wordsOfServer(message);

    for (const move of moves) {
      if (move.sent && saysSaved(words, `${move.sent.client}${move.sent.number}`)) {
        move.isConfirmed = true;
      }
    }

    if (message.ok && message.value.kind.case === "welcome") {
      const { historyId } = message.value.kind.value;

      if (historyId !== history) {
        moves.splice(0, Infinity, ...moves.filter(({ isConfirmed }) => isConfirmed !== true));
        history = historyId;
      }
    }

    return words;
  }

  function answer(who: string, question: string, button: string): void {
    const again = "Move it to ";

    endAsked(who, question);

    if (button.startsWith(again)) {
      letGo(who, button.slice(again.length));
    }
  }

  function judge(who: string, sight: Sight): void {
    if (!sight.status.startsWith("Saved")) {
      return;
    }

    const entries = storedIn(lab);
    const file = sayCard(storedPlace(entries), textsOf(entries).at(-1) ?? withoutText);
    const card = sayCard(sight.card, sight.text);
    const edit = findClaimed(who, entries);

    if (file !== card || edit !== "in the file") {
      lie ??= {
        who,
        wanted: { edit: "in the file", file: card, server: "said saved" },
        got: { edit, file, server: confirmed.has(who) ? "said saved" : "said nothing" },
      };
      note(
        seen,
        `TOO EARLY: ${who} sees "Saved", but the edit is ${edit} and the file has the card at ${file}`,
      );
    }
  }

  function tellLie(): void {
    if (lie !== undefined) {
      expect(lie.got, `why ${lie.who} sees "Saved"`).toEqual(lie.wanted);
    }
  }

  function look(who: string, sight: Sight): void {
    sights.set(who, sight);
    statuses.set(who, [...(statuses.get(who) ?? []), sight.status]);
    note(seen, `${who} sees the card at ${sayCard(sight.card, sight.text)}, "${sight.status}"`);

    const asked = placeAsked(sight.question);

    if (!moves.some((move) => move.who === who && move.place === asked)) {
      takeOver(who, ({ place }) => place === asked);
    }

    if (sight.status.startsWith("Checking the work of a closed tab") && pages.size === 1) {
      takeOver(who, () => true);
    }

    judge(who, sight);

    for (const looker of lookers) {
      looker();
    }
  }

  const seenBy = (who: string): Sight =>
    sights.get(who) ?? { card: "nowhere", text: withoutText, status: "nothing", question: "" };

  const isSeen = (who: string, { card, text, status, question }: Partial<Sight>): boolean => {
    const sight = seenBy(who);

    return (
      (card ?? sight.card) === sight.card &&
      (text ?? sight.text) === sight.text &&
      (status ?? sight.status) === sight.status &&
      (question ?? sight.question) === sight.question
    );
  };

  async function until(isDone: () => boolean): Promise<void> {
    const looked = Promise.withResolvers<void>();

    const looker = () => {
      if (isDone()) {
        looked.resolve();
      }
    };

    const deadline = setTimeout(looked.resolve, deadlineMs);

    lookers.add(looker);
    looker();
    await looked.promise;
    clearTimeout(deadline);
    lookers.delete(looker);
  }

  async function sees(who: string, wanted: Partial<Sight>): Promise<void> {
    await until(() => lie !== undefined || isSeen(who, wanted));

    tellLie();
    expect(seenBy(who), `what ${who} sees`).toEqual({ ...seenBy(who), ...wanted });
  }

  async function staysOpen(who: string): Promise<void> {
    const isOpen = () => pings.get(who) === "answered" && !confirmed.has(who);

    await until(() => lie !== undefined || isOpen());
    tellLie();
    expect(isOpen() ? "open" : "not open", `the last edit of ${who}`).toBe("open");
  }

  async function follow(who: string, page: Page): Promise<void> {
    pages.set(who, page);
    page.on("console", (message) => {
      if (message.type() === "debug") {
        look(who, parse(Sight, JSON.parse(message.text())));
      } else {
        note(seen, `${who} has a ${message.type()} in the console: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      note(seen, `${who} has an error in the page: ${error.message}`);
    });
    page.on("websocket", (socket) => {
      note(wire, `${who} connects`);
      socket.on("framesent", ({ payload }) => {
        const message = decodeClientMessage(new Uint8Array(Buffer.from(payload)));

        if (message.ok && message.value.kind.case === "edit") {
          send(who, message.value.kind.value);
        } else if (message.ok && message.value.kind.case === "hello") {
          const { clientId } = message.value.kind.value;

          takeOver(who, ({ sent }) => sent?.client === clientId);
        } else if (message.ok && message.value.kind.case === "ping") {
          if (lastSent.has(who)) {
            pings.set(who, "sent");
          }
        }

        note(wire, `${who} -> ${wordsOfClient(message)}`);
      });
      socket.on("framereceived", ({ payload }) => {
        const words = hear(new Uint8Array(Buffer.from(payload)));

        if (saysSaved(words, lastSent.get(who))) {
          confirmed.add(who);
        }

        if (words === "pong" && pings.has(who)) {
          pings.set(who, "answered");
        }

        note(wire, `${who} <- ${words}`);

        for (const looker of lookers) {
          looker();
        }
      });
      socket.on("close", () => {
        note(wire, `${who} is cut off`);
      });
    });
    await page.addInitScript(watch);
    await page.addInitScript(holdDigests);
    await page.addInitScript(dropMessages);
  }

  const origin = `http://127.0.0.1:${lab.port}`;

  async function limitStorage(page: Page): Promise<void> {
    const session = await context.newCDPSession(page);

    await session.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1024 * 1024 });
  }

  async function personAt(who: string, page: Page): Promise<Person> {
    const tell = (name: string) =>
      page.evaluate((event) => {
        dispatchEvent(new Event(event));
      }, name);

    const grabs = async (right: number, down: number) => {
      const { x, y } = (await page.locator("#card").boundingBox()) ?? { x: 0, y: 0 };

      await page.mouse.move(x + 20, y + 20);
      await page.mouse.down();
      await page.mouse.move(x + 20 + right, y + 20 + down, { steps: 5 });
    };

    const drops = async () => {
      const place = await page.locator("#card").evaluate(({ style }) => style.translate);

      letGo(who, place.replaceAll("px", ""));
      await page.mouse.up();
    };

    const cancels = async () => {
      await page.locator("#card").dispatchEvent("pointercancel");
      await page.mouse.up();
    };

    const leaves = async () => {
      const question = (await page.locator("#question-text").textContent()) ?? "";

      if (question.startsWith("This tab could not keep")) {
        endAsked(who, question);
      }

      if ((await page.locator("#status").textContent())?.includes("Do not close this tab")) {
        const kept = moves.filter((move) => move.who !== who || move.sent !== undefined);

        moves.splice(0, Infinity, ...kept);
      }
    };

    return {
      grabs,
      drops,
      cancels,
      writes: async (text) => {
        letGo(who, sayText(text));
        await page
          .getByRole("textbox", { name: "Text of the card" })
          .click({ timeout: deadlineMs });
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.insertText(text);
        await page.keyboard.press("Tab");
      },
      enabled: (button) => page.getByRole("button", { name: button, exact: true }).isEnabled(),
      clicks: async (button) => {
        answer(who, (await page.locator("#question-text").textContent()) ?? "", button);
        await page.getByRole("button", { name: button }).click({ timeout: deadlineMs });
      },
      answersAll: async (button) => {
        const text = page.locator("#question-text");
        const questions: Array<string> = [];

        for (;;) {
          const question = await text.textContent();

          if (question === null || question === "") {
            return questions;
          }

          questions.push(question);
          answer(who, question, button);
          await page.getByRole("button", { name: button }).click({ timeout: deadlineMs });
          await page.waitForFunction(
            (last) => document.querySelector("#question-text")?.textContent !== last,
            question,
            { timeout: deadlineMs, polling: 20 },
          );
        }
      },
      reloads: async (script) => {
        await leaves();
        sights.delete(who);

        if (script !== undefined) {
          await page.addInitScript(script);
        }

        await page.reload();
      },
      closes: async () => {
        await leaves();
        pages.delete(who);
        await page.close();
      },
      opensEmptyTab: async (name) => {
        const [popup] = await Promise.all([
          page.waitForEvent("popup"),
          page.evaluate(() => {
            open("about:blank");
          }),
        ]);

        await follow(name, popup);

        return {
          opensLab: async () => {
            await popup.goto(origin);

            return personAt(name, popup);
          },
        };
      },
      digestsWait: () => tell("digests wait"),
      digestsGoOn: async (howMany) => {
        if (howMany === Infinity) {
          await tell("all digests");
        }

        for (let count = 0; howMany !== Infinity && count < howMany; count += 1) {
          await tell("one digest");
        }
      },
      fillsDevice: (how = "fails later") => page.evaluate(fillDevice, { how, isLimited: hasLimit }),
      freesDevice: () => tell("the device is free"),
      endsAll: () =>
        vi.waitFor(
          async () => {
            if (!(await page.evaluate(hasNoOpenEdit))) {
              throw new Error(`the device of ${who} still has an open edit`);
            }
          },
          { timeout: deadlineMs, interval: 50 },
        ),
      staysOpen: () => staysOpen(who),
      stopsHearing: () => tell("hear nothing"),
      presses: async (button, how) => {
        const pressed = page.getByRole("button", { name: button });

        if (how === "mouse") {
          await pressed.hover({ timeout: deadlineMs });
          await page.mouse.down();
        } else {
          await pressed.focus({ timeout: deadlineMs });
          await page.keyboard.down("Space");
        }
      },
      releases: async (how) => {
        if (how === "mouse") {
          await page.locator("#answers button").first().hover({ timeout: deadlineMs });
          await page.mouse.up();
        } else {
          await page.keyboard.up("Space");
        }
      },
      question: () =>
        page.evaluate(
          () =>
            new Promise<string>((resolve) => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  resolve(document.querySelector("#question-text")?.textContent ?? "");
                });
              });
            }),
        ),
      focus: () =>
        page.evaluate(() => {
          const { activeElement } = document;

          return activeElement?.tagName === "BUTTON"
            ? (activeElement.textContent ?? "")
            : "nothing";
        }),
      answering: () =>
        page.evaluate(() =>
          document.querySelector("#answers:not([inert])") === null ? "waits" : "can answer",
        ),
      statuses: () => statuses.get(who) ?? [],
      losesCores: () => page.evaluate(loseCores),
      sees: (wanted) => sees(who, wanted),
      drags: async (right, down) => {
        await grabs(right, down);
        await drops();
      },
    };
  }

  async function opensTab(who: string, script?: () => void): Promise<Person> {
    const page = await context.newPage();

    await follow(who, page);

    if (hasLimit) {
      await limitStorage(page);
    }

    if (script !== undefined) {
      await page.addInitScript(script);
    }

    await page.goto(origin);

    return personAt(who, page);
  }

  async function opensWaitingTab(who: string): Promise<Person> {
    const page = await context.newPage();

    await follow(who, page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("sanguine lab") === null) {
        dispatchEvent(new Event("digests wait"));
      }
    });
    await page.goto(origin);

    return personAt(who, page);
  }

  async function describeServer(): Promise<string> {
    const asked = performance.now();

    const answer = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(answerLimitMs) })
      .then(() => "answered")
      .catch((error: unknown) => `gave no answer (${String(error)})`);

    const lines: Array<string> = [];
    const slow = await readFile(join(lab.storage, watchFile), "utf8").catch(() => "");

    for (const [, at, what] of slow.matchAll(/^(\d+) (.+)$/gmu)) {
      noteAt(Number(at) - performance.timeOrigin, lines, `until now, ${what}`);
    }

    note(
      lines,
      `after the failure, the server ${answer} after ${Math.round(performance.now() - asked)} ms`,
    );

    return `${lines.join("\n")}\n`;
  }

  async function keepEvidence(): Promise<string> {
    const server = await describeServer();
    const folder = join(evidence, name.replaceAll(/[^a-z0-9]+/gu, "-"));

    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "seen.txt"), `${seen.join("\n")}\n`);
    await writeFile(join(folder, "wire.txt"), `${wire.join("\n")}\n`);
    await writeFile(join(folder, "server.txt"), server);
    await writeFile(join(folder, "stored.txt"), `${describeStored(lab).join("\n")}\n`);
    await cp(lab.storage, join(folder, "storage"), { recursive: true });

    for (const [who, page] of pages) {
      await page.screenshot({ path: join(folder, `seen-by-${who}.png`), timeout: 5000 });
    }

    return folder;
  }

  try {
    await lab.start();
    await play({ lab, opensTab, opensWaitingTab });

    for (const page of pages.values()) {
      await page.locator("#status").textContent();
    }

    tellLie();
  } catch (error) {
    const kept = await keepEvidence().catch((failure: unknown) => `nowhere: ${String(failure)}`);
    const failure = Error.isError(error) ? error : new Error(String(error));

    failure.message += `\nWhat the tabs saw, sent and stored is in ${kept}`;
    throw failure;
  }
}
