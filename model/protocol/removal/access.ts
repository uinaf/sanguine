import type { Entry, Sender } from "@sanguine.build/proto/v1";

/** S16 only. The host has checked the canvas, signature, lifetime and history (E11). */
export type Access = {
  readonly head: number;
  readonly endedAt: ReadonlyMap<string, number>;
  readonly openRuns: ReadonlyMap<number, string>;
};

export const emptyAccess: Access = { head: 0, endedAt: new Map(), openRuns: new Map() };

/** Follow confirmed entries. A snapshot needs both maps even after the journal drops the entries. */
export function followAccess(before: Access, { writers, kind }: Entry): Access {
  const head = before.head + 1;
  const endedAt = new Map(before.endedAt);
  const openRuns = new Map(before.openRuns);

  switch (kind.case) {
    case "runStarted": {
      const agent = writers[0]?.agent;

      if (!agent) {
        throw new Error("A run needs an agent");
      }

      openRuns.set(head, agent.personId);
      break;
    }

    case "runEnded":
    case "undo":
      openRuns.delete(kind.value.run);
      break;
    case "accessEnded": {
      if (writers.length !== 0) {
        throw new Error("An end of access has no writers");
      }

      const { personId, endsRuns } = kind.value;
      endedAt.set(personId, head);

      if (endsRuns) {
        for (const [run, person] of openRuns) {
          if (person === personId) {
            openRuns.delete(run);
          }
        }
      }

      break;
    }

    case "edit":
      break;
    case "unknown":
      throw new Error("Cannot tell whose access ended");
  }

  return { head, endedAt, openRuns };
}

type Signed = { readonly sender: Sender; readonly position: number };

/** Check the whole group before deciding even its first edit. */
export function checkGroup({ endedAt }: Access, group: ReadonlyArray<Signed>) {
  for (const { sender, position } of group) {
    const person = sender.agent?.personId ?? sender.id;

    if (position < (endedAt.get(person) ?? 0)) {
      return "access_ended";
    }
  }

  return "decide";
}

/** Only otherwise valid edits. Each name stands for one edit identity. */
export function decideGroup(
  access: Access,
  group: ReadonlyArray<Signed & { readonly edit: string }>,
  savedAt: (edit: string) => number | undefined,
) {
  if (checkGroup(access, group) === "access_ended") {
    return { result: "access_ended", answers: [], toStore: [] } as const;
  }

  const answers = [];
  const toStore = [];

  for (const { edit } of group) {
    const position = savedAt(edit);

    if (position === undefined) {
      toStore.push(edit);
    } else {
      answers.push({ edit, position });
    }
  }

  return { result: "decide", answers, toStore } as const;
}
