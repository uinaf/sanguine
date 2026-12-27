import { type Author, decodeEntry, type Edit } from "@sanguine.build/proto/v1";

import type { Evidence } from "./evidence.ts";
import type { Findings } from "./reopen.ts";

export type Sent = {
  edit: Edit;
  caller: string;
  oldestOpenEdit: number;
  personId?: string;
  alternatives?: Array<number>;
};

type State = { x: number; y: number; writer: string; position: number };

type Client = { floor: number; numbers: Set<number> };

const identity = ({ id, agent }: Author) => JSON.stringify([id, agent?.run, agent?.personId]);

export function fitsOldestOpenEdit(
  edit: Edit,
  oldestOpenEdit: number,
  clientFloor: number,
  stored: number,
): boolean {
  return (
    edit.number - oldestOpenEdit < 2000 &&
    Math.max(clientFloor, Math.min(oldestOpenEdit, edit.number)) === stored
  );
}

function checkNumber(sent: Sent, clients: Map<string, Client>, stored: number) {
  const { edit, oldestOpenEdit } = sent;
  const client = clients.get(edit.clientId) ?? { floor: 1, numbers: new Set<number>() };

  const valid =
    edit.number >= client.floor &&
    !client.numbers.has(edit.number) &&
    [oldestOpenEdit, ...(sent.alternatives ?? [])].some((n) =>
      fitsOldestOpenEdit(edit, n, client.floor, stored),
    );

  client.floor = valid ? stored : Math.max(client.floor, Math.min(oldestOpenEdit, edit.number));
  client.numbers.add(edit.number);
  clients.set(edit.clientId, client);

  return valid ? client.floor : undefined;
}

export function storedFloors(
  capture: Evidence,
  edits: ReadonlyMap<number, Sent>,
): Map<number, { floor: number; saved: number }> {
  const floors = new Map<number, { floor: number; saved: number }>();
  const clients = new Map<string, Client>();
  const uncertain = new Set<string>();
  let previous = capture.after;

  for (const { position, bytes } of capture.entries.toSorted((a, b) => a.position - b.position)) {
    if (position !== previous + 1) {
      break;
    }

    previous = position;

    const sent = edits.get(position);
    const decoded = decodeEntry(Buffer.from(bytes, "hex"));

    if (!decoded.ok || decoded.value.kind.case !== "edit") {
      break;
    }

    const saved = decoded.value.kind.value;

    if (!sent) {
      uncertain.add(saved.clientId);
      continue;
    }

    const { edit, oldestOpenEdit, alternatives } = sent;

    if (uncertain.has(edit.clientId)) {
      continue;
    }

    const client = clients.get(edit.clientId) ?? { floor: 1, numbers: new Set<number>() };

    floors.set(position, { floor: client.floor, saved: saved.oldestOpenEdit });

    const valid =
      edit.number >= client.floor &&
      !client.numbers.has(edit.number) &&
      [oldestOpenEdit, ...(alternatives ?? [])].some((n) =>
        fitsOldestOpenEdit(edit, n, client.floor, saved.oldestOpenEdit),
      );

    client.floor = valid
      ? saved.oldestOpenEdit
      : Math.max(client.floor, Math.min(oldestOpenEdit, edit.number));
    client.numbers.add(edit.number);
    clients.set(edit.clientId, client);
  }

  return floors;
}

