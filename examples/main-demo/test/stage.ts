import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Page, WebSocketRoute } from "playwright";
import { array, object, optional, parse, string, unknown } from "valibot";
import { onTestFinished } from "vite-plus/test";

import { readEntries } from "../../../packages/core/test/words.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { listenToThePage } from "./listen.ts";
import type { Log, Weeks } from "./log.ts";
import type { Way } from "./places.ts";

const Records = array(
  object({ edits: optional(array(unknown()), []), states: optional(array(string()), []) }),
);

const deadlineMs = 15_000;
const frozenMs = 20_000;
const mostTabs = 150;

export type Tab = {
  readonly weeks: () => Promise<Weeks>;
  readonly status: () => Promise<string>;
  readonly button: (name: string) => Promise<"on" | "off">;
  readonly clicks: (name: string) => Promise<void>;
  /** What the console of the browser has as an error. */
  readonly errors: () => string;
  /** The files with a canvas that the page has loaded. */
  readonly plans: () => string;
  /**
   * Goes to a button with Tab or Shift+Tab, as somebody without a mouse does, and presses this key.
   * It never goes round the end of the page: with Playwright, Firefox does not leave the page there.
   */
  readonly presses: (key: "Enter" | "Space", name: string) => Promise<void>;
  /** The words of what has the focus. */
  readonly focus: () => Promise<string>;
  /** What a screen reader says by itself, by the rules for `aria-live`. */
  readonly heard: () => Promise<string>;
  readonly sets: (title: string, week: number) => Promise<void>;
  /** Puts the cursor into this title, and leaves it there. */
  readonly beginsToType: (title: string) => Promise<void>;
  /** Types these words behind the title that has the cursor, and leaves the cursor there. */
  readonly types: (words: string) => Promise<void>;
  /** The same, and then Enter. */
  readonly endsWith: (words: string) => Promise<void>;
  /** Moves a card with the mouse, and does not let go. */
  readonly drags: (title: string, right: number) => Promise<void>;
  readonly drops: () => Promise<void>;
  /** The browser takes the pointer capture of the drag away, without a pointerup. */
  readonly losesCapture: () => Promise<void>;
  readonly leftOf: (title: string) => Promise<number>;
  readonly topOf: (title: string) => Promise<number>;
  /** What the cursor over the card looks like. */
  readonly cursorOf: (title: string) => Promise<string>;
  /** Puts the keyboard focus on the card itself, not in its title or week. */
  readonly focusesCard: (title: string) => Promise<void>;
  /** Presses one key on what has the focus. */
  readonly pressesKey: (key: string) => Promise<void>;
  /** Chooses a week with the arrow keys, as somebody without a mouse does. */
  readonly picksWeek: (title: string, week: number) => Promise<void>;
  /** The cards on which agents have to wait for this page. */
  readonly holds: () => Promise<string>;
  /** Tells the page that another tab covers it, or that it is back. No browser of a test hides one. */
  readonly turns: (sight: "hidden" | "visible") => Promise<void>;
  /**
   * No code of the page runs, usually for longer than any wait of a test. It stops inside a write to the
   * records that all tabs share, and its connection stays.
   */
  readonly freezes: (ms?: number) => Promise<void>;
  /** From now on, the device of this page takes so long to store what it was given. */
  readonly slowsDevice: (ms: number) => Promise<void>;
  /** No code of the page runs for this time. It writes nothing meanwhile, and then it goes on. */
  readonly sleeps: (ms: number) => Promise<void>;
  /** The browser takes the page down at once, without a goodbye of its code. */
  readonly dies: () => Promise<void>;
  /** The line of the newest run without times, and the buttons beside it. */
  readonly run: () => Promise<string>;
  /** What the undo of the newest run left alone. */
  readonly kept: () => Promise<string>;
  /** What the page says is not saved, with its buttons. */
  readonly unsaved: () => Promise<string>;
  /** Only this tab loses its connection, and gets none until `connects`. */
  readonly disconnects: () => Promise<void>;
  readonly connects: () => void;
  readonly closes: () => Promise<void>;
  readonly reloads: () => Promise<void>;
  /** How many edits all tabs together have on the device, once this page gets in to read it. */
  readonly editsOnDevice: () => Promise<number>;
  /** The same, but only what a tab has sent since it kept it. */
  readonly sentOnDevice: () => Promise<number>;
  /** The server hears this tab, and its answers get lost until the next connection. */
  readonly goesDeaf: () => void;
  /** The page believes that it sends, and the server hears nothing until the next connection. */
  readonly losesItsVoice: () => void;
  /**
   * From now on, whatever the page wants to keep waits just before the device, until `goesOn`. It has
   * decided by then that it may.
   */
  readonly stopsBeforeDevice: () => Promise<void>;
  /** Something waits there. */
  readonly isStopped: () => Promise<boolean>;
  readonly goesOn: () => Promise<void>;
  /** The device takes a write of this page again. */
  readonly waitsForDevice: () => Promise<void>;
  /** How often the page was loaded. */
  readonly loads: () => number;
};

