import type { Page } from "playwright";

export const mousePath =
  "M-100 -200Q-100 -200 -87.5 -187.5Q-75 -175 -62.5 -187.5Q-50 -200 -37.5 -187.5Q-25 -175 -12.5 -162.5L0 -150";

export const keyboardPath = "M0 -200Q0 -200 20 -200Q40 -200 60 -200Q80 -200 80 -180L80 -160";

export async function trace(page: Page, keyboard: boolean, drop: boolean) {
  if (keyboard) {
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Shift+ArrowUp");
    }
  } else {
    await page.mouse.move(512, 166);
  }

  const frames = await page.evaluateHandle(() => {
    const intervals: Array<number> = [];
    let previous: number | undefined;

    function sample(time: number) {
      if (previous !== undefined) {
        intervals.push(Math.round((time - previous) * 10) / 10);
      }

      previous = time;
      id = requestAnimationFrame(sample);
    }

    let id = requestAnimationFrame(sample);

    return () => {
      cancelAnimationFrame(id);

      return intervals;
    };
  });

  const frame = () => page.evaluate(() => new Promise<number>(requestAnimationFrame));
  await frame();

  if (keyboard) {
    await page.keyboard.press("Enter");

    for (const key of ["Shift+ArrowRight", "Shift+ArrowRight", "Shift+ArrowDown"]) {
      await frame();
      await page.keyboard.press(key);
    }

    await page.keyboard.press("Enter");
  } else {
    await page.mouse.down();

    for (const [x, y] of [
      [544, 198],
      [576, 166],
      [608, 198],
      [640, 230],
    ] as const) {
      await frame();

      if (!drop || x !== 576) {
        await page.mouse.move(x, y);
      }
    }

    await page.mouse.up();
  }

  await frame();
  const intervals = await frames.evaluate((finish) => finish());
  await frames.dispose();

  return intervals;
}
