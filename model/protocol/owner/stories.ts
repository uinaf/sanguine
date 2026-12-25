import type { SavedStories } from "../case.ts";

/** The shortest story for each missing guard. */
export const ownerStories: SavedStories = {
  "a claim always succeeds": {
    promise: "a story goes round in a circle",
    story: [
      "Bo reaches B, and it claims the canvas",
      "B saves the edit of Bo",
      "A learns that it lost its claim",
      "Ann reaches A, and it claims the canvas",
      "B learns that it lost its claim",
      "Bo reaches B, and it claims the canvas",
    ],
  },
  "a closed address is enough": {
    promise: "a story goes round in a circle",
    story: [
      "Bo reaches B, and it claims the canvas",
      "B saves the edit of Bo",
      "A learns that it lost its claim",
      "Ann reaches A, and it claims the canvas",
      "B learns that it lost its claim",
      "Bo reaches B, and it claims the canvas",
    ],
  },
  "a server takes back what has its name": {
    promise: "a story goes round in a circle",
    story: [
      "Bo reaches A2, and it claims the canvas",
      "A2 saves the edit of Bo",
      "the Stop at B is stored",
      "A learns that it lost its claim",
      "Ann reaches A, and it claims the canvas",
      "A2 learns that it lost its claim",
      "Bo reaches A2, and it claims the canvas",
    ],
  },
  "two Stops take the canvas from each other": {
    promise: "a story goes round in a circle",
    story: [
      "B claims the canvas for a Stop",
      "A learns that it lost its claim",
      "Ann connects to B",
      "Bo connects to B",
      "A claims the canvas for a Stop",
      "B learns that it lost its claim",
      "B claims the canvas for a Stop",
      "Bo connects to B",
      "Ann connects to B",
      "A learns that it lost its claim",
    ],
  },
  "a claim for a Stop runs out before the Stop is stored": {
    promise: "a story goes round in a circle",
    story: [
      "A saves the edit of Ann",
      "B claims the canvas for a Stop",
      "A learns that it lost its claim",
      "Ann connects to B",
      "Bo connects to B",
      "the Stop at B is stored",
      "B saves the edit of Bo",
      "A claims the canvas for a Stop",
      "B learns that it lost its claim",
      "Bo connects to A",
      "the claim of A misses a renewal",
      "the claim of A runs out",
      "Ann reaches B, and it claims the canvas",
      "A learns that it lost its claim",
      "Bo connects to B",
    ],
  },
  "a server that lost its claim takes it back": {
    promise: "a story goes round in a circle",
    story: [
      "B claims the canvas for a Stop",
      "Bo connects to B",
      "the Stop at B is stored",
      "B saves the edit of Bo",
      "A claims the canvas again",
      "B claims the canvas again",
    ],
  },
};
