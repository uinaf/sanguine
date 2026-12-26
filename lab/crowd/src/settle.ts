import { setTimeout as sleep } from "node:timers/promises";

import type { ShippedPage } from "./page.ts";
import type { Reader } from "./reader.ts";
import type { Back, Samples, Settled } from "./told.ts";

export type Member = {
  readonly name: string;
  /** What its own state or core has applied. */
  readonly applied: () => number;
  /** The furthest entry its connection has given it. It can be ahead of `applied`. */
  readonly received: () => number;
  readonly closes: () => number;
  readonly again: () => number;
  readonly waits: () => number;
  readonly page?: ShippedPage;
};

export const pageMember = (name: string, page: ShippedPage): Member => ({
  ...{ name, page },
  applied: page.applied,
  received: page.received,
  closes: page.wire.closes,
  again: page.wire.again,
  waits: page.wire.waits,
});

export const readerMember = (name: string, reader: Reader): Member => ({
  name,
  applied: reader.position,
  received: reader.position,
  closes: reader.closes,
  again: reader.again,
  waits: reader.waits,
});

const sampleMs = 1000;
const lookMs = 20;

/** What each member has applied and received at one moment. They can differ on a page. */
export function sampleOf(members: ReadonlyArray<Member>) {
  return members.map((member) => ({
    applied: member.applied(),
    received: member.received(),
  }));
}

/** Writes down once a second how far everybody is, until it is stopped. */
export function watch(members: ReadonlyArray<Member>): () => Samples {
  const at: Array<number> = [];

  const who = members.map(({ name }) => ({
    name,
    applied: Array.of<number>(),
    received: Array.of<number>(),
  }));

  const timer = setInterval(() => {
    at.push(Date.now());

    for (const [index, each] of sampleOf(members).entries()) {
      who[index]?.applied.push(each.applied);
      who[index]?.received.push(each.received);
    }
  }, sampleMs);

  return () => {
    clearInterval(timer);

    return { at, who };
  };
}

const hasAll = (member: Member, last: number): boolean =>
  member.applied() >= last && (member.page === undefined || member.page.isAtTheEnd());

/** Waits until everybody has the entry `last`, and says who did not get there in time. */
export async function settle(
  members: ReadonlyArray<Member>,
  {
    last,
    since,
    forMs,
    backs,
  }: {
    readonly last: number;
    readonly since: number;
    readonly forMs: number;
    readonly backs: Array<Back>;
  },
): Promise<Settled> {
  const elapsed = () => Math.max(0, Date.now() - since);
  const late = () => members.filter((member) => !hasAll(member, last));
  let missed = elapsed() > forMs ? [...members] : late();
  const accepted = missed.length === 0;

  while (!accepted) {
    const left = forMs - elapsed();

    if (left <= 0) {
      break;
    }

    await sleep(Math.min(lookMs, left));

    const at = elapsed();
    const nowMissed = late();

    if (nowMissed.length === 0 && at <= forMs) {
      missed = [];
      break;
    }

    if (nowMissed.length > 0) {
      missed = nowMissed;
    }

    if (at >= forMs) {
      break;
    }
  }

  const tookMs = elapsed();

  const sum = (of: (member: Member) => number) =>
    members.reduce((total, member) => total + of(member), 0);

  return {
    ...{ tookMs, backs },
    late: missed.map(
      (member) => `${member.name}: applied ${member.applied()}, received ${member.received()}`,
    ),
    pages: members.flatMap(({ name, page }) => (page === undefined ? [] : [page.shown(name)])),
    gone: members.flatMap(({ name, closes }) => (closes() > 0 ? [{ name, lost: closes() }] : [])),
    again: sum((member) => member.again()),
    waits: sum(({ waits }) => waits()),
  };
}
