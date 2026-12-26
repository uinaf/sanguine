import type { Failure } from "./failure.ts";
import type { Question } from "./host.ts";
import { RunEnd } from "./messages.ts";
import type {
  Change,
  Edit,
  Field,
  From,
  Place,
  Point,
  Proposal,
  Sender,
  Value,
} from "./messages.ts";
import type { Op, Target, Wrong } from "./run.ts";
import { isBytes, same } from "./values.ts";
import type { Part } from "./values.ts";
import { anyPass } from "./passes.ts";

export const printOps = (ops: ReadonlyArray<Op>): string =>
  ops.map((op, at) => `  ${at + 1}. ${printOp(op)}`).join("\n");

export const printFailure = ({ step, how, where, expected, got }: Failure): string =>
  [
    `  step ${step + 1} ${how}: ${where}`,
    `    expected ${show(expected)}`,
    `    got      ${show(got)}`,
  ].join("\n");

export const printOp = (op: Op): string => {
  switch (op.tag) {
    case "decide":
      return `decide${printTime(op.savedAt)}${printHeld(op.heldIds)}: ${printProposals(op.proposals)}`;
    case "preview":
      return `preview: ${printProposals(op.proposals)}`;
    case "load": {
      const damage = op.damage === "none" ? "" : `, damaged: ${op.damage}`;
      const after = op.afterOff === 0 ? "" : `, ${printOff("position", op.afterOff)}`;

      if (op.forgetsUpTo !== undefined) {
        return `load an entry that forgets clients up to ${op.forgetsUpTo}${damage}${after}${printTime(op.savedAt)}`;
      }

      return `load the entries of${damage}${after}${printTime(op.savedAt)}${printHeld(op.heldIds)}: ${printProposals(op.proposals)}`;
    }

    case "stored":
      return `stored${op.headOff === 0 ? "" : `, ${printOff("head", op.headOff)}`}`;
    case "dropped": {
      const head = op.headOff === 0 ? "" : `, ${printOff("head", op.headOff)}`;

      return `dropped, ${op.answer}${head}`;
    }

    case "restart": {
      const parts = op.chunk === 0 ? "" : `, ${op.chunk} at a time`;

      return `new core loads the log${op.landed ? ", with the last group" : ""}${parts}`;
    }

    case "log":
      return `load ${op.count} entries of A that write the same value, from number ${op.first}`;
    case "strange":
      return `an input that cannot be read: ${op.what}`;
    case "read":
      return `read a page of ${printTarget(op.copy)} out of turn: ${op.turn}`;
    case "interrupt":
      return `between two pages of ${printTarget(op.copy)}, ${printOp(op.by)}`;
    case "endAccess": {
      const { personId, endsRuns, savedAt } = op;

      return `the access of ${short(personId)} ends${endsRuns ? " with all runs" : ""}${printTime(savedAt)}`;
    }

    case "forgetClients":
      return `clients that are too old are forgotten${printTime(op.savedAt)}`;
    case "ends":
      return `read whose access ended out of turn: ${op.turn}`;
    case "late_part":
      return "the first part of a snapshot, for a core that is open already";
    case "part":
      return {
        start: "begin a snapshot",
        next: "the next part of the snapshot",
        rest: "all other parts of the snapshot",
        skipped: "a part of the snapshot out of turn",
        stopped: "stop the snapshot",
      }[op.turn];
    case "open": {
      const wrong = op.misfit === "none" ? "" : `, first from a wrong one: ${op.misfit}`;
      const cut = op.cut ? `, cut: ${op.cut}` : "";
      const last = op.after === 0 ? "" : `, and loads the last ${op.after} entries`;

      return `new core opens from a snapshot${wrong}${cut}${last}${op.landed ? ", with the last group" : ""}`;
    }

    case "check":
      return `${op.by === "replay" ? "a core with the log" : "the core itself"} compares a snapshot${printWrong(op.wrong)}`;
    case "changes": {
      const lost = op.isLost ? ". The answer gets lost" : "";

      return `read what changed after ${printNumber(op.after)}${lost}`;
    }
  }
};

const printWrong = (wrong: Wrong): string => {
  switch (wrong.tag) {
    case "nothing":
      return "";
    case "cut":
      return `, cut: ${wrong.cut}`;
    case "misfit":
      return ` with a mistake: ${wrong.misfit}`;
    case "other":
      return ` with one other thing: ${wrong.at}`;
    case "behind":
      return ", without the last entry";
    case "turn":
      return `, out of turn: ${wrong.turn}`;
  }
};

const printTime = (savedAt: number | undefined): string =>
  savedAt === undefined ? "" : ` at ${savedAt}`;

const printHeld = (ids: ReadonlyArray<string> = []): string => {
  const left = ids.length - mostPrinted;
  const more = left > 0 ? ` and ${left} more` : "";

  return ids.length === 0
    ? ""
    : `, while ${ids.slice(0, mostPrinted).map(short).join(", ")}${more} are held`;
};

const printSender = ({ id, agent }: Sender, run: number): string => {
  const person = agent ? ` for ${short(agent.personId)}` : "";

  return `${short(id)}${person}${run === 0 ? "" : ` in run ${run}`}`;
};

const printNumber = (after: Question["after"]): string => {
  if (after === "own") {
    return "its own number";
  }

  return after === "zero" ? "0, and drop the old number" : String(after);
};

const printTarget = (target: Target): string =>
  target === "changes" ? "the changes" : `the ${target} copy`;

const printOff = (what: string, off: number): string =>
  `${what} ${Math.abs(off)} too ${off > 0 ? "high" : "low"}`;

const mostPrinted = 50;

