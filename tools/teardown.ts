import { thisCheckout } from "./checkout.ts";
import { exit, runMain } from "./exit.ts";
import { readRecord, stopLab } from "./lab-process.ts";

await runMain(async () => {
  const checkout = thisCheckout();
  const record = await readRecord(checkout);

  if (record === undefined) {
    console.log("This checkout has nothing running");

    return exit.ok;
  }

  const result = await stopLab(checkout, record);

  console.log(`The lab of this checkout ${result === "stopped" ? "is stopped" : result}`);

  return result === "still running" ? exit.failed : exit.ok;
});
