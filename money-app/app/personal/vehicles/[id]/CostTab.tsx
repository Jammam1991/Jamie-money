"use client";

import { useMemo, useState } from "react";
import {
  COST_KINDS,
  fmtMoney as fmt,
  type CostCandidate,
  type CostKind,
  type Vehicle,
  type VehicleService,
} from "@/lib/vehicles";
import type { CostSummary } from "@/lib/vehicle-costs";
import {
  addCostsFromTransactions,
  addManualCost,
  deleteCost,
  findCostCandidates,
  setExpectedSalePrice,
  updateCost,
} from "../detail-actions";
import { BTN, DeleteButton, ErrorText, INPUT, LABEL, Section, fmtDay, useAct } from "./shared";

const KIND_LABEL = Object.fromEntries(COST_KINDS.map((k) => [k.value, k.label])) as Record<CostKind, string>;

function monthsBetween(from: string, to: string) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + (td >= fd ? 0 : -1));
}

function Row({ label, sub, amount, max, tone }: { label: string; sub?: string; amount: number; max: number; tone?: string }) {
  return (
    <li className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className={`text-sm font-bold ${tone ?? "text-foreground"}`}>{fmt(amount)}</span>
      </div>
      {sub && <p className="text-[11px] text-faint">{sub}</p>}
      <div className="h-1.5 rounded-full bg-surface mt-1.5 overflow-hidden">
        <div className="h-full rounded-full bg-blue-500" style={{ width: `${max > 0 ? Math.max(1, (Math.abs(amount) / max) * 100) : 0}%` }} />
      </div>
    </li>
  );
}

