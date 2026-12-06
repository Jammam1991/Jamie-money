"use client";

import dynamic from "next/dynamic";

export const DebtTrendChart = dynamic(
  () => import("./DebtTrendChartImpl").then((m) => m.DebtTrendChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
