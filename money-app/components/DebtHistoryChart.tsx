"use client";

import dynamic from "next/dynamic";

export const DebtHistoryChart = dynamic(
  () => import("./DebtHistoryChartImpl").then((m) => m.DebtHistoryChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
