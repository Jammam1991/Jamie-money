"use client";

import dynamic from "next/dynamic";

export type { NewDebtMonthBar, NewDebtAccountRow } from "./NewDebtAddedCardImpl";

export const NewDebtAddedCard = dynamic(
  () => import("./NewDebtAddedCardImpl").then((m) => m.NewDebtAddedCard),
  { ssr: true }
);
