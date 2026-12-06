// The running total that sits beside the "N txns" pill on the transactions
// headers. Only rendered when a narrowing filter is on — with no filters the
// number is just "every transaction ever", which nobody is asking for.
//
// `total` is null when the match set was too large to sum (see SUM_ROW_CAP),
// in which case we show nothing rather than a number that's quietly partial.

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function FilteredTotalBadge({ total }: { total: number | null }) {
  if (total === null) return null;
  return (
    <span
      className={`shrink-0 text-[11px] font-semibold tabular-nums leading-none ${
        total >= 0 ? "text-pos" : "text-neg"
      }`}
      title="Net total of every transaction matching the current filters"
    >
      {total >= 0 ? "+" : "-"}${fmt(Math.abs(total))}
    </span>
  );
}
