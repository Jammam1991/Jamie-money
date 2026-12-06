"use client";

import dynamic from "next/dynamic";

export const MonthlyProfitChart = dynamic(
  () => import("./MonthlyProfitChartImpl").then((m) => m.MonthlyProfitChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
