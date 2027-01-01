import type { Difference, Item, Kept, Run as PageRun, WrittenObject } from "@sanguine.build/client";
import type { Page as Client, PagePicture } from "@sanguine.build/client/page";

import {
  type Books,
  type Edit,
  type ExpectedRun,
  keyOf,
  keptViewOf,
  type KeptView,
  type Said,
} from "./books.ts";
import type { Records } from "./browser.ts";
import {
  authorIn,
  compare,
  decide,
  empty,
  objectIn,
  sayCanvas,
  sayTask,
  sayWriter,
  shown,
  taskOf,
} from "./canvas.ts";
import { about, type Devices, lineOf, nameOfReason, sayEnd, undoAgain } from "./devices.ts";
import type { Stage } from "./stage.ts";
import { nameOf, presentHistory } from "./story.ts";
import { idIn } from "./texts.ts";

export type Watched = {
  readonly page: () =>
    | (Pick<Client, "picture"> & {
        readonly confirmed?: () => { readonly position: number };
      })
    | undefined;
  /** Does the page still write, or load a core? Then its next picture is on its way. */
  readonly isBusy: () => boolean;
  /** Its core stopped, and it was not live with a new one since. Until then it draws nothing new. */
  readonly isWithoutCore: () => boolean;
  /** How often in a row a new core did not open. */
  readonly failedCores: () => number;
};

type Page = {
  own: string;
  listed: ReadonlyMap<string, Edit>;
  position: number;
  goal: number;
  wasLive: boolean;
  isBlank: boolean;
  isAnnounced: boolean;
  readonly copy: Map<string, { object: WrittenObject; said: string }>;
  unread: ReadonlyArray<Difference>;
  drawn: string | undefined;
  judged: string;
  seen: string;
  shown: Set<Edit>;
  saved: Set<Edit>;
  told: Set<Edit>;
};

export type People = {
  readonly opens: (tab: number) => void;
  /** The page has its record, and the device has these. */
  readonly finds: (tab: number, own: string, records: Records) => void;
  readonly closes: (tab: number) => void;
  readonly takes: (id: number, key: string) => void;
  /** The person takes an item off the list. */
  readonly drops: (tab: number, key: string) => (isDone: boolean) => void;
  /** The page hears which objects differ since it heard so last. */
  readonly announces: (tab: number, news: Difference, picture: PagePicture | undefined) => void;
  /** The core of a page, or of a closed tab in it, says what changed since the last time. */
  readonly readsNews: (tab: number, news: { isFirst: boolean; isWhole: boolean }) => void;
  /** The page is told how many entries it needs to be live. */
  readonly isWelcome: (tab: number, position: number) => void;
  /** What the device has: the record of this page, and those of closed tabs. */
  readonly recordsOf: (tab: number) => {
    readonly own: Kept | undefined;
    readonly closed: ReadonlyArray<Kept>;
  };
  /** Was this page live? It takes no edit that the person makes before that. */
  readonly wasLive: (tab: number) => boolean;
  readonly editAt: (tab: number, client: string, number: number) => Edit | undefined;
  readonly editNamed: (tab: number, name: string) => Edit | undefined;
  /** The edit that the person sends again. */
  readonly listedAs: (tab: number, key: string | undefined) => Edit | undefined;
  /** The page has not drawn this try of an edit yet. */
  readonly triesAgain: (tab: number, edit: Edit) => void;
  readonly look: (tab: number, watched: Watched) => void;
  /** The server and the network are well, and this page had time enough. */
  readonly mustBeLive: (tab: number, watched: Watched) => void;
  readonly finish: (tab: number, watched: Watched) => void;
};

const steps: ReadonlyArray<Said["state"]> = ["keeping", "kept", "sent", "saved"];

const stepOf = ({ state, position }: Said): number =>
  steps.includes(state) && position === undefined ? steps.indexOf(state) : steps.length;

const isEnd = (said: Said): boolean => stepOf(said) === steps.length;

const isProblem = ({ state }: Said): boolean =>
  state === "refused" || state === "unknown" || state === "left";

const saidIn = (item: Item): Said => {
  switch (item.state) {
    case "waiting":
      return { state: item.step };
    case "saved":
      return { state: item.state, position: item.position };
    case "refused":
      return { state: item.state, reason: nameOfReason(item.reason) };
    default:
      return { state: item.state };
  }
};

const sizeOf = (differences: ReturnType<typeof compare>): number =>
  differences.reduce((sum, { place }) => sum + (place.includes(" of ") ? 1 : 3), 0);

