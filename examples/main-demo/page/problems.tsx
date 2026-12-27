import type { EditResult } from "@sanguine.build/client/canvas";
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

type Watch = (edit: Promise<EditResult<unknown>>, restore?: () => void) => void;

const Problems = createContext<Watch | null>(null);

/** An edit with no id has no copy in useUnsaved. */
export function KeepInput({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  const last = useRef(0);

  const watch: Watch = (edit, restore) => {
    const attempt = ++last.current;
    setProblem(null);

    const failed = (message: string) => {
      restore?.();

      if (attempt === last.current) {
        setProblem(message);
      }
    };

    edit.then(
      (answer) => {
        if (answer.status !== "saved" && answer.id === null) {
          failed(`${answer.message} ${answer.next}`);
        }
      },
      (error: unknown) => {
        failed("This change was not saved. Try again.");
        reportError(error);
      },
    );
  };

  return (
    <Problems value={watch}>
      {problem !== null && <p role="alert">{problem}</p>}
      {children}
    </Problems>
  );
}

export function useWatchEdit(): Watch {
  const watch = useContext(Problems);

  if (watch === null) {
    throw new Error("Put KeepInput around the canvas");
  }

  return watch;
}

export function useTitle(saved: string, edit: (title: string) => Promise<EditResult<unknown>>) {
  const watch = useWatchEdit();
  const [draft, setDraft] = useState<string | null>(null);
  const version = useRef(0);

  const change = (value: string | null) => {
    version.current += 1;
    setDraft(value);
  };

  const save = () => {
    if (draft === null) {
      return;
    }

    const title = draft.trim();
    setDraft(null);

    if (title === "" || title === saved) {
      return;
    }

    const submitted = version.current;
    watch(edit(title), () => {
      if (submitted === version.current) {
        change(draft);
      }
    });
  };

  return { value: draft ?? saved, change, save };
}
