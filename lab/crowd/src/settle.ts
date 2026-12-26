import { setTimeout as sleep } from "node:timers/promises";

import type { ShippedPage } from "./page.ts";
import type { Reader } from "./reader.ts";
import type { Back, Samples, Settled } from "./told.ts";

export type Member = {
  readonly name: string;
  readonly wire: Pick<Reader, "position" | "closes" | "again" | "waits">;
  readonly page?: ShippedPage;
};

const sampleMs = 1000;
const lookMs = 20;

const positionOf = (member: Member): number => member.wire.position();

/** Writes down once a second how far everybody is, until it is stopped. */
export function watch(members: ReadonlyArray<Member>): () => Samples {
  const at: Array<number> = [];
  const who = members.map(({ name }) => ({ name, positions: Array.of<number>() }));

  const timer = setInterval(() => {
    at.push(Date.now());

    for (const [index, member] of members.entries()) {
      who[index]?.positions.push(positionOf(member));
    }
  }, sampleMs);

  return () => {
    clearInterval(timer);

    return { at, who };
  };
}

const hasAll = (member: Member, last: number): boolean =>
  positionOf(member) >= last && (member.page === undefined || member.page.isAtTheEnd());

/** Waits until everybody has the entry `last`, and says who did not get there in time. */
export async function settle(
  members: ReadonlyArray<Member>,
  {
    last,
    forMs,
    backs,
  }: { readonly last: number; readonly forMs: number; readonly backs: Array<Back> },
): Promise<Settled> {
  const began = performance.now();
  const late = () => members.filter((member) => !hasAll(member, last));

  while (late().length > 0 && performance.now() - began < forMs) {
    await sleep(lookMs);
  }

  const tookMs = performance.now() - began;

  const sum = (of: (member: Member) => number) =>
    members.reduce((total, member) => total + of(member), 0);

  return {
    ...{ tookMs, backs },
    late: late().map((member) => `${member.name} at ${positionOf(member)}`),
    pages: members.flatMap(({ name, page }) => (page === undefined ? [] : [page.shown(name)])),
    gone: members
      .map((member) => ({ name: member.name, lost: member.wire.closes() }))
      .filter(({ lost }) => lost > 0),
    again: sum((member) => member.wire.again()),
    waits: sum(({ wire }) => wire.waits()),
  };
}