export type Stage = {
  readonly log: () => Promise<Log>;
  /** What the agent prints when its run was undone under its hands. */
  readonly cutOff: string;
  /** The file with the canvas of this SDK. */
  readonly plan: string;
  /**
   * An insert can be so slow that the agent surely sends a change while a stop or an undo is being
   * stored. SQLite stores in the thread of the agent, so there it only sometimes comes so late.
   */
  readonly isSurelyLate: boolean;
  /** What the server has printed since its last start. */
  readonly printed: () => string;
  readonly ann: Tab;
  readonly other: Tab;
  /** One more tab. */
  readonly open: () => Promise<Tab>;
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
  /** The insert of this entry takes long from the next start on. Only for a killed server. */
  readonly slowDown: (position: number, last?: number) => Promise<void>;
  /** The server is inside such an insert. */
  readonly isInside: () => Promise<boolean>;
  readonly speedUp: () => Promise<void>;
};

/** Looks until it finds what is wanted, and gives what it saw last. */
export async function lookFor(read: () => Promise<string>, wanted: string): Promise<string> {
  const deadline = performance.now() + deadlineMs;
  let seen = await read();

  while (seen !== wanted && performance.now() < deadline) {
    await sleep(20);
    seen = await read();
  }

  return seen;
}

const withoutTimes = (words: string): string => words.replaceAll(/ \d\d:\d\d(?: [AP]M)?/gu, "");

