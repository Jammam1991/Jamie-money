"use client";

// The way out for someone reading the story on a pass.
//
// A signed-in reader gets "← Divorce" and the sidebar; a reader on a pass has
// neither, because the pass reaches the story and nothing else — every one of
// those links would only land on /login. What he does have is the app he came
// from, one step back: the pass is spent over redirects, and redirects replace
// rather than stack, so the entry behind the story is the page he tapped.
export function StoryGuestBack() {
  return (
    <button
      type="button"
      onClick={() => history.back()}
      className="text-xs text-accent hover:underline"
    >
      &larr; Back
    </button>
  );
}
