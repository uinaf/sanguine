import type { Kept } from "@sanguine.build/client";
import { settledIn } from "@sanguine.build/core";
import {
  type Answer,
  decodeClientMessage,
  decodeServerMessage,
  type Edit as Asked,
  type Entries,
  type EntryPart,
  type Found,
  type Hello,
  RefusalReason,
  RunEnd,
} from "@sanguine.build/proto/v1";

import { type Books, type Edit, hex } from "./books.ts";
import { sayTask } from "./canvas.ts";
import { chainOf } from "./errors.ts";
import type { Devices } from "./devices.ts";
import type { Caller, Mail } from "./network.ts";
import type { People } from "./people.ts";
import type { Stage } from "./stage.ts";
import { nameOf } from "./story.ts";

type From = Pick<Caller, "tab" | "client">;

const pauseMs = 60_000;

const isStop = ({ request }: Asked): boolean =>
  request?.kind.case === "endRun" && request.kind.value.reason === RunEnd.stopped;

type Trapped = {
  readonly clientId: string;
  readonly number: number;
  readonly edit: Edit | undefined;
  readonly line: string;
  readonly at: number;
};

type Speaker = {
  readonly reached: Set<number>;
  previous?: { readonly history: string; readonly reached: ReadonlySet<number> };
  clientId: string;
  history: string;
  position: number;
  hasSpoken: boolean;
  sent: ReadonlyArray<number>;
  readonly trapped: Map<string, Trapped>;
  isLost: boolean;
  unfinished: { position: number; size: number; bytes: ReadonlyArray<number> } | undefined;
  complaint: string | undefined;
};

export type Talks = {
  readonly opens: (tab: number) => void;
  /** A message leaves a page. */
  readonly sends: (mail: Omit<Mail, "server">) => void;
  /** A message reaches a client that still listens. */
  readonly hears: (mail: Mail) => void;
  /** Did the network cause this report? Each disturbed message explains one. */
  readonly explains: (from: From, error: Error) => boolean;
};

