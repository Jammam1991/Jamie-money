"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveRefinancePlanBook } from "@/lib/refinance-plan-actions";
import type { PlanBook } from "@/lib/refinance-plan";

export type SaveState = "idle" | "saving" | "saved" | "error";

/** How long to wait after the last edit before writing the plans. */
const SAVE_DEBOUNCE_MS = 900;

/**
 * Saves the whole set of payoff plans a beat after the last edit, so plans
 * follow you between phone and laptop without a write on every keystroke.
 *
 * Also saves right away when the screen goes away (switching between the
 * simple and detailed planner) or the app is put in the background, so an
 * edit made in the last second isn't lost.
 */
export function usePlanBookAutosave(book: PlanBook, initialBook: PlanBook) {
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedJson] = useState(() => JSON.stringify(initialBook));
  const savedJsonRef = useRef(savedJson);
  const bookRef = useRef(book);

  const flush = useCallback(async () => {
    const current = bookRef.current;
    const json = JSON.stringify(current);
    if (json === savedJsonRef.current) return;
    setSaveState("saving");
    try {
      const res = await saveRefinancePlanBook(current);
      if (res.error) {
        setSaveState("error");
        return;
      }
      savedJsonRef.current = json;
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, []);

  useEffect(() => {
    bookRef.current = book;
    if (JSON.stringify(book) === savedJsonRef.current) return;
    const timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [book, flush]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  return { saveState, flush };
}
