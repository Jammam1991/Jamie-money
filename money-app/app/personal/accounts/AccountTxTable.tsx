"use client";

import { useState } from "react";
import type { Tag } from "@/app/personal/transactions/actions";
import { TransactionDetailModal, type ModalTx } from "@/app/personal/transactions/TransactionDetailModal";
import { ReviewedToggle } from "@/app/personal/transactions/ReviewedToggle";
import { cleanPayeeDisplay } from "@/lib/cashflow";
import type { BusinessCategoryOpt } from "@/app/personal/transactions/actions";

export type AccountTx = {
  id: string;
  date: string;
  payee: string;
  amount: number;
  category: string;
  status: string | null;
  reviewed: boolean | null;
  exclusion: boolean;
  usage: string | null;
  account: string;
  notes: string | null;
  is_split?: boolean;
};

type DetailData = {
  tx: ModalTx;
  allTags: Tag[];
  txTags: Tag[];
  accountNames: string[];
  plaidAccountOptions?: { id: string; name: string; label: string }[];
  splitParts?: { id: string; amount: number; category: string | null }[];
  businessCategories?: BusinessCategoryOpt[];
  alreadySentToBusiness?: boolean;
};

function fmtSigned(n: number) {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n >= 0 ? `+$${abs}` : `-$${abs}`;
}

export function AccountTxTable({
  txs,
  categories,
  allTags,
}: {
  txs: AccountTx[];
  categories: string[];
  allTags: Tag[];
}) {
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  async function openTx(tx: AccountTx) {
    setLoading(tx.id);
    try {
      const res = await fetch(`/api/personal/transactions/${tx.id}/detail`);
      if (res.ok) {
        const data: DetailData = await res.json();
        setDetail(data);
      }
    } finally {
      setLoading(null);
    }
  }

  return (
    <>
      <div className="rounded-xl border border-border bg-card overflow-x-auto">
        <table className="w-full text-sm table-fixed">
          <thead>
            <tr className="border-b border-border bg-surface">
              <th className="text-center px-2 py-2.5 text-xs font-semibold text-muted w-8" title="Reviewed">✓</th>
              <th className="text-left px-2 sm:px-4 py-2.5 text-xs font-semibold text-muted w-[80px] sm:w-[90px]">Date</th>
              <th className="text-left px-2 sm:px-4 py-2.5 text-xs font-semibold text-muted">Payee</th>
              <th className="text-left px-2 sm:px-4 py-2.5 text-xs font-semibold text-muted hidden sm:table-cell w-[130px]">Category</th>
              <th className="text-right px-2 sm:px-4 py-2.5 text-xs font-semibold text-muted w-[88px] sm:w-[100px]">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {txs.map((tx) => (
              <tr
                key={tx.id}
                onClick={() => openTx(tx)}
                className="hover:bg-pos/10 cursor-pointer transition-colors group"
              >
                <td className="px-2 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                  <ReviewedToggle id={tx.id} reviewed={tx.reviewed} />
                </td>
                <td className="px-2 sm:px-4 py-2.5 text-muted whitespace-nowrap">
                  {tx.date}
                  {tx.status?.toLowerCase() === "pending" && (
                    <span className="relative group/pending inline-block align-middle">
                      <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 cursor-help" />
                      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-44 rounded-lg bg-inverted px-2 py-1 text-[11px] leading-snug normal-case text-white text-left shadow-lg opacity-0 group-hover/pending:opacity-100 pointer-events-none transition-opacity duration-150 z-50">
                        Pending — the bank hasn&apos;t fully posted this yet, so the amount or date may still change.
                      </span>
                    </span>
                  )}
                </td>
                <td className="px-2 sm:px-4 py-2.5 overflow-hidden" title={tx.payee ?? undefined}>
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-foreground truncate group-hover:text-pos transition-colors text-xs sm:text-sm">
                      {cleanPayeeDisplay(tx.payee)}
                    </span>
                    {tx.is_split && (
                      <span
                        title="Split transaction"
                        className="shrink-0 inline-flex items-center justify-center w-4 h-4 rounded text-[9px] font-bold text-violet-700 bg-violet-100 border border-violet-200"
                      >
                        S
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-2 sm:px-4 py-2.5 text-muted truncate hidden sm:table-cell">
                  {tx.category || <span className="text-faint italic">Uncategorized</span>}
                </td>
                <td className={`px-2 sm:px-4 py-2.5 text-right tabular-nums font-medium whitespace-nowrap text-xs sm:text-sm ${tx.amount < 0 ? "text-foreground" : "text-pos"}`}>
                  {loading === tx.id ? (
                    <span className="inline-block w-4 h-4 rounded-full border-2 border-pos/30 border-t-green-600 animate-spin" />
                  ) : (
                    fmtSigned(tx.amount)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <TransactionDetailModal
          tx={detail.tx}
          categories={categories}
          allTags={detail.allTags}
          txTags={detail.txTags}
          accountNames={detail.accountNames}
          plaidAccountOptions={detail.plaidAccountOptions}
          splitParts={detail.splitParts ?? []}
          businessCategories={detail.businessCategories ?? []}
          alreadySentToBusiness={detail.alreadySentToBusiness ?? false}
          onClose={() => setDetail(null)}
        />
      )}
    </>
  );
}