const sayKept = (part: KeptView): string =>
  JSON.stringify([
    part.object,
    part.gone,
    part.what,
    part.why,
    part.field,
    part.value,
    part.writer,
  ]);

const asExpectedRun = (run: PageRun): ExpectedRun => ({
  ...{
    number: run.number,
    name: run.name,
    agent: run.agent,
    person: run.person,
    startedAt: run.startedAt,
    plannedObjects: run.plannedObjects,
    changedObjects: run.changedObjects,
    stoppedAt: run.stoppedAt,
  },
  state:
    run.state.case === "open"
      ? { case: "open" }
      : run.state.case === "ended"
        ? {
            ...{
              case: "ended",
              position: run.state.position,
              by: sayWriter(run.state.by),
              at: run.state.at,
            },
            reason: run.state.reason,
          }
        : {
            ...{
              case: "undone",
              position: run.state.position,
              by: sayWriter(run.state.by),
              at: run.state.at,
              back: run.state.back,
              elsewhere: run.state.elsewhere,
            },
            kept: run.state.kept.map(keptViewOf),
          },
});

const sayRun = (run: ExpectedRun): string =>
  JSON.stringify([
    run.number,
    run.name,
    run.agent,
    run.person,
    run.startedAt,
    run.plannedObjects,
    run.changedObjects,
    run.stoppedAt ?? null,
    run.state.case === "open"
      ? ["open"]
      : run.state.case === "ended"
        ? ["ended", run.state.position, run.state.by, run.state.at, run.state.reason]
        : [
            "undone",
            run.state.position,
            run.state.by,
            run.state.at,
            run.state.back,
            run.state.elsewhere,
            run.state.kept.map(sayKept),
          ],
  ]);

let nextRunToken = 1;

const pageRuns = new WeakMap<
  ReadonlyArray<PageRun>,
  { readonly text: string; readonly token: number }
>();

const expectedRunTexts = new WeakMap<ReadonlyArray<ExpectedRun>, string>();

const pageRunsOf = (
  runs: ReadonlyArray<PageRun>,
): { readonly text: string; readonly token: number } => {
  let found = pageRuns.get(runs);

  if (found === undefined) {
    found = {
      text: runs.map((run) => sayRun(asExpectedRun(run))).join("\n"),
      token: nextRunToken,
    };
    nextRunToken += 1;
    pageRuns.set(runs, found);
  }

  return found;
};

const sayExpectedRuns = (runs: ReadonlyArray<ExpectedRun>): string => {
  let text = expectedRunTexts.get(runs);

  if (text === undefined) {
    text = runs.map(sayRun).join("\n");
    expectedRunTexts.set(runs, text);
  }

  return text;
};

const inOrder = (one: Edit, other: Edit): number =>
  (one.number ?? Infinity) - (other.number ?? Infinity) || one.id - other.id;

const encoder = new TextEncoder();

const coreFailures = 5;

const goesByItself = ({ task }: Edit): boolean => task.request?.kind.case === "endRun";

const isSameRequest = (other: Edit, edit: Edit): boolean =>
  other !== edit &&
  other.number !== undefined &&
  sayTask({ ...other.task, run: 0 }) === sayTask({ ...edit.task, run: 0 });

function lieAbout(edit: Edit, { state, reason }: Said): string | undefined {
  if (state === "refused" && reason === "not saved") {
    return edit.isDenied ? undefined : "no server said that the log does not have it";
  }

  if (state === "refused") {
    return reason !== "numberReused" &&
      [...edit.refusals].some((heard) => nameOfReason(heard) === reason)
      ? undefined
      : "no server said so";
  }

  if (state === "left") {
    return edit.wasLeft && (!edit.wasSent || edit.isRestored)
      ? undefined
      : "no tab closed before it was sent";
  }

  return edit.isUntold ? undefined : "no server said that it cannot tell";
}

