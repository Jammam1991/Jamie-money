// What Ask Claude added for you in one answer (a to-do, a calendar event).
// /api/ask sends these after the answer's text, behind ASK_ACTIONS_MARK, so
// the panel can show a tappable "Added" chip and refresh the page under it.

export const ASK_ACTIONS_MARK = "\x1e";

export type AskAction = {
  kind: "task" | "event";
  title: string;
  /** "Tomorrow at 3 PM", "Tuesday, December 2" — blank for a to-do with no date. */
  when: string;
  /** Where the chip goes: the to-do's details, or the Calendar. */
  href: string;
};

/** Split what /api/ask streamed into the answer text and the things it added. */
export function splitAskStream(raw: string): { text: string; actions: AskAction[] } {
  const at = raw.indexOf(ASK_ACTIONS_MARK);
  if (at === -1) return { text: raw, actions: [] };
  let actions: AskAction[] = [];
  try {
    const parsed: unknown = JSON.parse(raw.slice(at + 1));
    if (Array.isArray(parsed)) actions = parsed as AskAction[];
  } catch { /* still arriving, or cut off */ }
  return { text: raw.slice(0, at), actions };
}
