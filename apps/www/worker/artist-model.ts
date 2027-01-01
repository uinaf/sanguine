import { array, looseObject, nullish, object, parseJson, pipe, safeParse, string } from "valibot";

import { artists } from "./limits.ts";
import { type PenStroke, paperSize, readStroke } from "./sketch.ts";

const system = `You draw with a pen on a shared canvas, next to people. You are quick and sure, like somebody who sketches in a notebook.
Answer only with the drawing, one pen stroke per line, and nothing else. A line is:
COLOR ENDS x,y x,y x,y ...
COLOR is white or red. ENDS is open for a line, or closed for an outline that returns to its first point.
For a circle write: COLOR circle x,y r (its middle and its radius). For an ellipse: COLOR circle x,y rx,ry.
x and y are whole numbers from 0 to ${paperSize}. x grows to the right, y grows DOWN. (${paperSize / 2},${paperSize / 2}) is the middle.
A stroke goes smoothly through 2 to 40 points. Gentle turns come out round. A turn sharper than a right angle comes out pointed. For a straight line give only its two ends.
Before each stroke think of the whole picture: big shapes first, then what makes the subject clear, then a few details. Parts that belong together must touch: reuse the same coordinates where they meet.
Use 10 to ${artists.strokes} strokes. Fill most of the ${paperSize} by ${paperSize} area. Draw mostly in white, and use red for one or two accents.`;

const Part = pipe(
  string(),
  parseJson(),
  looseObject({
    choices: array(looseObject({ delta: nullish(object({ content: nullish(string()) })) })),
  }),
);

async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = "";

  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");

    rest = lines.pop() ?? "";
    yield* lines;
  }

  if (rest !== "") {
    yield rest;
  }
}

async function* textOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let rest = "";

  for await (const line of linesOf(body)) {
    const part = safeParse(Part, line.startsWith("data: ") ? line.slice("data: ".length) : "");

    const lines = (
      rest + (part.success ? (part.output.choices[0]?.delta?.content ?? "") : "")
    ).split("\n");

    rest = lines.pop() ?? "";
    yield* lines;
  }

  yield rest;
}

/**
 * One new picture. The model chooses what it is, and the letter keeps it from choosing the same each
 * time. Each stroke comes as soon as the model has written it.
 */
export async function* askForPicture(
  key: string,
  letter: string,
  stopped: AbortSignal,
): AsyncGenerator<PenStroke> {
  const signal = AbortSignal.any([stopped, AbortSignal.timeout(artists.answerMs)]);

  const answer = await fetch(artists.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...{ model: artists.model, stream: true, reasoning_effort: "low", temperature: 0.7 },
      max_tokens: artists.tokens,
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: `Draw something of your own choice: one thing or animal whose name begins with the letter ${letter}. Something cheerful that people recognize at once. Do not write its name.`,
        },
      ],
    }),
    signal,
  });

  if (!answer.ok || answer.body === null) {
    await answer.body?.cancel();
    throw new Error(`the model answered ${answer.status}`);
  }

  let count = 0;

  for await (const line of textOf(answer.body)) {
    const stroke = readStroke(line);

    if (stroke !== undefined) {
      yield stroke;
      count += 1;
    }

    if (count === artists.strokes) {
      return;
    }
  }
}
