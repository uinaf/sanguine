import type { Changed } from "./core.ts";
import { RuleBroken } from "./failure.ts";
import type { CanvasObject } from "./messages.ts";
import { byBytes, findDifference } from "./values.ts";

/** Which answer the host asks for. Its own number is the one of the last answer that it applied. */
export interface Question {
  readonly after: "own" | "zero" | number;
  /** The answer never comes to the host. */
  readonly isLost: boolean;
}

export type Held = ReadonlyMap<string, CanvasObject>;

/** A host that knows the shown copy only from `changes`. It keeps the duties of section 3 of SPEC.md. */
export class Host {
  number = 0;
  held: Held = new Map();
  /** The number of the newest question. */
  asked = 0;
  #isUnsure = false;
  #isCurrent = false;

  /**
   * It has read a part of an answer. A core that needed one page for it has completed it, and one that
   * cut it has not. Both are right, so the next question is after 0.
   */
  leftOff(): void {
    this.#isUnsure = true;
  }

  #drop(): void {
    this.number = 0;
    this.held = new Map();
    this.#isUnsure = false;
  }

  /** Whether the core can have another number than the model has. */
  get isUnsure(): boolean {
    return this.#isUnsure;
  }

  /** The number for the next question. */
  after(): number {
    return this.#isUnsure ? 0 : this.number;
  }

  start({ after }: Question): number {
    if (this.#isUnsure || after === "zero") {
      this.#drop();
      this.asked = 0;
    } else {
      this.asked = after === "own" ? this.number : after;
    }

    return this.asked;
  }

  end({ isLost }: Question, answer: Changed): void {
    const isOwn = this.asked === this.number;
    this.#isCurrent = !isLost && (isOwn || answer.whole);

    if (!this.#isCurrent) {
      if (!isOwn) {
        this.#drop();
      }

      return;
    }

    const held = new Map(answer.whole ? [] : this.held);

    for (const object of answer.objects) {
      held.set(object.id, object);
    }

    for (const id of answer.removedIds) {
      held.delete(id);
    }

    this.number = answer.number;
    this.held = held;
  }

  /** Section 9 of SPEC.md. An answer that the host did not apply proves nothing. */
  check(shown: ReadonlyArray<CanvasObject>): void {
    if (!this.#isCurrent) {
      return;
    }

    const objects = [...this.held.values()].toSorted((a, b) => byBytes(a.id, b.id));
    const found = findDifference(shown, objects);

    if (found) {
      const rule = "changes: the old view with the changes is the new view";
      throw new RuleBroken(`${rule}: ${found.path}`, found.model, found.core);
    }
  }
}
