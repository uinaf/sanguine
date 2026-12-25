import type { ClosedRecord, Device, Item, Kept, Listener } from "@sanguine.build/client";
import { openPage, type Page } from "@sanguine.build/client/page";
import { type Core, CoreTrapped, openCore, type WrittenObject } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";

import type { Browser, Opened, Records } from "./browser.ts";
import { orderOf, pointOf } from "./canvas.ts";
import type { Judge } from "./judge.ts";
import type { Address, Network } from "./network.ts";
import { Planted } from "./server.ts";
import { answerLater, clockOf, type Process, type Stage } from "./stage.ts";
import { authorOf, type effects, nameOf, poison, type Step } from "./story.ts";

type Act = Extract<Step, { do: "edit" }>["act"];

type Choice = Extract<Step, { do: "decide" }>;

type Effect = (typeof effects)[number];

type Owner = () => Pick<Opened, "name" | "device">;

type Moment = Extract<Step, { do: "moment" }>;

export type Tab = {
  readonly name: string;
  readonly open: () => void;
  readonly close: (crashes: boolean, forGood: boolean) => void;
  /** After a while, the device is again as it is now. */
  readonly goBackLater: (ms: number) => void;
  /** The person sends or drops an edit that ended without them. */
  readonly decide: (how: Choice["how"], item: number, id: number) => void;
  readonly edit: (act: Act, card: number, id: number, into?: number) => void;
  readonly fill: (times: number, stays: boolean) => void;
  /** The device has room again. */
  readonly makeRoom: () => void;
  readonly slowDown: (ms: number, until: number) => void;
  readonly stopCore: () => void;
  /** Something happens in the next moment of a kind. */
  readonly arm: (moment: Moment) => void;
  /** No more faults. */
  readonly calmDown: () => void;
  readonly look: () => void;
  readonly page: () => Page | undefined;
  readonly isBusy: () => boolean;
  readonly isWithoutCore: () => boolean;
  readonly failedCores: () => number;
};

export type Room = {
  readonly stage: Stage;
  readonly network: Network;
  readonly judge: Judge;
  readonly browser: Browser;
  readonly module: WebAssembly.Module;
  readonly digest: (content: Uint8Array) => Uint8Array;
  readonly addressFor: (tab: number) => Address | undefined;
};

const field = (name: string, value: string) => ({
  name,
  value: { kind: { case: "text", value } } as const,
});

const set = (objectId: string, name: string, value: string): Change => ({
  kind: { case: "setField", value: { objectId, field: field(name, value) } },
});

type Around = { readonly into?: number | undefined; readonly shown?: ReadonlyArray<WrittenObject> };

/**
 * Every change carries the id of its edit, so that the judge can find it without the product. A
 * person who changes a card names the parent that the page shows.
 */
export function changesOf(
  act: Act,
  card: number,
  id: number,
  { into, shown = [] }: Around = {},
): ReadonlyArray<Change> {
  const objectId = `card ${card}`;
  const mark = `edit ${id}`;
  const [order, point] = [orderOf(id), pointOf(id)];
  const inside = { parentId: into === undefined ? "" : `card ${into}`, order };

  const parentOf = (name: string) => ({
    parentId: shown.find((each) => each.id === name)?.place.parentId ?? "",
  });

  const createWith = (names: ReadonlyArray<string>, place = { parentId: "", order }): Change => ({
    kind: {
      case: "create",
      value: {
        ...{ objectId, type: "card", place, point },
        fields: names.map((name) => field(name, mark)),
      },
    },
  });

  const create = createWith(["place", "mark"]);

  const removeOne = (name: string): Change => ({
    kind: { case: "delete", value: { objectId: name, from: parentOf(name) } },
  });

  const removeAll = (name: string): Array<Change> => [
    ...shown.filter(({ place }) => place.parentId === name).flatMap((each) => removeAll(each.id)),
    removeOne(name),
  ];

  const from = parentOf(objectId);

  switch (act) {
    case "create":
      return [create];
    case "create inside":
      return [createWith(["mark"], inside)];
    case "point":
      return [{ kind: { case: "setPoint", value: { objectId, from, point } } }];
    case "order":
      return [{ kind: { case: "setOrder", value: { objectId, from, order } } }];
    case "put inside":
      return [{ kind: { case: "move", value: { objectId, from, place: inside, point } } }];
    case "take out":
      return [{ kind: { case: "move", value: { objectId, place: inside, point } } }];
    case "move":
      return [set(objectId, "place", mark), set(objectId, "mark", mark)];
    case "delete":
      return [set(objectId, "mark", mark), removeOne(objectId)];
    case "delete the group":
      return [set(objectId, "mark", mark), ...removeAll(objectId)];
    case "create and delete":
      return [create, { kind: { case: "delete", value: { objectId, from: { parentId: "" } } } }];
    case "set a field twice":
      return [createWith(["mark", "mark"])];
    case "trap":
      return [set(objectId, "mark", mark), set(objectId, poison, mark)];
    case "nothing":
      return [];
  }
}