export function watchPeople(stage: Stage, books: Books, devices: Devices): People {
  const { fail, saw } = stage;
  const { edits, entries, canvases, editsOf, placeOf, donePlacesOf, who, floorOf } = books;
  const { isUsed, saidOf } = devices;
  const pages = new Map<number, Page>();

  const pageOf = (tab: number): Page => {
    const known = pages.get(tab);

    if (known !== undefined) {
      return known;
    }

    const next: Page = {
      ...{ own: "", listed: new Map() },
      ...{ position: 0, goal: 0, isBlank: true, wasLive: false, isAnnounced: false },
      ...{ copy: new Map(), unread: [] },
      ...{
        drawn: undefined,
        judged: "",
        seen: "",
        shown: new Set(),
        saved: new Set(),
        told: new Set(),
      },
    };

    pages.set(tab, next);

    return next;
  };

  const isDone = (edit: Edit, { state, position }: Said): boolean =>
    state === "saved" &&
    (position === undefined
      ? donePlacesOf(edit).length > 0
      : donePlacesOf(edit).includes(position));

  function hearSaved(page: Page, edit: Edit, said: Said): void {
    const place = placeOf(edit);

    page.saved.add(edit);

    if (place === undefined && isDone(edit, said)) {
      saw("done by somebody else");
    } else if (place === undefined) {
      const other = entries.findIndex(
        ({ entry }) => entry.clientId === edit.client && entry.number === edit.number,
      );

      fail(
        other === -1 ? "saved but not stored" : "saved for another edit",
        `the page says that ${who(edit)} is saved${other === -1 ? "" : `, and entry ${other + 1} has its number and is another edit`}`,
        about(edit),
      );
    } else if (said.position !== undefined && said.position !== place) {
      fail(
        "wrong position",
        `${who(edit)} is entry ${place}, and the page says ${said.position}`,
        about(edit),
      );
    }
  }

  function hearProblem(edit: Edit, said: Said): void {
    const place = placeOf(edit);
    const lie = lieAbout(edit, said);

    if (place !== undefined && said.state === "refused" && !edit.isRestored) {
      fail(
        "refused but stored",
        `the page says that ${who(edit)} is refused, and it is entry ${place}`,
        about(edit),
      );
    } else if (lie !== undefined) {
      fail(
        said.state === "refused" && said.reason !== "not saved"
          ? "an answer that nobody gave"
          : "gave up on an edit",
        `the page says that ${who(edit)} is ${sayEnd(said)}, and ${lie}`,
        about(edit),
      );
    }
  }

  function isKeptAs(page: Page, edit: Edit, said: Said): boolean {
    const now = saidOf(edit.tab, edit);

    if (now === undefined && isDone(edit, said)) {
      return true;
    }

    if (now === undefined) {
      return said.state === "keeping" || edit.isKnownSaved;
    }

    if (
      said.state === "saved" &&
      devices.of(edit.tab).behind.has(devices.of(edit.tab).held.get(edit)?.tab ?? "")
    ) {
      return edit.isRestored || isDone(edit, said) || stepOf(now) >= steps.indexOf("sent");
    }

    if (said.state === "sent" && goesByItself(edit)) {
      return devices.of(edit.tab).held.get(edit)?.tab !== page.own || stepOf(now) >= stepOf(said);
    }

    return isEnd(said) ? sayEnd(now) === sayEnd(said) : stepOf(now) >= stepOf(said);
  }

  function hear(page: Page, edit: Edit, said: Said): void {
    const isNotTaken = edit.state === "not taken" && !isDone(edit, said);

    saw(`edit ${said.reason === "not kept" ? "not kept" : said.state}`);

    if (isNotTaken || said.reason === "not kept") {
      if (!isNotTaken || said.reason !== "not kept") {
        fail(
          "gave up on an edit",
          `the page says that ${who(edit)} is ${sayEnd(said)}, and it is ${edit.state}`,
          about(edit),
        );
      }

      return;
    }

    if (!isKeptAs(page, edit, said)) {
      const now = saidOf(edit.tab, edit);

      fail(
        "told before the device had it",
        `the page says that ${who(edit)} is ${sayEnd(said)}, and the device has it as ${now === undefined ? "nothing" : sayEnd(now)}`,
        about(edit),
      );
    }

    switch (said.state) {
      case "keeping":
      case "kept":
        if (edit.wasSent) {
          fail(
            "an answer that nobody gave",
            `the page says that ${who(edit)} was never sent, and it was`,
            about(edit),
          );
        }

        break;
      case "sent":
        break;
      case "saved":
        edit.state = said.state;
        hearSaved(page, edit, said);
        break;
      default:
        edit.state = said.state;
        hearProblem(edit, said);
    }
  }

  const isReplaced = (all: ReadonlyArray<Edit>, edit: Edit): boolean =>
    all.some(
      (other) =>
        other.replaces === edit &&
        (other.state === "asking" || other.state === "not taken" || isReplaced(all, other)),
    );

  const isJoined = (all: ReadonlyArray<Edit>, edit: Edit): boolean =>
    edit.task.request !== undefined &&
    edit.number === undefined &&
    (donePlacesOf(edit).length > 0 || all.some((other) => isSameRequest(other, edit)));

  function isAway(page: Page, all: ReadonlyArray<Edit>, edit: Edit, hasMore: boolean): boolean {
    const where = devices.of(edit.tab).held.get(edit)?.tab;

    return (
      edit.state === "gone" ||
      edit.choice !== undefined ||
      (edit.state === "saved" && !page.saved.has(edit)) ||
      (edit.state === "asking" && isJoined(all, edit)) ||
      (hasMore && where !== undefined && where !== page.own) ||
      isReplaced(all, edit)
    );
  }

  const sayOther = (edit: Edit, items: ReadonlyMap<Edit, Item>): string =>
    items.has(edit)
      ? `it has ${who(edit)} twice`
      : `that is not ${who(edit)}, which is ${edit.state} with ${edit.number === undefined ? "no number yet" : `number ${edit.number}`}`;

  function hearList(
    tab: number,
    page: Page,
    { list, hasMore, connection }: PagePicture,
    isBusy: boolean,
  ): Map<Edit, Item> {
    const isLive = connection === "live";
    const all = editsOf(tab);
    const items = new Map<Edit, Item>();
    const listed = new Map<string, Edit>();

    for (const item of list) {
      const same = all.filter(
        (edit) => edit.state !== "gone" && sayTask(edit.task) === sayTask(taskOf(item.work)),
      );

      const free = same.filter((edit) => !items.has(edit));
      const said = saidIn(item);
      const isNew = said.state === "keeping" || said.reason === "not kept";
      const wanted = said.state === "keeping" ? "asking" : "not taken";

      const fresh = free.filter(
        (each) =>
          each.number === undefined &&
          each.state === wanted &&
          each.choice !== "done" &&
          !isReplaced(all, each),
      );

      const edit = isNew
        ? (fresh.find((each) => each === page.listed.get(item.key)) ?? fresh[0])
        : (free.find((each) => each.number !== undefined && each.name === item.key) ??
          free.find((each) => each === page.listed.get(item.key)) ??
          free.find((each) => each.number === undefined && each.state === "asking"));

      if (edit === undefined) {
        const [known] = same;

        fail(
          "two answers for one edit",
          `the list of ${nameOf(tab)} has "${sayTask(taskOf(item.work))}" as ${sayEnd(said)}, and ${known === undefined ? "nobody made it" : sayOther(known, items)}`,
          { tab, about: known === undefined ? item.key : `edit ${known.id}` },
        );
      } else {
        if (!isNew && edit.state === "not taken") {
          undoAgain(edit);
        }

        items.set(edit, item);
        listed.set(item.key, edit);
      }
    }

    page.listed = listed;

    for (const [edit, item] of items) {
      if (item.state !== "refused" || item.reason !== "not kept" || !edit.replaces) {
        continue;
      }

      const retry = lineOf(edit).find((each) => each.replaces?.number !== undefined);
      const original = retry?.replaces;
      const other = original && items.get(original);

      if (
        retry &&
        original &&
        other &&
        other.key === original.name &&
        other.key !== item.key &&
        (other.state === "saved" || isProblem(saidIn(other)))
      ) {
        retry.replaces = undefined;
      }
    }

    for (const edit of all) {
      const item = items.get(edit);
      const before = edit.said;
      const isKnown = before !== undefined && (page.told.has(edit) || isEnd(before));

      if (item === undefined) {
        if (edit.state === "asking" && isKnown && isJoined(all, edit)) {
          edit.state = "gone";
        }

        if (!isAway(page, all, edit, hasMore)) {
          fail(
            "the page forgot an edit",
            `${who(edit)} is ${edit.state}, and it is not on the list`,
            about(edit),
          );
        }

        continue;
      }

      const said = saidIn(item);

      if (edit.choice === "done") {
        fail(
          "a choice was lost",
          `the person has settled ${who(edit)}, and the list has it as ${sayEnd(said)}`,
          about(edit),
        );
      } else if (isKnown && sayEnd(before) === sayEnd(said)) {
        if (isLive && !isBusy && isProblem(said) && edit.isKnownSaved) {
          fail(
            "refused but stored",
            `the page has heard of entry ${placeOf(edit)}, and still says that ${who(edit)} is ${sayEnd(said)}`,
            about(edit),
          );
        }

        continue;
      } else if (
        isKnown &&
        !(
          isProblem(before) &&
          said.state === "saved" &&
          (edit.isRestored || before.state === "unknown" || isDone(edit, said))
        ) &&
        (isEnd(before) || stepOf(said) < stepOf(before))
      ) {
        fail(
          "an end changed",
          `${who(edit)} was ${sayEnd(before)}, and now it is ${sayEnd(said)}`,
          about(edit),
        );
      } else {
        hear(page, edit, said);
      }

      edit.said = said;
      page.told.add(edit);
    }

    return items;
  }

  function layersOf(
    tab: number,
    page: Page,
    items: ReadonlyMap<Edit, Item>,
    isWithoutCore: boolean,
  ): ReadonlyArray<ReadonlyArray<Edit>> {
    const client = devices.of(tab).records.get(page.own)?.clientId;

    const all = editsOf(tab)
      .filter((edit) => {
        const item = items.get(edit);

        return (
          edit.number !== undefined &&
          edit.client === client &&
          (page.saved.has(edit) || (item?.state === "waiting" && item.step !== "keeping"))
        );
      })
      .toSorted(inOrder);

    const isNew = (edit: Edit) => isWithoutCore && !page.shown.has(edit);

    const sure = all.filter((edit) => !isNew(edit));
    const next = all.filter(isNew);

    return [...next.keys(), next.length].map((count) => [...sure, ...next.slice(0, count)]);
  }

  const isBelowFloor = ({ client, number }: Edit, position: number): boolean =>
    number !== undefined && number < floorOf(client, position);

  const isOlderCopy = (own: Kept | undefined, position: number): boolean =>
    own !== undefined &&
    entries
      .slice(0, position)
      .some(({ entry }) => entry.clientId === own.clientId && entry.number >= own.nextNumber);

  function expected(position: number, layer: ReadonlyArray<Edit>, own: Kept | undefined) {
    const getsNewId = isOlderCopy(own, position) || layer.some((edit) => isUsed(edit, position));

    return layer
      .filter(
        (edit) =>
          (placeOf(edit) ?? Infinity) > position && (getsNewId || !isBelowFloor(edit, position)),
      )
      .toSorted(inOrder)
      .reduce((canvas, edit) => {
        const task = { ...edit.task, countsIn: presentHistory };
        const decision = decide(canvas, { sender: edit.sender, task });

        return decision.ok && edit.task.request === undefined ? decision.canvas : canvas;
      }, canvases[position] ?? empty);
  }

  function compareRuns(tab: number, seen: ReadonlyArray<PageRun>): void {
    const page = pageRunsOf(seen).text;
    const log = sayExpectedRuns(books.runs());

    if (page !== log) {
      fail(
        "wrong run list",
        `${nameOf(tab)} lists:\n${page || "nothing"}\nThe log gives:\n${log || "nothing"}`,
        { tab, about: "runs" },
      );
    }
  }

  function judge(
    tab: number,
    page: Page,
    { objects, connection, runs }: PagePicture,
    items: ReadonlyMap<Edit, Item>,
    {
      isWithoutCore,
      isDrawn,
      visiblePosition,
    }: { isWithoutCore: boolean; isDrawn: boolean; visiblePosition: number | undefined },
  ): void {
    const isEarly = connection !== "live" || !isDrawn;

    if (page.isBlank && objects.size === 0 && isEarly) {
      return;
    }

    page.isBlank = false;

    const seen = shown([...objects.values()]);
    const text = sayCanvas(seen);
    const own = devices.of(tab).records.get(page.own);
    const layers = layersOf(tab, page, items, isWithoutCore);

    const find = (from: number, to: number): number | undefined => {
      for (let position = from; position <= to; position += 1) {
        const fits = layers.find((layer) => sayCanvas(expected(position, layer, own)) === text);

        if (fits !== undefined) {
          for (const edit of fits) {
            page.shown.add(edit);
          }

          return position;
        }
      }

      return undefined;
    };

    const least = Math.max(page.position, connection === "live" ? page.goal : 0);
    const found = find(least, entries.length);

    const isLatest = visiblePosition !== undefined && visiblePosition === entries.length;

    if (isLatest) {
      compareRuns(tab, runs);
    }

    if (found !== undefined) {
      page.position = found;

      return;
    }

    const older = find(0, least - 1);

    const [differences = []] = layers
      .flatMap((layer) =>
        Array.from({ length: entries.length - least + 1 }, (_, index) =>
          compare(seen, expected(entries.length - index, layer, own)),
        ),
      )
      .toSorted((one, other) => sizeOf(one) - sizeOf(other));

    for (const { how, place, value, hasMark } of differences) {
      const from = edits.get(idIn(value));
      const isStored = from !== undefined && placeOf(from) !== undefined;
      const where = { tab, about: `${how}: ${place}` };

      if (how !== "missing" && !isStored && (hasMark || from !== undefined)) {
        fail(
          "shows what is not stored",
          `${nameOf(tab)} sees ${value} as ${place}, and ${from === undefined ? "nobody made it" : `it is ${from.state}`}`,
          where,
        );
      } else if (older === undefined) {
        fail(
          "shows a wrong canvas",
          `${nameOf(tab)} sees that ${place} is ${how}${value === "" ? "" : `, with ${value}`}. No entry from ${least} on gives that`,
          where,
        );
      } else {
        fail(
          "went back",
          `${nameOf(tab)} saw entry ${least}, and now ${place} is as after entry ${older}`,
          where,
        );
      }
    }
  }

  function sawChoice(what: string, edit: Edit): void {
    const cards = new Set(edit.task.changes.map(objectIn));

    const isLate = entries
      .slice(edit.askedAt)
      .some(
        ({ entry }) =>
          entry.author !== authorIn(edit.sender, edit.task.run) &&
          entry.changes.some((change) => cards.has(objectIn(change))),
      );

    saw(`${what}: ${edit.state}`);

    if (isLate && edit.state === "left") {
      saw(`${what} after someone else changed the card`);
    }
  }

  function followNews(tab: number, page: Page, { objects }: PagePicture): void {
    const { copy, unread } = page;
    const has = (id: string) => copy.get(id)?.object;
    const wrong = new Set<string>();

    const isAsBefore = (id: string) => {
      const now = objects.get(id);

      return now !== undefined && copy.get(id)?.said === sayCanvas(shown([now]));
    };

    const put = (id: string, object: WrittenObject | undefined) => {
      if (object === undefined) {
        copy.delete(id);
      } else {
        copy.set(id, { object, said: sayCanvas(shown([object])) });
      }
    };

    for (const [id, { object, said }] of copy) {
      if (sayCanvas(shown([object])) !== said) {
        fail("changed in place", `${nameOf(tab)}'s page wrote over ${said}`, { tab });
        put(id, object);
      }
    }

    page.unread = [];

    for (const { changed, appeared, went } of unread) {
      if (unread.length === 1) {
        const lies = [
          ...[...changed].filter((id) => !copy.has(id) || !objects.has(id) || isAsBefore(id)),
          ...[...appeared].filter((id) => copy.has(id) || !objects.has(id)),
          ...[...went].filter((id) => !copy.has(id)),
        ];

        for (const id of lies) {
          wrong.add(id);
        }
      }

      for (const id of [...changed, ...appeared]) {
        put(id, objects.get(id));
      }

      for (const id of went) {
        put(id, undefined);
      }
    }

    for (const id of new Set([...copy.keys(), ...objects.keys()])) {
      if (has(id) !== objects.get(id)) {
        wrong.add(id);
        put(id, objects.get(id));
      }
    }

    if (wrong.size > 0) {
      fail(
        "hears of other changes",
        `${nameOf(tab)}'s page hears something wrong about ${[...wrong].toSorted().join(", ")}`,
        { tab },
      );
    }
  }

  return {
    readsNews: (tab, { isFirst, isWhole }) => {
      saw(isWhole ? "a page reads everything" : "a page reads what changed");

      if (isWhole && !isFirst) {
        fail("reads everything again", `${nameOf(tab)}'s core gives its whole canvas again`, {
          tab,
        });
      }
    },
    recordsOf: (tab) => {
      const { own: name } = pageOf(tab);
      const { records } = devices.of(tab);

      return {
        own: records.get(name),
        closed: [...records].flatMap(([each, record]) => (each === name ? [] : [record])),
      };
    },
    opens: (tab) => {
      const page = pageOf(tab);

      page.listed = new Map();
      page.position = 0;
      page.goal = 0;
      page.wasLive = false;
      page.isBlank = true;
      page.isAnnounced = false;
      page.copy.clear();
      page.unread = [];
      page.drawn = undefined;
      page.judged = "";
      page.shown.clear();
      page.saved.clear();
      page.told.clear();
      devices.of(tab).behind.clear();
    },
    finds: (tab, name, records) => {
      const page = pageOf(tab);

      page.own = name;
      devices.keeps(tab, records);

      for (const [edit, { tab: owner, state }] of devices.of(tab).held) {
        edit.wasLeft ||= owner !== name && state === "open" && !goesByItself(edit);

        if (edit.state === "saved") {
          page.saved.add(edit);
        }
      }
    },
    closes: (tab) => {
      const { behind, held } = devices.of(tab);

      for (const edit of editsOf(tab)) {
        const now = held.get(edit);

        undoAgain(edit);

        const hasLeft = edit.isKnownSaved && now === undefined;

        edit.drops = 0;
        edit.isKnownSaved = false;

        if (
          edit.state === "saved" &&
          now !== undefined &&
          now.state !== "ended" &&
          behind.has(now.tab)
        ) {
          edit.state = "waiting";
          edit.said = undefined;
          edit.choice = undefined;
        }

        if (edit.choice === "asked") {
          edit.choice = held.has(edit) ? undefined : "done";
        }

        if (edit.number === undefined) {
          edit.state = "gone";
        } else if (edit.state === "asking" || edit.state === "waiting") {
          edit.state =
            held.has(edit) || (placeOf(edit) === undefined && donePlacesOf(edit).length === 0)
              ? "waiting"
              : "saved";
        } else if (hasLeft && edit.state !== "gone") {
          edit.state = "saved";
        }
      }
    },
    takes: (id, key) => {
      const edit = edits.get(id);

      if (edit === undefined) {
        return;
      }

      const all = editsOf(edit.tab);

      if (edit.number === undefined && isJoined(all, edit)) {
        const { listed } = pageOf(edit.tab);

        const hasJoined = all.some((other) => isSameRequest(other, edit) && other.name === key);

        if (!hasJoined && donePlacesOf(edit).length === 0) {
          fail(
            "the device lost an edit",
            `the page took ${who(edit)} as ${key}, and no edit with that name asks for it`,
            about(edit),
          );
        }

        saw("a second click on a run");

        if (hasJoined && edit.state === "asking" && ![...listed.values()].includes(edit)) {
          edit.state = "gone";
        }

        return;
      }

      if (edit.state === "asking") {
        undoAgain(edit);
        edit.state = "waiting";
        edit.said = undefined;
      }

      if (edit.name !== key) {
        fail(
          "the device lost an edit",
          `the page took ${who(edit)} as ${key}, and the device has it as ${edit.name}`,
          about(edit),
        );
      }
    },
    drops: (tab, key) => {
      const edit = pageOf(tab).listed.get(key);

      if (edit !== undefined) {
        sawChoice(edit.state === "saved" ? "person saw" : "person dropped", edit);
      }

      const line = lineOf(edit);

      for (const each of line) {
        each.choice ??= "asked";
        each.drops += 1;
      }

      return (isDone) => {
        const remaining = lineOf(edit);

        const isSentAgain = editsOf(tab).some(
          (other) => other.state === "asking" && other.replaces === edit,
        );

        for (const each of line) {
          each.drops -= 1;

          if (!remaining.includes(each)) {
            if (each.choice === "asked" && each.drops === 0) {
              each.choice = undefined;
            }

            continue;
          }

          if (!isDone && each.choice === "asked") {
            undoAgain(each);
          }

          if (
            isDone &&
            each.choice === undefined &&
            each.before !== undefined &&
            !devices.of(tab).held.has(each)
          ) {
            each.before = { ...each.before, choice: "done" };
          }

          if (each.choice === "asked" && !isSentAgain && (isDone || each.number === undefined)) {
            each.choice = "done";
          } else if (each.choice === "asked" && each.drops === 0) {
            each.choice = undefined;
          }
        }
      };
    },
    announces: (tab, news, picture) => {
      const page = pageOf(tab);

      page.isAnnounced = true;
      page.unread = [...page.unread, news];

      if (picture !== undefined) {
        followNews(tab, page, picture);
      }
    },
    isWelcome: (tab, position) => {
      const page = pageOf(tab);

      page.goal = position;
    },
    wasLive: (tab) => pageOf(tab).wasLive,
    editAt: (tab, client, number) => devices.of(tab).tried.get(keyOf(client, number)),
    editNamed: (tab, name) => devices.of(tab).mine.get(name),
    triesAgain: (tab, edit) => {
      pageOf(tab).shown.delete(edit);
    },
    listedAs: (tab, key) => {
      const edit = key === undefined ? undefined : pageOf(tab).listed.get(key);

      if (edit !== undefined) {
        sawChoice("person sent again", edit);
      }

      return edit;
    },
    look: (tab, { page: pageNow, isBusy, isWithoutCore, failedCores }) => {
      const page = pageOf(tab);
      const now = pageNow();
      const picture = now?.picture();

      if (picture === undefined) {
        return;
      }

      const visiblePosition = now?.confirmed?.().position;

      const text = [
        `${picture.connection} ${picture.isStuck} ${picture.hasMore}`,
        `${picture.isPaused} ${picture.isClosedTabPaused}`,
        sayCanvas(shown([...picture.objects.values()])),
        ...picture.list.map(
          (item) => `${item.key} is ${sayEnd(saidIn(item))}: ${sayTask(taskOf(item.work))}`,
        ),
      ].join("\n");

      if (text !== page.seen) {
        page.seen = text;
        stage.note(`${nameOf(tab)}'s page is ${picture.connection}`, encoder.encode(text));
      }

      saw(`connection ${picture.connection}`);

      if (picture.isStuck) {
        saw("page says that it gets no core");
      }

      page.wasLive ||= picture.connection === "live";

      if (page.isAnnounced || page.drawn === undefined) {
        page.isAnnounced = false;
        page.drawn = text;
      } else if (text !== page.drawn && !isBusy()) {
        fail("a change was not announced", `${nameOf(tab)} still looks at an older picture`, {
          tab,
        });
        page.drawn = text;
      }

      const isLatest = visiblePosition !== undefined && visiblePosition === entries.length;
      const runsToken = isLatest ? pageRunsOf(picture.runs).token : 0;

      const known = [
        ...[text, runsToken, entries.length, page.position, page.goal, page.drawn === text],
        ...[isBusy(), isWithoutCore(), failedCores()],
        ...editsOf(tab).map(
          ({ state, number, choice }) => `${number} ${state} ${choice === "done"}`,
        ),
      ].join("\n");

      if (known === page.judged) {
        return;
      }

      page.judged = known;

      const items = hearList(tab, page, picture, isBusy());

      if (picture.connection === "live" && isWithoutCore() && !isBusy()) {
        fail(
          "live without a core",
          `${nameOf(tab)}'s core stopped, and the page goes on without one`,
          { tab },
        );
      }

      if (picture.isStuck !== failedCores() >= coreFailures) {
        fail(
          "wrong about its core",
          `${nameOf(tab)}'s page says that it ${picture.isStuck ? "gets no core" : "goes on"}, and a new one failed ${failedCores()} times in a row`,
          { tab },
        );
      }

      judge(tab, page, picture, items, {
        isWithoutCore: isWithoutCore(),
        isDrawn: page.drawn === text && !isBusy(),
        visiblePosition,
      });
    },
    mustBeLive: (tab, { page: pageNow }) => {
      const picture = pageNow()?.picture();

      fail("never live again", `${nameOf(tab)} is ${picture?.connection ?? "without a page"}`, {
        tab,
      });
    },
    finish: (tab, { page: pageNow }) => {
      const picture = pageNow()?.picture();
      const { listed, own: name } = pageOf(tab);
      const { held } = devices.of(tab);
      const last = canvases.at(-1);

      for (const [edit, now] of held) {
        if (now.tab !== name && now.state !== "ended" && placeOf(edit) !== undefined) {
          fail(
            "a saved edit stays on the device",
            `the record of a closed tab still has ${who(edit)} as ${now.state}`,
            about(edit),
          );
        }
      }

      for (const edit of editsOf(tab)) {
        if (edit.state === "asking" || edit.state === "waiting") {
          fail("never ended", `${who(edit)} is still open`, about(edit));
        }
      }

      for (const item of picture?.list ?? []) {
        const edit = listed.get(item.key);

        if (edit !== undefined && isProblem(saidIn(item)) && placeOf(edit) !== undefined) {
          fail(
            "refused but stored",
            `${who(edit)} is entry ${placeOf(edit)}, and the page says ${sayEnd(saidIn(item))}`,
            about(edit),
          );
        }

        if (edit !== undefined && item.state === "saved" && item.position === undefined) {
          fail("never ended", `${who(edit)} is saved, and its entry never came`, about(edit));
        }
      }

      if (picture?.connection === "live" && picture.mayUndo !== "yes") {
        fail("never ended", `${nameOf(tab)} still cannot undo: ${picture.mayUndo}`, { tab });
      }

      if (picture?.hasMore === true) {
        fail("never ended", `the work of a closed tab of ${nameOf(tab)} is not on the list`, {
          tab,
        });
      }

      if (picture?.connection !== "live") {
        fail("never live again", `${nameOf(tab)} is ${picture?.connection ?? "without a page"}`, {
          tab,
        });
      } else if (last !== undefined) {
        const seen = shown([...picture.objects.values()]);
        const [first, ...more] = compare(seen, last);

        if (first !== undefined) {
          fail(
            "canvases differ",
            `${nameOf(tab)} sees:\n${sayCanvas(seen)}\nThe log gives:\n${sayCanvas(last)}`,
            {
              tab,
              about: [first, ...more].map(({ how, place }) => `${how}: ${place}`).join(", "),
            },
          );
        }
      }
    },
  };
}
