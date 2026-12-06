"use client";

import dynamic from "next/dynamic";

export type { ContribPoint, ContribTxn } from "./BoxingRxContribCardImpl";

// Card text/totals still render on the server (ssr:true); only the heavy
// recharts code is split into its own client chunk.
export const BoxingRxContribCard = dynamic(
  () => import("./BoxingRxContribCardImpl").then((m) => m.BoxingRxContribCard),
  { ssr: true }
);