export function effects(
  capture: Evidence,
  edits: ReadonlyMap<number, Sent>,
  { gap, broken }: Findings,
): void {
  const points = new Map<string, State>();

  for (const { objectId, ...point } of capture.seed) {
    if (points.has(objectId)) {
      gap(`ambiguous seed: ${objectId}`);

      return;
    }

    points.set(objectId, {
      x: point.x,
      y: point.y,
      writer: identity({ id: point.writer }),
      position: 0,
    });
  }

  const clients = new Map<string, Client>();
  const runs = new Map<number, string>();
  const owners = new Map<string, string>();
  let previous = capture.after;

  for (const { position, bytes } of capture.entries.toSorted((a, b) => a.position - b.position)) {
    const sent = edits.get(position);
    const decoded = decodeEntry(Buffer.from(bytes, "hex"));

    if (position !== previous + 1 || !sent || !decoded.ok) {
      gap(`incomplete point history at ${position}`);

      return;
    }

    previous = position;
    const { edit, caller, personId } = sent;

    if (edit.request || !edit.changes.length || edit.run > 0 !== (personId !== undefined)) {
      gap(`unsupported edit at ${position}`);

      return;
    }

    const { kind, writers, format } = decoded.value;

    if (format !== 5 || kind.case !== "edit") {
      broken(`wrong point entry at ${position}`);

      return;
    }

    const saved = kind.value;
    const owner = JSON.stringify([caller, personId]);

    if (owners.has(edit.clientId) && owners.get(edit.clientId) !== owner) {
      broken(`client changed owner at ${position}`);
    }

    owners.set(edit.clientId, owner);
    const floor = checkNumber(sent, clients, saved.oldestOpenEdit);

    if (
      saved.clientId !== edit.clientId ||
      saved.number !== edit.number ||
      !Buffer.from(saved.digest).equals(edit.digest) ||
      saved.oldestOpenEdit !== floor ||
      edit.madeAt >= position
    ) {
      broken(`wrong saved edit at ${position}`);
    }

    if (saved.changes.length !== edit.changes.length) {
      broken(`wrong change count at ${position}`);
    }

    const agent = personId === undefined ? undefined : { run: edit.run, personId };
    const author = identity({ id: caller, agent });

    if (agent) {
      const prior = runs.get(agent.run);

      if (
        edit.countsIn !== capture.history ||
        agent.run > capture.after ||
        (prior !== undefined && prior !== author)
      ) {
        broken(`wrong agent run at ${position}`);
      }

      runs.set(agent.run, author);
    }

    const expected = new Map([[author, 1]]);
    const updates = new Map<string, State>();

    for (const [i, change] of edit.changes.entries()) {
      if (change.kind.case !== "setPoint" || change.kind.value.from.parentId !== "") {
        gap(`unsupported point change at ${position}:${i}`);

        return;
      }

      const { objectId, point } = change.kind.value;
      const original = points.get(objectId);

      if (!original) {
        gap(`missing seed: ${objectId}`);

        return;
      }

      if (
        agent &&
        (change.seenUpTo >= position ||
          (change.seenUpTo < original.position && original.writer !== author))
      ) {
        broken(`unseen point at ${position}:${i}`);
      }

      if (agent && original.position === 0 && change.seenUpTo < capture.after) {
        gap(`unknown seed write position at ${position}:${i}`);
      }

      const before = updates.get(objectId) ?? original;

      if (!expected.has(before.writer)) {
        expected.set(before.writer, expected.size + 1);
      }

      const stored = saved.changes[i]?.kind;

      if (
        stored?.case !== "pointSet" ||
        stored.value.objectId !== objectId ||
        stored.value.point.x !== point.x ||
        stored.value.point.y !== point.y
      ) {
        broken(`wrong point effect at ${position}:${i}`);
      } else if (
        stored.value.replaced.x !== before.x ||
        stored.value.replaced.y !== before.y ||
        stored.value.replacedWriter !== expected.get(before.writer)
      ) {
        broken(`wrong point predecessor at ${position}:${i}`);
      }

      updates.set(objectId, { x: point.x, y: point.y, writer: author, position });
    }

    for (const [id, update] of updates) {
      points.set(id, update);
    }

    if (
      writers.length !== expected.size ||
      writers.some((writer, i) => expected.get(identity(writer)) !== i + 1)
    ) {
      broken(`wrong point writers at ${position}`);
    }
  }
}
