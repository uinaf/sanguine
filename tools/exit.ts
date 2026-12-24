export const exit = { ok: 0, failed: 1, couldNotRun: 2, promiseBroken: 20 } as const;

export class CouldNotRun extends Error {
  override name = CouldNotRun.name;
}

export async function runMain(main: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await main();
  } catch (error) {
    const reason = Error.isError(error) && error.name === CouldNotRun.name ? error.message : error;

    console.error("could not run:", reason);
    process.exitCode = exit.couldNotRun;
  }
}
