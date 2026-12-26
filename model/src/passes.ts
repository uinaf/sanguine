import type { Author, Edit, OpenEdit, Proposal, Sender } from "./messages.ts";
import { isOpen } from "./runs.ts";
import type { Runs } from "./runs.ts";

/** The newest entry that stopped this agent for this person. */
export interface LastStop {
  readonly agentId: string;
  readonly personId: string;
  readonly position: number;
}

/** Section 2 of SPEC.md. */
export interface Access {
  readonly lastStops: ReadonlyMap<string, LastStop>;
  /** For each person, the newest entry that ended every older pass. */
  readonly accessEnds: ReadonlyMap<string, number>;
}

export const noAccess: Access = { lastStops: new Map(), accessEnds: new Map() };

export const personOf = ({ id, agent }: Sender | Author): string => agent?.personId ?? id;

export const pairOf = (agentId: string, personId: string): string =>
  JSON.stringify([agentId, personId]);

export const withStop = (
  stops: Access["lastStops"],
  author: Author,
  position: number,
): Access["lastStops"] => {
  const agentId = author.id;
  const personId = personOf(author);

  return new Map(stops).set(pairOf(agentId, personId), { agentId, personId, position });
};

export const lastStopOf = ({ lastStops }: Access, sender: Sender): number =>
  lastStops.get(pairOf(sender.id, personOf(sender)))?.position ?? 0;

/** Whether the pass was signed before the access of its person ended. */
export const isOver = (
  { accessEnds }: Pick<Access, "accessEnds">,
  { sender, passPosition }: Pick<Proposal, "sender" | "passPosition">,
): boolean => passPosition < (accessEnds.get(personOf(sender)) ?? 0);

/** The table in step 6 of section 4. */
export const allows = (
  can: Proposal["can"],
  sender: Sender,
  { request }: Edit,
  runs: Runs,
): boolean => {
  switch (request?.kind.case) {
    case "startRun":
      return (
        can.canComment ||
        can.canSuggest ||
        can.canEdit ||
        can.canApprove ||
        can.canExport ||
        can.canAdmin
      );
    case "endRun": {
      const { run } = request.kind.value;
      const target = isOpen(runs, run) ? runs.get(run) : undefined;
      const isOwn = !target || personOf(target.author) === personOf(sender);

      return isOwn || can.canEdit || can.canAdmin;
    }

    case "undoRun":
    case "unknown":
    case undefined:
      return can.canEdit;
  }
};

/** The open runs that work for this person. */
export const openRunsOf = (runs: Runs, personId: string): ReadonlyArray<number> =>
  [...runs].flatMap(([run, { author }]) =>
    isOpen(runs, run) && personOf(author) === personId ? [run] : [],
  );

const everything: Proposal["can"] = {
  canView: true,
  canComment: true,
  canSuggest: true,
  canEdit: true,
  canApprove: true,
  canExport: true,
  canAdmin: true,
};

export type Right = keyof Omit<Proposal["can"], "unknown">;

type Pass = Pick<Proposal, "can" | "passPosition">;

/** A pass that allows everything, and that no end of access is after. */
export const anyPass: Pass = { can: everything, passPosition: Number.MAX_SAFE_INTEGER };

export const onlyTo = (...rights: ReadonlyArray<Right>): Proposal["can"] => ({
  canView: rights.includes("canView"),
  canComment: rights.includes("canComment"),
  canSuggest: rights.includes("canSuggest"),
  canEdit: rights.includes("canEdit"),
  canApprove: rights.includes("canApprove"),
  canExport: rights.includes("canExport"),
  canAdmin: rights.includes("canAdmin"),
});

export const under = (proposal: Proposal, pass: Partial<Pass>): Proposal => ({
  ...proposal,
  ...pass,
});

/** A page guesses without a pass. */
export const withoutPass = ({ can: _, passPosition: __, ...open }: Proposal): OpenEdit => open;
