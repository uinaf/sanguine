import type { Code, HeldNode } from "@sanguine.build/client/canvas";
import type { NodeId } from "@sanguine.build/core/define";
import { Data } from "effect";

/** The canvas shows no such node. Somebody can have removed it, or it does not fit the definition. */
export class NodeMissing extends Data.TaggedError("NodeMissing")<{
  readonly type: string;
  readonly id: NodeId;
  readonly message: string;
}> {}

/** The list of unsaved work has no such edit any more, for example after a second click. */
export class UnsavedMissing extends Data.TaggedError("UnsavedMissing")<{
  readonly id: string;
  readonly message: string;
}> {}

/** The canvas did not open. `cause` is what the client said. */
export class CanvasNotOpened extends Data.TaggedError("CanvasNotOpened")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

/** The server did not start, and a person can put it right. `message` says how. */
export class ServerProblem extends Data.TaggedError("ServerProblem")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

/**
 * Nothing of the edit was saved. `next` says what a person can do now. `id` finds the edit in the
 * list of unsaved work. It is null when that list is full.
 */
export class EditRefused extends Data.TaggedError("EditRefused")<{
  readonly id: string | null;
  readonly code: Code;
  readonly message: string;
  readonly next: string;
  /** Only with the code `held`: up to 8 of the nodes that somebody has in the hand. */
  readonly held?: ReadonlyArray<HeldNode>;
}> {}

/** Nobody knows yet whether the edit is saved. Do not retry it: then it can be saved twice. */
export class EditUndecided extends Data.TaggedError("EditUndecided")<{
  readonly id: string;
  readonly message: string;
  readonly next: string;
}> {}
