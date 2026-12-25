import type { Failure } from "./failure.ts";
import type { Question } from "./host.ts";
import type { Author, Change, Field, From, Place, Point, Proposal, Value } from "./messages.ts";
import type { Op, Target } from "./run.ts";
import { isBytes } from "./values.ts";
import type { Part } from "./values.ts";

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
      return `decide${printTime(op.savedAt)}: ${printProposals(op.proposals)}`;
    case "preview":
      return `preview: ${printProposals(op.proposals)}`;
    case "load": {
      const damage = op.damage === "none" ? "" : `, damaged: ${op.damage}`;
      const after = op.afterOff === 0 ? "" : `, ${printOff("position", op.afterOff)}`;

      return `load the entries of${damage}${after}${printTime(op.savedAt)}: ${printProposals(op.proposals)}`;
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
    case "changes": {
      const lost = op.isLost ? ". The answer gets lost" : "";

      return `read what changed after ${printNumber(op.after)}${lost}`;
    }
  }
};

const printTime = (savedAt: number | undefined): string =>
  savedAt === undefined ? "" : ` at ${savedAt}`;

const printAuthor = ({ id, agent }: Author): string =>
  agent ? `${short(id)} ${agent.run}/${short(agent.personId)}` : short(id);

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

const printProposal = ({ author, oldestOpenEdit, edit }: Proposal): string => {
  const digest = Buffer.from(edit.digest)
    .toString("hex")
    .replace(/^(00)+(?=..)/, "");

  const open = oldestOpenEdit === 1 ? "" : ` (oldest open ${oldestOpenEdit})`;
  const extra = edit.unknown ? " with an unknown field" : "";
  const changes = edit.changes.length === 0 ? "no changes" : printChanges(edit.changes);

  return `${edit.clientId}${edit.number}/${digest}${open} by ${printAuthor(author)}${extra}: ${changes}`;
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