const again = (changes: ReadonlyArray<Change>, id: number): ReadonlyArray<Change> =>
  structuredClone(changes).map(({ kind }) => {
    switch (kind.case) {
      case "create":
        return {
          kind: {
            ...kind,
            value: {
              ...kind.value,
              ...{ place: { ...kind.value.place, order: orderOf(id) }, point: pointOf(id) },
              fields: kind.value.fields.map(({ name }) => field(name, `edit ${id}`)),
            },
          },
        };
      case "setField":
        return {
          kind: {
            ...kind,
            value: { ...kind.value, field: field(kind.value.field.name, `edit ${id}`) },
          },
        };
      case "setPoint":
        return { kind: { ...kind, value: { ...kind.value, point: pointOf(id) } } };
      case "setOrder":
        return { kind: { ...kind, value: { ...kind.value, order: orderOf(id) } } };
      case "move": {
        const place = { ...kind.value.place, order: orderOf(id) };

        return { kind: { ...kind, value: { ...kind.value, place, point: pointOf(id) } } };
      }

      default:
        return { kind };
    }
  });

const statesIn = (records: Records): Map<string, string> =>
  new Map(
    [...records.values()].flatMap(({ edits }) =>
      edits.map(({ edit, state }) => [`${edit.clientId} ${edit.number}`, state] as const),
    ),
  );

function effectOf(before: Records, after: Records): Effect {
  const [old, next] = [statesIn(before), statesIn(after)];

  if ([...old.keys()].some((key) => !next.has(key))) {
    return "removes an edit";
  }

  if (next.size > old.size) {
    return "adds an edit";
  }

  return [...next].some(([key, state]) => old.get(key) !== state)
    ? "marks an edit"
    : "changes no edit";
}

const isProblem = ({ state }: Item): boolean =>
  state === "refused" || state === "unknown" || state === "left";

const isSaved = (item: Item): boolean => item.state === "saved" && item.position !== undefined;

