import type { Difference, Item, Kept, Problem } from "@sanguine.build/client";
import type { Page as Client, PagePicture } from "@sanguine.build/client/page";
import { type CanvasObject, type Edit as Asked, RefusalReason } from "@sanguine.build/proto/v1";

import { type Books, type Edit, hex, keyOf, type Said } from "./books.ts";
import type { Records } from "./browser.ts";
import { compare, decide, idIn, objectIn, sayCanvas, say, shown } from "./canvas.ts";
import type { Stage } from "./stage.ts";
import { nameOf } from "./story.ts";

export type Watched = {
  readonly page: () => Pick<Client, "picture"> | undefined;
  /** Does the page still write, or load a core? Then its next picture is on its way. */
  readonly isBusy: () => boolean;
  /** Its core stopped, and it was not live with a new one since. Until then it draws nothing new. */
  readonly isWithoutCore: () => boolean;
  /** How often in a row a new core did not open. */
  readonly failedCores: () => number;
};

type Held = { readonly tab: string } & (
  | { readonly state: Kept["edits"][number]["state"] }
  | { readonly state: "ended"; readonly how: Problem }
);

type Page = {
  own: string;
  records: Records;
  held: ReadonlyMap<Edit, Held>;
  readonly mine: Map<string, Edit>;
  listed: ReadonlyMap<string, Edit>;
  position: number;
  goal: number;
  wasLive: boolean;
  isBlank: boolean;
  isAnnounced: boolean;
  readonly copy: Map<string, { object: CanvasObject; said: string }>;
  unread: ReadonlyArray<Difference>;
  drawn: string | undefined;
  judged: string;
  seen: string;
  shown: Set<Edit>;
  saved: Set<Edit>;
  told: Set<Edit>;
  readonly behind: Set<string>;
};

export type People = {
  readonly opens: (tab: number) => void;
  /** The page has its record, and the device has these. */
  readonly finds: (tab: number, own: string, records: Records) => void;
  readonly closes: (tab: number) => void;
  readonly takes: (id: number, number: number) => void;
  readonly keeps: (tab: number, records: Records) => void;
  /** The device tried to write this record. */
  readonly tries: (tab: number, record: string, isKept: boolean) => void;
  /** The device is an older copy of itself again. */
  readonly goesBack: (tab: number, records: Records) => void;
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
  /** The edit of this person that a record or a message holds. */
  readonly own: (tab: number, held: Asked) => Edit | undefined;
  /** Was this page live? It takes no edit that the person makes before that. */
  readonly wasLive: (tab: number) => boolean;
  readonly editAt: (tab: number, client: string, number: number) => Edit | undefined;
  /** The edit that the person sends again. */
  readonly listedAs: (tab: number, key: string | undefined) => Edit | undefined;
  readonly look: (tab: number, watched: Watched) => void;
  /** The server and the network are well, and this page had time enough. */
  readonly mustBeLive: (tab: number, watched: Watched) => void;
  readonly finish: (tab: number, watched: Watched) => void;
};

const about = ({ id, tab }: Edit) => ({ tab, about: `edit ${id}` });

const nameOfReason = (reason: string | number): string =>
  Object.entries(RefusalReason).find(([, known]) => known === reason)?.[0] ?? String(reason);

const sayEnd = ({ state, position, reason }: Said): string =>
  position === undefined
    ? reason === undefined
      ? state
      : `${state} (${reason})`
    : `${state} at ${position}`;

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

const saidOfKept = (how: Problem): Said =>
  how.state === "refused"
    ? { state: how.state, reason: nameOfReason(how.reason) }
    : { state: how.state };

const keyInList = ({ client, number }: Edit): string => `${client}/${number}`;

const isSame = (edit: Edit, { changes, digest }: Asked): boolean =>
  say(edit.changes) === say(changes) && edit.digest === hex(digest);

const sizeOf = (differences: ReturnType<typeof compare>): number =>
  differences.reduce((sum, { place }) => sum + (place.includes(" of ") ? 1 : 3), 0);

const inOrder = (one: Edit, other: Edit): number =>
  (one.number ?? Infinity) - (other.number ?? Infinity) || one.id - other.id;

const encoder = new TextEncoder();

const coreFailures = 5;

const lineOf = (edit: Edit | undefined): ReadonlyArray<Edit> =>
  edit === undefined ? [] : [edit, ...lineOf(edit.replaces)];

