import Link from "next/link";

/**
 * One on/off button for the debt pages: "Include cars", "Include TD Bank
 * loans". Filled in = those loans are counted; outlined = they're left out.
 * A tap flips it.
 *
 * A plain link, not a button: the page works out both destinations on the
 * server, so a tap lands even before the page has finished loading on an
 * iPhone (an onClick handler is dead until then). `scroll={false}` keeps you
 * where you are, so you can flip it while looking at the chart.
 */
export function IncludeToggle({
  label,
  included,
  includeHref,
  excludeHref,
  title,
}: {
  label: string;
  included: boolean;
  includeHref: string;
  excludeHref: string;
  title?: string;
}) {
  return (
    <Link
      href={included ? excludeHref : includeHref}
      scroll={false}
      prefetch={false}
      aria-pressed={included}
      title={title}
      className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
        included
          ? "bg-accent border-accent text-white shadow-sm"
          : "border-border text-muted hover:text-foreground hover:bg-foreground/5"
      }`}
    >
      {label}
    </Link>
  );
}

/**
 * "Include cars" for the debt pages. Off takes every car loan out of the
 * page: totals, the breakdown bar, the Debt over time chart and the account
 * list.
 */
export function CarLoansToggle({
  hidden,
  includeHref,
  excludeHref,
}: {
  hidden: boolean;
  includeHref: string;
  excludeHref: string;
}) {
  return (
    <IncludeToggle
      label="Include cars"
      included={!hidden}
      includeHref={includeHref}
      excludeHref={excludeHref}
      title="Count car loans in the totals and charts on this page"
    />
  );
}

/**
 * "Include TD Bank loans" for the debt pages — the Lennon Court mortgage and
 * its deferred balance. Off takes them out of every figure on the page, the
 * same way "Include cars" does.
 */
export function TdLoansToggle({
  hidden,
  includeHref,
  excludeHref,
}: {
  hidden: boolean;
  includeHref: string;
  excludeHref: string;
}) {
  return (
    <IncludeToggle
      label="Include TD Bank loans"
      included={!hidden}
      includeHref={includeHref}
      excludeHref={excludeHref}
      title="Count the TD Bank mortgage loans in the totals and charts on this page"
    />
  );
}
