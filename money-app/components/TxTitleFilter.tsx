"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { TxSummaryHover, type TxSummaryRow } from "./TxSummaryHover";
import { titleFilterTerm } from "@/lib/cashflow";

// Wraps a transaction title so clicking it filters the current list down to
// other transactions with a similar payee, via the page's existing `q`
// search param. Keeps the hover-popup behavior of TxSummaryHover intact.
export function TxTitleFilter({
  payee,
  title,
  rows,
  badges,
  align = "left",
  showPopup = true,
  detailHref,
  children,
}: {
  payee: string | null;
  title: string;
  rows: TxSummaryRow[];
  badges?: string[];
  align?: "left" | "right";
  showPopup?: boolean;
  // When provided, tapping the payee navigates to the detail page instead of
  // filtering the list by payee.
  detailHref?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function handleClick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (detailHref) {
      router.push(detailHref, { scroll: false });
      return;
    }
    const term = titleFilterTerm(payee);
    if (!term) return;
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (!params.has("q")) {
      try {
        sessionStorage.setItem(`txScroll:${pathname}`, String(window.scrollY));
      } catch {}
    }
    params.set("q", term);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  if (!showPopup || detailHref) {
    return (
      <span
        onClick={handleClick}
        className="cursor-pointer hover:underline decoration-dotted underline-offset-2"
      >
        {children}
      </span>
    );
  }

  return (
    <TxSummaryHover
      title={title}
      rows={rows}
      badges={badges}
      align={align}
      className="cursor-pointer hover:underline decoration-dotted underline-offset-2"
      onClick={handleClick}
    >
      {children}
    </TxSummaryHover>
  );
}
