import { checkSources } from "./check.ts";
import { partCases } from "./fixed-parts.ts";

const { openModel } = await import("../src2/model.ts");
const slow = /client on two|run on two|deleted ids on two/;

const names = Object.keys(partCases).toSorted(
  (a, b) => Number(slow.test(a)) - Number(slow.test(b)),
);

const hits: Array<string> = [];
let failure: any = null;
const by = new Set<string>();

for (const name of names) {
  if (hits.length > 0 && slow.test(name)) {break;}
  try {
    const { found } = checkSources(openModel, [{ tag: "fixed", name }], 1);

    if (found) {
      hits.push(name.replace("snapshot: ", ""));
      by.add(found.by);
      failure ??= found.failure;
    }
  } catch (e: any) {
    hits.push(name + " THREW " + String(e.message).slice(0, 80));
  }
}

console.log(hits.length === 0 ? "NOT SEEN" : `${hits.join(", ")} | ${[...by]} | ${failure?.where}`);
