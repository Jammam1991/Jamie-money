import { Suspense } from "react";
import { Briefcase, CreditCard, Home as HomeIcon, PiggyBank } from "lucide-react";
import ComingSoon from "@/components/ComingSoon";
import { HeroTile, HubCard, HubGroup, HubHero, HubKeys, HubSheets, SheetBox, SheetRow, type HubCardSpec } from "@/components/hub/Hub";
import WavePlanner from "@/components/picture/WavePlanner";
import { getDebts, getHomePlan, getInvestmentSplitTerms } from "@/lib/store";
import { getHouseholdPicture } from "@/lib/householdPicture";
import { getRefinanceFuture } from "@/lib/refinanceFuture";
import type { Debt } from "@/lib/data";
import { getJobApplications } from "@/lib/careerStore";
import { hubMoney } from "@/lib/hub";
import { jamiePageState, pageGate } from "@/lib/visibility";
import type { PageKey } from "@/lib/pages";

export const dynamic = "force-dynamic";
// The payoff waves wait on Money App and the gym dashboard (see WavePlan).
export const maxDuration = 30;

// ── Future Plan ──────────────────────────────────────────────────────────────
// Where he's headed, in four parts (Chris, 2026-11-07: "sections for 1. Debt
// Management. 2. Home Buying. 3. IRA. 4. Career"). Each is a coloured card with
// the one number that says where it stands today; tap it and a panel slides up
// with the short version, and a door to the page that does the work (Chris,
// 2026-12-05: Money App's card style and its pop-ups, here too).
//
// Debt management is where the future lives: today's debt, and every wave in
// Chris's payoff plan with a switch, so Jamie can see what each one changes
// (Chris, 2026-12-05). Financial Picture shows only where things stand today.

const VERDICT: Record<string, string> = {
  ready: "Ready to buy",
  almost: "Almost there",
  not_yet: "Not yet",
};

