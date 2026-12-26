import { settledIn } from "@sanguine.build/core";
import type { Answer, Batch, Claim, EditId, Known } from "@sanguine.build/journal";
import { decodeClientMessage, decodeServerMessage, RefusalReason } from "@sanguine.build/proto/v1";

import { type Books, type Edit, hex, isEqual, keyOf } from "./books.ts";
import { type Canvas, decide, empty, type Reason, sayTask } from "./canvas.ts";
import type { Mail } from "./network.ts";
import type { People } from "./people.ts";
import type { Stage } from "./stage.ts";
import { nameOf } from "./story.ts";

type Attempt = { heard: Answer["tag"] | undefined };

type Question = { readonly at: number; isHeld: boolean };

type Open = {
  readonly batch: Batch;
  readonly attempts: Array<Attempt>;
  readonly question: Question;
  isTooLarge: boolean;
};

type Arrival = {
  readonly bytesBefore: number;
  line: string;
  readonly edit: Edit | undefined;
  readonly name: string;
  readonly at: number;
  readonly first: number;
  waitsSince: number | undefined;
  last: number;
  readonly tries: number;
  readonly entries: number;
};

type Looked = { readonly asked: number; heard: number };

type Refusal = {
  readonly tab: number;
  readonly at: number;
  readonly edit: Edit;
  readonly reason: string;
  readonly first: number;
  readonly on: ReadonlyArray<Canvas>;
};

type Trusted = Pick<Refusal, "tab" | "edit" | "reason"> & {
  readonly refusedBefore: ReadonlyArray<Edit>;
};

type Owner = {
  readonly claim: Claim;
  readonly tries: Array<Open>;
  readonly arrivals: Map<string, Arrival>;
  readonly left: Map<string, Arrival>;
  readonly questions: Array<Question>;
  refusals: ReadonlyArray<Refusal>;
  readonly gave: Set<string>;
  trusted: ReadonlyArray<Trusted>;
  readonly looked: Map<string, Looked>;
  readonly looking: Set<string>;
  readonly abandoned: Set<string>;
  lastLook: { readonly asked: number; readonly heardAt: number } | undefined;
  waitsUntil: number | undefined;
  arrived: number;
  positions: ReadonlyArray<number>;
  readonly olderReads: Set<number>;
  newestAfter: number;
  base: number;
  readable: number;
  isRead: boolean;
  open: Open | undefined;
  knows: number;
  surely: number;
  before?: { readonly at: number; readonly surely: number };
  untold: ReadonlyArray<{
    readonly head: number;
    readonly line: string;
    readonly forget: () => void;
  }>;
};

export type Owners = {
  readonly claims: (server: string, claim: Claim) => void;
  /** The answer to its claim has come to the server. */
  readonly hearsClaim: (server: string, claim: Claim) => void;
  /** The journal took a canvas back from the owner with this fence. */
  readonly givesBack: (fence: number, history: string) => void;
  /**
   * Whether the room opens with it. Later it only asks for entries that a page lacks. `forgets`: the
   * room keeps no more than its newest entries. `unreadable`: these stop the core, and then the room
   * reads the entries before the first of them once more, for another core, until it lets somebody in.
   */
  readonly asksToRead: (
    server: string,
    canvas: string,
    history: string,
    after: number,
    may?: { readonly forgets: boolean; readonly unreadable: ReadonlySet<string> },
  ) => boolean;
  readonly hasListed: (server: string, positions: ReadonlyArray<number>) => void;
  readonly hasRead: (server: string, count: number) => void;
  /**
   * A page of older entries is there. Until then, "saved" can go ahead of them (W4), but only for a
   * reader that lacks more than the newest batch.
   */
  readonly hasReadOlder: (server: string, after: number) => void;
  readonly remembers: (server: string, client: string) => void;
  /** Gives a way to say what the server heard, and whether it has sent the batch again since. */
  readonly sends: (
    server: string,
    batch: Batch,
  ) => { readonly hears: (answer: Answer) => void; readonly isOld: () => boolean };
  /** The journal has answered a batch. Nothing else happened since the batch reached it. */
  readonly reached: (batch: Batch, before: number, answer: Answer) => void;
  /** The server asks whether the log has these edits. Gives a way to say that it heard the answer. */
  readonly looks: (server: string, ids: ReadonlyArray<EditId>) => () => void;
  /** The server asks the journal if its claim still holds. Gives a way to say what it heard. */
  readonly asksIfOwner: (server: string) => (isHeld: boolean) => void;
  /** An entry stops every core, so the server can only read up to the one before it (R4). */
  readonly canOnlyRead: (server: string, position: number, unreadable: ReadonlySet<string>) => void;
  readonly stops: (server: string) => void;
  /** The canvas went back, and no server has it now. */
  readonly restored: (history: string, backTo: number) => void;
  readonly historyOf: (server: string) => string;
  /** A side of the connection knows that it is over. */
  readonly losesHolds: (tab: number) => void;
  /** A core stopped while it decided these edits. */
  readonly coreStops: (server: string, digests: ReadonlyArray<Uint8Array>) => void;
  readonly arrived: (mail: Mail) => void;
  readonly left: (mail: Mail) => void;
};

const nameOfEdit = ({ madeAt, random }: EditId): string => `${madeAt} ${hex(random)}`;

