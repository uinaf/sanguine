/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a page has a limit for edits on their way",
  "a stop goes before waiting edits",
  "a stop needs none of the places for edits",
  "an agent's own end keeps its turn",
  "an undo keeps its turn",
  "what is done gives its place back at once",
] as const;

export type Guard = (typeof guards)[number];

/** `finished` is the end that an agent gives its own run. `stop` and `undo` are for a run of another. */
export type Kind = "change" | "finished" | "stop" | "undo";

export interface Config {
  /** What the person or the agent does, in this order. */
  readonly clicks: ReadonlyArray<Kind>;
  /** 64 in the rules. */
  readonly places: number;
  /** 4 in the rules, for a stop and an undo only. */
  readonly morePlaces: number;
  readonly drop: number;
  /** How often somebody else undoes the same run. */
  readonly othersUndo: number;
  readonly without: ReadonlySet<Guard>;
}

export type Step = "not clicked" | "waiting" | "done";

export type ToPage =
  | { readonly tag: "answer"; readonly index: number }
  | { readonly tag: "somebody undid the run" };

export type Slip =
  | "more edits are on their way than there are places"
  | "a stop waits although it has a place"
  | "the server refuses a change after the own end of the agent"
  | "an undo is stored before an earlier edit"
  | "something that is done still has a place";

export interface State {
  readonly edits: ReadonlyArray<Step>;
  readonly isLive: boolean;
  /** Sent on this connection, and without an answer. */
  readonly onTheWay: ReadonlyArray<number>;
  readonly toServer: ReadonlyArray<number>;
  readonly toPage: ReadonlyArray<ToPage>;
  /** Everything that the server decided, in its order. */
  readonly decided: ReadonlyArray<number>;
  readonly left: { readonly drop: number; readonly othersUndo: number };
  readonly slips: ReadonlyArray<Slip>;
}

export const startOf = ({ clicks, drop, othersUndo }: Config): State => ({
  edits: clicks.map(() => "not clicked"),
  isLive: false,
  onTheWay: [],
  toServer: [],
  toPage: [],
  decided: [],
  left: { drop, othersUndo },
  slips: [],
});