export function watchPeople(stage: Stage, books: Books): People {
  const { fail, saw } = stage;
  const { edits, entries, canvases, placeOf, who } = books;
  const pages = new Map<number, Page>();
  const sharers = new Map<string, Set<string>>();

  const pageOf = (tab: number): Page => {
    const known = pages.get(tab);

    if (known !== undefined) {
      return known;
    }

    const next: Page = {
      ...{ own: "", records: new Map(), held: new Map(), mine: new Map(), listed: new Map() },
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
      behind: new Set(),
    };

    pages.set(tab, next);

    return next;
  };

  const editsOf = (tab: number): Array<Edit> =>
    [...edits.values()].filter((edit) => edit.tab === tab);

  const twinsOf = (edit: Edit): Array<Edit> =>
    [...edits.values()].filter(
      (other) =>
        other.client === edit.client &&
        other.number === edit.number &&
        other.digest === edit.digest,
    );

  function own(tab: number, held: Asked): Edit | undefined {
    const { mine } = pageOf(tab);
    const key = keyOf(held.clientId, held.number);
    const known = mine.get(key);

    if (known !== undefined) {
      return isSame(known, held) ? known : undefined;
    }

    const next = editsOf(tab).find(
      (edit) => edit.state === "asking" && edit.number === undefined && isSame(edit, held),
    );

    if (next !== undefined) {
      next.number = held.number;
      next.client = held.clientId;
      next.refusals = twinsOf(next).find((twin) => twin !== next)?.refusals ?? next.refusals;
      mine.set(key, next);
      sharers.set(key, (sharers.get(key) ?? new Set()).add(next.digest));
    }

    return next;
  }

  const isShared = (client: string, number: number): boolean =>
    (sharers.get(keyOf(client, number))?.size ?? 0) > 1;

  function keeps(tab: number, records: Records): void {
    const page = pageOf(tab);
    const before = page.held;
    const held = new Map<Edit, Held>();

    for (const [name, { edits: open, unseen }] of records) {
      const all = [
        ...open.map(({ edit, state }) => [edit, { tab: name, state }] as const),
        ...unseen.map(({ edit, how }) => [edit, { tab: name, state: "ended", how }] as const),
      ];

      for (const [each, where] of all) {
        const edit = own(tab, each);

        if (edit === undefined) {
          fail(
            "the device holds another edit",
            `the device of ${nameOf(tab)} holds "${say(each.changes)}" as number ${each.number}`,
            { tab, about: `number ${each.number}` },
          );
        } else if (held.has(edit)) {
          fail(
            "the device holds an edit twice",
            `the device holds ${who(edit)} as ${held.get(edit)?.state} and as ${where.state}`,
            about(edit),
          );
        } else {
          held.set(edit, where);
        }
      }
    }

    page.records = records;
    page.held = held;

    for (const edit of held.keys()) {
      for (const older of lineOf(edit.replaces)) {
        older.choice = "done";
      }
    }

    for (const edit of page.mine.values()) {
      if (held.has(edit)) {
        if (edit.choice === "done") {
          fail("a choice was lost", `the device still holds ${who(edit)}`, about(edit));
        }
      } else if (
        edit.choice === "asked" &&
        before.has(edit) &&
        ((before.get(edit)?.state === "ended" && !edit.isKnownSaved) || placeOf(edit) === undefined)
      ) {
        edit.choice = "done";
      } else if (
        before.has(edit) &&
        edit.state !== "gone" &&
        edit.choice === undefined &&
        !edit.isKnownSaved
      ) {
        fail(
          "the device lost an edit",
          `${who(edit)} is ${edit.state}, and the device dropped it before the page heard that it is saved`,
          about(edit),
        );
      }
    }
  }

  const isUsed = ({ client, number = 0, digest }: Edit, position: number): boolean =>
    isShared(client, number) &&
    entries
      .slice(0, position)
      .some(
        ({ entry }) =>
          entry.clientId === client && entry.editNumber === number && hex(entry.digest) !== digest,
      );

  function hearSaved(page: Page, edit: Edit, said: Said): void {
    const place = placeOf(edit);

    page.saved.add(edit);

    if (place === undefined) {
      const other = entries.findIndex(
        ({ entry }) => entry.clientId === edit.client && entry.editNumber === edit.number,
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

  function lieAbout(edit: Edit, { state, reason }: Said): string | undefined {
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

    return twinsOf(edit).some(({ isForgotten }) => isForgotten) ||
      edit.refusals.has(RefusalReason.numberReused) ||
      isUsed(edit, entries.length)
      ? undefined
      : "nobody else used its number";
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
        said.state === "refused" && said.reason !== "not sent"
          ? "an answer that nobody gave"
          : "gave up on an edit",
        `the page says that ${who(edit)} is ${sayEnd(said)}, and ${lie}`,
        about(edit),
      );
    }
  }

  const onDevice = ({ held }: Page, edit: Edit): Said | undefined => {
    const now = held.get(edit);

    if (now === undefined) {
      return undefined;
    }

    switch (now.state) {
      case "ended":
        return saidOfKept(now.how);
      case "open":
        return { state: "kept" };
      default:
        return { state: now.state };
    }
  };

  function isKeptAs(page: Page, edit: Edit, said: Said): boolean {
    const now = onDevice(page, edit);

    if (now === undefined) {
      return said.state === "keeping" || edit.isKnownSaved;
    }

    if (said.state === "saved" && page.behind.has(page.held.get(edit)?.tab ?? "")) {
      return stepOf(now) >= steps.indexOf("sent");
    }

    return isEnd(said) ? sayEnd(now) === sayEnd(said) : stepOf(now) >= stepOf(said);
  }

  function hear(page: Page, edit: Edit, said: Said): void {
    const isNotTaken = edit.state === "not taken";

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
      const now = onDevice(page, edit);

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

  function isAway(page: Page, all: ReadonlyArray<Edit>, edit: Edit, hasMore: boolean): boolean {
    const where = page.held.get(edit)?.tab;

    return (
      edit.state === "gone" ||
      edit.choice !== undefined ||
      (edit.state === "saved" && !page.saved.has(edit)) ||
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
  ): Map<Edit, Item> {
    const isLive = connection === "live";
    const all = editsOf(tab);
    const items = new Map<Edit, Item>();
    const listed = new Map<string, Edit>();

    for (const item of list) {
      const same = all.filter(
        (edit) => edit.state !== "gone" && say(edit.changes) === say(item.changes),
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
        : (free.find((each) => each.number !== undefined && keyInList(each) === item.key) ??
          free.find((each) => each.number === undefined && each.state === "asking"));

      if (edit === undefined) {
        const [known] = same;

        fail(
          "two answers for one edit",
          `the list of ${nameOf(tab)} has "${say(item.changes)}" as ${sayEnd(said)}, and ${known === undefined ? "nobody made it" : sayOther(known, items)}`,
          { tab, about: known === undefined ? item.key : `edit ${known.id}` },
        );
      } else {
        items.set(edit, item);
        listed.set(item.key, edit);
      }
    }

    page.listed = listed;

    for (const edit of all) {
      const item = items.get(edit);
      const before = edit.said;
      const isKnown = before !== undefined && (page.told.has(edit) || isEnd(before));

      if (item === undefined) {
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
        if (isLive && isProblem(said) && (placeOf(edit) ?? Infinity) <= page.goal) {
          fail(
            "refused but stored",
            `the page has read entry ${placeOf(edit)}, and still says that ${who(edit)} is ${sayEnd(said)}`,
            about(edit),
          );
        }

        continue;
      } else if (
        isKnown &&
        !(
          isProblem(before) &&
          said.state === "saved" &&
          (edit.isRestored || before.state === "unknown")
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
    const client = page.records.get(page.own)?.clientId;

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

  function expected(position: number, layer: ReadonlyArray<Edit>) {
    return layer
      .filter((edit) => (placeOf(edit) ?? Infinity) > position && !isUsed(edit, position))
      .toSorted(inOrder)
      .reduce(
        (canvas, { author, changes }) => {
          const decision = decide(canvas, author, changes);

          return decision.ok ? decision.canvas : canvas;
        },
        canvases[position] ?? { cards: new Map(), deleted: new Set<string>() },
      );
  }

  function judge(
    tab: number,
    page: Page,
    { objects, connection }: PagePicture,
    items: ReadonlyMap<Edit, Item>,
    { isWithoutCore, isDrawn }: { isWithoutCore: boolean; isDrawn: boolean },
  ): void {
    const isEarly = connection !== "live" || !isDrawn;

    if (page.isBlank && objects.size === 0 && isEarly) {
      return;
    }

    page.isBlank = false;

    const seen = shown([...objects.values()]);
    const text = sayCanvas(seen);
    const layers = layersOf(tab, page, items, isWithoutCore);

    const find = (from: number, to: number): number | undefined => {
      for (let position = from; position <= to; position += 1) {
        const fits = layers.find((layer) => sayCanvas(expected(position, layer)) === text);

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

    if (found !== undefined) {
      page.position = found;

      return;
    }

    const older = find(0, least - 1);

    const [differences = []] = layers
      .flatMap((layer) =>
        Array.from({ length: entries.length - least + 1 }, (_, index) =>
          compare(seen, expected(entries.length - index, layer)),
        ),
      )
      .toSorted((one, other) => sizeOf(one) - sizeOf(other));

    for (const { how, place, value } of differences) {
      const from = edits.get(idIn(value));
      const isStored = from !== undefined && placeOf(from) !== undefined;
      const where = { tab, about: `${how}: ${place}` };

      if (how !== "missing" && !isStored) {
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
    const cards = new Set(edit.changes.map(objectIn));

    const isLate = entries
      .slice(edit.askedAt)
      .some(
        ({ entry }) =>
          entry.author.id !== edit.author &&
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

    const put = (id: string, object: CanvasObject | undefined) => {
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
    ...{ keeps, own },
    readsNews: (tab, { isFirst, isWhole }) => {
      saw(isWhole ? "a page reads everything" : "a page reads what changed");

      if (isWhole && !isFirst) {
        fail("reads everything again", `${nameOf(tab)}'s core gives its whole canvas again`, {
          tab,
        });
      }
    },
    recordsOf: (tab) => {
      const { own: name, records } = pageOf(tab);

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
      page.behind.clear();
    },
    tries: (tab, record, isKept) => {
      const { behind } = pageOf(tab);

      if (isKept) {
        behind.delete(record);
      } else {
        behind.add(record);
      }
    },
    finds: (tab, name, records) => {
      const page = pageOf(tab);

      page.own = name;
      keeps(tab, records);

      for (const [edit, { tab: owner, state }] of page.held) {
        edit.wasLeft ||= owner !== name && state === "open";

        if (edit.state === "saved") {
          page.saved.add(edit);
        }
      }
    },
    closes: (tab) => {
      const { behind, held } = pageOf(tab);

      for (const edit of editsOf(tab)) {
        const now = held.get(edit);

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
          edit.state = held.has(edit) || placeOf(edit) === undefined ? "waiting" : "saved";
        } else if (hasLeft && edit.state !== "gone") {
          edit.state = "saved";
        }
      }
    },
    takes: (id, number) => {
      const edit = edits.get(id);

      if (edit === undefined) {
        return;
      }

      if (edit.state === "asking") {
        edit.state = "waiting";
      }

      if (edit.number !== number) {
        fail(
          "the device lost an edit",
          `the page took ${who(edit)} as number ${number}, and the device has it as ${edit.number}`,
          about(edit),
        );
      }
    },
    goesBack: (tab, records) => {
      const page = pageOf(tab);

      const back = new Map<string, { edit: Asked; state: string }>();

      for (const { edits: open, unseen } of records.values()) {
        for (const { edit, state } of open) {
          back.set(keyOf(edit.clientId, edit.number), { edit, state });
        }

        for (const { edit, how } of unseen) {
          back.set(keyOf(edit.clientId, edit.number), { edit, state: how.state });
        }
      }

      page.mine.clear();

      for (const edit of editsOf(tab).filter(({ number }) => number !== undefined)) {
        const key = keyOf(edit.client, edit.number ?? 0);
        const now = back.get(key);

        if (now !== undefined && isSame(edit, now.edit) && !page.mine.has(key)) {
          page.mine.set(key, edit);
          edit.state = "waiting";
          edit.said = undefined;
          edit.choice = undefined;
          edit.isRestored = true;
          edit.isKnownSaved = false;
          edit.wasSent = now.state !== "open" && now.state !== "left";
          edit.wasLeft = now.state === "left";
        } else {
          edit.state = "gone";
        }
      }

      keeps(tab, records);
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
        const isSentAgain = editsOf(tab).some(
          (other) => other.state === "asking" && other.replaces === edit,
        );

        for (const each of line) {
          each.drops -= 1;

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
    editAt: (tab, client, number) => pageOf(tab).mine.get(keyOf(client, number)),
    listedAs: (tab, key) => {
      const edit = key === undefined ? undefined : pageOf(tab).listed.get(key);

      if (edit !== undefined) {
        sawChoice("person sent again", edit);
      }

      return edit;
    },
    look: (tab, { page: pageNow, isBusy, isWithoutCore, failedCores }) => {
      const page = pageOf(tab);
      const picture = pageNow()?.picture();

      if (picture === undefined) {
        return;
      }

      const text = [
        `${picture.connection} ${picture.isStuck} ${picture.hasMore}`,
        `${picture.isPaused} ${picture.isClosedTabPaused}`,
        sayCanvas(shown([...picture.objects.values()])),
        ...picture.list.map(
          (item) => `${item.key} is ${sayEnd(saidIn(item))}: ${say(item.changes)}`,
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

      const known = [
        ...[text, entries.length, page.goal, page.drawn === text],
        ...[isBusy(), isWithoutCore(), failedCores()],
        ...editsOf(tab).map(
          ({ state, number, choice }) => `${number} ${state} ${choice === "done"}`,
        ),
      ].join("\n");

      if (known === page.judged) {
        return;
      }

      page.judged = known;

      const items = hearList(tab, page, picture);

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
      const { held, listed, own: name } = pageOf(tab);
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

        if (edit !== undefined && item.state === "saved" && item.position === undefined) {
          fail("never ended", `${who(edit)} is saved, and its entry never came`, about(edit));
        }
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
