import type { ClosedRecord, Device, Item, Kept, Listener, Work } from "@sanguine.build/client";
import { openPage, type Page } from "@sanguine.build/client/page";
import { type Core, CoreTrapped, openCore } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";

import { decodeCoreInput, decodeCoreOutput } from "../../../packages/core/gen/core.ts";
import type { Opened, Records } from "./browser.ts";
import { hex } from "./books.ts";
import { taskOf } from "./canvas.ts";
import type { Judge } from "./judge.ts";
import type { Address, Network } from "./network.ts";
import { type Drawer, type Profile, recordsAfter } from "./profile.ts";
import { Planted } from "./server.ts";
import { answerLater, clockOf, type Process, type Stage } from "./stage.ts";
import { type effects, nameOf, poison, senderOf, type Step } from "./story.ts";
import { idIn, orderOf, orderWithIdOf, pointOf, sayPoint, textOf } from "./texts.ts";

type Act = Extract<Step, { do: "edit" }>["act"];

type RunAct = Extract<Step, { do: "run" }>["how"];

type Hold = Extract<Step, { do: "hold" }>;

type Choice = Extract<Step, { do: "decide" }>;

type Effect = (typeof effects)[number];

type Owner = () => Drawer;

type Moment = Extract<Step, { do: "moment" }>;

export type Tab = {
  readonly name: string;
  readonly open: () => void;
  readonly close: (crashes: boolean, forGood: boolean) => void;
  /** After a while, the device is again as it is now. */
  readonly goBackLater: (ms: number) => void;
  /** The device is a copy of that one now, and the page opens again. */
  readonly become: (of: number, records: Records) => void;
  /** The person sends or drops an edit that ended without them. */
  readonly decide: (how: Choice["how"], item: number, id: number) => void;
  readonly edit: (act: Act, card: number, id: number) => void;
  /** The person has cards in the hand for a while, moves the first one and lets go. */
  readonly hold: (hold: Hold) => void;
  /** The number of the newest run that this agent knows to be saved, or 0. */
  readonly run: () => number;
  /** Somebody starts, finishes or stops a run. */
  readonly changeRun: (how: RunAct, target: number, id: number) => void;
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
  readonly profile: Profile;
  readonly module: WebAssembly.Module;
  readonly digest: (content: Uint8Array) => Uint8Array;
  readonly addressFor: (tab: number) => Address | undefined;
};

const field = (name: string, value: string) => ({
  name,
  value: { kind: { case: "text", value } } as const,
});

const set = (objectId: string, name: string, value: string): Change => ({
  seenUpTo: 0,
  kind: { case: "setField", value: { objectId, field: field(name, value) } },
});

/** The parent of each object that a person sees. */
export type Tree = ReadonlyMap<string, string>;

const childrenIn = (tree: Tree, id: string): Array<string> =>
  [...tree].flatMap(([child, parent]) => (parent === id ? [child] : [])).toSorted();

const insideOf = (tree: Tree, id: string): Array<string> =>
  childrenIn(tree, id).flatMap((child) => [...insideOf(tree, child), child]);

