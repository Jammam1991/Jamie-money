export type InvestmentHolding = {
  id: string;
  security_name: string | null;
  ticker_symbol: string | null;
  security_type: string | null;
  quantity: number | null;
  institution_price: number | null;
  institution_value: number | null;
  cost_basis: number | null;
  iso_currency_code: string;
  institution_price_as_of: string | null;
};

function fmt(n: number | null) {
  if (n == null) return "—";
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtQty(n: number | null) {
  if (n == null) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function InvestmentHoldings({ holdings }: { holdings: InvestmentHolding[] }) {
  if (holdings.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-faint">
        No holdings synced yet. They appear after Plaid pulls data from Fidelity (usually within a minute of linking).
      </div>
    );
  }

  const totalValue = holdings.reduce((s, h) => s + (h.institution_value ?? 0), 0);
  const totalCost = holdings.some((h) => h.cost_basis != null)
    ? holdings.reduce((s, h) => s + (h.cost_basis ?? 0), 0)
    : null;
  const totalGain = totalCost != null ? totalValue - totalCost : null;

  return (
    <div className="space-y-3">
      {/* Summary bar */}
      <div className="flex gap-6 rounded-xl bg-surface px-4 py-3 text-sm">
        <div>
          <p className="text-xs text-muted">Market Value</p>
          <p className="font-bold text-foreground">{fmt(totalValue)}</p>
        </div>
        {totalCost != null && (
          <div>
            <p className="text-xs text-muted">Cost Basis</p>
            <p className="font-bold text-foreground">{fmt(totalCost)}</p>
          </div>
        )}
        {totalGain != null && (
          <div>
            <p className="text-xs text-muted">Total Gain / Loss</p>
            <p className={`font-bold ${totalGain >= 0 ? "text-pos" : "text-neg"}`}>
              {totalGain >= 0 ? "+" : ""}{fmt(totalGain)}
            </p>
          </div>
        )}
      </div>

      {/* Holdings table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-wide text-faint">
              <th className="px-4 py-3">Security</th>
              <th className="px-4 py-3 text-right">Shares</th>
              <th className="px-4 py-3 text-right">Price</th>
              <th className="px-4 py-3 text-right">Value</th>
              <th className="px-4 py-3 text-right">Cost Basis</th>
              <th className="px-4 py-3 text-right">Gain / Loss</th>
            </tr>
          </thead>
          <tbody>
            {holdings
              .slice()
              .sort((a, b) => (b.institution_value ?? 0) - (a.institution_value ?? 0))
              .map((h) => {
                const gain =
                  h.institution_value != null && h.cost_basis != null
                    ? h.institution_value - h.cost_basis
                    : null;
                return (
                  <tr key={h.id} className="border-b border-border last:border-0 hover:bg-surface/60">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground leading-tight">
                        {h.security_name ?? "Unknown Security"}
                      </p>
                      {h.ticker_symbol && (
                        <p className="text-xs text-faint mt-0.5">{h.ticker_symbol}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{fmtQty(h.quantity)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{fmt(h.institution_price)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-foreground">{fmt(h.institution_value)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{fmt(h.cost_basis)}</td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-medium ${
                        gain == null
                          ? "text-faint"
                          : gain >= 0
                          ? "text-pos"
                          : "text-neg"
                      }`}
                    >
                      {gain == null ? "—" : `${gain >= 0 ? "+" : ""}${fmt(gain)}`}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {holdings[0]?.institution_price_as_of && (
        <p className="text-xs text-faint text-right">
          Prices as of {holdings[0].institution_price_as_of}
        </p>
      )}
    </div>
  );
}