import type { Journal, Owner } from "@sanguine.build/journal";
import { decodeEntry } from "@sanguine.build/proto/v1";

type Asked = {
  readonly owner: Owner;
  readonly run: number;
  readonly countsIn: string;
  readonly agent: string;
  readonly person: string;
  readonly through: number;
};

/**
 * Whether the log has the end of this run (S8), or a removal of its person, which ends it too (S16). From
 * that entry on, the core refuses every edit that names the run, whoever still has the edit. So one that
 * the log lacks at that position or later cannot land any more.
 *
 * It reads from the start of the run, which must be of this agent and this person, and takes no gap. An
 * entry that it cannot read ends the search, and so does another history or a newer claim. `false` promises
 * nothing. The caller proves the claim after it.
 */
export async function hasEnded(
  journal: Pick<Journal, "read">,
  { owner, run, countsIn, agent, person, through }: Asked,
): Promise<boolean> {
  if (run === 0 || countsIn !== owner.history) {
    return false;
  }

  let after = run - 1;

  while (after < through) {
    const reading = await journal.read({ ...owner, log: "" }, after);

    if (reading.tag !== "entries" || reading.entries.length === 0) {
      return false;
    }

    for (const { position, entry } of reading.entries) {
      const read = decodeEntry(entry);

      if (position !== after + 1 || position > through || !read.ok) {
        return false;
      }

      const { kind, writers } = read.value;

      if (kind.case === "unknown") {
        return false;
      }

      if (position === run) {
        const [by] = writers;

        if (
          kind.case !== "runStarted" ||
          by?.id !== agent ||
          by.agent?.run !== run ||
          by.agent.personId !== person
        ) {
          return false;
        }
      } else if ((kind.case === "runEnded" || kind.case === "undo") && kind.value.run === run) {
        return true;
      } else if (
        kind.case === "accessEnded" &&
        kind.value.endsRuns &&
        kind.value.personId === person
      ) {
        return true;
      }

      after = position;
    }
  }

  return false;
}