function treeChangesOf(act: Act, card: number, id: number, tree: Tree): ReadonlyArray<Change> {
  const parentOf = (each: string): string => tree.get(each) ?? "";

  const ownCard = `card ${card}`;
  const around = parentOf(ownCard);
  const isWhole = act !== "create in a group" && around !== "" && id % 2 === 0;
  const objectId = isWhole ? around : ownCard;
  const others = [...tree.keys()].filter((each) => each !== objectId).toSorted();
  const other = others[id % Math.max(others.length, 1)] ?? `card ${(card % 5) + 1}`;
  const mark = textOf(id);

  const placed = (parentId: string) => ({
    place: { parentId, order: orderOf(id) },
    point: pointOf(id),
  });

  const move = (each: string, from: string | undefined, to: string): Change => ({
    seenUpTo: 0,
    kind: {
      case: "move",
      value: {
        ...{ objectId: each, ...placed(to) },
        ...(from !== undefined && { from: { parentId: from } }),
      },
    },
  });

  const make = (each: string, type: string, parentId: string): Change => ({
    seenUpTo: 0,
    kind: {
      case: "create",
      value: {
        ...{ objectId: each, type, ...placed(parentId) },
        fields: [field("place", mark), field("mark", mark)],
      },
    },
  });

  const remove = (each: string): Change => ({
    seenUpTo: 0,
    kind: { case: "delete", value: { objectId: each, from: { parentId: parentOf(each) } } },
  });

  const from = { parentId: parentOf(objectId) };

  switch (act) {
    case "create in a group":
      return [make(objectId, "card", other)];
    case "put into a group":
      return [move(objectId, from.parentId, other)];
    case "move from anywhere":
      return [move(objectId, undefined, other)];
    case "put into itself":
      return [move(objectId, from.parentId, insideOf(tree, objectId)[0] ?? objectId)];
    case "take out of a group":
      return [move(objectId, from.parentId, "")];
    case "swap with its group": {
      const group = parentOf(ownCard);

      return group === ""
        ? [move(ownCard, "", other)]
        : [move(ownCard, group, parentOf(group)), move(group, parentOf(group), ownCard)];
    }

    case "make a group": {
      const group = `group of ${id}`;

      return [
        make(group, "group", ""),
        ...[objectId, other].flatMap((each) =>
          tree.has(each) ? [move(each, parentOf(each), group)] : [],
        ),
      ];
    }

    case "delete a group":
      return [
        set(objectId, "mark", mark),
        ...insideOf(tree, objectId).map(remove),
        remove(objectId),
      ];
    case "drag":
      return [
        { seenUpTo: 0, kind: { case: "setPoint", value: { objectId, from, point: pointOf(id) } } },
      ];
    case "change the order":
      return [
        {
          seenUpTo: 0,
          kind: { case: "setOrder", value: { objectId, from, order: orderWithIdOf(id) } },
        },
      ];
    default:
      return [];
  }
}

const isInRun = (work: Work): boolean => work.kind !== "start" && work.run !== undefined;

/** Every change but a delete carries the id of its edit, so that the judge finds it without the product. */
export function changesOf(
  act: Act,
  card: number,
  id: number,
  tree: Tree = new Map(),
): ReadonlyArray<Change> {
  const objectId = `card ${card}`;
  const mark = textOf(id);

  const top = { place: { parentId: "", order: Uint8Array.of(128) }, point: { x: 0, y: 0 } };

  const create: Change = {
    seenUpTo: 0,
    kind: {
      case: "create",
      value: {
        objectId,
        type: "card",
        fields: [field("place", mark), field("mark", mark)],
        ...top,
      },
    },
  };

  const removeFrom = (parentId: string): Change => ({
    seenUpTo: 0,
    kind: { case: "delete", value: { objectId, from: { parentId } } },
  });

  const remove = removeFrom(tree.get(objectId) ?? "");

  switch (act) {
    case "create":
      return [create];
    case "move":
      return [set(objectId, "place", mark), set(objectId, "mark", mark)];
    case "delete":
      return [set(objectId, "mark", mark), remove];
    case "create and delete":
      return [create, removeFrom("")];
    case "set a field twice":
      return [
        {
          seenUpTo: 0,
          kind: {
            case: "create",
            value: {
              objectId,
              type: "card",
              fields: [field("mark", mark), field("mark", mark)],
              ...top,
            },
          },
        },
      ];
    case "trap":
      return [set(objectId, "mark", mark), set(objectId, poison, mark)];
    case "nothing":
      return [];
    case "spoil good changes": {
      const other = `card of ${id}`;

      return [
        {
          seenUpTo: 0,
          kind: {
            case: "create",
            value: { objectId: other, type: "card", fields: [field("mark", mark)], ...top },
          },
        },
        ...[set(other, "place", mark), set(objectId, "mark", mark), set(objectId, "note", mark)],
        ...[remove, set(objectId, "mark", mark)],
      ];
    }

    default:
      return treeChangesOf(act, card, id, tree);
  }
}

const hasId = (said: string): boolean => !Number.isNaN(idIn(said));

const again = (changes: ReadonlyArray<Change>, id: number): ReadonlyArray<Change> =>
  structuredClone(changes).map((change) => {
    const { kind, seenUpTo } = change;

    switch (kind.case) {
      case "create":
        return {
          seenUpTo,
          kind: {
            ...kind,
            value: {
              ...kind.value,
              fields: kind.value.fields.map(({ name }) => field(name, textOf(id))),
              ...(hasId(sayPoint(kind.value.point)) && { point: pointOf(id) }),
            },
          },
        };
      case "setField":
        return {
          seenUpTo,
          kind: {
            ...kind,
            value: { ...kind.value, field: field(kind.value.field.name, textOf(id)) },
          },
        };
      case "move":
        return { seenUpTo, kind: { ...kind, value: { ...kind.value, point: pointOf(id) } } };
      case "setPoint":
        return { seenUpTo, kind: { ...kind, value: { ...kind.value, point: pointOf(id) } } };
      case "setOrder":
        return { seenUpTo, kind: { ...kind, value: { ...kind.value, order: orderWithIdOf(id) } } };
      default:
        return change;
    }
  });

