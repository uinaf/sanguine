import { parseArgs } from "node:util";

import { differenceOf } from "./case.ts";
import { filesCases } from "./files/cases.ts";
import { snapshotsCases } from "./snapshots/cases.ts";
import { leaseCases } from "./lease/cases.ts";
import { logsCases } from "./logs/cases.ts";
import { ownerCases } from "./owner/cases.ts";
import { recoveryCases } from "./recovery/cases.ts";
import { removalCases } from "./removal/cases.ts";
import { resendCases } from "./resend/cases.ts";
import { roomCases } from "./room/cases.ts";
import { sleepCases } from "./sleep/cases.ts";

const usage = `node model/protocol/main.ts [options]

  --wide          also run the cases that take minutes. They need --max-old-space-size=11000
  --only <text>   only the cases with this text in "room: name", "logs: name", "snapshots: name", "owner: name", "lease: name", "resend: name", "sleep: name", "files: name", "recovery: name" or "removal: name"
  --part <n>/2    only every second case, from the first or from the second one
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
      part: { type: "string" },
      list: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    say(usage);

    return 0;
  }

  if (values.part !== undefined && values.part !== "1/2" && values.part !== "2/2") {
    throw new Error("--part is 1/2 or 2/2");
  }

  const isInPart = (at: number): boolean =>
    values.part === undefined || at % 2 === (values.part === "1/2" ? 0 : 1);

  const chosen = [
    ...roomCases.map((each) => ({ ...each, name: `room: ${each.name}` })),
    ...logsCases.map((each) => ({ ...each, name: `logs: ${each.name}` })),
    ...snapshotsCases.map((each) => ({ ...each, name: `snapshots: ${each.name}` })),
    ...ownerCases.map((each) => ({ ...each, name: `owner: ${each.name}` })),
    ...leaseCases.map((each) => ({ ...each, name: `lease: ${each.name}` })),
    ...resendCases.map((each) => ({ ...each, name: `resend: ${each.name}` })),
    ...sleepCases.map((each) => ({ ...each, name: `sleep: ${each.name}` })),
    ...filesCases.map((each) => ({ ...each, name: `files: ${each.name}` })),
    ...recoveryCases.map((each) => ({ ...each, name: `recovery: ${each.name}` })),
    ...removalCases.map((each) => ({ ...each, name: `removal: ${each.name}` })),
  ]
    .filter(({ name, isWide }) => name.includes(values.only) && (values.wide || !isWide))
    .filter((_, at) => isInPart(at));

  if (chosen.length === 0) {
    throw new Error("no case has this name, or this part has none. A wide case also needs --wide");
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
