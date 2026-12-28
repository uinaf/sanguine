import { may, type Moment, type Pass } from "@sanguine.build/access";
import {
  type AnyCanvas,
  type ChangeFor,
  type OneOrMore,
  writeChanges,
} from "@sanguine.build/core/define";

export type Suggestion<C extends AnyCanvas> = {
  readonly id: string;
  readonly author: string;
  readonly agent?: string;
  readonly changes: ReadonlyArray<ChangeFor<C>>;
  readonly note: string;
  readonly targets: ReadonlyArray<{ readonly node: string; readonly revision: number }>;
  readonly status: "open" | "accepted" | "declined" | "outdated";
  readonly decision?: { readonly by: string; readonly answer: "approved" | "changes_wanted" };
};

export type ReviewOptions<C extends AnyCanvas> = {
  readonly canvas: C;
  readonly history: string;
  readonly requireApproval?: boolean;
  readonly moment: (person: string) => Moment;
  /** Last confirmed write to the node, including a move or undo. Missing after deletion. */
  readonly revision: (node: string) => number | undefined;
};

export interface Review<C extends AnyCanvas> {
  /** Whether this pass can try a direct edit. The core still decides each edit. */
  canEdit(): boolean;
  suggest(changes: OneOrMore<ChangeFor<C>>, options?: { readonly note: string }): Suggestion<C>;
  read(id: string): Suggestion<C>;
  approve(id: string): Suggestion<C>;
  decline(id: string): Suggestion<C>;
}

/** One book per canvas history. Only the host supplies a verified pass. */
export function openReview<C extends AnyCanvas>({
  canvas,
  history,
  requireApproval = false,
  moment,
  revision,
}: ReviewOptions<C>): {
  readonly forPass: (pass: Pass) => Review<C>;
} {
  const proposals = new Map<string, Suggestion<C>>();

  function current(id: string): Suggestion<C> {
    const record = proposals.get(id);

    if (!record) {
      throw new Error("Unknown suggestion");
    }

    if (
      (record.status === "open" || record.status === "accepted") &&
      record.targets.some((target) => revision(target.node) !== target.revision)
    ) {
      const outdated = { ...record, status: "outdated" } as const;
      proposals.set(id, outdated);

      return outdated;
    }

    return record;
  }

  function forPass(pass: Pass): Review<C> {
    function check(action: "read" | "suggest" | "approve" | "decline") {
      if (pass.canvas !== canvas.name || pass.history !== history || !pass.can.has("view")) {
        throw new Error("not_allowed");
      }

      const answer = may(pass, action, moment(pass.person.id));

      if (answer !== "yes") {
        throw new Error(answer);
      }
    }

    function decide(id: string, action: "approve" | "decline"): Suggestion<C> {
      check(action);
      const record = current(id);

      if (pass.agent || record.author === pass.person.id) {
        throw new Error("not_allowed");
      }

      if (record.status !== "open") {
        throw new Error(record.status);
      }

      const accepted = action === "approve";

      const result: Suggestion<C> = {
        ...record,
        status: accepted ? "accepted" : "declined",
        decision: { by: pass.person.id, answer: accepted ? "approved" : "changes_wanted" },
      };

      proposals.set(id, result);

      return structuredClone(result);
    }

    return {
      canEdit() {
        check("read");

        return pass.can.has("edit") && !(pass.agent && requireApproval);
      },
      suggest(input, { note } = { note: "" }) {
        check("suggest");
        const changes = structuredClone("kind" in input ? [input] : input);
        const written = writeChanges(canvas, changes, () => crypto.randomUUID());

        if (written.tag === "invalid") {
          throw new Error(written.message);
        }

        const nodes = new Set(
          changes.flatMap((change) => (change.kind === "create" ? [] : [change.node])),
        );

        const targets = [...nodes].map((node) => {
          const at = revision(node);

          if (at === undefined || !Number.isSafeInteger(at) || at < 0) {
            throw new Error("Missing target");
          }

          return { node, revision: at };
        });

        const record: Suggestion<C> = {
          id: crypto.randomUUID(),
          author: pass.person.id,
          ...(pass.agent && { agent: pass.agent.id }),
          status: "open",
          changes,
          targets,
          note,
        };

        proposals.set(record.id, record);

        return structuredClone(record);
      },
      read(id) {
        check("read");

        return structuredClone(current(id));
      },
      approve: (id) => decide(id, "approve"),
      decline: (id) => decide(id, "decline"),
    };
  }

  return { forPass };
}
