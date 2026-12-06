// Plain label/href data for the Personal and Business sidebars, kept in sync
// with PERSONAL_NAV / BUSINESS_NAV in components/Sidebar.tsx (which also
// attaches icons). This file has no "use client" directive so Server
// Components (e.g. app/settings/pages/page.tsx) can import it directly —
// importing plain data from a "use client" file breaks across that boundary.
export type NavItemRef = { label: string; href: string };

export const PERSONAL_NAV_ITEMS: NavItemRef[] = [
  { label: "Overview", href: "/personal" },
  { label: "Transactions", href: "/personal/transactions" },
  { label: "Categories", href: "/personal/categories" },
  { label: "Statement Analyzer", href: "/personal/statement-analyzer" },
  { label: "Reconcile", href: "/personal/reconcile" },
  { label: "Accounts", href: "/personal/accounts" },
  { label: "Budget", href: "/personal/budget" },
  { label: "Cash Flow", href: "/personal/cashflow" },
  { label: "Bill Pay", href: "/bills" },
  { label: "Recurring", href: "/personal/recurring" },
  { label: "Benefits", href: "/personal/benefits" },
  { label: "Debt", href: "/personal/debt" },
  { label: "Credit Report", href: "/personal/fico" },
  { label: "Pay & Income", href: "/personal/paychecks" },
  { label: "Tax Center", href: "/personal/tax" },
  { label: "Reports", href: "/personal/reports" },
  { label: "Contracts", href: "/projects/contracts" },
  { label: "Estate", href: "/projects/estate" },
  { label: "Health", href: "/projects/health" },
];

// Personal-only copy: no Business sidebar.
export const BUSINESS_NAV_ITEMS: NavItemRef[] = [];
