"use client";

import { AutoRetryError } from "@/components/AutoRetryError";

// The safety net for every page without its own error boundary: Bill Pay,
// Settings, Projects, Email, Legal, Day, Notifications and the rest. Before
// 2026-12-05 only Personal, Business and Global had one, so a crash anywhere
// else replaced the whole app with the bare error screen, with no automatic
// retry and no "Try again".
export default function AppError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  return <AutoRetryError error={error} reset={reset} retry={unstable_retry} scope="app" />;
}
