"use client";

import dynamic from "next/dynamic";

export type { BizDebtAccountRow } from "./BoxingRxDebtCardImpl";

export const BoxingRxDebtCard = dynamic(
  () => import("./BoxingRxDebtCardImpl").then((m) => m.BoxingRxDebtCard),
  { ssr: true }
);