const printProposals = (proposals: ReadonlyArray<Proposal>): string => {
  const left = proposals.length - mostPrinted;
  const printed = proposals.slice(0, mostPrinted).map(printProposal);

  return proposals.length === 0
    ? "no edits"
    : [...printed, ...(left > 0 ? [`${left} more edits`] : [])].join(" | ");
};

const printPass = ({ can, passPosition }: Proposal): string => {
  if (same({ can, passPosition }, anyPass)) {
    return "";
  }

  const rights = Object.entries(can).flatMap(([name, is]) => (is === true ? [name.slice(3)] : []));

  return ` under a pass from ${passPosition} to ${rights.join(", ") || "nothing"}`;
};

const printProposal = (proposal: Proposal): string => {
  const { sender, oldestOpenEdit, edit } = proposal;

  const digest = Buffer.from(edit.digest)
    .toString("hex")
    .replace(/^(00)+(?=..)/, "");

  const open = oldestOpenEdit === 1 ? "" : ` (oldest open ${oldestOpenEdit})`;
  const extra = edit.unknown ? " with an unknown field" : "";
  const seen = [...new Set(edit.changes.map(({ seenUpTo }) => seenUpTo))].join(", ");
  const saw = sender.agent && edit.changes.length > 0 ? ` that has seen ${seen}` : "";

  return `${edit.clientId}${edit.number}/${digest}${open} by ${printSender(sender, edit.run)}${saw}${printPass(proposal)}${extra}: ${printWork(edit)}`;
};

const printWork = ({ changes, request }: Edit): string => {
  const parts = [
    ...(changes.length > 0 ? [printChanges(changes)] : []),
    ...(request ? [printRequest(request)] : []),
  ];

  return parts.length === 0 ? "no changes" : parts.join(", and ");
};

const printRequest = ({ kind, unknown }: NonNullable<Edit["request"]>): string => {
  const extra = unknown ? " with an unknown field" : "";

  switch (kind.case) {
    case "startRun": {
      const { name, plannedObjects } = kind.value;
      const planned = plannedObjects === 0 ? "" : `, planned ${plannedObjects}`;

      return `start ${short(name)}${planned}${extra}`;
    }

    case "endRun": {
      const { run, reason } = kind.value;
      const known = Object.entries(RunEnd).find(([, number]) => number === reason)?.[0];

      return `end run ${run}, ${known ?? `reason ${reason}`}${extra}`;
    }

    case "undoRun":
      return `undo run ${kind.value.run}${extra}`;
    case "unknown":
      return "an unknown request";
  }
};

const printChanges = (changes: ReadonlyArray<Change>): string => {
  const groups: Array<{ readonly text: string; times: number }> = [];

  for (const change of changes) {
    const text = printChange(change);
    const last = groups.at(-1);

    if (last?.text === text) {
      last.times += 1;
    } else {
      groups.push({ text, times: 1 });
    }
  }

  return groups
    .map(({ text, times }) => (times === 1 ? text : `${times} times ${text}`))
    .join(", ");
};

const printChange = ({ kind, unknown }: Change): string => {
  const extra = unknown ? " with an unknown field" : "";

  switch (kind.case) {
    case "create": {
      const { objectId, place, point, fields } = kind.value;
      const where = `${printPlace(place)}${printPoint(point)}`;

      return `create ${short(objectId)}${where} {${fields.map(printField).join(", ")}}${extra}`;
    }

    case "setField":
      return `set ${short(kind.value.objectId)}.${printField(kind.value.field)}${extra}`;
    case "setPoint": {
      const { objectId, from, point } = kind.value;

      return `drag ${short(objectId)}${printFrom(from)} to ${point.x}, ${point.y}${extra}`;
    }

    case "setOrder": {
      const { objectId, from, order } = kind.value;

      return `order ${short(objectId)}${printFrom(from)} to ${printKey(order)}${extra}`;
    }

    case "move": {
      const { objectId, from, place, point } = kind.value;
      const where = `${printPlace(place)}${printPoint(point)}`;

      return `move ${short(objectId)}${from ? printFrom(from) : ""}${where}${extra}`;
    }

    case "delete":
      return `delete ${short(kind.value.objectId)}${printFrom(kind.value.from)}${extra}`;
    case "unknown":
      return "an unknown change";
  }
};

const printParent = (id: string): string => (id === "" ? "the top" : short(id));

const printFrom = ({ parentId }: From): string => ` from ${printParent(parentId)}`;

const printKey = (order: Uint8Array): string => cut(Buffer.from(order).toString("hex"), 24);

const printPlace = ({ parentId, order }: Place): string =>
  ` in ${printParent(parentId)} ${printKey(order)}`;

const printPoint = ({ x, y }: Point): string => (x === 0 && y === 0 ? "" : ` at ${x}, ${y}`);

const printField = ({ name, value }: Field): string => `${short(name)} = ${printValue(value)}`;

const printValue = ({ kind }: Value): string => {
  if (kind.case === "nothing") {
    return "nothing";
  }

  return kind.case === "unknown" ? "an unknown value" : show(kind.value, 40);
};

const short = (text: string): string => (/^[\w-]{1,20}$/.test(text) ? text : show(text));

export const show = (value: Part, most = 240): string => {
  if (value === undefined || value === null) {
    return "nothing";
  }

  if (isBytes(value)) {
    return cut(hexOf(value), most);
  }

  const text = JSON.stringify(value, (_, part: Part) => (isBytes(part) ? hexOf(part) : part));

  return cut(text, most);
};

const hexOf = (bytes: Uint8Array): string => `bytes ${Buffer.from(bytes).toString("hex")}`;

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, Math.ceil(most / 3))}… (${text.length} characters)`;
