import { type GenericSchema, type InferOutput, safeParse } from "valibot";

import { Capture, Entry, Indexed, Observation, Slot } from "./evidence.ts";
import { observe } from "./observe.ts";

const tally = () => ({ planned: 0, received: 0, within250ms: 0 });
const group = () => ({ wire: tally(), inside: tally() });

export function check(input: InferOutput<typeof Capture>) {
  const gaps: Array<string> = [];
  const breaks: Array<string> = [];

  const gap = (why: string) => {
    gaps.push(why);
  };

  const broken = (why: string) => {
    breaks.push(why);
  };

  const report = { people: group(), timedFive: group(), agents: group(), all: group() };
  const parsed = safeParse(Capture, input);

  if (!parsed.success) {
    return { code: 2, gaps: ["invalid capture envelope"], breaks, report };
  }

  const data = parsed.output;

  function read<T>(schema: GenericSchema<unknown, T>, rows: Array<unknown>, name: string) {
    const result: Array<T> = [];

    for (const [i, row] of rows.entries()) {
      const value = safeParse(schema, row);

      if (value.success) {
        result.push(value.output);
      } else {
        gap(`invalid ${name} at index ${i}`);
      }
    }

    return result;
  }

  const calls = observe(
    {
      ...data,
      schedule: read(Slot, data.schedule, "slot"),
      events: read(Observation, data.events, "observation"),
      entries: read(Entry, data.entries, "entry"),
      index: read(Indexed, data.index, "index"),
    },
    { gap, broken },
  );

  let missed = false;

  for (const { slot, receipt } of calls) {
    const groups = [report.all, slot.group === "agent" ? report.agents : report.people];

    if (slot.group === "timed") {
      groups.push(report.timedFive);
    }

    const hit = receipt !== undefined && receipt >= slot.dueUs && receipt - slot.dueUs <= 250_000;

    if (!hit) {
      missed = true;
    }

    for (const totals of groups) {
      const row = totals[slot.path];
      row.planned += 1;

      if (receipt !== undefined) {
        row.received += 1;
      }

      if (hit) {
        row.within250ms += 1;
      }
    }
  }

  return { code: breaks.length ? 20 : gaps.length ? 2 : missed ? 1 : 0, gaps, breaks, report };
}
