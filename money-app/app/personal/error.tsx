"use client";

import { AutoRetryError } from "@/components/AutoRetryError";

// Covers every page under /personal (mirrors app/business/error.tsx). Personal
// pages previously had no segment-level boundary, so a transient render error
// (e.g. a momentary Vercel↔Supabase blip on the transactions list) bubbled to
// the root and blanked the whole screen. This keeps the app shell alive and
// auto-recovers from transient blips before showing a manual "Try again" card.
export default function PersonalError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  return <AutoRetryError error={error} reset={reset} retry={unstable_retry} scope="personal" />;
}
