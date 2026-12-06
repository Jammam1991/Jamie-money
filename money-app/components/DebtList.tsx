import Link from "next/link";
import {
  DEBT_SECTIONS,
  DEBT_TYPE_COLOR,
  DEBT_TYPE_LABEL,
  fmtMoney,
  type DebtAccount,
} from "@/lib/debt";
import type { Person } from "@/lib/person";
import { ReopenDebtListButton } from "@/components/DebtListRowActions";
import { jamieBusinessDebtShare } from "@/lib/business-debt-split";
import { DebtAccountRow } from "@/components/DebtAccountRow";

// Name-based defaults so sections appear even before DB section values are set.
// DB `section` field overrides these when set.
function resolveSection(account: DebtAccount, person: Person, isGlobal: boolean): string {
  // Legal-toggle accounts (co-signed, pulled in from another profile's scope)
  // get their own section regardless of type, so they stay visually separate
  // from the viewer's own debt.
  if (account.legalOnly) return "Co-signed";
  // Business scope always gets its own section
  if (account.scope === "business") return "Business";
  // Lennon scope (rental property) → Lennon Court
  if (account.scope === "lennon") return "Lennon Court";
  // In joint or global view, give Jamie her own section instead of mixing into Personal
  if ((isGlobal || person === "joint") && account.scope === "jamie") return "Jamie";
  if (account.section) return account.section;
  const n = account.name.toLowerCase();
  if (n.includes("td bank") || n.includes("home equity") || n.includes("birkshire") || n.includes("berkshire") || n.includes("beacon") || n.includes("heloc")) {
    return "Lennon Court";
  }
  if (
    n.includes("kinecta") ||
    n.includes("keybank") ||
    n.includes("capital one") ||
    n.includes("sofi") ||
    n.includes("us bank")
  ) {
    return "Personal Loans (Business Use)";
  }
  return "Personal";
}

