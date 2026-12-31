import { openTeamHost } from "../src/team.ts";
import { complain, tell, tellTime } from "../src/words.ts";

const [file = "", ...secrets] = process.argv.slice(2);
const [first = "", ...others] = secrets;

try {
  await openTeamHost({
    ...{ file, report: tell, note: tellTime },
    access: { secrets: [first, ...others] },
  });
} catch (error) {
  complain(Error.isError(error) ? error.message : String(error));
  process.exitCode = 1;
}
