import type { EditResult } from "@sanguine.build/client/canvas";
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

type Watch = (
  edit: Promise<EditResult<unknown> | { readonly status: "saved" }>,
  restore?: () => boolean,
) => () => void;

const Problems = createContext<Watch | null>(null);

/** An edit with no id has no copy in useUnsaved. */
export function KeepInput({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState<{ attempt: number; message: string } | null>(null);
  const last = useRef(0);

  const watch: Watch = (edit, restore) => {
    const attempt = ++last.current;
    setProblem(null);

    const failed = (message: string) => {
      if (restore ? restore() : attempt === last.current) {
        setProblem({ attempt, message });
      }
    };

    edit.then(
      (answer) => {
        if (answer.status !== "saved" && answer.id === null) {
          failed(`${answer.message} ${answer.next}`);
        }
      },
      (error: unknown) => {
        failed("Check the canvas before trying again.");
        reportError(error);
      },
    );

    return () => setProblem((current) => (current?.attempt === attempt ? null : current));
  };

  return (
    <Problems value={watch}>
      {problem !== null && <p role="alert">{problem.message}</p>}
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
  const clear = useRef<(() => void) | null>(null);
  const [needsRetry, setNeedsRetry] = useState(false);

  const change = (value: string | null) => {
    clear.current?.();
    clear.current = null;
    setNeedsRetry(false);
    version.current += 1;
    setDraft(value);
  };

  const save = (retry = false) => {
    if (draft === null || (needsRetry && !retry && draft.trim() !== saved)) {
      return;
    }

    const title = draft.trim();
    change(null);

    if (title === "" || title === saved) {
      return;
    }

    const submitted = version.current;
    clear.current = watch(edit(title), () => {
      if (submitted !== version.current) {
        return false;
      }

      setNeedsRetry(true);
      setDraft(draft);

      return true;
    });
  };

  return { value: draft ?? saved, change, save, needsRetry };
}
