"use client";

import dynamic from "next/dynamic";

export const CashflowTrendChart = dynamic(
  () => import("./CashflowTrendChartImpl").then((m) => m.CashflowTrendChart),
  {
    ssr: false,
    loading: () => <div className="h-[200px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
