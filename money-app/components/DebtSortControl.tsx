import Link from "next/link";
import { DEBT_SORTS, type DebtSort } from "@/lib/debt";

export function DebtSortControl({
  baseHref,
  active,
}: {
  baseHref: string;
  active: DebtSort;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-faint mr-1">
        Sort
      </span>
      {DEBT_SORTS.map((s) => {
        const isActive = s.value === active;
        return (
          <Link
            key={s.value}
            // baseHref may already carry other settings (?scope=, ?cars=);
            // appending a second "?" folded sort into the previous value.
            href={`${baseHref}${baseHref.includes("?") ? "&" : "?"}sort=${s.value}`}
            scroll={false}
            className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
              isActive
                ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                : "bg-card text-muted border-border hover:bg-surface"
            }`}
            title={s.hint}
          >
            {s.label}
          </Link>
        );
      })}
    </div>
  );
}