export default async function FuturePlanPage() {
  const { comingSoon } = await pageGate("future-plan");
  if (comingSoon) return <ComingSoon title="Future Plan" />;

  const [{ removed, comingSoon: parked }, debts, plan, jobs] = await Promise.all([
    jamiePageState(),
    getDebts(),
    getHomePlan(),
    getJobApplications(),
  ]);
  const live = (key: PageKey) => !removed.includes(key) && !parked.includes(key);

  const personal = debts.filter((d) => d.scope !== "business").sort((a, b) => b.balance - a.balance);
  const owe = personal.reduce((s, d) => s + d.balance, 0);
  const activeJobs = jobs.filter((j) => j.status !== "Rejected");
  const home = plan.analysis;
  const top = Math.max(1, ...personal.map((d) => d.balance));

  const debtCard: HubCardSpec | null =
    live("big-picture") || live("debt")
      ? {
          id: "debt",
          title: "1 · Debt management",
          tone: "coral",
          Icon: CreditCard,
          value: owe > 0 ? hubMoney(owe) : "Debt-free 🎉",
          valueTone: owe > 0 ? "neg" : "pos",
          sub: owe > 0 ? "to pay down · tap to try the payoff waves" : "Tap to try the payoff waves in Chris's plan",
          visual:
            personal.length > 0
              ? {
                  kind: "rows",
                  rows: personal.slice(0, 3).map((d) => ({ label: d.name, value: hubMoney(d.balance), pct: (d.balance / top) * 100 })),
                }
              : undefined,
          sheetValue: "Payoff waves",
          sheetSub: "Where the debt stands today, and what each wave in Chris's payoff plan changes. Switch them on and off.",
          href: removed.includes("big-picture") ? "/debt" : "/big-picture",
          hrefLabel: "The plan for getting it to zero",
          detail: (
            <>
              <Suspense fallback={<p className="py-10 text-center text-[14px] text-muted"><span className="animate-pulse">Loading the payoff waves…</span></p>}>
                <WavePlan debts={debts} />
              </Suspense>
              {personal.length > 0 && (
                <SheetBox title="Your cards and loans today">
                  {personal.map((d) => (
                    <SheetRow
                      key={d.id}
                      label={d.name}
                      note={[d.apr ? `${d.apr}% APR` : null, d.minPayment ? `${hubMoney(d.minPayment)}/mo min` : null].filter(Boolean).join(" · ") || undefined}
                      value={hubMoney(d.balance)}
                    />
                  ))}
                </SheetBox>
              )}
            </>
          ),
        }
      : null;

  const homeCard: HubCardSpec | null = live("home-buying")
    ? {
        id: "home",
        title: "2 · Home buying",
        tone: "sun",
        Icon: HomeIcon,
        value: home ? `Up to ${hubMoney(home.comfortablePrice)}` : "Find homes",
        sub: home ? home.headline : "What you can afford, and real homes for sale that fit it",
        visual: home ? { kind: "meter", pct: home.maxPrice > 0 ? (home.comfortablePrice / home.maxPrice) * 100 : 0, caption: `comfortable, of ${hubMoney(home.maxPrice)} max` } : undefined,
        href: "/home-buying",
        hrefLabel: "Open Home Buying",
        sheetSub: home ? `${VERDICT[home.verdict] ?? ""} · ${home.headline}` : undefined,
        detail: home ? (
          <>
            <SheetBox title="What fits">
              <SheetRow lead="🏡" label="A comfortable price" value={hubMoney(home.comfortablePrice)} />
              <SheetRow lead="📈" label="The most a lender would allow" value={hubMoney(home.maxPrice)} />
              <SheetRow lead="📅" label="Comfortable each month" value={hubMoney(home.comfortableMonthly)} />
              <SheetRow lead="💸" label="Down payment" value={`${home.downPaymentPct}%`} />
            </SheetBox>
            {home.nextSteps.length > 0 && (
              <SheetBox title="Next steps">
                {home.nextSteps.slice(0, 4).map((step, i) => (
                  <SheetRow key={i} lead={<span className="text-[13px] font-bold text-amber-700">{i + 1}</span>} label={<span className="whitespace-normal">{step}</span>} />
                ))}
              </SheetBox>
            )}
          </>
        ) : undefined,
      }
    : null;

  const iraCard: HubCardSpec | null = live("retirement")
    ? {
        id: "ira",
        title: "3 · IRA",
        tone: "mint",
        Icon: PiggyBank,
        value: "Retirement",
        sub: "What goes in, how it grows, and what it's worth at 60",
        href: "/retirement",
      }
    : null;

  const careerCard: HubCardSpec | null = live("career")
    ? {
        id: "career",
        title: "4 · Career",
        tone: "ocean",
        Icon: Briefcase,
        value: activeJobs.length ? `${activeJobs.length} in play` : "Your next move",
        sub: "The paths you're weighing, the jobs you've applied for, and who can help",
        visual: activeJobs.length ? { kind: "dots", names: activeJobs.slice(0, 4).map((j) => j.companyName) } : undefined,
        href: "/career",
        hrefLabel: "Open Career",
        sheetSub: "The jobs you've got going, and where each one stands.",
        detail: activeJobs.length ? (
          <SheetBox>
            {activeJobs.map((j) => (
              <SheetRow
                key={j.id}
                label={j.companyName}
                note={[j.roleTitle, j.salary].filter(Boolean).join(" · ")}
                value={<span className="text-[11px] font-semibold text-muted">{j.status}</span>}
              />
            ))}
          </SheetBox>
        ) : undefined,
      }
    : null;

  const cards = [debtCard, homeCard, iraCard, careerCard].filter((c): c is HubCardSpec => c !== null);

  return (
    <>
      <div className="space-y-6">
        <HubKeys />
        <HubHero gradient="from-teal-600 via-cyan-700 to-blue-800">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/85">Future Plan</p>
          <h1 className="mt-1 text-[30px] font-extrabold leading-[1.1] tracking-tight sm:text-4xl">Where you&apos;re headed</h1>
          <p className="mt-2 text-[15px] font-semibold text-white/95">Four parts. Tap one to see where it stands.</p>
          <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
            <HeroTile
              label="Debt"
              value={owe > 0 ? hubMoney(owe) : "Free 🎉"}
              note="to pay down"
              open={debtCard?.detail ? "debt" : undefined}
              href={debtCard && !debtCard.detail ? debtCard.href : undefined}
            />
            <HeroTile
              label="Home"
              value={home ? hubMoney(home.comfortablePrice) : "—"}
              note={home ? "comfortable" : "not yet"}
              open={homeCard?.detail ? "home" : undefined}
              href={homeCard && !homeCard.detail ? homeCard.href : undefined}
            />
            <HeroTile
              label="Jobs"
              value={String(activeJobs.length)}
              note="in play"
              open={careerCard?.detail ? "career" : undefined}
              href={careerCard && !careerCard.detail ? careerCard.href : undefined}
            />
          </div>
        </HubHero>

        <HubGroup label="The plan" count={cards.length}>
          {cards.map((c) => (
            <HubCard key={c.id} c={c} />
          ))}
        </HubGroup>
      </div>

      <HubSheets cards={cards} />
    </>
  );
}

// Streams in on its own: the household's accounts come from Money App and the
// gym dashboard, which can take a few seconds, and the rest of the page
// shouldn't wait for them.
async function WavePlan({ debts }: { debts: Debt[] }) {
  const [{ picture }, future, splitTerms] = await Promise.all([
    getHouseholdPicture(),
    getRefinanceFuture(),
    getInvestmentSplitTerms(),
  ]);
  return (
    <WavePlanner
      accounts={picture?.accounts ?? null}
      debts={debts}
      splitTerms={splitTerms}
      waves={future?.waves ?? []}
      detailed={future?.detailed ?? true}
    />
  );
}
