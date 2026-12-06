"use client";

import dynamic from "next/dynamic";

// recharts is heavy (~330 KB). Load it in a separate, client-only chunk so it
// stays out of every dashboard route's main bundle.
export const DebtScopeChart = dynamic(
  () => import("./DebtScopeChartImpl").then((m) => m.DebtScopeChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