export async function tabOf(page: Page, sent?: (frame: string | Buffer) => void): Promise<Tab> {
  const sockets = new Set<WebSocketRoute>();
  const newest = page.locator(".runs > li").first();
  const deaf = new Set<WebSocketRoute>();
  const mute = new Set<WebSocketRoute>();
  let isCut = false;
  let loads = 0;
  const errors: Array<string> = [];
  const plans = new Set<string>();
  const heard: Array<string> = [];

  await page.exposeFunction("sayAloud", (words: string) => heard.push(words));
  await page.addInitScript(listenToThePage);

  await page.routeWebSocket(/.*/u, async (socket) => {
    if (isCut) {
      await socket.close();
    } else {
      const server = socket.connectToServer();

      server.onMessage((message) => {
        if (!deaf.has(socket)) {
          socket.send(message);
        }
      });
      socket.onMessage((message) => {
        if (!mute.has(socket)) {
          server.send(message);
          sent?.(message);
        }
      });
      sockets.add(socket);
    }
  });

  page.on("request", (request) => {
    const { pathname } = new URL(request.url());

    if (pathname.endsWith("/plan.ts")) {
      plans.add(pathname);
    }
  });
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (line) => {
    if (line.type() === "error") {
      errors.push(line.text());
    }
  });
  page.setDefaultTimeout(deadlineMs);
  page.on("load", () => {
    loads += 1;
  });

  const buttonOf = (name: string) => page.getByRole("button", { name }).first();

  const titleOf = (title: string) => page.getByLabel(`Title of ${title}`, { exact: true });

  const cardOf = (title: string) => page.locator("article", { has: titleOf(title) });

  const placeOf = async (title: string) => {
    const place = await titleOf(title).boundingBox();

    if (place === null) {
      throw new Error(`nobody can see the card "${title}"`);
    }

    return place;
  };

  const readDevice = () =>
    page.evaluate(async () => {
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      const request = indexedDB.open("sanguine street-party");

      request.addEventListener("error", () => {
        reject(new Error("the page has no records", { cause: request.error }));
      });
      request.addEventListener("success", () => {
        const tabs = request.result.transaction("tabs", "readonly").objectStore("tabs");
        const all = tabs.getAll();

        all.addEventListener("success", () => {
          resolve(JSON.stringify(all.result));
        });
      });

      return promise;
    });

  return {
    loads: () => loads,
    errors: () => errors.join(" | "),
    plans: () => [...plans].join(" and "),
    weeks: async () =>
      Object.fromEntries(
        await page
          .locator("article")
          .evaluateAll((cards) =>
            cards.map((card): [string, number] => [
              card.querySelector("input")?.value ?? "",
              Number(card.querySelector("select")?.value),
            ]),
          ),
      ),
    status: async () => (await page.locator(".bar [role=status]").textContent()) ?? "",
    button: async (name) => ((await buttonOf(name).isEnabled()) ? "on" : "off"),
    run: async () => {
      const [words = "", ...buttons] = await newest.locator("> span, > button").allTextContents();

      return [withoutTimes(words), ...buttons].join(" | ");
    },
    kept: async () => (await newest.locator("li").allTextContents()).toSorted().join(" | "),
    unsaved: async () =>
      (
        await page.locator(".unsaved").evaluateAll((rows) =>
          rows.map((row) => {
            const buttons = [...row.querySelectorAll("button")].map((button) => button.textContent);

            const message = [...row.childNodes]
              .flatMap((child) => (child.nodeType === Node.TEXT_NODE ? [child.textContent] : []))
              .join("")
              .trim();

            return [message, ...buttons].join(" | ");
          }),
        )
      ).join("\n"),
    disconnects: async () => {
      isCut = true;
      await Promise.all([...sockets].map((socket) => socket.close()));
      sockets.clear();
    },
    connects: () => {
      isCut = false;
    },
    closes: () => page.close(),
    reloads: async () => {
      await page.reload();
      await page.locator("header").waitFor();
    },
    editsOnDevice: async () =>
      parse(Records, JSON.parse(await readDevice())).flatMap(({ edits }) => edits).length,
    sentOnDevice: async () =>
      parse(Records, JSON.parse(await readDevice()))
        .flatMap(({ states }) => states)
        .filter((state) => state === "sent").length,
    goesDeaf: () => {
      for (const socket of sockets) {
        deaf.add(socket);
      }
    },
    losesItsVoice: () => {
      for (const socket of sockets) {
        mute.add(socket);
      }
    },
    stopsBeforeDevice: () =>
      page.evaluate(() => {
        const { promise, resolve } = Promise.withResolvers<void>();
        const digest = crypto.subtle.digest.bind(crypto.subtle);

        crypto.subtle.digest = async (...content) => {
          document.documentElement.dataset["stopped"] = "yes";
          await promise;

          return digest(...content);
        };

        addEventListener("goes-on", () => {
          resolve();
        });
      }),
    isStopped: () => page.evaluate(() => document.documentElement.dataset["stopped"] === "yes"),
    goesOn: () =>
      page.evaluate(() => {
        dispatchEvent(new Event("goes-on"));
      }),
    waitsForDevice: () =>
      page.evaluate(async () => {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        const request = indexedDB.open("sanguine street-party");

        request.addEventListener("error", () => {
          reject(new Error("the page has no records", { cause: request.error }));
        });
        request.addEventListener("success", () => {
          const write = request.result.transaction("tabs", "readwrite");

          write.objectStore("tabs").count();
          write.addEventListener("complete", () => {
            resolve();
          });
        });

        return promise;
      }),
    clicks: (name) => buttonOf(name).click(),
    presses: async (key, name) => {
      const button = buttonOf(name);

      const isOn = async () => ((await button.isEnabled()) ? "on" : "off");

      if ((await lookFor(isOn, "on")) === "off") {
        throw new Error(`the button "${name}" stays off`);
      }

      for (let tabs = 0; tabs < mostTabs; tabs += 1) {
        const way = await button.evaluate((element) => {
          const focused = document.activeElement ?? document.body;

          const isBefore =
            element.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING;

          return element === focused ? "here" : isBefore ? "Shift+Tab" : "Tab";
        });

        if (way === "here") {
          await page.keyboard.press(key);

          return;
        }

        await page.keyboard.press(way);
      }

      throw new Error(`Tab does not reach the button "${name}"`);
    },
    focus: () =>
      page.evaluate(() =>
        document.activeElement === document.body ? "" : (document.activeElement?.textContent ?? ""),
      ),
    heard: async () => withoutTimes(heard.join(" | ")),
    beginsToType: (title) => titleOf(title).focus(),
    types: (words) => page.keyboard.type(words),
    endsWith: async (words) => {
      await page.keyboard.type(words);
      await page.keyboard.press("Enter");
    },
    drags: async (title, right) => {
      const { x, y, height } = await placeOf(title);

      await page.evaluate(() => {
        addEventListener(
          "pointerdown",
          (event) => {
            document.documentElement.dataset["pointer"] = String(event.pointerId);
          },
          { capture: true, once: true },
        );
      });
      await page.mouse.move(x + 150, y + height + 20);
      await page.mouse.down();
      await page.mouse.move(x + 150 + right, y + height + 20, { steps: 5 });
    },
    drops: () => page.mouse.up(),
    losesCapture: async () => {
      await page.evaluate(() => {
        const pointer = Number(document.documentElement.dataset["pointer"]);

        const card = [...document.querySelectorAll("article")].find((each) =>
          each.hasPointerCapture(pointer),
        );

        if (card === undefined) {
          throw new Error("no card holds the pointer");
        }

        card.releasePointerCapture(pointer);
      });
      await page.mouse.move(1, 1);
    },
    leftOf: async (title) => Math.round((await placeOf(title)).x),
    topOf: async (title) => Math.round((await placeOf(title)).y),
    cursorOf: (title) => cardOf(title).evaluate((card) => getComputedStyle(card).cursor),
    focusesCard: (title) => cardOf(title).focus(),
    pressesKey: (key) => page.keyboard.press(key),
    picksWeek: async (title, week) => {
      const select = page.getByLabel(`Week of ${title}`, { exact: true });

      await select.focus();

      const from = Number(await select.inputValue());
      const step = Math.sign(week - from);

      for (let at = from; at !== week; at += step) {
        await page.keyboard.press(step > 0 ? "ArrowDown" : "ArrowUp");
        const wanted = String(at + step);

        if ((await lookFor(() => select.inputValue(), wanted)) !== wanted) {
          throw new Error(`The week of ${title} did not reach ${wanted}`);
        }
      }
    },
    holds: async () =>
      (
        await page
          .locator("article", { hasText: "Agents wait" })
          .locator("input")
          .evaluateAll((all) => all.map((each) => each.getAttribute("title")))
      ).join(" | "),
    turns: (sight) =>
      page.evaluate((now) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: now });
        document.dispatchEvent(new Event("visibilitychange"));
      }, sight),
    freezes: async (time = frozenMs) => {
      await page.evaluate(async (ms) => {
        const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
        const request = indexedDB.open("sanguine street-party");

        request.addEventListener("success", () => {
          resolve(request.result);
        });
        request.addEventListener("error", () => {
          reject(new Error("the page has no records", { cause: request.error }));
        });

        const store = await promise;

        const freeze = () => {
          const count = store.transaction("tabs", "readwrite").objectStore("tabs").count();

          count.addEventListener("success", () => {
            const end = performance.now() + ms;
            let now = performance.now();

            while (now < end) {
              now = performance.now();
            }
          });
        };

        store.transaction("tabs", "readonly");
        setTimeout(freeze);
      }, time);
    },
    slowsDevice: (ms) =>
      page.evaluate((time) => {
        const { prototype } = IDBObjectStore;
        // oxlint-disable-next-line typescript/unbound-method -- Each call below gets its store.
        const { put } = prototype;

        prototype.put = function putSlowly(...record) {
          const request = put.apply(this, record);

          request.addEventListener("success", () => {
            const end = performance.now() + time;

            const stay = () => {
              if (performance.now() < end) {
                this.count().addEventListener("success", stay);
              }
            };

            stay();
          });

          return request;
        };
      }, ms),
    sleeps: (ms) =>
      page.evaluate((time) => {
        setTimeout(() => {
          const end = performance.now() + time;
          let now = performance.now();

          while (now < end) {
            now = performance.now();
          }
        });
      }, ms),
    dies: async () => {
      const session = await page.context().newCDPSession(page);
      const gone = page.waitForEvent("crash");

      session.send("Page.crash").catch(() => {});
      await gone;
    },
    sets: async (title, week) => {
      await page.getByLabel(`Week of ${title}`, { exact: true }).selectOption(String(week));
    },
  };
}

