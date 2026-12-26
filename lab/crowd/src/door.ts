import { WebSocket } from "ws";

import { Board } from "./board.ts";

/** Where a person comes in. A host tells people apart by a port or by a header. */
export type Door = {
  readonly origin: string;
  readonly headers: Readonly<Record<string, string>>;
};

export function knock({ origin, headers }: Door): WebSocket {
  const socket = new WebSocket(
    `${origin.replace(/^http/u, "ws")}/sanguine/canvas/${encodeURIComponent(Board.name)}`,
    { origin, headers, perMessageDeflate: false },
  );

  socket.binaryType = "arraybuffer";
  socket.on("error", () => {});

  return socket;
}

export async function askToWork({ origin, headers }: Door, agent: string): Promise<void> {
  const answer = await fetch(`${origin}/sanguine/agents/${encodeURIComponent(agent)}`, {
    method: "POST",
    headers: { ...headers, origin },
  });

  if (answer.status !== 202) {
    throw new Error(`${agent} does not start: ${answer.status} ${await answer.text()}`);
  }
}
