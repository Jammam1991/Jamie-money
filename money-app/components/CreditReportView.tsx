import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import type { Person } from "@/lib/person";
import {
  isDebtScope,
  isDebtType,
  scopesForPerson,
  type DebtAccount,
  type FicoEntry,
} from "@/lib/debt";
import { FicoSection } from "@/components/FicoSection";
import { CreditReportUploadModal } from "@/components/CreditReportUploadModal";
import { CreditAccountList } from "@/components/CreditAccountList";
import {
  CreditReportOverview,
  type ReportSnapshot,
} from "@/components/CreditReportOverview";
import { DebtToIncomeCalculator } from "@/components/DebtToIncomeCalculator";
import { todayLocalISO } from "@/lib/date-utils";
import { creditReminderState, creditReportNames } from "@/lib/credit-report-reminder";
import { CreditReminderNote } from "@/components/CreditReminderNote";
import type {
  CreditInquiry,
  CreditSummary,
  NegativeItem,
  ReportAccount,
  ScoreReasons,
} from "@/lib/credit-score-factors";

/**
 * The Credit Report page body, shared by /personal/fico and /global/fico.
 *
 * `person` decides whose report shows: "chris" or "jamie" shows just that
 * person, "all" shows both. The Personal side passes its profile; the Global
 * side maps its Everything / Chris only / Jamie only pick onto the same values,
 * so "Jamie only" shows exactly what the Personal "Jamie" profile shows.
 */
