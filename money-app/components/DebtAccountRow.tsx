"use client";

import dynamic from "next/dynamic";

export const DebtAccountRow = dynamic(
  () => import("./DebtAccountRowImpl").then((m) => m.DebtAccountRow),
  { ssr: true }
);
