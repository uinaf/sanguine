import { partOf, type Plan, wantedOf } from "./load.ts";

export type Kind = "person" | "agent";

/** One edit that somebody has to make. It moves all its cards to one `x` that no other edit uses. */
export type Planned = {
  readonly mark: number;
  /** Milliseconds after the work began. A slow client makes it later, never earlier. */
  readonly at: number;
  /** The numbers of the cards, in the order in which they were made. */
  readonly cards: ReadonlyArray<number>;
  readonly y: number;
};

/** An edit that begins later than this after the end of the work is not made any more. */
export const graceMs = 1000;

const authors = 1000;
const kinds = { person: 0, agent: 500 };
const height = 600_000;

function randomFrom(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * Everything that one person or agent does in a run, from the seed of the plan alone. The turns of an
 * author have equal lengths, and each edit comes at a random moment of its own.
 */
export function editsOf(plan: Plan, kind: Kind, author: number): ReadonlyArray<Planned> {
  const own = kinds[kind] + author;
  const random = randomFrom(Math.imul(plan.seed, 65_537) + own);
  const wanted = wantedOf(plan);

  const turns =
    kind === "agent"
      ? partOf(wanted.agents, plan.agents, author)
      : partOf(wanted.people, plan.people, author);

  const everyMs = (plan.seconds * 1000) / turns;
  const [least, most] = kind === "agent" ? plan.agentCards : [1, 1];
  const below = (limit: number) => Math.floor(random() * limit);

  const marginMs = Math.min(200, (plan.seconds * 1000) / 20);

  return Array.from({ length: turns }, (_, turn) => {
    const [size, first] = [least + below(most - least + 1), below(plan.cards)];

    return {
      mark: (turn + 1) * authors + own,
      at: Math.min((turn + random()) * everyMs, Math.max(0, plan.seconds * 1000 - marginMs)),
      cards: Array.from({ length: size }, (_each, next) => (first + next) % plan.cards),
      y: below(height),
    };
  });
}

export type Owned = Planned & { readonly kind: Kind; readonly author: number };

/** Every edit that has to be made, by its mark. */
export function planOf(plan: Plan): ReadonlyMap<number, Owned> {
  const of = (kind: Kind, count: number) =>
    Array.from({ length: count }, (_, author) =>
      editsOf(plan, kind, author).map((edit) => [edit.mark, { ...edit, kind, author }] as const),
    ).flat();

  return new Map([...of("person", plan.people), ...of("agent", plan.agents)]);
}
