"use client";

import { AutoRetryError } from "@/components/AutoRetryError";

// Personal Cash Flow's own boundary. Uses the shared AutoRetryError (same as
// /business, whose Cash Flow page falls under app/business/error.tsx) so a
// dropped connection or transient blip recovers on its own before the manual
// "Try again" card appears.
export default function CashflowError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  return (
    <AutoRetryError
      error={error}
      reset={reset}
      retry={unstable_retry}
      scope="cashflow"
      title="Cash Flow couldn't load"
    />
  );
}