/** Compares what the clients say with what their device has and with what they were told. */
export function watchTalks(stage: Stage, { who }: Books, devices: Devices, people: People): Talks {
  const { fail, object, now } = stage;
  const speakers = new Map<string, Speaker>();

  const speakerOf = ({ tab, client }: From): Speaker => {
    const key = `${tab} ${client}`;

    const speaker = speakers.get(key) ?? {
      ...{ reached: new Set([0]), clientId: "", history: "", position: 0, sent: [] },
      ...{ isLost: false, unfinished: undefined, complaint: undefined, trapped: new Map() },
      hasSpoken: false,
    };

    speakers.set(key, speaker);

    return speaker;
  };

  function recordOf({ tab, client }: From, user: string | undefined): Kept | undefined {
    const { own, closed } = people.recordsOf(tab);

    return client === 1 ? own : closed.find(({ clientId }) => clientId === user);
  }

  const isOpen = (from: From, user: string, number: number): boolean => {
    const record = recordOf(from, user);

    return record?.clientId === user && record.edits.some(({ edit }) => edit.number === number);
  };

  function checkOldest(from: From, user: string | undefined, named: number): void {
    const { tab } = from;
    const mine = recordOf(from, user);
    const isOther = user === "" || mine?.clientId !== user;

    const oldest = Math.min(
      (isOther ? undefined : mine?.nextNumber) ?? 1,
      ...((isOther ? undefined : mine?.edits) ?? []).flatMap(({ edit, state }) =>
        state === "saved" ? [] : [edit.number],
      ),
    );

    if (named !== oldest) {
      fail(
        named > oldest ? "names an open edit as done" : "names an ended edit as open",
        `${nameOf(tab)} names ${named} as its oldest open edit, and on its device that is ${oldest}`,
        { tab, about: `number ${Math.min(named, oldest)}` },
      );
    }
  }

  function greets(from: From, { clientId, historyId, position }: Hello): void {
    const { tab, client } = from;
    const { own, closed } = people.recordsOf(tab);
    const speaker = speakerOf(from);

    const named = (client === 1 ? [own] : closed).flatMap((record) => record?.clientId ?? []);
    const isNew = client === 1 && (clientId === "" || named.every((id) => id === ""));

    if (
      !isNew &&
      !named.includes(clientId) &&
      speaker.clientId !== clientId &&
      !(clientId === "" && speaker.hasSpoken)
    ) {
      object(
        "misused",
        `${nameOf(tab)} says hello as "${clientId}", and the device has nothing of that client (E6)`,
      );
    }

    const isKnown = historyId === speaker.history || (position === 0 && historyId === "");

    const stillShown =
      client === 1 &&
      historyId === people.historyOf(tab) &&
      speaker.previous?.history === historyId &&
      speaker.previous.reached.has(position);

    if (!stillShown && (!speaker.reached.has(position) || !isKnown)) {
      fail(
        "asks for the wrong entries",
        `${nameOf(tab)} has the entries up to ${position} of "${historyId}", it says. It was brought to ${[...speaker.reached].join(", ")} of "${speaker.history}"`,
        { tab },
      );
    }

    Object.assign(speaker, {
      ...{ clientId, position, sent: [], hasSpoken: true },
      ...{ isLost: false, unfinished: undefined, complaint: undefined },
    });
  }

  function sendsEdit({ tab, client }: From, line: string, sent: Asked): void {
    const { number, digest, clientId } = sent;
    const { own, closed } = people.recordsOf(tab);
    const edit = devices.own(tab, sent);

    const state = (client === 1 ? [own] : closed)
      .find((record) => record?.clientId === clientId)
      ?.edits.find((each) => each.edit.number === number)?.state;

    const speaker = speakerOf({ tab, client });

    const about = { tab, about: edit === undefined ? `number ${number}` : `edit ${edit.id}` };

    if (edit === undefined) {
      fail(
        "the device holds another edit",
        `${nameOf(tab)} sends "${sayTask(sent)}" as number ${number}, with the digest ${hex(digest).slice(0, 8)}`,
        about,
      );
    } else if (edit.wasLeft || edit.choice === "done") {
      fail(
        "sent without the person",
        `${who(edit)} leaves the page, and ${edit.wasLeft ? "a closed tab never sent it" : "the person has dropped it or sent it again"}`,
        about,
      );
    } else if (state === undefined || state === "open") {
      fail(
        "sent before the device had it",
        `${who(edit)} leaves the page, and the device has it as ${state ?? "nothing"}`,
        about,
      );
    } else {
      edit.wasSent = true;
    }

    const later = speaker.sent.find((each) => each > number);

    if (later !== undefined && !isStop(sent) && !speaker.sent.includes(number)) {
      fail(
        "sent out of order",
        `${nameOf(tab)} sends number ${number} after number ${later}, on one connection`,
        about,
      );
    }

    if (!isStop(sent)) {
      speaker.sent = [...speaker.sent, number];
    }

    const sameEdit = `${clientId} ${number}`;

    if (speaker.trapped.get(sameEdit)?.line !== line && isOpen({ tab, client }, clientId, number)) {
      speaker.trapped.delete(sameEdit);
    }

    for (const trapped of speaker.trapped.values()) {
      const since = now() - trapped.at;

      if (
        since < pauseMs &&
        trapped.edit?.isKnownSaved !== true &&
        !isOpen({ tab, client }, trapped.clientId, trapped.number)
      ) {
        fail(
          "sent too soon after a trap",
          `${nameOf(tab)} sends number ${number} ${since} ms after it heard that number ${trapped.number} trapped`,
          about,
        );
      }
    }
  }

  function hearsEntries(
    { tab, client }: From,
    speaker: Speaker,
    { after, entries }: Entries,
  ): void {
    if (after !== speaker.position) {
      speaker.isLost = true;
      speaker.complaint = `the next entries follow ${after}, and this tab has ${speaker.position}`;

      return;
    }

    speaker.position += entries.length;
    speaker.reached.add(speaker.position);

    const device = devices.of(tab);

    device.readUpTo = Math.max(device.readUpTo, speaker.position);

    for (const bytes of entries) {
      const saved = settledIn(bytes);
      const digest = saved && hex(saved.digest);

      for (const edit of device.mine.values()) {
        edit.isKnownSaved ||= edit.digest === digest && (client === 1 || !people.isOwn(tab, edit));
      }
    }
  }

  function hearsPart(
    from: From,
    speaker: Speaker,
    { position, offset, size, bytes }: EntryPart,
  ): void {
    const known = speaker.unfinished;

    const follows =
      known === undefined
        ? offset === 0
        : known.position === position && known.size === size && known.bytes.length === offset;

    if (!follows) {
      speaker.isLost = true;
      speaker.complaint = `a part of entry ${position} does not follow the one before it`;

      return;
    }

    const all = [...(known?.bytes ?? []), ...bytes];

    speaker.unfinished = all.length < size ? { position, size, bytes: all } : undefined;

    if (all.length === size) {
      hearsEntries(from, speaker, { after: position - 1, entries: [new Uint8Array(all)] });
    }
  }

  function hearsAnswer(from: From, line: string, { clientId, editNumber, outcome }: Answer): void {
    const { trapped } = speakerOf(from);
    const key = `${clientId} ${editNumber}`;
    const edit = people.editAt(from.tab, clientId, editNumber);

    const isTrap = outcome.case === "refused" && outcome.value.reason === RefusalReason.trapped;

    if (isTrap && trapped.get(key)?.line !== line && isOpen(from, clientId, editNumber)) {
      trapped.set(key, { ...{ clientId, number: editNumber }, edit, line, at: now() });
    }

    if (edit !== undefined && outcome.case === "saved") {
      edit.isKnownSaved = true;
    }

    if (edit !== undefined && edit.client === clientId && edit.number === editNumber) {
      edit.isDenied ||= outcome.case === "forgotten";
      edit.isUntold ||= outcome.case === "cannotTell";
    }

    const isDone =
      outcome.case === "undone" ||
      (outcome.case === "refused" && outcome.value.reason === RefusalReason.runEnded);

    if (edit !== undefined && isDone) {
      devices.of(from.tab).answered.add(edit);
    }
  }

  function hearsFound({ tab }: From, { random, outcome }: Found): void {
    const edit = devices.of(tab).mine.get(hex(random));

    if (edit !== undefined) {
      edit.isKnownSaved ||= outcome.case === "saved";
      edit.isDenied ||= outcome.case === "notInLog";
      edit.isUntold ||= outcome.case === "cannotTell";
    }
  }

  return {
    opens: (tab) => {
      for (const key of speakers.keys()) {
        if (key.startsWith(`${tab} `)) {
          speakers.delete(key);
        }
      }
    },
    sends: ({ tab, client, line, bytes }) => {
      const message = decodeClientMessage(bytes);

      if (!message.ok) {
        object("misused", `${nameOf(tab)} sends a message that nobody can read`);

        return;
      }

      const { kind, oldestOpenEdit } = message.value;
      const isNamed = kind.case === "hello" || kind.case === "edit";
      const user = isNamed ? kind.value.clientId : speakerOf({ tab, client }).clientId;

      checkOldest({ tab, client }, user, oldestOpenEdit);

      if (kind.case === "hello") {
        greets({ tab, client }, kind.value);
      } else if (kind.case === "edit") {
        sendsEdit({ tab, client }, line, kind.value);
      }
    },
    hears: ({ tab, client, line, bytes }) => {
      const message = decodeServerMessage(bytes);
      const speaker = speakerOf({ tab, client });

      if (!message.ok || speaker.isLost) {
        return;
      }

      const { kind } = message.value;

      if (kind.case === "welcome") {
        speaker.clientId = kind.value.clientId;

        if (speaker.history !== "" && speaker.history !== kind.value.historyId) {
          stage.saw("a client hears of a restore");

          if (client === 1 && speaker.history === people.historyOf(tab)) {
            speaker.previous = { history: speaker.history, reached: new Set(speaker.reached) };
          }

          speaker.position = 0;
          speaker.reached.clear();
          speaker.reached.add(0);
        }

        speaker.history = kind.value.historyId;

        if (client === 1) {
          people.isWelcome(tab, kind.value.historyId, kind.value.position);
        }
      } else if (kind.case === "entries") {
        hearsEntries({ tab, client }, speaker, kind.value);
      } else if (kind.case === "part") {
        hearsPart({ tab, client }, speaker, kind.value);
      } else if (kind.case === "answer") {
        hearsAnswer({ tab, client }, line, kind.value);
      } else if (kind.case === "found") {
        hearsFound({ tab, client }, kind.value);
      }
    },
    explains: (from, error) => {
      const speaker = speakerOf(from);
      const { complaint } = speaker;

      if (!chainOf(error).some(({ message }) => message === complaint)) {
        return false;
      }

      speaker.complaint = undefined;

      return true;
    },
  };
}
