import {
  array,
  type InferOutput,
  maxLength,
  maxValue,
  minValue,
  nullable,
  number,
  object,
  parseJson,
  picklist,
  pipe,
  safeParse,
  string,
  tuple,
  uuid,
} from "valibot";

import { presence as limits } from "./limits.ts";

const coordinate = pipe(number(), minValue(-limits.farthest), maxValue(limits.farthest));
const point = tuple([coordinate, coordinate]);

const Packet = pipe(
  string(),
  parseJson(),
  object({
    connection: pipe(string(), uuid()),
    elapsed: pipe(number(), minValue(0)),
    sample: nullable(
      object({
        at: point,
        stroke: nullable(pipe(string(), uuid())),
        color: picklist(["white", "red"]),
        trail: pipe(array(point), maxLength(limits.points)),
      }),
    ),
  }),
);

type Sample = InferOutput<typeof Packet>["sample"];

type Stream = {
  readonly opened: number;
  readonly connection: string;
  readonly send: (text: string) => void;
};

/** Cursors and unfinished strokes. Nothing here is stored, and each time is relative to its stream. */
export function openPresence() {
  const streams = new Set<Stream>();

  return (writer: string, send: Stream["send"]) => {
    const opened = Date.now();
    const tab = crypto.randomUUID();
    const own: Stream = { opened, connection: tab, send };
    let next = 0;
    let last = -1;
    let sequence = 0;

    function tell(sample: Sample, capturedAt: number): void {
      sequence += 1;

      for (const { connection, ...stream } of streams) {
        const elapsed = capturedAt - stream.opened;

        if (elapsed >= 0 && connection !== tab) {
          stream.send(JSON.stringify({ connection, tab, writer, sequence, elapsed, sample }));
        }
      }
    }

    streams.add(own);
    send(JSON.stringify({ joined: tab }));

    return {
      receive: (text: string): void => {
        const now = Date.now();

        if (now < next || !streams.has(own)) {
          return;
        }

        next = now + limits.everyMs;

        const { success, output } = safeParse(Packet, text);

        if (!success || output.connection !== tab || output.elapsed <= last) {
          return;
        }

        const capturedAt = opened + output.elapsed;

        if (capturedAt <= now && now - capturedAt < limits.staleMs) {
          last = output.elapsed;
          tell(output.sample, capturedAt);
        }
      },
      leave: (): void => {
        if (streams.delete(own)) {
          tell(null, Date.now());
        }
      },
    };
  };
}
