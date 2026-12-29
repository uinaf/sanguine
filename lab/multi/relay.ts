import { type InferOutput, safeParse } from "valibot";
import { Packet, type Sample, sampleMs, staleMs } from "./limits.ts";

type Stream = {
  writer: string;
  opened: number;
  connection: string;
  send: (text: string) => void;
};

export function presenceRelay<Socket>(paused: () => boolean) {
  const streams = new Map<Socket, Stream>();

  function join(socket: Socket, writer: string, send: Stream["send"]) {
    const tab = crypto.randomUUID();
    const opened = performance.now();
    streams.set(socket, { connection: tab, opened, writer, send });
    send(JSON.stringify({ joined: tab }));
    let next = 0;
    let last = -1;
    let sequence = 0;

    function broadcast(sample: InferOutput<typeof Sample>, earliestCapture: number) {
      sequence++;

      for (const [peer, stream] of streams) {
        const elapsed = earliestCapture - stream.opened;

        if (elapsed >= 0 && peer !== socket) {
          stream.send(
            JSON.stringify({
              connection: stream.connection,
              tab,
              writer,
              sequence,
              elapsed,
              sample,
            }),
          );
        }
      }
    }

    function receive(text: string) {
      const now = performance.now();

      if (paused() || !streams.has(socket) || now < next) {
        return;
      }

      next = now + sampleMs / 2;
      const parsed = safeParse(Packet, JSON.parse(text));

      if (parsed.success) {
        const { connection, elapsed, sample } = parsed.output;
        const earliestCapture = opened + elapsed;

        if (
          connection === tab &&
          elapsed > last &&
          earliestCapture <= now &&
          now - earliestCapture < staleMs
        ) {
          last = elapsed;
          broadcast(sample, earliestCapture);
        }
      }
    }

    return {
      receive,
      leave() {
        streams.delete(socket);
        broadcast(null, performance.now());
      },
    };
  }

  return { streams, join };
}
