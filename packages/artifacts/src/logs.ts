import type { Elsewhere, Journal, Known, Owner, Reading } from "@sanguine.build/journal";

/** The logs of the artifacts of a canvas, as its owner sees them. */
export type Logs = {
  readonly find: (log: string, random: Uint8Array) => Promise<Known | undefined>;
  readonly head: (log: string) => Promise<number>;
  readonly read: (log: string, position: number) => Promise<Uint8Array | undefined>;
};

export type LogsOf = {
  readonly journal: Pick<Journal, "find" | "read">;
  readonly owner: Owner;
  /** As in `Room`. It ends the room when the claim is lost. */
  readonly renew: () => Promise<void>;
};

/**
 * Each call throws when the journal says that another server has the canvas, or that a backup was
 * restored. It asks `renew` first, so by then the room has ended, and the save stays open.
 */
export function openLogs({ journal, owner, renew }: LogsOf): Logs {
  async function giveUp(answer: Elsewhere): Promise<never> {
    await renew();

    throw new Error(`the canvas has another owner or another history: ${answer.tag}`);
  }

  async function readAfter(
    log: string,
    after: number,
  ): Promise<Extract<Reading, { tag: "entries" }>> {
    const reading = await journal.read({ ...owner, log }, after);

    switch (reading.tag) {
      case "entries":
        return reading;
      case "starts_at":
        throw new Error(`the log "${log}" of an artifact begins only at ${reading.position}`);
      case "restored":
      case "other_fence":
        return giveUp(reading);
    }
  }

  return {
    find: async (log, random) => {
      const finding = await journal.find({ ...owner, log }, [{ madeAt: 0, random }]);

      return finding.tag === "found" ? finding.edits[0] : giveUp(finding);
    },
    head: async (log) => (await readAfter(log, Number.MAX_SAFE_INTEGER)).head,
    read: async (log, position) =>
      (await readAfter(log, position - 1)).entries.find((each) => each.position === position)
        ?.entry,
  };
}
