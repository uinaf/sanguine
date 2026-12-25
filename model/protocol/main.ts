import { parseArgs } from "node:util";

import { differenceOf } from "./case.ts";
import { dragsCases } from "./drags/cases.ts";
import { snapshotsCases } from "./snapshots/cases.ts";
import { leaseCases } from "./lease/cases.ts";
import { logsCases } from "./logs/cases.ts";
import { ownerCases } from "./owner/cases.ts";
import { readersCases } from "./readers/cases.ts";
import { roomCases } from "./room/cases.ts";
import { sendingCases } from "./sending/cases.ts";

const usage = `node model/protocol/main.ts [options]

  --wide          also run the cases that take minutes. They need --max-old-space-size=11000
  --only <text>   only the cases with this text in "room: name", "logs: name", "snapshots: name", "owner: name", "lease: name", "readers: name", "sending: name" or "drags: name"
  --list          print the names and run nothing

It exits with 0 when every case ends as expected, 1 when one does not, and 2 when it could not run.`;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const run = (): number => {
  const { values } = parseArgs({
    options: {
      wide: { type: "boolean", default: false },
      only: { type: "string", default: "" },
      list: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    say(usage);

    return 0;
  }

  const chosen = [
    ...roomCases.map((each) => ({ ...each, name: `room: ${each.name}` })),
    ...logsCases.map((each) => ({ ...each, name: `logs: ${each.name}` })),
    ...snapshotsCases.map((each) => ({ ...each, name: `snapshots: ${each.name}` })),
    ...ownerCases.map((each) => ({ ...each, name: `owner: ${each.name}` })),
    ...leaseCases.map((each) => ({ ...each, name: `lease: ${each.name}` })),
    ...readersCases.map((each) => ({ ...each, name: `readers: ${each.name}` })),
    ...sendingCases.map((each) => ({ ...each, name: `sending: ${each.name}` })),
    ...dragsCases.map((each) => ({ ...each, name: `drags: ${each.name}` })),
  ].filter(({ name, isWide }) => name.includes(values.only) && (values.wide || !isWide));

  if (chosen.length === 0) {
    throw new Error("no case has this name. A wide case also needs --wide");
  }

  if (values.list) {
    say(chosen.map(({ name }) => name).join("\n"));

    return 0;
  }

  let differences = 0;

  for (const each of chosen) {
    const start = performance.now();
    const outcome = each.run();
    const difference = differenceOf(each, outcome);
    const seconds = ((performance.now() - start) / 1000).toFixed(1);

    if (difference !== null) {
      differences += 1;
      say(`WRONG  ${each.name}: ${difference}`);
    } else if (outcome.tag === "holds") {
      say(`holds  ${each.name}: ${outcome.states} states in ${seconds} s`);
    } else if (outcome.tag === "breaks") {
      say(`breaks ${each.name}: ${outcome.promises.join(", ")}`);
    }
  }

  say(
    differences === 0
      ? `All ${chosen.length} cases ended as expected`
      : `${differences} of ${chosen.length} cases did not end as expected`,
  );

  return differences === 0 ? 0 : 1;
};

try {
  process.exitCode = run();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
