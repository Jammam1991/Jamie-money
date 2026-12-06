type Props = {
  title: string;
  subtitle?: string;
  /** Right-aligned actions (buttons, menus). */
  actions?: React.ReactNode;
  /** Right-aligned date-range / filter controls. Rendered next to actions. */
  dateRange?: React.ReactNode;
};

/**
 * Unified page header used across personal + business pages so every page
 * reads as part of the same set: title, optional subtitle, and a right-hand
 * slot for date controls / actions.
 *
 * Separated from the page by space rather than a rule. A divider under every
 * title, on top of cards that already have their own edges, was one horizontal
 * line too many — the whole point of this look is that grouping comes from
 * whitespace, not from drawing more boxes.
 */
export function PageHeader({ title, subtitle, actions, dateRange }: Props) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground truncate">{title}</h1>
        {subtitle && <p className="text-sm text-muted mt-1">{subtitle}</p>}
      </div>
      {(dateRange || actions) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {dateRange}
          {actions}
        </div>
      )}
    </div>
  );
}