function ClosedAccountRow({
  account,
  baseHref,
  readOnly,
}: {
  account: DebtAccount;
  baseHref: string;
  readOnly: boolean;
}) {
  const a = account;
  return (
    <li className="group/closed flex items-center hover:bg-surface transition-colors">
      <Link
        href={`${baseHref}/${encodeURIComponent(a.id)}`}
        className="flex-1 flex items-center gap-3 px-4 sm:px-5 py-3 min-w-0"
      >
        <span
          className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[a.type]} opacity-30`}
          aria-hidden
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-faint truncate line-through">{a.name}</p>
          <p className="text-[11px] text-faint truncate">
            {DEBT_TYPE_LABEL[a.type]} · closed
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-sm font-semibold text-faint tabular-nums">
            {fmtMoney(a.balance, { decimals: 0 })}
          </p>
        </div>
      </Link>
      {!readOnly && <div className="pr-3 sm:pr-4 shrink-0">
        <ReopenDebtListButton accountId={a.id} />
      </div>}
    </li>
  );
}

type HistoryPoint = { date: string; balance: number };

function SectionCard({
  title,
  accounts,
  baseHref,
  grandTotal,
  accountHistoryMap,
}: {
  title: string;
  accounts: DebtAccount[];
  baseHref: string;
  grandTotal: number;
  accountHistoryMap: Record<string, HistoryPoint[]>;
}) {
  const total = accounts.reduce((sum, a) => sum + (a.balance ?? 0), 0);
  const pct = grandTotal > 0 ? Math.round((total / grandTotal) * 100) : 0;
  return (
    <div>
      <h2 className="text-sm font-bold text-foreground px-1 mb-2 flex items-center justify-between">
        <span>{title}</span>
        <span className="flex items-center gap-2">
          <span className="text-xs font-medium text-faint tabular-nums">{pct}%</span>
          <span className="font-semibold tabular-nums">{fmtMoney(total, { decimals: 0 })}</span>
        </span>
      </h2>
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <ul className="divide-y divide-border">
          {accounts.map((a) => (
            <DebtAccountRow
              key={a.id}
              account={a}
              baseHref={baseHref}
              history={accountHistoryMap[a.id] ?? []}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function PersonalDebtForBusinessSection({
  businessAccounts,
  dueToChris,
}: {
  businessAccounts: DebtAccount[];
  dueToChris: number;
}) {
  const split = jamieBusinessDebtShare(businessAccounts, dueToChris);

  // Jamie owes half of what the gym cost all in; what he already guarantees
  // comes off that, so only the remainder lands on the personal debt.
  const rows = [
    { label: "The gym's own debt", amount: split.directBusinessDebt },
    { label: "Personal debt used for the business", amount: split.personalUsedForBusiness },
    { label: "What the gym cost, all in", amount: split.combined },
    { label: "Jamie's half (50%)", amount: split.jamieHalf },
    { label: "Less business debt he guarantees", amount: -split.jamieAlreadyCarries },
  ];

  return (
    <details className="group/details">
      <summary className="cursor-pointer list-none select-none flex items-center justify-between px-1 mb-2">
        <span className="text-sm font-bold text-foreground flex items-center gap-2">
          <svg
            className="w-3.5 h-3.5 transition-transform group-open/details:rotate-90"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          Jamie&apos;s share of personal debt used for business
        </span>
        <span className="font-semibold tabular-nums text-foreground">
          {fmtMoney(split.jamieOnPersonal, { decimals: 0 })}
        </span>
      </summary>
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mt-2">
        <div className="divide-y divide-border">
          {rows.map((row, idx) => (
            <div
              key={idx}
              className="px-4 sm:px-5 py-3 flex items-center justify-between hover:bg-surface transition-colors"
            >
              <span className="text-sm text-foreground">{row.label}</span>
              <span className="text-sm font-semibold tabular-nums text-foreground">
                {row.amount < 0 ? "−" : ""}
                {fmtMoney(Math.abs(row.amount), { decimals: 0 })}
              </span>
            </div>
          ))}
        </div>
        <div className="px-4 sm:px-5 py-3 bg-surface font-semibold flex items-center justify-between text-foreground">
          <span className="text-sm">Jamie owes on the personal debt</span>
          <span className="tabular-nums">
            {fmtMoney(split.jamieOnPersonal, { decimals: 0 })}
          </span>
        </div>
        <div className="px-4 sm:px-5 py-3 border-t border-border">
          <p className="text-xs text-muted leading-snug">
            He pays the {fmtMoney(split.jamieGuaranteed, { decimals: 0 })} of
            business debt he personally guarantees — the rest of his half comes
            out of the personal debt. That personal debt is already counted in
            your totals above, so it is not added again.
            {split.chrisGuaranteed > 0 && (
              <>
                {" "}
                The other{" "}
                {fmtMoney(split.chrisGuaranteed, { decimals: 0 })} of business
                debt is guaranteed by you, so it counts on your side.
              </>
            )}
            {split.unassignedGuarantee > 0 && (
              <>
                {" "}
                {fmtMoney(split.unassignedGuarantee, { decimals: 0 })} has no
                guarantor recorded and is split evenly until one is set.
              </>
            )}
          </p>
        </div>
      </div>
    </details>
  );
}

function ClosedAccountsSection({
  accounts,
  baseHref,
  readOnly,
}: {
  accounts: DebtAccount[];
  baseHref: string;
  readOnly: boolean;
}) {
  if (accounts.length === 0) return null;
  return (
    <details className="group/details">
      <summary className="cursor-pointer list-none select-none flex items-center justify-between px-1 mb-2">
        <span className="text-sm font-bold text-faint flex items-center gap-2">
          <svg
            className="w-3.5 h-3.5 transition-transform group-open/details:rotate-90"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          Closed accounts
        </span>
        <span className="text-xs font-medium text-faint bg-surface px-2 py-0.5 rounded-full tabular-nums">
          {accounts.length}
        </span>
      </summary>
      <div className="bg-card rounded-2xl border border-dashed border-border overflow-hidden">
        <ul className="divide-y divide-border">
          {accounts.map((a) => (
            <ClosedAccountRow key={a.id} account={a} baseHref={baseHref} readOnly={readOnly} />
          ))}
        </ul>
      </div>
    </details>
  );
}

export function DebtList({
  accounts,
  closedAccounts = [],
  baseHref,
  person = "chris",
  isGlobal = false,
  accountHistoryMap = {},
  dueToChris = 0,
  readOnly = false,
}: {
  accounts: DebtAccount[];
  closedAccounts?: DebtAccount[];
  baseHref: string;
  person?: Person;
  isGlobal?: boolean;
  accountHistoryMap?: Record<string, HistoryPoint[]>;
  /** Live `Due to Chris` net from loadDueToChris(). 0 falls back to the last
   *  known good figure rather than handing Jamie half the gym for free. */
  dueToChris?: number;
  /** Hide "Reopen" on closed accounts — a lawyer's view. */
  readOnly?: boolean;
}) {
  if (accounts.length === 0 && closedAccounts.length === 0) {
    return (
      <div className="bg-card rounded-2xl border border-dashed border-border p-8 text-center">
        <p className="text-sm font-semibold text-foreground">No debt accounts yet</p>
        <p className="text-xs text-muted mt-1">
          Add a credit card, loan, or mortgage to start tracking.
        </p>
      </div>
    );
  }

  // Group by section; name-based defaults apply when DB section is unset
  const grouped = new Map<string, DebtAccount[]>();
  for (const a of accounts) {
    const key = resolveSection(a, person, isGlobal);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(a);
  }

  const grandTotal = accounts.reduce((sum, a) => sum + (a.balance ?? 0), 0);

  // Known sections first, then Business, then extras, then Personal, then Jamie last
  const orderedKeys: string[] = [
    ...DEBT_SECTIONS.filter((s) => grouped.has(s)),
    ...(grouped.has("Business") ? ["Business"] : []),
    ...Array.from(grouped.keys()).filter(
      (k) => k !== "Personal" && k !== "Jamie" && k !== "Business" && !(DEBT_SECTIONS as readonly string[]).includes(k),
    ),
    ...(grouped.has("Personal") ? ["Personal"] : []),
    ...(grouped.has("Jamie") ? ["Jamie"] : []),
  ];

  return (
    <div className="space-y-5">
      {orderedKeys.map((key) => (
        <SectionCard
          key={key}
          title={key}
          accounts={grouped.get(key)!}
          baseHref={baseHref}
          grandTotal={grandTotal}
          accountHistoryMap={accountHistoryMap}
        />
      ))}
      {grouped.has("Business") && (
        <PersonalDebtForBusinessSection
          businessAccounts={grouped.get("Business")!}
          dueToChris={dueToChris}
        />
      )}
      <ClosedAccountsSection accounts={closedAccounts} baseHref={baseHref} readOnly={readOnly} />
    </div>
  );
}