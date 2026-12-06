"use client";

import dynamic from "next/dynamic";

export const DebtAccountStackedChart = dynamic(
  () => import("./DebtAccountStackedChartImpl").then((m) => m.DebtAccountStackedChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