/**
 * The demo in two real tabs of one browser, with a real server and a real database. With `standsAfter`,
 * the agent does so many edits and then stands still, so that a kill finds it at the same step each time.
 */
export async function setStage({ sdk, openPlace }: Way, standsAfter?: number): Promise<Stage> {
  const {
    open: openApp,
    readLog,
    settle,
    slowDown,
    speedUp,
    isInside,
    canLandLate,
  } = await openPlace();

  const app = await openApp(sdk, standsAfter);

  onTestFinished(() => app[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const notes: Array<string> = [];
  const wire: Array<string> = [];

  const log = async () => {
    await settle();

    return readLog(app.folder);
  };

  onTestFinished(async ({ task }) => {
    if (task.result?.state !== "fail") {
      return;
    }

    const folder = join(import.meta.dirname, "../../../.sanguine/evidence", `demo-${task.id}`);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });

    const captures = await Promise.allSettled([
      writeFile(join(folder, "console.txt"), `${notes.join("\n")}\n`),
      writeFile(join(folder, "wire.txt"), `${wire.join("\n")}\n`),
      ...context.pages().map((page, index) =>
        page.screenshot({
          path: join(folder, `tab-${index + 1}.png`),
          fullPage: true,
          timeout: 5000,
        }),
      ),
    ]);

    const failures: Array<unknown> = [];

    for (const result of captures) {
      if (result.status === "rejected") {
        failures.push(result.reason);
      }
    }

    try {
      await app.kill();
      await writeFile(join(folder, "stored.json"), JSON.stringify(readEntries(await log())));
    } catch (error) {
      failures.push(error);
    }

    if (failures.length > 0) {
      throw new Error(`Incomplete evidence in ${folder}: ${failures.join("; ")}`, {
        cause: new AggregateError(failures),
      });
    }
  });

  const open = async () => {
    const page = await context.newPage();
    const who = `tab ${context.pages().length}`;
    page.on("console", (line) => notes.push(`${who} ${line.type()}: ${line.text()}`));
    page.on("pageerror", (error) => notes.push(`${who} ${error.message}`));

    const tab = await tabOf(page, (frame) => {
      wire.push(`${who} -> ${Buffer.isBuffer(frame) ? frame.toString("hex") : frame}`);
    });

    await page.goto(app.url);
    await page.locator("header").waitFor();

    return tab;
  };

  return {
    log,
    ...{ cutOff: sdk.cutOff, plan: sdk.plan },
    isSurelyLate: canLandLate,
    printed: app.output,
    open,
    ann: await open(),
    other: await open(),
    ...{ kill: app.kill, start: app.start },
    slowDown: (position, last) => slowDown(app.folder, position, last),
    isInside: () => isInside(app.url),
    speedUp: () => speedUp(app.folder),
  };
}
