/** The names that agents get. Each also has a short ending, so that two with one name stay apart. */
export const agentNames = ["Pip", "Moss", "Orbit", "Fern", "Juno", "Kiwi", "Nori", "Tofu"] as const;

const Writer = new RegExp(`^(?<name>${agentNames.join("|")})-[0-9a-f]{6}$`, "u");

const Own = /^Agent-(?<starter>[0-9a-f]{8})-[0-9a-f]{6}$/u;

const kinds =
  "Calm Brave Merry Sunny Lucky Swift Gentle Clever Cosy Jolly Quiet Bold Happy Witty Kind Proud";

const animals =
  "Otter Fox Heron Panda Lynx Robin Seal Badger Koala Finch Moose Gecko Whale Hare Wren Yak";

const pick = (from: string, hex: string) => from.split(" ")[Number.parseInt(hex, 16) % 16];

/** The name to show for a guest. Two guests can have the same, so it never decides what belongs to whom. */
export function guestIn(writer: string): string {
  const hex = /^Visitor-([0-9a-f]{8})$/u.exec(writer)?.[1];

  return hex === undefined
    ? writer
    : `${pick(kinds, hex.slice(0, 2))} ${pick(animals, hex.slice(2, 4))}`;
}

/** A new writer for an agent that this guest brings along. */
export const ownAgentOf = (guest: string): string =>
  `Agent-${guest.replace("Visitor-", "")}-${crypto.randomUUID().slice(0, 6)}`;

/** Whether this guest brought that agent along. */
export const isAgentOf = (writer: string, guest: string | null): boolean => {
  const starter = Own.exec(writer)?.groups?.["starter"];

  return starter !== undefined && guest === `Visitor-${starter}`;
};

/** The name to show `you` for the writer of an agent, and nothing for a person. */
export function agentIn(writer: string, you: string | null = null): string | undefined {
  const starter = Own.exec(writer)?.groups?.["starter"];

  if (starter === undefined) {
    return Writer.exec(writer)?.groups?.["name"];
  }

  return isAgentOf(writer, you) ? "Your agent" : `${guestIn(`Visitor-${starter}`)}’s agent`;
}

/** What `you` read at the cursor. */
export function tagOf(writer: string, you: string | null): string {
  const agent = agentIn(writer, you);

  return agent === undefined ? guestIn(writer) : Own.test(writer) ? agent : `${agent} · agent`;
}
