"use client";

import dynamic from "next/dynamic";

export const JamieSpendingCard = dynamic(
  () => import("./JamieSpendingCardImpl").then((m) => m.JamieSpendingCard),
  { ssr: true }
);