export function newTab(number: number, room: Room): Tab {
  const { stage, network, judge, browser, module, digest, addressFor } = room;
  const name = nameOf(number);
  let opened: Opened | undefined;
  let records: Records = new Map();
  const taken = new Map<string, Pick<Opened, "name" | "device">>();
  let busy = 0;
  let isCalm = false;
  let struck: ReadonlySet<string> = new Set();
  let process: Process = { name, isAlive: false };
  let page: Page | undefined;
  let life = 0;
  let isFull = 0;
  let slow = { ms: 0, until: 0 };

  function deviceMs(): number {
    if (slow.until <= stage.now()) {
      return stage.delay("device");
    }

    stage.saw("device slow");

    return slow.ms;
  }

  async function during<T>(work: Promise<T>): Promise<T> {
    const me = process;

    busy += 1;

    try {
      return await work;
    } finally {
      busy -= me === process ? 1 : 0;
    }
  }

  let mustStop = false;
  let newest = 0;
  let isWithoutCore = false;
  let isStartedOver = false;
  let failedCores = 0;

  function watchCore(core: Core, isOwn: boolean): Core {
    const me = isOwn ? (newest += 1) : 0;
    let stopped: CoreTrapped | undefined;

    return {
      step: (input) => {
        if (mustStop && stopped === undefined) {
          mustStop = false;
          stopped = new CoreTrapped("planted");
          isWithoutCore ||= isOwn;
          isStartedOver &&= me !== newest;
          stage.saw(`core of a ${isOwn ? "page" : "closed tab"} stopped`);
        }

        if (stopped !== undefined) {
          throw stopped;
        }

        return core.step(input);
      },
    };
  }

  let armed: Array<{ moment: Moment; skip: number }> = [];
  let isStartingOver = false;

  function strike({ how, when, lasts }: Moment, me: Process, effect?: Effect): void {
    if (!me.isAlive) {
      return;
    }

    const what = `${how} ${when}${effect === undefined ? "" : ` that ${effect}`}`;

    stage.note(`${me.name}: ${what}`);
    struck = new Set([
      what,
      `${how} ${when}`,
      ...(effect === undefined ? [] : [`${when} that ${effect}`]),
    ]);

    for (const each of struck) {
      stage.saw(`page: ${each}`);
    }

    switch (how) {
      case "crash":
        close(true, false);
        stage.after(lasts, `${name} opens the page again`, open);
        break;
      case "cut":
        network.sever(number);
        break;
      case "core stops":
        mustStop = true;
        break;
      case "device full":
        isFull += 1;
        break;
      case "no core":
        throw new Planted("the core does not open");
    }
  }

  function momentAt(when: Moment["when"], effect?: Effect): Moment | undefined {
    const found = armed.find(
      ({ moment }) => moment.when === when && (moment.that === undefined || moment.that === effect),
    );

    if (found === undefined) {
      return undefined;
    }

    if (found.skip > 0) {
      found.skip -= 1;

      return undefined;
    }

    armed = armed.filter((each) => each !== found);

    return found.moment;
  }

  async function read({ name: owner, device }: Pick<Opened, "name" | "device">): Promise<void> {
    const next = new Map(records);
    const kept = await device.load();

    if (kept === undefined) {
      next.delete(owner);
    } else {
      next.set(owner, kept);
    }

    records = next;
  }

  function keep(me: Process, owner: Owner, next: Kept, closed?: ClosedRecord): Promise<void> {
    const after = new Map(records).set(owner().name, next);

    if (closed?.kept !== undefined) {
      after.set(closed.name, closed.kept);
    } else if (closed !== undefined) {
      after.delete(closed.name);
    }

    const ms = deviceMs();
    const effect = effectOf(records, after);

    const midway = momentAt(
      isStartingOver ? "during a write while it starts over" : "during a write",
      effect,
    );

    if (midway !== undefined) {
      stage.after(ms / 2, `${me.name}: in the middle of a write`, () => {
        strike(midway, me, effect);
      });
    }

    return answerLater(stage, me, ms, "keeps", async () => {
      if (isFull > 0) {
        isFull -= 1;
        stage.saw(isFull === Infinity ? "device stays full" : "device full");
        judge.tries(number, owner().name, false);
        throw new Planted("the device is full");
      }

      await owner().device.keep(next, closed);
      judge.tries(number, owner().name, true);
      await read(owner());

      const other = closed && taken.get(closed.name);

      if (other !== undefined) {
        await read(other);
      }

      judge.keeps(number, structuredClone(records));

      const later = momentAt(
        isStartingOver ? "after a write while it starts over" : "after a write",
        effect,
      );

      if (later !== undefined) {
        strike(later, me, effect);
      }
    });
  }

  function own(): Opened {
    if (opened === undefined) {
      throw new Error("a page uses its device before it has one");
    }

    return opened;
  }

  const deviceFor = (me: Process, owner: Owner, load: () => Promise<Kept | undefined>): Device => ({
    load: () => during(answerLater(stage, me, stage.delay("device"), "loads", load)),
    keep: (next, closed) => during(keep(me, owner, next, closed)),
  });

  async function newCore(me: Process, isFirst: boolean, isOwn: boolean): Promise<Core> {
    const core = watchCore(await openCore(module), isOwn);

    if (!isFirst) {
      isStartingOver = true;
      isStartedOver ||= isOwn;
      stage.saw(`${isOwn ? "page" : "closed tab"} starts over`);

      const moment = momentAt("at a new core");

      failedCores += isOwn ? 1 : 0;

      if (moment !== undefined) {
        strike(moment, me);
      }
    }

    failedCores = isOwn ? 0 : failedCores;

    return core;
  }

  function open(): void {
    if (process.isAlive) {
      return;
    }

    const me: Process = { name: `${name}.${(life += 1)}`, isAlive: true };
    const readers = { openCore: 0, connect: 0, report: -1 };

    process = me;
    busy = 0;
    isWithoutCore = false;
    isStartingOver = false;
    isStartedOver = false;
    failedCores = 0;
    taken.clear();
    judge.opens(number);

    const closedTabs: Opened["closedTabs"] = {
      areWaiting: () =>
        answerLater(stage, me, 1, "looks for closed tabs", () => own().closedTabs.areWaiting()),
      take: () =>
        answerLater(stage, me, 1, "takes a closed tab", async () => {
          const closed = await own().closedTabs.take();

          if (closed === undefined) {
            return undefined;
          }

          taken.set(closed.name, closed);
          stage.saw("closed tab taken over");

          return {
            name: closed.name,
            device: deviceFor(
              me,
              () => closed,
              async () => structuredClone(await closed.device.load()),
            ),
          };
        }),
    };

    const opening = openPage(
      {
        closedTabs,
        get openCore() {
          const isOwn = (readers.openCore += 1) === 1;
          let cores = 0;

          return () => {
            const isFirst = (cores += 1) === 1;

            return during(
              answerLater(stage, me, stage.delay("core"), "opens a core", () =>
                newCore(me, isFirst, isOwn),
              ),
            );
          };
        },
        get connect() {
          const client = (readers.connect += 1);

          const caller = {
            tab: number,
            client,
            author: authorOf(stage.story, number),
            process: me,
          };

          return (listener: Listener) => network.dial(caller, addressFor(number), listener);
        },
        get report() {
          const client = (readers.report += 1);

          return (problem: Error) => {
            if (me.isAlive) {
              judge.reported(me.name, problem, { tab: number, client });
            }
          };
        },
        device: deviceFor(me, own, async () => {
          opened = await browser.open();
          await read(opened);
          judge.finds(number, opened.name, structuredClone(records));

          return structuredClone(records.get(opened.name));
        }),
        clock: clockOf(stage, me),
        digest: async (content) => digest(content),
        random: () => stage.luck(`${name} waits`),
      },
      () => {
        if (me.isAlive) {
          judge.announces(number);
        }
      },
    );

    opening.then(
      (next) => {
        if (me.isAlive) {
          page = next;
        }
      },
      (error: unknown) => {
        stage.stop("crashed", `the page of ${name} does not open: ${String(error)}`);
      },
    );
  }

  function close(crashes: boolean, forGood: boolean): void {
    if (!process.isAlive) {
      return;
    }

    stage.saw(crashes ? "page crashed" : "page closed");

    if (forGood) {
      const { edits = [] } = records.get(opened?.name ?? "") ?? {};

      stage.saw(edits.length > 0 ? "tab closed for good with open edits" : "tab closed for good");
    }

    if (!crashes) {
      void page?.close();
    }

    process.isAlive = false;
    page = undefined;
    network.loseTab(number, crashes && stage.luck("page vanishes") < 0.5);
    browser.close(forGood);
    judge.closes(number);
  }

  async function goBack(copy: Records): Promise<void> {
    const isOlder = [...copy.values()].some(({ clientId, nextNumber }) =>
      [...records.values()].some(
        (each) => each.clientId === clientId && each.nextNumber > nextNumber,
      ),
    );

    await browser.goBack(copy);
    records = copy;
    judge.goesBack(number, structuredClone(copy));
    stage.saw(isOlder ? "device went back to older numbers" : "device went back");
  }

  function change(changes: ReadonlyArray<Change>, id: number, now: Page, replaces?: string): void {
    const me = process;

    judge.asks(number, id, changes, replaces);
    now.change(changes, replaces).then(
      (given) => {
        if (me.isAlive) {
          judge.takes(id, given);
        }
      },
      (error: unknown) => {
        if (me.isAlive) {
          judge.doesNotTake(id, new Error("the page does not take it", { cause: error }));
        }
      },
    );
  }

  return {
    name,
    open,
    close,
    edit: (act, card, id, into) => {
      if (page === undefined) {
        stage.saw("edit without a page");
      } else {
        stage.saw(`asked to ${act}`);
        change(changesOf(act, card, id, { into, shown: page.picture().objects }), id, page);
      }
    },
    goBackLater: (ms) => {
      const copy = structuredClone(records);

      stage.after(ms, `the device of ${name} goes back`, () => {
        if (!isCalm) {
          close(true, false);
          stage.wait(goBack(copy));
          stage.after(1, `${name} opens the page again`, open);
        }
      });
    },
    decide: (how, item, id) => {
      const me = process;
      const now = page;
      const list = now?.picture().list.filter(how === "see" ? isSaved : isProblem) ?? [];
      const chosen = list[item % list.length];

      if (now === undefined || chosen === undefined) {
        return;
      }

      if (how === "send") {
        if (!judge.wasLive(number)) {
          return;
        }

        change(again(chosen.changes, id), id, now, chosen.key);

        return;
      }

      const settle = judge.drops(number, chosen.key);

      now.seen(chosen.key).then(
        () => {
          if (me.isAlive) {
            settle(true);
          }
        },
        () => {
          if (me.isAlive) {
            settle(false);
          }
        },
      );
    },
    fill: (times, stays) => {
      isFull = stays ? Infinity : times;
    },
    makeRoom: () => {
      isFull = 0;
    },
    slowDown: (ms, until) => {
      slow = { ms, until };
    },
    stopCore: () => {
      mustStop = page !== undefined;
    },
    arm: (moment) => {
      armed.push({ moment, skip: moment.skip });
    },
    calmDown: () => {
      isCalm = true;
      isFull = isFull === Infinity ? isFull : 0;
      slow = { ms: 0, until: 0 };
      armed = [];
      mustStop = false;
    },
    look: () => {
      const isLive = page?.picture().connection === "live";

      isStartingOver &&= !isLive;
      isWithoutCore &&= !(isLive && isStartedOver);

      if (isLive) {
        for (const each of struck) {
          stage.saw(`live again after: ${each}`);
        }

        struck = new Set();
      }
    },
    page: () => page,
    isBusy: () => busy > 0,
    isWithoutCore: () => isWithoutCore,
    failedCores: () => failedCores,
  };
}
