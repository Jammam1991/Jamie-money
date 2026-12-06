"use client";

import dynamic from "next/dynamic";

export const NetWorthChart = dynamic(
  () => import("./NetWorthChartImpl").then((m) => m.NetWorthChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-foreground/5" />,
  }
);
