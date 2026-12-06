"use client";

import dynamic from "next/dynamic";

export const FicoSection = dynamic(
  () => import("./FicoSectionImpl").then((m) => m.FicoSection),
  { ssr: true }
);