export async function CreditReportView({
  person: profile,
  viewingLabel,
}: {
  person: Person;
  viewingLabel: string;
}) {
  // Personal and Rental are Chris's own views (the Personal page's Credit score
  // card shows his score on both), so they show Chris's full report rather than
  // an empty "no credit report data" page.
  const person: Person = profile === "combined" || profile === "lennon" ? "chris" : profile;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Whose report is still missing this month (same rule as the sidebar badge),
  // and whether that reminder is snoozed / marked done. Both people, whatever
  // this view shows — the reminder is for the pair.
  const today = todayLocalISO();
  const reminderP = creditReminderState(supabase, user.id, today).catch(() => ({
    missing: [],
    hold: null,
    resumed: null,
  }));

  const ficoPersons =
    person === "joint" || person === "all"
      ? (["chris", "jamie"] as const)
      : ([person] as const);

  const ficoQueries = ficoPersons.map((p) =>
    supabase
      .from("fico_history")
      .select(
        "id, person, date, score, note, reasons, negatives, summary, inquiries, accounts_snapshot",
      )
      .eq("user_id", user.id)
      .eq("person", p)
      .order("date", { ascending: false })
      .limit(24),
  );

  const [{ data: accountData }, { data: debtHistData }, ...ficoResults] = await Promise.all([
    // Include ALL scopes (including lennon) so the credit-report matcher can
    // recognize LC mortgages as existing accounts and not offer to re-add them.
    supabase
      .from("debt_accounts")
      .select(
        "id, scope, name, type, balance, interest_rate, rate_type, intro_rate, intro_rate_expires, min_monthly_payment, opened_date, notes, plaid_account_id, section, credit_report_day, term_months",
      )
      .eq("user_id", user.id),
    fetchAllRows((from, to) =>
      supabase
        .from("debt_history")
        .select("account_id, date, balance, missed_payment, note")
        .eq("user_id", user.id)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    ...ficoQueries,
  ]);

  const accounts: DebtAccount[] = ((accountData ?? []) as Array<Record<string, unknown>>)
    .map((r) => {
      const scope = String(r.scope ?? "");
      const type = String(r.type ?? "");
      if (!isDebtScope(scope) || !isDebtType(type)) return null;
      return {
        id: String(r.id),
        scope,
        type,
        name: String(r.name ?? ""),
        balance: Number(r.balance ?? 0),
        interest_rate: Number(r.interest_rate ?? 0),
        rate_type: r.rate_type === "variable" ? "variable" : "fixed",
        intro_rate: r.intro_rate != null ? Number(r.intro_rate) : null,
        intro_rate_expires: (r.intro_rate_expires as string | null) ?? null,
        min_monthly_payment: Number(r.min_monthly_payment ?? 0),
        opened_date: (r.opened_date as string | null) ?? null,
        notes: (r.notes as string | null) ?? null,
        plaid_account_id: (r.plaid_account_id as string | null) ?? null,
        section: (r.section as string | null) ?? null,
        credit_report_day: r.credit_report_day != null ? Number(r.credit_report_day) : null,
        term_months: r.term_months != null ? Number(r.term_months) : null,
        closed_at: (r.closed_at as string | null) ?? null,
      } satisfies DebtAccount;
    })
    .filter((a): a is DebtAccount => a !== null);

  const debtHistory = (debtHistData ?? []).map((r) => ({
    account_id: String(r.account_id),
    date: String(r.date),
    balance: Number(r.balance ?? 0),
    missed_payment: Boolean(r.missed_payment),
    note: (r.note as string | null) ?? null,
  }));

  const ficoByPerson = new Map<string, FicoEntry[]>();
  // The newest report that actually carried a snapshot — older score-only rows
  // (hand-logged, or imported before snapshots existed) shouldn't blank it out.
  const snapshotByPerson = new Map<string, ReportSnapshot>();

  ficoPersons.forEach((p, i) => {
    const rows = (ficoResults[i]?.data ?? []) as Array<Record<string, unknown>>;
    ficoByPerson.set(
      p,
      rows.map((r) => ({
        id: String(r.id),
        person: r.person as "chris" | "jamie",
        date: String(r.date),
        score: Number(r.score),
        note: (r.note as string | null) ?? null,
      })),
    );

    const withSnapshot = rows.find(
      (r) => r.reasons != null || r.negatives != null || r.accounts_snapshot != null,
    );
    if (withSnapshot) {
      snapshotByPerson.set(p, {
        date: String(withSnapshot.date),
        score: withSnapshot.score != null ? Number(withSnapshot.score) : null,
        reasons: (withSnapshot.reasons as ScoreReasons | null) ?? null,
        negatives: (withSnapshot.negatives as NegativeItem[] | null) ?? [],
        summary: (withSnapshot.summary as CreditSummary | null) ?? null,
        inquiries: (withSnapshot.inquiries as CreditInquiry[] | null) ?? [],
        reportAccounts: (withSnapshot.accounts_snapshot as ReportAccount[] | null) ?? [],
      });
    }
  });

  // All FICO history across persons for the report date tabs
  const allFicoHistory: FicoEntry[] = [...ficoByPerson.values()].flat();

  // All accounts go to the modal (so the matcher recognises cross-scope accounts
  // like LC mortgages and doesn't offer to re-create them).
  // The display list follows the same tab routing as /personal/debt: LC debts
  // live as scope='joint' + section='Lennon Court', so CM/JM must drop
  // sectioned joint accounts while Joint folds them in.
  const isLcAccount = (a: DebtAccount) =>
    a.scope === "lennon" || a.section === "Lennon Court";
  const displayAccounts =
    person === "all"
      ? accounts
      : person === "joint"
        ? accounts.filter(
            (a) => scopesForPerson(person).includes(a.scope) || isLcAccount(a),
          )
        : accounts.filter(
            (a) =>
              a.scope === person ||
              (a.scope === "joint" && a.section === null),
          );

  const showUpload = person === "chris" || person === "jamie";
  const reminder = await reminderP;

  // Per-person slice for the overview tiles. Chris + Jamie both render on the
  // joint/global tabs, so each card must count only its own accounts — sharing
  // one pool would double-count interest and blur the on-time rate.
  function overviewInputs(p: "chris" | "jamie") {
    const accts =
      ficoPersons.length > 1
        ? displayAccounts.filter((a) => a.scope === p)
        : displayAccounts;
    const ids = new Set(accts.map((a) => a.id));
    const months = debtHistory.filter((h) => ids.has(h.account_id));

    // Per-account breakdown so the on-time tile can show where a miss came from.
    const paymentDetail = accts
      .map((a) => {
        const rows = months.filter((h) => h.account_id === a.id);
        return {
          name: a.name,
          months: rows.length,
          missed: rows.filter((h) => h.missed_payment).length,
        };
      })
      .filter((d) => d.months > 0)
      .sort((a, b) => b.missed - a.missed || b.months - a.months);

    return {
      accounts: accts,
      totalMonths: months.length,
      onTimeMonths: months.filter((h) => !h.missed_payment).length,
      paymentDetail,
    };
  }

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Credit Report</h1>
          <p className="text-xs text-muted mt-0.5">
            FICO score history · viewing as {viewingLabel}
          </p>
        </div>
        {showUpload && (
          <CreditReportUploadModal accounts={accounts} person={person} />
        )}
      </div>

      {reminder.missing.length > 0 && (
        <CreditReminderNote
          today={today}
          names={creditReportNames(reminder.missing)}
          hold={reminder.hold}
        />
      )}

      {ficoPersons.map((p) => {
        const snapshot = snapshotByPerson.get(p);
        const inputs = overviewInputs(p);
        return (
          <div key={p} className="space-y-3">
            <FicoSection person={p} history={ficoByPerson.get(p) ?? []} />
            {snapshot && (
              <CreditReportOverview
                person={p}
                snapshot={snapshot}
                accounts={inputs.accounts}
                onTimeMonths={inputs.onTimeMonths}
                totalMonths={inputs.totalMonths}
                paymentDetail={inputs.paymentDetail}
              />
            )}
            <DebtToIncomeCalculator
              reportAccounts={snapshot?.reportAccounts ?? []}
              storageKey={`dti-${p}`}
            />
          </div>
        );
      })}

      {displayAccounts.length > 0 && (
        <CreditAccountList
          accounts={displayAccounts}
          ficoHistory={allFicoHistory}
          debtHistory={debtHistory}
        />
      )}
    </div>
  );
}