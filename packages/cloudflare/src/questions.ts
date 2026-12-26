import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";

import { mostAnswersOnTheWay } from "./budget.ts";

type Way = Pick<WebSocket, "bufferedAmount"> & { readonly send: (answer: string) => void };

/** Answers the texts of one page. It gives the reason when the connection has to end. */
export function openQuestions(way: Way): (text: string) => string | undefined {
  let onTheWay = 0;

  return (text) => {
    if (text !== quietQuestion) {
      return "not a question";
    }

    onTheWay = way.bufferedAmount === 0 ? 1 : onTheWay + 1;

    if (onTheWay > mostAnswersOnTheWay) {
      return "too many questions without reading";
    }

    way.send(quietAnswer);

    return undefined;
  };
}
