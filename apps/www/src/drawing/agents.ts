/** The names that agents get. Each also has a short ending, so that two with one name stay apart. */
export const agentNames = ["Pip", "Moss", "Orbit", "Fern", "Juno", "Kiwi", "Nori", "Tofu"] as const;

const Writer = new RegExp(`^(?<name>${agentNames.join("|")})-[0-9a-f]{6}$`, "u");

/** The name to show for the writer of an agent, and nothing for a person. */
export const agentIn = (writer: string): string | undefined =>
  Writer.exec(writer)?.groups?.["name"];