function FindCosts({ vehicleId, onDone }: { vehicleId: string; onDone: () => void }) {
  const { pending, error, act, setError } = useAct();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState<CostCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  async function load() {
    setLoading(true);
    setError(null);
    // A failed search used to leave "Looking…" spinning forever.
    try {
      const res = await findCostCandidates(vehicleId);
      if (res.error) setError(res.error);
      setList(res.candidates);
    } catch {
      setError("Couldn't search your transactions. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const groups = useMemo(() => {
    const m = new Map<CostKind, CostCandidate[]>();
    for (const c of list ?? []) m.set(c.kind, [...(m.get(c.kind) ?? []), c]);
    return COST_KINDS.map((k) => ({ kind: k.value as CostKind, rows: m.get(k.value) ?? [] })).filter((g) => g.rows.length > 0);
  }, [list]);

  const toggle = (id: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const pickedTotal = (list ?? []).filter((c) => picked.has(c.id)).reduce((s, c) => s + c.amount, 0);

  if (list == null) {
    return (
      <div className="text-center py-3">
        <p className="text-sm text-muted mb-3">Look through your transactions since you bought it for insurance, service, charging, registration, parking and loan fees — then tick the ones for this car.</p>
        <button type="button" onClick={load} disabled={loading} className={BTN}>{loading ? "Looking…" : "Find costs in my transactions"}</button>
        <div className="mt-2"><ErrorText error={error} /></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {groups.length === 0 && <p className="text-sm text-muted">No car-looking transactions found since you bought it.</p>}
      {groups.map((g) => {
        const free = g.rows.filter((r) => !r.onCar);
        const allOn = free.length > 0 && free.every((r) => picked.has(r.id));
        return (
          <div key={g.kind}>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">{KIND_LABEL[g.kind]} ({g.rows.length})</p>
              {free.length > 0 && (
                <button type="button" onClick={() => free.forEach((r) => toggle(r.id, !allOn))} className="text-[11px] font-semibold text-blue-600">
                  {allOn ? "Untick all" : "Tick all"}
                </button>
              )}
            </div>
            <ul className="divide-y divide-border rounded-xl border border-border max-h-72 overflow-y-auto">
              {g.rows.map((c) => (
                <li key={c.id}>
                  <label className={`flex items-center gap-3 px-3 py-2 ${c.onCar ? "opacity-50" : "cursor-pointer hover:bg-surface"}`}>
                    <input type="checkbox" disabled={!!c.onCar} checked={picked.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} className="w-4 h-4 accent-blue-600" />
                    <span className="w-20 shrink-0 text-xs text-muted">{fmtDay(c.date)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-foreground truncate">{c.payee}</span>
                      <span className="block text-[11px] text-faint truncate">{c.onCar ? `Already on ${c.onCar}` : [c.category, c.account].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="text-sm font-semibold text-foreground">{fmt(c.amount)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <div className="flex items-center justify-end gap-3 sticky bottom-0 bg-card pt-2">
        <ErrorText error={error} />
        <button type="button" onClick={onDone} className="px-4 py-2 text-sm text-muted">Close</button>
        <button
          type="button"
          disabled={pending || picked.size === 0}
          onClick={() => {
            const picks = (list ?? []).filter((c) => picked.has(c.id)).map((c) => ({ id: c.id, kind: c.kind }));
            act(() => addCostsFromTransactions(vehicleId, picks), onDone);
          }}
          className={BTN}
        >
          {pending ? "Adding…" : picked.size ? `Count ${picked.size} on this car (${fmt(pickedTotal)})` : "Tick some to add"}
        </button>
      </div>
    </div>
  );
}

export function CostTab({
  vehicle,
  summary,
  service,
  today,
}: {
  vehicle: Vehicle;
  summary: CostSummary;
  service: VehicleService[];
  today: string;
}) {
  const { pending, error, act } = useAct();
  const [finding, setFinding] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sale, setSale] = useState(String(vehicle.sale_price_mid ?? vehicle.current_value ?? ""));

  const price = vehicle.purchase_price;
  const salePrice = vehicle.sale_price_mid ?? vehicle.current_value;
  const lostValue = price != null && salePrice != null ? price - salePrice : null;
  const interest = summary.interest ? summary.interest.recorded + summary.interest.estimated : 0;
  const serviceHistory = service.reduce((s, r) => s + (r.cost ?? 0), 0);

  const byKind = new Map<CostKind, number>();
  for (const c of summary.costs) byKind.set(c.kind, (byKind.get(c.kind) ?? 0) + c.amount);
  if (serviceHistory > 0) byKind.set("service", (byKind.get("service") ?? 0) + serviceHistory);
  const running = [...byKind.values()].reduce((s, v) => s + v, 0);

  // Old-car debt the dealer rolled into this loan is the old car's cost, not this one's.
  const pd = vehicle.purchase_details;
  const fees = pd.taxes_fees ?? 0;
  const rolledIn = pd.rolled_in_debt ?? 0;
  const rolledFrom = pd.rolled_in_from ? `the ${pd.rolled_in_from}` : "an old car";

  const total = (lostValue ?? 0) + fees + interest + running;
  const start = vehicle.purchase_date;
  const months = start ? monthsBetween(start, today) : null;

  const lines = [
    lostValue != null && {
      label: "Lost value",
      sub: `Bought for ${fmt(price)} → sell for ${fmt(salePrice)}`,
      amount: lostValue,
    },
    fees > 0 && { label: "Tax, fees & shipping", sub: "Paid when we bought it", amount: fees },
    summary.interest && {
      label: "Loan interest",
      sub:
        `${summary.interest.loanName}` +
        (summary.interest.recordedThrough ? ` · statements through ${fmtDay(summary.interest.recordedThrough)}` : "") +
        (summary.interest.estimated > 0 ? ` + about ${fmt(summary.interest.estimated)} since` : "") +
        (rolledIn > 0 ? ` · includes interest on ${rolledFrom}'s debt` : ""),
      amount: interest,
    },
    ...COST_KINDS.filter((k) => byKind.has(k.value)).map((k) => ({
      label: k.label,
      sub: k.value === "service" && serviceHistory > 0 ? `incl. ${fmt(serviceHistory)} from Service history` : undefined,
      amount: byKind.get(k.value) ?? 0,
    })),
  ].filter(Boolean) as { label: string; sub?: string; amount: number }[];
  const max = Math.max(0, ...lines.map((l) => Math.abs(l.amount)));

  // Money in vs money back — the same total, said the other way round.
  const loan = vehicle.loan_balance;
  const paidIn = price != null ? price + fees + rolledIn - loan + interest + running : null;
  const back = salePrice != null ? salePrice - loan : null;

  // What the starting loan paid for; "paid up front" is whatever is left over.
  const upFront = pd.loan_amount != null && price != null ? price + fees + rolledIn - pd.loan_amount : null;

  return (
    <div className="space-y-4">
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Total cost so far</p>
        <p className="text-3xl font-bold text-foreground mt-1">{fmt(total)}</p>
        {months != null && (
          <p className="text-sm text-muted mt-1">
            About <strong className="text-foreground">{fmt(total / months)} a month</strong> over {months} months (since {fmtDay(start)})
          </p>
        )}
        {rolledIn > 0 && (
          <p className="text-xs text-muted mt-2">
            Not counted: <strong className="text-foreground">{fmt(rolledIn)}</strong> of old debt from {rolledFrom}, rolled into this loan when we traded it in.
          </p>
        )}
        {price == null && <p className="text-xs text-warn mt-2">Add the purchase price (Edit) to count the value lost.</p>}
        {!vehicle.debt_account_id && vehicle.loan_balance > 0 && (
          <p className="text-xs text-warn mt-1">Link the loan (Edit → &quot;Loan numbers come from&quot;) to count interest.</p>
        )}

        <form
          className="flex items-end gap-2 mt-4 max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            const n = parseFloat(sale.replace(/[$,]/g, ""));
            act(() => setExpectedSalePrice(vehicle.id, isNaN(n) ? null : n));
          }}
        >
          <div className="flex-1">
            <label className={LABEL}>If we sold it for</label>
            <input value={sale} onChange={(e) => setSale(e.target.value)} inputMode="decimal" placeholder="$" className={INPUT} />
          </div>
          <button type="submit" disabled={pending} className={BTN}>Update</button>
        </form>
        <p className="text-[11px] text-faint mt-1">Same as the Selling tab&apos;s &quot;Middle (likely)&quot; price.</p>
        <div className="mt-2"><ErrorText error={error} /></div>
      </div>

      {upFront != null && pd.loan_amount != null && price != null && (
        <Section title={`What the ${fmt(pd.loan_amount)} loan paid for`}>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">The car itself</dt>
              <dd className="font-semibold">{fmt(price)}</dd>
            </div>
            {fees > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Tax, fees &amp; shipping</dt>
                <dd className="font-semibold">{fmt(fees)}</dd>
              </div>
            )}
            {rolledIn > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">
                  Old debt from {rolledFrom}{" "}
                  <span className="text-faint">(we owed more on it than the dealer gave us)</span>
                </dt>
                <dd className="font-semibold text-neg">{fmt(rolledIn)}</dd>
              </div>
            )}
            {Math.abs(upFront) >= 1 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{upFront > 0 ? "Minus what we paid up front" : "Other charges"}</dt>
                <dd className="font-semibold">{upFront > 0 ? `−${fmt(upFront)}` : fmt(-upFront)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3 pt-2 border-t border-border">
              <dt className="font-semibold text-foreground">Loan</dt>
              <dd className="font-bold">{fmt(pd.loan_amount)}</dd>
            </div>
          </dl>
          {pd.note && <p className="text-[11px] text-faint mt-3">{pd.note}</p>}
        </Section>
      )}

      <Section title="Where the money went">
        <ul className="-my-2.5">
          {lines.map((l) => <Row key={l.label} {...l} max={max} tone={l.amount < 0 ? "text-pos" : undefined} />)}
        </ul>
        {lines.length === 0 && <p className="text-sm text-muted">Nothing counted yet.</p>}
      </Section>

      {paidIn != null && back != null && (
        <Section title="Paid in vs. what we'd get back">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Paid in so far <span className="text-faint">(down payment + loan paid down + interest + costs)</span></dt>
              <dd className="font-semibold">{fmt(paidIn)}</dd>
            </div>
            {rolledIn > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Minus the old debt from {rolledFrom} <span className="text-faint">(not this car&apos;s cost)</span></dt>
                <dd className="font-semibold">−{fmt(rolledIn)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-muted">
                {back >= 0 ? "Back to us if sold" : "We'd still owe after selling"}{" "}
                <span className="text-faint">({fmt(salePrice)} sale − {fmt(loan)} loan payoff)</span>
              </dt>
              <dd className={`font-semibold ${back >= 0 ? "text-pos" : "text-neg"}`}>{fmt(Math.abs(back))}</dd>
            </div>
            <div className="flex justify-between gap-3 pt-2 border-t border-border">
              <dt className="font-semibold text-foreground">Total cost</dt>
              <dd className="font-bold">{fmt(paidIn - rolledIn - back)}</dd>
            </div>
          </dl>
        </Section>
      )}

      <Section
        title={`Costs counted on this car (${summary.costs.length})`}
        right={
          summary.ready && !finding && !adding && (
            <div className="flex gap-3">
              <button type="button" onClick={() => setAdding(true)} className="text-xs font-semibold text-blue-600">+ Type one in</button>
              <button type="button" onClick={() => setFinding(true)} className="text-xs font-semibold text-blue-600">Find in transactions</button>
            </div>
          )
        }
      >
        {!summary.ready ? (
          <p className="text-sm text-muted">
            One-time setup needed: paste <code className="px-1 rounded bg-surface">supabase/vehicle_costs.sql</code> into Supabase and run it.
          </p>
        ) : finding ? (
          <FindCosts vehicleId={vehicle.id} onDone={() => setFinding(false)} />
        ) : (
          <>
            {adding && (
              <form
                className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  act(() => addManualCost(vehicle.id, fd), () => setAdding(false));
                }}
              >
                <div>
                  <label className={LABEL}>What</label>
                  <select name="kind" defaultValue="tires" className={INPUT}>
                    {COST_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={LABEL}>Amount</label>
                  <input name="amount" inputMode="decimal" required placeholder="$" className={INPUT} />
                </div>
                <div>
                  <label className={LABEL}>Date</label>
                  <input name="date" type="date" className={INPUT} />
                </div>
                <div>
                  <label className={LABEL}>Note</label>
                  <input name="note" placeholder="e.g. 4 new tires" className={INPUT} />
                </div>
                <div className="col-span-2 sm:col-span-4 flex justify-end gap-2">
                  <button type="button" onClick={() => setAdding(false)} className="px-4 py-2 text-sm text-muted">Cancel</button>
                  <button type="submit" disabled={pending} className={BTN}>Add</button>
                </div>
              </form>
            )}
            {summary.costs.length === 0 && !adding ? (
              <FindCosts vehicleId={vehicle.id} onDone={() => setFinding(false)} />
            ) : (
              <ul className="divide-y divide-border -my-2">
                {summary.costs.map((c) => (
                  <li key={c.id} className="py-2 flex items-center gap-3 flex-wrap">
                    <span className="w-20 shrink-0 text-xs text-muted">{fmtDay(c.date)}</span>
                    <span className="flex-1 min-w-0 text-sm text-foreground truncate">{c.note ?? "—"}{!c.transaction_id && <span className="text-faint"> · typed in</span>}</span>
                    <select
                      defaultValue={c.kind}
                      disabled={pending}
                      onChange={(e) => act(() => updateCost(c.id, { kind: e.target.value }))}
                      className="border border-border rounded-lg px-2 py-1 text-[16px] sm:text-xs bg-card"
                    >
                      {COST_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                    </select>
                    <input
                      defaultValue={c.amount.toFixed(2)}
                      inputMode="decimal"
                      title="The part of this bill for this car — e.g. half of a two-car insurance bill"
                      onBlur={(e) => {
                        const n = parseFloat(e.target.value.replace(/[$,]/g, ""));
                        if (!isNaN(n) && n !== c.amount) act(() => updateCost(c.id, { amount: n }));
                      }}
                      className="w-24 border border-border rounded-lg px-2 py-1 text-right text-[16px] sm:text-sm bg-card"
                    />
                    <DeleteButton disabled={pending} onClick={() => act(() => deleteCost(c.id))} label="Remove from this car" />
                  </li>
                ))}
              </ul>
            )}
            {summary.costs.length > 0 && (
              <p className="text-[11px] text-faint mt-3">Tip: if one insurance bill covers two cars, change the amount to this car&apos;s share.</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
}
