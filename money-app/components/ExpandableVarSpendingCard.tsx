"use client";

import dynamic from "next/dynamic";

export type { VarSpendCategory } from "./ExpandableVarSpendingCardImpl";

export const ExpandableVarSpendingCard = dynamic(
  () => import("./ExpandableVarSpendingCardImpl").then((m) => m.ExpandableVarSpendingCard),
  { ssr: true }
);
