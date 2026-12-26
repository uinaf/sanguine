/**
 * What one connection has applied to its own state, and when. A page can have an entry on the wire before
 * its core has applied it, so this is told apart from the position it has received.
 */
export function newApplied() {
  let position = 0;
  const history: Array<{ readonly position: number; readonly at: number }> = [];
  const waiting: Array<{ readonly position: number; readonly act: (at: number) => void }> = [];

  const whenAt = (wanted: number): number | undefined =>
    history.find((each) => each.position >= wanted)?.at;

  return {
    position: () => position,
    advance: (next: number): void => {
      if (next <= position) {
        return;
      }

      position = next;
      history.push({ position: next, at: Date.now() });

      for (const each of [...waiting]) {
        if (each.position <= next) {
          waiting.splice(waiting.indexOf(each), 1);
          each.act(whenAt(each.position) ?? Date.now());
        }
      }
    },
    restart: (next: number): void => {
      position = next;
      history.length = 0;
      history.push({ position: next, at: Date.now() });
      waiting.length = 0;
    },
    when: (wanted: number, act: (at: number) => void): void => {
      const at = whenAt(wanted);

      if (at !== undefined) {
        act(at);
      } else {
        waiting.push({ position: wanted, act });
      }
    },
  };
}