const choicesOf = <T>(all: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> =>
  all.reduce<ReadonlyArray<ReadonlyArray<T>>>(
    (some, each) => some.flatMap((chosen) => [chosen, [...chosen, each]]),
    [[]],
  );

const sayRow = (id: string, { position, digest }: Known): string =>
  `${id} at ${position} as ${hex(digest)}`;

const arrivalOf = (
  owner: Owner | undefined,
  { digest, client, number = 0 }: Edit,
): Arrival | undefined =>
  owner?.arrivals.get(`${digest} ${keyOf(client, number)}`) ??
  owner?.left.get(`${digest} ${keyOf(client, number)}`) ??
  [...(owner?.arrivals ?? [])].findLast(([key]) => key.startsWith(`${digest} `))?.[1];

const patienceMs = 1000;

const claimLastsMs = 5000;

const turnBytes = 16 * 1024;

const holdsOutliveMs = 5000 + 250;

const canMeetHold = ({ sender, task }: Edit): boolean =>
  task.request === undefined ? sender.agent !== undefined : task.request.kind.case === "undoRun";

const passedOver = "an edit that came to this server earlier was not tried first";

const canvasReasons: ReadonlySet<string> = new Set<Reason>([
  ...(["parentDeleted", "parentMissing", "wouldLoop", "moved", "hasChildren"] as const),
  ...(["noChanges", "objectDeleted", "objectExists", "objectMissing", "fieldTwice"] as const),
  ...(["runEnded", "changed", "runMissing", "fieldsOnly"] as const),
]);

const breaks = (now: Canvas, edit: Edit, reason?: string): boolean => {
  const decision = decide(now, edit);

  return (
    !decision.ok &&
    (reason === undefined || [...decision.reasons].some((known) => known === reason))
  );
};

const playedOn = (start: Canvas, edits: ReadonlyArray<Edit>): Canvas =>
  edits.reduce((now, edit) => {
    const decision = decide(now, edit);

    return decision.ok ? decision.canvas : now;
  }, start);

export function watchOwners(
  { fail, object, saw, now: time }: Stage,
  { entries, canvases, readNew, who, placeOf, floorOf }: Books,
  people: People,
  canvas: string,
): Owners {
  const owners = new Map<string, Owner>();

  const waitsForJournal = (server: string, reach: number): boolean => {
    const owner = owners.get(server);

    return owner !== undefined && owner.olderReads.size > 0 && reach < owner.newestAfter;
  };

  const lastRead = new Map<string, number>();
  const stopped = new Set<string>();
  const batches = new Set<string>();
  const names = new Map<string, string>();
  const placeOfId = new Map<string, number>();
  const askedAbout = new Map<string, string>();
  let named = 0;
  const clients = new Set<string>();
  const clientOf = new Map<string, string>();
  const pageOf = new Map<string, string>();
  const lineOf = new Map<string, string>();
  const reachOf = new Map<string, number>();
  const helloOn = new Map<string, { readonly historyId: string; readonly position: number }>();
  const partOf = new Map<string, { position: number; bytes: number }>();
  const marksOn = new Map<string, Array<string>>();
  const arrivals = new Map<string, string>();
  const lastLines = new Map<number, string>();
  const endedLines = new Set<string>();
  const loads = new Map<string, { readonly at: number; readonly bytes: number }>();
  const answered = new Set<string>();
  const cameAt = new Map<string, Array<number>>();
  const refusedOn = new Map<string, number>();
  const cameOn = new Map<string, Array<number>>();
  const digestsOf = new Map<string, Set<string>>();
  const triesOf = new Map<string, Open>();
  const trapped = new Set<string>();
  const refusedBy = new Map<string, Map<string, { digest: string; hasTrapped: boolean }>>();
  let newest: Claim | undefined;
  let restoredAt = -Infinity;
  let steps = 0;
  let lastStored: string | undefined;

  const newQuestion = (server: string): Question => {
    const question = { at: (steps += 1), isHeld: false };

    owners.get(server)?.questions.push(question);

    return question;
  };

  function hasAsked(server: string, line: string, number: number): boolean {
    const key = `${line} ${number}`;
    const nth = refusedOn.get(key) ?? 0;
    const came = cameAt.get(key) ?? [];
    const since = came[nth] ?? came.at(-1) ?? 0;

    refusedOn.set(key, nth + 1);

    if (nth > 0) {
      saw("refused again on one connection");
    }

    return owners.get(server)?.questions.some(({ at, isHeld }) => isHeld && at > since) === true;
  }

  const expect = (isRight: boolean, why: string) => {
    if (!isRight) {
      object("misused", why);
    }
  };

  const holds = ({ batch }: Open, edit: Edit): boolean =>
    batch.entries.some((bytes) => {
      const saved = settledIn(bytes);

      return saved !== undefined && hex(saved.digest) === edit.digest;
    });

  const isTurnedDown = ({ attempts, isTooLarge }: Open): boolean =>
    isTooLarge && attempts.every(({ heard }) => heard === "failed");

  function lieAboutJournal(
    { claim, tries }: Owner,
    arrival: Arrival,
    edit: Edit,
  ): string | undefined {
    const last = triesOf.get(edit.digest);

    if (last !== undefined && last.batch.fence > claim.fence && !isTurnedDown(last)) {
      return "the batch of a newer server can still be stored";
    }

    const own = tries.slice(arrival.tries);
    const mine = own.findLast((open) => holds(open, edit));

    if (mine === undefined) {
      return "it was in no batch";
    }

    if (!isTurnedDown(mine)) {
      return "its batch can still be stored";
    }

    return mine.batch.entries.length > 1 ? "the server did not try it alone" : undefined;
  }

  const isReused = (server: string, { client, number = 0, digest }: Edit): boolean =>
    [...(digestsOf.get(`${server} ${keyOf(client, number)}`) ?? [])].some(
      (other) => other !== digest,
    ) ||
    entries.some(
      ({ entry }) =>
        entry?.clientId === client && entry.number === number && hex(entry.digest) !== digest,
    );

  const isSettledCopy = ({ gave }: Owner, edit: Edit): boolean =>
    (edit.isRestored || edit.twinOf !== undefined) &&
    [...gave].some((each) =>
      each.startsWith(`${keyOf(edit.client, edit.number ?? 0)} ${edit.digest} `),
    );

  const cameBefore = (owner: Owner, first: number, { digest }: Edit): Array<Arrival> =>
    [...owner.arrivals.values()].filter(
      ({ last, edit: other }) =>
        last < first &&
        other?.digest !== digest &&
        !(other !== undefined && isSettledCopy(owner, other)),
    );

  function whyPassed(
    owner: Owner,
    older: Arrival,
    { edit, first, at: refusedAt }: Pick<Refusal, "edit" | "first" | "at">,
  ): "a look" | "holds" | "its turn" | undefined {
    const client = older.edit?.client;

    if (client === undefined || client === edit.client) {
      return undefined;
    }

    const before = [...owner.arrivals.values()].filter(
      (each) => each.edit?.client === client && each.first <= older.first,
    );

    const waitedForLook = before.some(({ name }) => {
      const look = owner.looked.get(name);

      return look !== undefined && look.heard >= first && look.asked <= refusedAt;
    });

    if (waitedForLook) {
      return "a look";
    }

    const cameAtTime = arrivalOf(owner, edit)?.at ?? Infinity;

    const waitedForTurn = older.at === cameAtTime && older.bytesBefore >= turnBytes;

    if (waitedForTurn) {
      return "its turn";
    }

    return cameAtTime < (owner.waitsUntil ?? 0) &&
      before.some((each) => each.edit !== undefined && canMeetHold(each.edit))
      ? "holds"
      : undefined;
  }

  function nameNew(): void {
    for (; named < entries.length; named += 1) {
      const id = names.get(hex(entries[named]?.entry.digest ?? new Uint8Array()));
      const other = id === undefined ? undefined : placeOfId.get(id);

      if (id !== undefined && other !== undefined) {
        fail("one id for two entries", `entry ${other} and entry ${named + 1} are the same edit`);
      } else if (id !== undefined) {
        placeOfId.set(id, named + 1);
      }
    }
  }

  function checkIds(batch: Batch, before: number, isNew: boolean): void {
    nameNew();

    if (!isNew) {
      return;
    }

    const rows = (batch.edits ?? []).map((row) => sayRow(nameOfEdit(row), row));

    const wanted = entries.slice(before).flatMap(({ entry: { digest } }, index) => {
      const id = names.get(hex(digest));

      return id === undefined ? [] : [sayRow(id, { position: before + index + 1, digest })];
    });

    if (rows.toSorted().join() !== wanted.toSorted().join()) {
      fail(
        "stored without its id",
        `${batch.batchId} names ${rows.length} edits, and it has ${wanted.length}: ${wanted.find((each) => !rows.includes(each)) ?? "one is too many or in another place"}`,
      );
    }
  }

  function checkAbsence(tab: number, id: string | undefined, upTo: number, number: number): void {
    nameNew();

    const place = id === undefined ? undefined : placeOfId.get(id);

    if (upTo > entries.length || (place !== undefined && place <= upTo)) {
      fail(
        "says that it is not in the log",
        `${nameOf(tab)} is told that the log has no number ${number} up to ${upTo}, and it has ${entries.length} entries, and ${place === undefined ? "nobody stored it" : `${place} is this edit`}`,
        { tab, about: `number ${number}` },
      );
    }
  }

  function lieAboutCanvas(
    tab: number,
    owner: Owner,
    { first, entries: before }: Arrival,
    edit: Edit,
    reason: string,
  ): string | undefined {
    const placeIn = ({ edit: each }: Arrival): number =>
      each !== undefined && owner.tries.some((open) => holds(open, each))
        ? (placeOf(each) ?? 0)
        : 0;

    const places = cameBefore(owner, first, edit)
      .filter((each) => whyPassed(owner, each, { edit, first, at: time() }) === undefined)
      .map(placeIn);

    const isTrueOn = (each: Canvas) => breaks(each, edit, reason);
    const on = canvases.slice(Math.max(before, ...places)).filter(isTrueOn);

    if (on.length > 0) {
      owner.refusals = [...owner.refusals, { ...{ tab, edit, reason }, at: time(), first, on }];

      return undefined;
    }

    return canvases.slice(before).some(isTrueOn) ? passedOver : "it breaks no such rule";
  }

  function checkOrder(owner: Owner, open: Open): void {
    for (const trust of owner.trusted) {
      if (trust.refusedBefore.some((each) => holds(open, each))) {
        owner.trusted = owner.trusted.filter((other) => other !== trust);
        failRefusal("refused a good edit", trust.tab, trust.edit, trust.reason, passedOver);
      }
    }

    for (const refusal of owner.refusals) {
      const { tab, edit, reason, first, on } = refusal;

      const waited = cameBefore(owner, first, edit).flatMap((arrival) =>
        arrival.edit !== undefined && holds(open, arrival.edit)
          ? [{ each: arrival.edit, why: whyPassed(owner, arrival, refusal) }]
          : [],
      );

      const passable = new Map(
        waited.flatMap(({ each, why }) => (why === undefined ? [] : [[each.client, why]])),
      );

      const isTrueWithout = (passed: ReadonlyArray<string>): boolean => {
        const tried = waited.flatMap(({ each, why }) =>
          why !== undefined && passed.includes(each.client) ? [] : [each],
        );

        return on.some((each) => breaks(playedOn(each, tried), edit, reason));
      };

      const passed = choicesOf([...passable.keys()]).find(isTrueWithout);
      const isTrue = passed !== undefined;

      for (const client of passed ?? []) {
        saw(`refused before an edit that waited for ${passable.get(client)}`);
      }

      if (!isTrue) {
        owner.refusals = owner.refusals.filter((other) => other !== refusal);
        failRefusal("refused a good edit", tab, edit, reason, passedOver);
      }
    }
  }

  const failRefusal = (
    kind: "refused a good edit" | "refused but stored",
    tab: number,
    edit: Edit,
    reason: string,
    why: string,
  ): void => {
    fail(kind, `${nameOf(tab)} is told "${reason}" for ${who(edit)}, and ${why}`, {
      ...{ tab, about: `edit ${edit.id}` },
    });
  };

  function lieIn(tab: number, server: string, edit: Edit, reason: string): string | undefined {
    if (placeOf(edit) !== undefined && reason !== "numberReused") {
      return `it is entry ${placeOf(edit)}`;
    }

    const owner = owners.get(server);
    const arrival = arrivalOf(owner, edit);

    if (owner === undefined || arrival === undefined) {
      return "it never came to this server";
    }

    if (canvasReasons.has(reason)) {
      return lieAboutCanvas(tab, owner, arrival, edit, reason);
    }

    switch (reason) {
      case "trapped":
        return trapped.has(`${server} ${edit.digest}`)
          ? undefined
          : "no core of this server stopped on it alone (R3)";
      case "numberReused":
        return isReused(server, edit) ? undefined : "nobody else used its number";

      case "unavailable":
        return "the same batch has to go again";

      case "tooLarge":
        return lieAboutJournal(owner, arrival, edit);

      default:
        return "no story comes near that limit";
    }
  }

  function olderOf({ line, tab, server }: Mail, edit: Edit): Array<Edit> {
    const since = (each: Edit) => arrivalOf(owners.get(server), each)?.waitsSince ?? 0;
    const came = cameOn.get(line) ?? [];

    return came.slice(0, came.indexOf(edit.number ?? 0)).flatMap((number) => {
      const older = people.editAt(tab, edit.client, number);

      return !answered.has(`${line} ${number}`) &&
        older !== undefined &&
        since(older) < since(edit) &&
        placeOf(older) === undefined
        ? [older]
        : [];
    });
  }

  function canHaveRefused(server: string, owner: Owner, edit: Edit): boolean {
    const arrival = arrivalOf(owner, edit);

    if (
      arrival === undefined ||
      owner.tries.some((open) => holds(open, edit) && !isTurnedDown(open))
    ) {
      return false;
    }

    return (
      isReused(server, edit) ||
      lieAboutJournal(owner, arrival, edit) === undefined ||
      canvases.slice(arrival.entries).some((each) => breaks(each, edit))
    );
  }

  function isPassedOver(mail: Mail, edit: Edit, reason: string): boolean {
    const newest = canvases.at(-1) ?? empty;
    const owner = owners.get(mail.server);
    const older = olderOf(mail, edit);

    const isGoodAfter = (tried: ReadonlyArray<Edit>) =>
      breaks(newest, edit, reason) && !breaks(playedOn(newest, tried), edit, reason);

    if (owner === undefined || !isGoodAfter(older)) {
      return false;
    }

    const refusedBefore = older.filter((each) => canHaveRefused(mail.server, owner, each));

    if (isGoodAfter(older.filter((each) => !refusedBefore.includes(each)))) {
      return true;
    }

    owner.trusted = [...owner.trusted, { ...{ tab: mail.tab, edit, reason }, refusedBefore }];

    return false;
  }

  function noteUntold(owner: Owner, before: number): void {
    const { arrivals: came, claim } = owner;
    const all = [...came.values()];

    for (const { edit: undo, first, line } of all) {
      const place = undo === undefined ? 0 : (placeOf(undo) ?? 0);

      if (place <= before || undo?.task.request?.kind.case !== "undoRun") {
        continue;
      }

      for (const { edit, first: since, entries: from } of all) {
        if (
          edit?.client === undo.client &&
          since < first &&
          placeOf(edit) === undefined &&
          canvases.slice(from, place).some((each) => breaks(each, edit))
        ) {
          const refusal = { fence: claim.fence, head: before };

          edit.refusedAt.push(refusal);

          const forget = (): void => {
            edit.refusedAt.splice(edit.refusedAt.indexOf(refusal), 1);
          };

          owner.untold = [...owner.untold, { head: before, line, forget }];
        }
      }
    }
  }

  function decisionOf(server: string, edit: Edit): Edit["refusedAt"][number] {
    const owner = owners.get(server);
    const since = arrivalOf(owner, edit)?.first ?? Infinity;

    const later = [...(owner?.arrivals.values() ?? [])].flatMap(({ edit: each, first }) => {
      if (each === undefined || each.client !== edit.client || first <= since) {
        return [];
      }

      const place = placeOf(each);
      const isOwn = owner?.tries.some((open) => holds(open, each)) === true;

      return place !== undefined && isOwn ? [place - 1] : [];
    });

    return {
      fence: owner?.claim.fence ?? 0,
      head: Math.min(entries.length, ...later),
    };
  }

  function refuse(
    mail: Mail,
    edit: Edit,
    value: number,
    under: { readonly client: string; readonly number: number },
  ): void {
    const { tab, line, server } = mail;

    const [reason = String(value)] =
      Object.entries(RefusalReason).find(([, known]) => known === value) ?? [];

    saw(`refused ${reason}`);

    if (edit.client !== under.client || edit.number !== under.number) {
      saw("refused under a number that the page has left");
      edit.older.refusals.add(value);

      const then = { ...edit, ...under };
      const place = placeOf(edit);
      const cameTo = arrivalOf(owners.get(server), then)?.entries ?? 0;
      const wasStored = reason !== "numberReused" && place !== undefined && place <= cameTo;

      const lie =
        reason === "numberReused" || place === undefined || wasStored
          ? lieIn(tab, server, then, reason)
          : undefined;

      if (lie !== undefined) {
        const kind = wasStored ? "refused but stored" : "refused a good edit";

        failRefusal(kind, tab, edit, reason, lie);
      }

      return;
    }

    edit.refusals.add(value);
    edit.refusedAt.push(decisionOf(server, edit));

    const gave = owners.get(server)?.gave;
    const same = `${keyOf(edit.client, edit.number ?? 0)} ${edit.digest} ${reason}`;

    if (gave?.has(same) === true && placeOf(edit) === undefined) {
      saw("a refusal given again");

      return;
    }

    gave?.add(same);

    const lie = lieIn(tab, server, edit, reason);

    if (lie !== undefined) {
      const kind = placeOf(edit) === undefined ? "refused a good edit" : "refused but stored";

      failRefusal(kind, tab, edit, reason, lie);
    } else if (canvasReasons.has(reason) && isPassedOver(mail, edit, reason)) {
      failRefusal("refused a good edit", tab, edit, reason, passedOver);
    } else if (
      canvasReasons.has(reason) &&
      !canvases.slice(0, (reachOf.get(line) ?? 0) + 1).some((each) => breaks(each, edit, reason))
    ) {
      fail(
        "refused before its entry",
        `${nameOf(tab)} is told "${reason}" for ${who(edit)}, and nothing up to entry ${reachOf.get(line) ?? 0} gives that`,
        { tab, about: `edit ${edit.id}` },
      );
    }
  }

  function left(mail: Mail): void {
    const { tab, line, server, bytes } = mail;

    readNew();

    const decoded = decodeServerMessage(bytes);

    if (!decoded.ok) {
      object("misused", `a message to ${nameOf(tab)} cannot be read`);

      return;
    }

    const { kind } = decoded.value;
    const client = clientOf.get(line);
    const newestLine = lineOf.get(`${server} ${client}`);
    const { knows, surely } = owners.get(server) ?? { knows: 0, surely: 0 };

    const shows = (position: number) => {
      const owner = owners.get(server);

      if (owner !== undefined) {
        owner.surely = Math.max(owner.surely, Math.min(position, owner.readable));
      }
    };

    const early = (seen: string, position: number) => {
      fail("left before it was stored", seen, { tab, about: `entry ${position}` });
    };

    const isAboutCanvas = ![
      ...["reconnect", "later", "pong", "mark", "rights", "passWanted"],
    ].includes(kind.case);

    const surelyBefore = (): number => {
      const before = owners.get(server)?.before;

      return before?.at === time() ? before.surely : surely;
    };

    const mine = owners.get(server)?.claim.fence ?? 0;

    const isLeftBehind =
      owners.get(server)?.claim.history !== newest?.history && time() - restoredAt <= claimLastsMs;

    if (isLeftBehind) {
      saw("a server speaks about the history before a restore");
    }

    if (isAboutCanvas && newest !== undefined && mine < newest.fence && !isLeftBehind) {
      fail(
        "spoke about the canvas of another server",
        `${server} says ${kind.case} to ${nameOf(tab)}, and another server has "${canvas}"`,
        { tab },
      );
    }

    if (kind.case !== "reconnect") {
      expect(
        client === undefined || newestLine === line,
        `${server} still talks on ${line}, and ${newestLine} is newer (E7)`,
      );

      if (stopped.has(server)) {
        fail("sent after it closed", `${server} says ${kind.case} to ${nameOf(tab)}`, { tab });
      }
    }

    switch (kind.case) {
      case "welcome": {
        const owner = owners.get(server);
        const page = pageOf.get(line);

        if (page !== undefined && owner !== undefined) {
          for (const [key, arrival] of owner.arrivals) {
            if (
              pageOf.get(arrival.line) === page &&
              clientOf.get(arrival.line) !== kind.value.clientId &&
              owner.looking.has(arrival.name)
            ) {
              owner.abandoned.add(key);
            }
          }
        }

        clientOf.set(line, kind.value.clientId);

        if (helloOn.get(line)?.historyId === kind.value.historyId) {
          reachOf.set(line, helloOn.get(line)?.position ?? 0);
        }

        lineOf.set(`${server} ${kind.value.clientId}`, line);

        if (kind.value.position > knows) {
          early(
            `${server} names position ${kind.value.position}, and it knows of ${knows} stored entries`,
            kind.value.position,
          );
        } else if (kind.value.position < surelyBefore()) {
          fail(
            "welcomed to an older canvas",
            `${server} names position ${kind.value.position} to ${nameOf(tab)}, and it knows of ${surely} stored entries`,
            { tab },
          );
        }

        shows(kind.value.position);
        break;
      }

      case "entries":
        expect(
          kind.value.after === (reachOf.get(line) ?? 0),
          `${server} sends the entries after ${kind.value.after} on ${line}, and it only sent those up to ${reachOf.get(line) ?? 0} (E9)`,
        );

        for (const [index, entry] of kind.value.entries.entries()) {
          const position = kind.value.after + index + 1;

          expect(
            position <= (owners.get(server)?.readable ?? Infinity),
            `${server} sends entry ${position}, and it can only read those before it (R4)`,
          );

          if (position > knows || !isEqual(entry, entries[position - 1]?.bytes)) {
            early(
              `${nameOf(tab)} is sent entry ${position}, and ${position > knows ? `the server knows of ${knows} stored entries` : "the log has another one there"}`,
              position,
            );
          }

          reachOf.set(line, Math.max(position, reachOf.get(line) ?? 0));
          shows(position);
        }

        break;
      case "part": {
        const { position, offset, size, bytes: piece } = kind.value;
        const before = partOf.get(line);
        const last = before?.position === position ? before.bytes : 0;
        const whole = entries[position - 1]?.bytes;
        const end = offset + piece.length;

        expect(
          position === (reachOf.get(line) ?? 0) + 1 && offset === last,
          `${server} sends the bytes of entry ${position} from ${offset} on ${line}, and it only sent those up to ${last} of entry ${(reachOf.get(line) ?? 0) + 1} (W3)`,
        );

        if (
          position > knows ||
          whole?.length !== size ||
          !isEqual(piece, whole.slice(offset, end))
        ) {
          early(
            `${nameOf(tab)} is sent a part of entry ${position}, and ${position > knows ? `the server knows of ${knows} stored entries` : "the log has another one there"}`,
            position,
          );
        }

        partOf.set(line, { position, bytes: end });
        shows(position);

        if (end === size) {
          partOf.delete(line);
          reachOf.set(line, position);
        }

        break;
      }

      case "mark":
        marksOn.set(line, [...(marksOn.get(line) ?? []), hex(kind.value.bytes)]);
        break;
      case "answer": {
        const { clientId, editNumber, outcome } = kind.value;
        const edit = people.editAt(tab, clientId, editNumber);
        const digest = arrivals.get(`${line} ${editNumber}`);

        answered.add(`${line} ${editNumber}`);
        expect(
          clientId === client && digest !== undefined,
          `${server} answers number ${editNumber} on ${line}, and nobody sent it there (E3)`,
        );

        if (
          outcome.case === "refused" &&
          outcome.value.reason !== RefusalReason.numberReused &&
          digest !== undefined
        ) {
          const hasTrapped = outcome.value.reason === RefusalReason.trapped;

          refusedBy.get(server)?.set(keyOf(clientId, editNumber), { digest, hasTrapped });
        }

        if (outcome.case === "refused" && !hasAsked(server, line, editNumber)) {
          fail(
            "refused without asking",
            `${server} refuses number ${editNumber} of ${nameOf(tab)}, and since that came, the journal has not said that ${server} still owns "${canvas}"`,
            { tab, about: `number ${editNumber}` },
          );
        }

        if (outcome.case === "saved") {
          const { position } = outcome.value;
          const entry = entries[position - 1]?.entry;

          saw("answer saved");

          if (position > knows || entry === undefined) {
            early(
              `${nameOf(tab)} is told that number ${editNumber} is saved at ${position}, and the server knows of ${knows} stored entries`,
              position,
            );
          } else if (hex(entry.digest) !== (digest ?? edit?.digest)) {
            fail(
              "saved for another edit",
              `${nameOf(tab)} is told that number ${editNumber} is saved at ${position}, and that entry is another edit`,
              { tab, about: `number ${editNumber}` },
            );
          } else if (
            position > (reachOf.get(line) ?? 0) &&
            position <= (owners.get(server)?.readable ?? 0) &&
            (reachOf.get(line) ?? 0) >= (owners.get(server)?.base ?? 0) &&
            !waitsForJournal(server, reachOf.get(line) ?? 0) &&
            (marksOn.get(line) ?? []).length === 0
          ) {
            fail(
              "saved before its entry",
              `${nameOf(tab)} is told that number ${editNumber} is saved at ${position}, and ${line} only has the entries up to ${reachOf.get(line) ?? 0}`,
              { tab, about: `number ${editNumber}` },
            );
          }
        } else if (outcome.case === "undone") {
          const { position } = outcome.value;
          const asked = edit && sayTask({ ...edit.task, run: 0 });

          saw("answer undone");

          if (
            position > knows ||
            asked === undefined ||
            entries[position - 1]?.entry.about !== asked
          ) {
            fail(
              "saved for another edit",
              `${nameOf(tab)} is told that number ${editNumber} is undone at ${position}, and that entry is no undo of its run`,
              { tab, about: `number ${editNumber}` },
            );
          }
        } else if (outcome.case === "refused" && edit?.digest === digest && edit !== undefined) {
          refuse(mail, edit, outcome.value.reason, { client: clientId, number: editNumber });
        } else if (outcome.case === "forgotten" && edit?.digest === digest && edit !== undefined) {
          const floor = floorOf(clientId, knows);

          saw("answer forgotten");
          checkAbsence(tab, names.get(digest ?? ""), outcome.value.upTo, editNumber);

          if (editNumber >= floor) {
            fail(
              "gave up on an edit",
              `${nameOf(tab)} is told that ${who(edit)} is forgotten, and its client still counts from ${floor}`,
              { tab, about: `edit ${edit.id}` },
            );
          }
        } else {
          saw(`answer ${outcome.case}`);
        }

        const arrival = owners
          .get(server)
          ?.arrivals.get(`${digest} ${keyOf(clientId, editNumber)}`);

        if (arrival !== undefined) {
          arrival.waitsSince = undefined;
        }

        break;
      }

      case "found": {
        const { random, outcome, editNumber } = kind.value;
        const edit = people.editNamed(tab, hex(random));

        saw(`found ${outcome.case}`);

        if (outcome.case === "notInLog") {
          checkAbsence(
            tab,
            askedAbout.get(`${line} ${editNumber} ${hex(random)}`),
            outcome.value.upTo,
            editNumber,
          );
        } else if (edit !== undefined && outcome.case === "saved") {
          const { position } = outcome.value;

          if (hex(entries[position - 1]?.entry.digest ?? new Uint8Array()) !== edit.digest) {
            fail(
              "saved for another edit",
              `${nameOf(tab)} is told that ${who(edit)} is entry ${position}, and that is another edit`,
              { tab, about: `edit ${edit.id}` },
            );
          }
        }

        break;
      }

      default:
        saw(`server says ${kind.case}`);
    }
  }

  return {
    left,
    claims: (server, claim) => {
      expect(
        claim.fence > (newest?.fence ?? 0),
        `${server} gets fence ${claim.fence}, and ${newest?.fence} was given out before`,
      );
      newest = claim;

      const known = [...(refusedBy.get(server) ?? [])];
      const read = Math.min(lastRead.get(server) ?? 0, entries.length);

      refusedBy.set(server, new Map(known.filter(([, { hasTrapped }]) => hasTrapped)));
      owners.set(server, {
        ...{ claim, tries: [], arrivals: new Map(), left: new Map(), questions: [], arrived: 0 },
        ...{
          refusals: [],
          gave: new Set(),
          trusted: [],
          looked: new Map(),
          looking: new Set(),
          abandoned: new Set(),
          lastLook: undefined,
          waitsUntil: undefined,
          positions: [],
          olderReads: new Set(),
          newestAfter: 0,
          base: 0,
          readable: Infinity,
          isRead: false,
          open: undefined,
          knows: read,
          surely: read,
          untold: [],
        },
      });
    },
    hearsClaim: (server, { fence, wasFree }) => {
      const owner = owners.get(server);

      if (owner?.claim.fence === fence) {
        owner.waitsUntil ??= wasFree ? 0 : time() + holdsOutliveMs;
      }
    },
    givesBack: (fence, history) => {
      if (newest?.fence === fence && newest.history === history) {
        newest = { ...newest, fence: fence + 1 };
      }
    },
    asksToRead: (server, wanted, history, after, may) => {
      const owner = owners.get(server);

      expect(
        wanted === canvas && owner !== undefined && history === owner.claim.history,
        `${server} reads "${wanted}" after ${after} without a claim (O1)`,
      );

      if (owner?.isRead === true) {
        const has = may?.forgets === true ? Math.max(owner.base, owner.newestAfter) : owner.base;

        const beforeBad = entries.findIndex(
          ({ entry }) => may?.unreadable.has(hex(entry.digest)) === true,
        );

        expect(
          after < has || (after < beforeBad && owner.readable === Infinity),
          `${server} reads after ${after} what it has (W1)`,
        );
        saw(
          after < owner.base
            ? "older entries come from the journal"
            : "a room reads what it no longer keeps",
        );
        owner.olderReads.add(after);
      } else if (owner !== undefined && (after > 0 || owner.positions.includes(1))) {
        owner.base = after + 1;
        expect(
          owner.positions.includes(after + 1),
          `${server} begins after ${after}, and no checked snapshot is there (P1)`,
        );
        saw("a canvas opens from a snapshot");
      }

      return owner?.isRead !== true;
    },
    hasListed: (server, positions) => {
      const owner = owners.get(server);

      if (owner !== undefined) {
        owner.positions = positions;
      }
    },
    hasReadOlder: (server, after) => {
      owners.get(server)?.olderReads.delete(after);
    },
    hasRead: (server, count) => {
      const owner = owners.get(server);

      lastRead.set(server, count);

      if (owner !== undefined) {
        owner.isRead = true;
        owner.newestAfter = count;
        owner.knows = count;
        owner.surely = count;
      }
    },
    remembers: (server, client) => {
      expect(client !== "" && !clients.has(client), `${server} gives out the id "${client}" again`);
      clients.add(client);
    },
    sends: (server, batch) => {
      const owner = owners.get(server);
      const attempt: Attempt = { heard: undefined };
      const sentAt = time();

      expect(owner !== undefined, `${server} commits and owns nothing`);
      expect(!stopped.has(server), `${server} commits after it was closed`);
      expect(
        owner === undefined || owner.readable === Infinity,
        `${server} commits to a canvas that it can only read (R4)`,
      );

      if (owner === undefined) {
        return { hears: () => {}, isOld: () => false };
      }

      const { open, claim } = owner;

      owner.surely = Math.max(owner.surely, batch.expectedHead);

      expect(
        batch.canvas === canvas &&
          batch.history === claim.history &&
          batch.fence === claim.fence &&
          batch.entries.length > 0,
        `${server} commits something that its claim does not cover`,
      );

      if (open?.batch.batchId === batch.batchId) {
        saw("batch sent again");
        expect(
          open.batch.expectedHead === batch.expectedHead &&
            open.batch.entries.length === batch.entries.length &&
            open.batch.entries.every((entry, index) => isEqual(entry, batch.entries[index])),
          `${server} sends other entries as ${batch.batchId} (J2)`,
        );
        open.attempts.push(attempt);
      } else {
        const isStored = open?.attempts.some(({ heard }) => heard === "stored") === true;

        expect(!batches.has(batch.batchId), `${server} uses ${batch.batchId} for a new batch (J2)`);
        expect(
          open === undefined || isStored || isTurnedDown(open),
          `${server} sends ${batch.batchId} while nobody knows about ${open?.batch.batchId} (J1)`,
        );
        batches.add(batch.batchId);
        owner.open = {
          ...{ batch: structuredClone(batch), attempts: [attempt] },
          ...{ question: newQuestion(server), isTooLarge: false },
        };
        owner.tries.push(owner.open);
        checkOrder(owner, owner.open);
      }

      const now = owner.open;

      for (const bytes of batch.entries) {
        const saved = settledIn(bytes);

        if (saved !== undefined) {
          const { clientId, number, digest } = saved;
          const refused = refusedBy.get(server)?.get(keyOf(clientId, number));

          if (owner.abandoned.has(`${hex(digest)} ${keyOf(clientId, number)}`)) {
            fail(
              "stored under an older client id",
              `${server} stores number ${number} of "${clientId}" after the page took a new id while the lookup was open`,
            );
          }

          if (refused !== undefined && refused.digest !== hex(digest)) {
            fail(
              "one number for two edits",
              `${server} refused number ${number} of "${clientId}", and now it stores another edit as that number`,
              { about: `number ${number}` },
            );
          }
        }

        if (saved !== undefined && now !== undefined) {
          const last = triesOf.get(hex(saved.digest));

          if (last?.isTooLarge === true && last.batch.entries.length > batch.entries.length) {
            saw("edit of a large group tried alone");
          }

          triesOf.set(hex(saved.digest), now);
        }
      }

      return {
        isOld: () => owner.open !== now || now?.attempts.at(-1) !== attempt,
        hears: (answer) => {
          attempt.heard = answer.tag;

          if (answer.tag === "failed" && answer.reason === "too_large" && now !== undefined) {
            now.isTooLarge = true;
          }

          if (answer.tag === "stored" && now !== undefined) {
            now.question.isHeld = true;
          }

          if (answer.tag === "stored") {
            for (const { head, line, forget } of owner.untold) {
              if (head === batch.expectedHead && !endedLines.has(line)) {
                forget();
              }
            }

            owner.untold = owner.untold.filter(({ head }) => head !== batch.expectedHead);

            const head = batch.expectedHead + batch.entries.length;

            owner.newestAfter = Math.max(owner.newestAfter, batch.expectedHead);
            owner.knows = Math.max(owner.knows, head);
            owner.before = { at: time(), surely: owner.surely };
            owner.surely =
              time() - sentAt > patienceMs ? owner.surely : Math.max(owner.surely, head);
          }
        },
      };
    },
    reached: (batch, before, answer) => {
      readNew(batch.fence);

      const isNew = entries.length > before;

      checkIds(batch, before, isNew);

      const owner = [...owners.values()].find(({ claim }) => claim.fence === batch.fence);

      if (isNew && owner !== undefined) {
        noteUntold(owner, before);
      }

      if (answer.tag === "known") {
        fail(
          "tried to store it again",
          `${batch.batchId} has an edit that the log or the same batch already has`,
        );
      }

      if (isNew && (batch.fence !== newest?.fence || batch.history !== newest.history)) {
        fail(
          "an old server wrote",
          `${batch.batchId} has fence ${batch.fence}, the newest is ${newest?.fence}, and the journal stored it`,
        );
      }

      if (
        answer.tag === "fenced" &&
        batch.fence === newest?.fence &&
        batch.history === newest.history
      ) {
        fail(
          "turned the newest server away",
          `${batch.batchId} has the newest fence ${batch.fence} of "${canvas}", and the journal says that it is ${answer.fence}`,
        );
      }

      if (isNew && before !== batch.expectedHead) {
        fail(
          "the log is damaged",
          `${batch.batchId} expects ${batch.expectedHead} entries, and it is stored after ${before}`,
        );
      }

      if (answer.tag === "stored" && !isNew && lastStored !== batch.batchId) {
        fail("saved but not stored", `the journal says that ${batch.batchId} is stored`);
      }

      lastStored = isNew ? batch.batchId : lastStored;
    },
    looks: (server, ids) => {
      const owner = owners.get(server);

      if (owner === undefined) {
        return () => {};
      }

      const { lastLook } = owner;
      const now = time();
      const since = lastLook?.heardAt === now ? lastLook.asked : now;

      const asks = ids.map((id) => {
        const name = nameOfEdit(id);
        const look = owner.looked.get(name) ?? { asked: since, heard: 0 };

        owner.looked.set(name, look);
        owner.looking.add(name);

        return look;
      });

      return () => {
        for (const id of ids) {
          owner.looking.delete(nameOfEdit(id));
        }

        for (const look of asks) {
          look.heard = owner.arrived;
        }

        owner.lastLook = {
          asked: Math.min(...asks.map(({ asked }) => asked)),
          heardAt: time(),
        };
      };
    },
    asksIfOwner: (server) => {
      const question = newQuestion(server);

      return (isHeld) => {
        question.isHeld = isHeld;
      };
    },
    canOnlyRead: (server, position, unreadable) => {
      const owner = owners.get(server);
      const digest = entries[position]?.entry.digest;

      expect(
        digest !== undefined && unreadable.has(hex(digest)),
        `${server} says that entry ${position + 1} stops the core, and it does not (R4)`,
      );

      if (owner !== undefined) {
        owner.readable = position;
        owner.surely = position;
      }
    },
    historyOf: (server) => owners.get(server)?.claim.history ?? "",
    restored: (history, backTo) => {
      restoredAt = time();
      newest = newest && { ...newest, history };
      named = Math.min(named, backTo);

      for (const [id, place] of placeOfId) {
        if (place > backTo) {
          placeOfId.delete(id);
        }
      }
    },
    stops: (server) => {
      stopped.add(server);
    },
    losesHolds: (tab) => {
      endedLines.add(lastLines.get(tab) ?? "");
    },
    coreStops: (server, digests) => {
      const [only, ...others] = digests;

      if (only !== undefined && others.length === 0) {
        trapped.add(`${server} ${hex(only)}`);
      }
    },
    arrived: ({ tab, client, line, server, bytes }) => {
      const message = decodeClientMessage(bytes);
      const load = loads.get(line);
      const bytesBefore = load?.at === time() ? load.bytes : 0;

      if (client === 1) {
        lastLines.set(tab, line);
      }

      loads.set(line, { at: time(), bytes: bytesBefore + bytes.length });

      if (message.ok && message.value.kind.case === "hello") {
        const { historyId, position } = message.value.kind.value;

        helloOn.set(line, { historyId, position });
        pageOf.set(line, `${tab} ${hex(message.value.kind.value.page)}`);
        reachOf.set(line, 0);
        partOf.delete(line);
        marksOn.delete(line);
      }

      if (message.ok && message.value.kind.case === "question") {
        const { editNumber, random } = message.value.kind.value;

        askedAbout.set(
          `${line} ${editNumber} ${hex(random)}`,
          nameOfEdit(message.value.kind.value),
        );
      }

      if (message.ok && message.value.kind.case === "mark") {
        const marks = marksOn.get(line) ?? [];

        marksOn.set(line, marks.slice(marks.indexOf(hex(message.value.kind.value.bytes)) + 1));
      }

      if (message.ok && message.value.kind.case === "edit") {
        const { clientId, number, digest, ...name } = message.value.kind.value;

        const key = `${server} ${keyOf(clientId, number)}`;
        const owner = owners.get(server);

        if (!arrivals.has(`${line} ${number}`)) {
          cameOn.set(line, [...(cameOn.get(line) ?? []), number]);
        }

        cameAt.set(`${line} ${number}`, [...(cameAt.get(`${line} ${number}`) ?? []), (steps += 1)]);

        arrivals.set(`${line} ${number}`, hex(digest));
        names.set(hex(digest), nameOfEdit(name));
        digestsOf.set(key, (digestsOf.get(key) ?? new Set()).add(hex(digest)));

        const arrivalKey = `${hex(digest)} ${keyOf(clientId, number)}`;
        owner?.abandoned.delete(arrivalKey);
        const known = owner?.arrivals.get(arrivalKey);

        if (owner !== undefined) {
          owner.arrived += 1;
        }

        if (owner !== undefined && known !== undefined) {
          known.last = owner.arrived;
          known.line = line;
          known.waitsSince ??= owner.arrived;
        } else if (owner !== undefined) {
          for (const [other, arrival] of owner.arrivals) {
            if (arrival.edit?.tab === tab && other.startsWith(`${hex(digest)} `)) {
              owner.left.set(other, arrival);
              owner.arrivals.delete(other);
            }
          }

          owner.arrivals.set(arrivalKey, {
            ...{ edit: people.editAt(tab, clientId, number), name: nameOfEdit(name) },
            ...{ bytesBefore, line },
            ...{ first: owner.arrived, last: owner.arrived, waitsSince: owner.arrived },
            at: time(),
            tries: owner.tries.length,
            entries: entries.length,
          });
        }
      }
    },
  };
}