const statesIn = (records: Records): Map<string, string> =>
  new Map(
    [...records.values()].flatMap(({ edits }) =>
      edits.map(({ edit, state }) => [hex(edit.random), state] as const),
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
  const { stage, network, judge, profile, module, digest, addressFor } = room;
  const name = nameOf(number);
  let opened: Opened | undefined;
  const taken = new Map<string, Drawer>();
  let busy = 0;
  let isCalm = false;
  let struck: ReadonlySet<string> = new Set();
  let process: Process = { name, isAlive: false };
  let page: Page | undefined;
  let life = 0;
  let run = 0;
  let runOf = "";
  const starts = new Set<string>();

  let read = { historyId: "", position: 0 };

  function historyIn(work: Work, now: Page): string {
    const its = work.kind === "start" ? undefined : work.countsIn;

    return its ?? (isInRun(work) && runOf !== "" ? runOf : now.history());
  }

  const actingOn = (now: Page) => (run === 0 || now.history() === "" ? {} : { run });

  function ownChanges(asked: ReadonlyArray<Change>, now: Page): Work {
    if (senderOf(stage.story, number).agent === undefined) {
      return { kind: "changes", changes: asked };
    }

    if (stage.luck(`${name} reads`) < 0.7 || read.historyId !== now.confirmed().historyId) {
      read = now.confirmed();
    }

    const { position } = read;
    const historyId = run === 0 ? read.historyId : runOf;

    return {
      ...{ kind: "changes", ...actingOn(now), ...(historyId !== "" && { countsIn: historyId }) },
      changes: asked.map((each) => ({ ...each, seenUpTo: position })),
    };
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
    let isFirst = true;

    return {
      ...core,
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

        const output = core.step(input);
        const asked = decodeCoreInput(input);

        if (asked.ok && asked.value.kind.case === "changes") {
          const said = decodeCoreOutput(output);

          if (said.ok && said.value.kind.case === "changes") {
            const { whole: isWhole, more } = said.value.kind.value;

            judge.readsNews(number, { isFirst, isWhole });
            isFirst &&= more;
          }
        }

        return output;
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
        profile.fillOnce();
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

  function keep(me: Process, owner: Owner, next: Kept, closed?: ClosedRecord): Promise<void> {
    const before = profile.records();
    const ms = profile.writeMs();
    const effect = effectOf(before, recordsAfter(before, owner().name, next, closed));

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
      const own = owner();
      const isKept = await profile.keep(own, next, closed, closed && taken.get(closed.name));

      judge.tries(number, own.name, isKept);

      if (!isKept) {
        throw new Planted("the device is full");
      }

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
      areWaiting: (person) =>
        answerLater(stage, me, 1, "looks for closed tabs", () =>
          own().closedTabs.areWaiting(person),
        ),
      free: (written) => own().closedTabs.free(written),
      take: (person) =>
        answerLater(stage, me, 1, "takes a closed tab", async () => {
          const closed = await own().closedTabs.take(person);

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
            free: closed.free,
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
            sender: senderOf(stage.story, number),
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
          opened = await profile.open();
          judge.finds(number, opened.name, structuredClone(profile.records()));

          return structuredClone(profile.records().get(opened.name));
        }),
        clock: { ...clockOf(stage, me), now: stage.now },
        digest: async (content) => digest(content),
        random: () => stage.luck(`${name} waits`),
        newName: () =>
          digest(new TextEncoder().encode(`${name} ${stage.luck(`${name} names`)}`)).slice(0, 16),
      },
      (news) => {
        if (me.isAlive) {
          judge.announces(number, news, page?.picture());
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

    if (run > 0 && crashes) {
      stage.saw("agent crashed after its start");
    }

    if (forGood) {
      const { edits = [] } = profile.records().get(opened?.name ?? "") ?? {};

      stage.saw(edits.length > 0 ? "tab closed for good with open edits" : "tab closed for good");
    }

    if (!crashes) {
      void page?.close();
    }

    process.isAlive = false;
    page = undefined;
    network.loseTab(number, crashes && stage.luck("page vanishes") < 0.5);
    profile.close(forGood);
    judge.closes(number);
  }

  function change(work: Work, id: number, now: Page, replaces?: string): void {
    judge.asks(number, id, taskOf(work, historyIn(work, now)), replaces);
    add(work, id, now, replaces);
  }

  function add(work: Work, id: number, now: Page, replaces?: string): void {
    const me = process;

    now.add(work, replaces, isInRun(work) ? historyIn(work, now) : undefined).then(
      (given) => {
        if (me.isAlive) {
          judge.takes(id, given);
        }
      },
      (error: unknown) => {
        if (Error.isError(error) && error.name === "RunIsOver") {
          stage.saw("the run of an agent ended with a restore");
          run = 0;
        }

        if (me.isAlive) {
          judge.doesNotTake(id, new Error("the page does not take it", { cause: error }));
        }
      },
    );
  }

  function edit(act: Act, card: number, id: number): void {
    if (page === undefined) {
      stage.saw("edit without a page");
    } else {
      stage.saw(`asked to ${act}`);

      const tree = new Map(
        [...page.picture().objects].map(([each, { place }]) => [each, place.parentId]),
      );

      change(ownChanges(changesOf(act, card, id, tree), page), id, page);
    }
  }

  function hold({ cards: [first = 1, ...others], lasts, id }: Hold): void {
    const me = process;

    if (page === undefined) {
      stage.saw("hold without a page");

      return;
    }

    const objectIds = [first, ...others].map((card) => `card ${card}`);
    const hand = page.hold(objectIds);

    judge.holds(number, id, objectIds, hand.isGranted);
    stage.after(lasts, `${name} lets go`, () => {
      if (!me.isAlive) {
        stage.saw("page died with a card in the hand");

        return;
      }

      stage.saw(hand.isGranted() ? "let go of a granted hold" : "let go without a grant");
      edit("move", first, id);
      hand.letGo();
      judge.letsGo(number, id);
    });
  }

  return {
    ...{ name, open, close, edit, hold },
    run: () => run,
    changeRun: (how, target, id) => {
      const isKnown = page?.picture().runs.some((each) => each.number === target);

      if (page === undefined || (how !== "start" && isKnown !== true)) {
        stage.saw("no run to change");

        return;
      }

      if (how === "undo" && page.picture().mayUndo !== "yes") {
        stage.saw(`undo has to wait: ${page.picture().mayUndo}`);

        return;
      }

      stage.saw(`asked to ${how} a run`);

      if (how === "undo") {
        change({ kind: "undo", target, ...actingOn(page) }, id, page);

        return;
      }

      change(
        how === "start"
          ? { kind: "start", name: `edit ${id}`, plannedObjects: 0 }
          : {
              ...{ kind: "end", target, reason: how === "stop" ? "stopped" : "finished" },
              ...actingOn(page),
            },
        id,
        page,
      );
    },
    goBackLater: (ms) => {
      const copy = structuredClone(profile.records());

      stage.after(ms, `the device of ${name} goes back`, () => {
        if (!isCalm) {
          close(true, false);
          stage.wait(profile.goBack(copy));
          stage.after(1, `${name} opens the page again`, open);
        }
      });
    },
    become: (of, records) => {
      close(true, false);
      stage.wait(profile.become(of, structuredClone(records)));
      stage.after(1, `${name} opens the page again`, open);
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
        const { work, key } = chosen;

        if (!judge.wasLive(number) || work.kind !== "changes") {
          return;
        }

        if (work.changes.length === 0 || (chosen.state !== "unknown" && id % 2 === 0)) {
          const same = judge.asksAgain(number, key);

          if (same !== undefined) {
            add(work, same, now, key);
          }

          return;
        }

        change({ ...work, changes: again(work.changes, id) }, id, now, key);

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
    stopCore: () => {
      mustStop = page !== undefined;
    },
    arm: (moment) => {
      armed.push({ moment, skip: moment.skip });
    },
    calmDown: () => {
      isCalm = true;
      armed = [];
      mustStop = false;
    },
    look: () => {
      const picture = page?.picture();

      for (const item of picture?.list ?? []) {
        if (item.work.kind === "start" && item.state === "saved" && item.position !== undefined) {
          const history = page?.history() ?? "";

          if (!starts.has(item.key)) {
            starts.add(item.key);
            run = runOf === history ? Math.max(run, item.position ?? 0) : (item.position ?? 0);
            runOf = history;
          }
        }
      }

      const isLive = picture?.connection === "live";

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
