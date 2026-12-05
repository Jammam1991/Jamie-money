import { Suspense, cache } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Bell,
  Briefcase,
  CalendarDays,
  FolderKanban,
  Gauge,
  Gavel,
  HeartCrack,
  Home as HomeIcon,
  KeyRound,
  ListTodo,
  Newspaper,
  Receipt,
  Scale,
  Wallet,
} from "lucide-react";
import CalendarCard, { CalendarSkeleton } from "@/components/home/CalendarCard";
import TodoCard from "@/components/home/TodoCard";
import { Ticker, TickerSkeleton, WeatherChip } from "@/components/home/TopStrip";
import {
  HeroTile,
  HubAlert,
  HubCard,
  HubGroup,
  HubHero,
  HubKeys,
  HubSheet,
  HubSheets,
  SheetBox,
  SheetRow,
  type HubCardSpec,
} from "@/components/hub/Hub";
import {
  getBills,
  getCalendarLink,
  getCarInfo,
  getCashLog,
  getDebts,
  getDivorce,
  getFicoHistory,
  getHomePlan,
  getPaidBillIdsBetween,
  getProjects,
  getSettlementTerms,
  getTodos,
} from "@/lib/store";
import { getJobApplications } from "@/lib/careerStore";
import { loadCalendar, HOME_TZ, type CalendarResult } from "@/lib/calendar";
import { currentCarValue } from "@/lib/carInfo";
import { CASH_KINDS, cashBalance } from "@/lib/data";
import { getGymDay, type GymDay } from "@/lib/gymDay";
import { getNews } from "@/lib/topStrip";
import { ficoLabel } from "@/lib/creditReport";
import { sortTodos } from "@/lib/todos";
import { hubMoney, TONES } from "@/lib/hub";
import { importMoneyAppLegalOnce } from "@/lib/legalImport";
import { jamiePageState } from "@/lib/visibility";
import { getRole } from "@/lib/auth";
import type { PageKey } from "@/lib/pages";

export const dynamic = "force-dynamic";

// ── The home screen ──────────────────────────────────────────────────────────
// One look and Jamie knows his day. Chris, 2026-12-05: "redesign Jamie's app to
// kind of look like this style… I love how the pop-ups happen" — Money App's
// card Overview. So Home is a big hello card, then small coloured cards that
// each answer one question (what's on today, what's on the list, the bills,
// where the money stands…). Tap one and its details slide up in a panel; swipe
// back or tap × to close.
//
// Every number comes from the same reader its own page uses, so a card can't
// disagree with the page it opens.

// The settlement's default length when Admin hasn't set one — same as the Debt
// page, so the two show the same figure.
const SETTLEMENT_MONTHS = 60;

// The calendar, the gym and the news each feed a card AND its panel. Asked once
// per visit, whichever of the two gets there first.
const calendarOnce = cache(loadCalendar);
const gymDayOnce = cache(getGymDay);
const newsOnce = cache(getNews);

function todayInPacific(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: HOME_TZ }).format(new Date());
}

// The month we're in, as [first, first of next) day keys plus its name. The
// home card is about now; planning for next month lives on the Bills page.
function thisMonth(today: string): { start: string; end: string; name: string } {
  const [y, m] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  const name = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  return { start: `${y}-${pad(m)}-01`, end: next, name };
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: HOME_TZ, hour: "numeric", hourCycle: "h23" }).format(new Date())
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function shortDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export default async function HomePage() {
  const role = await getRole();
  if (!role) redirect("/login");

  const today = todayInPacific();
  const todayDay = Number(today.slice(8));
  const month = thisMonth(today);
  // The Money App's legal cases, copied in the first time (see legalImport.ts).
  await importMoneyAppLegalOnce();
  const [
    { removed, comingSoon },
    bills,
    paidIds,
    debts,
    cashLog,
    carInfo,
    divorce,
    terms,
    todos,
    projects,
    jobs,
    calendarLink,
    ficoHistory,
    homePlan,
  ] = await Promise.all([
    jamiePageState(),
    getBills(),
    getPaidBillIdsBetween(month.start, month.end),
    getDebts(),
    getCashLog(),
    getCarInfo(),
    getDivorce(),
    getSettlementTerms(),
    getTodos(),
    getProjects(),
    getJobApplications(),
    getCalendarLink(),
    getFicoHistory(),
    getHomePlan(),
  ]);

  // A page Admin has taken off Jamie's screen loses its card too — and one
  // parked as "Coming Soon" keeps its card but not its numbers.
  const shows = (key: PageKey) => !removed.includes(key);
  const live = (key: PageKey) => shows(key) && !comingSoon.includes(key);

  // ── Bills: this month's — paid, still to pay, and which are already late.
  const paid = new Set(paidIds);
  const billsTotal = bills.reduce((s, b) => s + b.amount, 0);
  const unpaid = [...bills.filter((b) => !paid.has(b.id))].sort((a, b) => (a.dueDay || 99) - (b.dueDay || 99));
  const paidBills = bills.filter((b) => paid.has(b.id));
  const billsLeft = unpaid.reduce((s, b) => s + b.amount, 0);
  const billsPct = billsTotal > 0 ? Math.round(((billsTotal - billsLeft) / billsTotal) * 100) : 0;
  const lateBills = live("bills") ? unpaid.filter((b) => b.dueDay && b.dueDay < todayDay) : [];

  // ── The money picture: what he owes, what he owns, and the divorce.
  const owe = debts.filter((d) => d.scope !== "business").reduce((s, d) => s + d.balance, 0);
  const cash = Math.max(0, cashBalance(cashLog));
  const car = currentCarValue(carInfo, today);
  const own = cash + car;
  const divorceTotal = terms.total ?? divorce.support.amount * (terms.months ?? SETTLEMENT_MONTHS);
  const net = own - owe;

  // ── His list: his own to-dos plus dated steps from his open projects.
  const openTodoList = sortTodos(todos ?? []).filter((t) => !t.done);
  const openTodos = openTodoList.length;
  const projectSteps = live("projects")
    ? (projects ?? [])
        .filter((p) => p.status !== "Done")
        .flatMap((p) =>
          p.steps
            .filter((s) => !s.done && s.due)
            .map((s) => ({
              id: s.id,
              text: s.text,
              due: s.due as string,
              project: p.name,
              emoji: p.emoji,
              href: `/projects/${p.id}`,
            }))
        )
        .sort((a, b) => a.due.localeCompare(b.due))
        .slice(0, 5)
    : [];
  const lateTodos = openTodoList.filter((t) => t.due && t.due < today);
  const lateSteps = projectSteps.filter((s) => s.due < today);

  // ── Projects, legal matters and jobs.
  const openProjects = (projects ?? []).filter((p) => p.area !== "legal" && p.status !== "Done");
  const openLegal = (projects ?? []).filter((p) => p.area === "legal" && p.status !== "Done");
  const activeJobs = jobs.filter((j) => j.status !== "Rejected");

  // ── His credit score, and how far it moved since the one before (oldest first).
  const ficoNow = ficoHistory.at(-1) ?? null;
  const ficoBefore = ficoHistory.at(-2) ?? null;
  const ficoChange = ficoNow && ficoBefore ? ficoNow.score - ficoBefore.score : null;
  const ficoPct = ficoNow ? ((ficoNow.score - 300) / 550) * 100 : 0;
  const ficoMove =
    ficoChange === null || ficoChange === 0 ? "same as last time" : `${ficoChange > 0 ? "▲" : "▼"} ${Math.abs(ficoChange)} since last`;

  const dateLabel = new Date().toLocaleDateString("en-US", {
    timeZone: HOME_TZ,
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  // ── What needs him: late bills, and to-dos past their date.
  const alerts = [
    ...lateBills.map((b) => ({
      key: `bill-${b.id}`,
      title: `${b.name} is late`,
      note: `Was due the ${ordinal(b.dueDay)}`,
      value: hubMoney(b.amount),
      href: "/bills",
      lead: "🧾",
    })),
    ...lateTodos.map((t) => ({
      key: `todo-${t.id}`,
      title: t.text,
      note: `To do · was due ${shortDate(t.due as string)}`,
      value: undefined,
      href: "#hub-todo",
      lead: "📝",
    })),
    ...lateSteps.map((s) => ({
      key: `step-${s.id}`,
      title: s.text,
      note: `${s.project} · was due ${shortDate(s.due)}`,
      value: undefined,
      href: s.href,
      lead: s.emoji,
    })),
  ];

  // ── The cards ──────────────────────────────────────────────────────────────

  const todoCard: HubCardSpec = {
    id: "todo",
    title: "To do",
    tone: "grape",
    Icon: ListTodo,
    value: openTodos === 0 ? "All clear" : `${openTodos} to do`,
    sub:
      openTodoList[0]?.text ??
      (projectSteps.length ? `${projectSteps.length} project step${projectSteps.length === 1 ? "" : "s"} coming up` : "Nothing on your list ✨"),
    badge: lateTodos.length > 0 ? "Late" : undefined,
    sheetValue: openTodos === 0 ? "All clear ✨" : `${openTodos} to do`,
    sheetSub: "Tap a circle when it's done. Add anything with a date and it'll remind you here.",
    detail: (
      <Suspense fallback={<TodoCard initial={todos} today={today} projectSteps={projectSteps} bare />}>
        <TodoSection initial={todos} today={today} projectSteps={projectSteps} bare />
      </Suspense>
    ),
  };

  const billsCard: HubCardSpec | null = !shows("bills")
    ? null
    : !live("bills")
      ? { id: "bills", title: `Bills · ${month.name}`, tone: "tangerine", Icon: Receipt, value: "Soon", sub: "Coming soon", href: "/bills" }
      : {
          id: "bills",
          title: `Bills · ${month.name}`,
          tone: "tangerine",
          Icon: Receipt,
          value: billsLeft > 0 ? hubMoney(billsLeft) : "All paid",
          sub:
            billsLeft > 0
              ? `left of ${hubMoney(billsTotal)}${lateBills.length ? ` · ${lateBills.length} late` : ""}`
              : `${hubMoney(billsTotal)} paid this month ✓`,
          badge: lateBills.length > 0 ? "Late" : undefined,
          visual: billsTotal > 0 ? { kind: "meter", pct: billsPct, caption: `${billsPct}% paid` } : undefined,
          sheetSub: billsLeft > 0 ? `still to pay, of ${hubMoney(billsTotal)} this month · ${billsPct}% paid` : "Everything this month is paid. Nice.",
          href: "/bills",
          hrefLabel: "Open Bills",
          detail: (
            <>
              {unpaid.length > 0 && (
                <SheetBox title="Still to pay">
                  {unpaid.map((b) => {
                    const late = Boolean(b.dueDay && b.dueDay < todayDay);
                    return (
                      <SheetRow
                        key={b.id}
                        label={b.name}
                        note={b.dueDay ? (late ? `Late · was due the ${ordinal(b.dueDay)}` : `Due the ${ordinal(b.dueDay)}`) : undefined}
                        value={hubMoney(b.amount)}
                        valueClass={late ? "text-neg" : ""}
                      />
                    );
                  })}
                </SheetBox>
              )}
              {paidBills.length > 0 && (
                <SheetBox title="Paid">
                  {paidBills.map((b) => (
                    <SheetRow key={b.id} lead="✅" label={b.name} value={hubMoney(b.amount)} valueClass="text-muted" />
                  ))}
                </SheetBox>
              )}
            </>
          ),
        };

  const moneyCard: HubCardSpec = {
    id: "money",
    title: "Own minus owe",
    tone: "indigo",
    Icon: Scale,
    value: hubMoney(net),
    valueTone: net >= 0 ? "pos" : "neg",
    sub: `own ${hubMoney(own)} · owe ${hubMoney(owe)}`,
    visual: {
      kind: "rows",
      rows: (() => {
        const top = Math.max(1, owe, own, divorceTotal);
        return [
          { label: "You owe", value: hubMoney(owe), pct: (owe / top) * 100 },
          { label: "You own", value: hubMoney(own), pct: (own / top) * 100 },
          { label: "Divorce", value: hubMoney(divorceTotal), pct: (divorceTotal / top) * 100 },
        ];
      })(),
    },
    sheetSub: "What you own (cash and the car) minus what you owe on cards and loans.",
    href: live("big-picture") ? "/big-picture" : undefined,
    hrefLabel: "See the big picture",
    detail: (
      <>
        <div className="grid grid-cols-3 gap-2">
          <StatTile href={shows("debt") ? "/debt" : undefined} label="You owe" value={hubMoney(owe)} tone="text-neg" note="cards & loans" />
          <StatTile href={shows("cars") ? "/cars" : undefined} label="You own" value={hubMoney(own)} tone="text-pos" note="cash + car" />
          <StatTile
            href={shows("divorce") ? "/divorce" : undefined}
            label="Divorce"
            value={hubMoney(divorceTotal)}
            tone="text-warn"
            note={divorce.support.amount ? `${hubMoney(divorce.support.amount)}/mo` : "proposal"}
          />
        </div>
        <SheetBox title="How it adds up">
          <SheetRow lead="💵" label="Cash on hand" value={hubMoney(cash)} />
          <SheetRow lead="🚗" label="The car" note="what it's worth today" value={hubMoney(car)} />
          <SheetRow lead="💳" label="Cards & loans" value={`−${hubMoney(owe)}`} valueClass="text-neg" />
          <SheetRow label={<span className="font-bold">Own minus owe</span>} value={hubMoney(net)} valueClass={net >= 0 ? "text-pos" : "text-neg"} />
        </SheetBox>
      </>
    ),
  };

  const recentCash = [...cashLog].sort((a, b) => b.happenedOn.localeCompare(a.happenedOn)).slice(0, 6);
  const cashCard: HubCardSpec | null = !shows("cash")
    ? null
    : !live("cash")
      ? { id: "cash", title: "My Cash", tone: "mint", Icon: Wallet, value: "Soon", sub: "Coming soon", href: "/cash" }
      : {
          id: "cash",
          title: "My Cash",
          tone: "mint",
          Icon: Wallet,
          value: hubMoney(cash),
          sub: recentCash[0] ? `on hand · last: ${CASH_KINDS[recentCash[0].kind].doneLabel.toLowerCase()} ${shortDate(recentCash[0].happenedOn)}` : "on hand",
          visual: recentCash.length ? { kind: "dots", names: recentCash.slice(0, 4).map((e) => CASH_KINDS[e.kind].emoji), caption: "lately" } : undefined,
          sheetSub: "Cash on hand: massages in, everything else out.",
          href: "/cash",
          hrefLabel: "Log cash",
          detail:
            recentCash.length > 0 ? (
              <SheetBox title="Lately">
                {recentCash.map((e) => {
                  const k = CASH_KINDS[e.kind];
                  return (
                    <SheetRow
                      key={e.id}
                      lead={k.emoji}
                      label={k.doneLabel}
                      note={[shortDate(e.happenedOn), e.note].filter(Boolean).join(" · ")}
                      value={`${k.direction > 0 ? "+" : "−"}${hubMoney(e.amount)}`}
                      valueClass={k.direction > 0 ? "text-pos" : ""}
                    />
                  );
                })}
              </SheetBox>
            ) : (
              <p className="py-6 text-center text-[14px] text-muted">Nothing logged yet.</p>
            ),
        };

  const creditCard: HubCardSpec | null = ficoNow
    ? {
        id: "credit",
        title: "Credit score",
        tone: "teal",
        Icon: Gauge,
        value: String(ficoNow.score),
        sub: `${ficoLabel(ficoNow.score)} · ${ficoMove}`,
        visual: { kind: "meter", pct: ficoPct, caption: `as of ${shortDate(ficoNow.scoredOn)}` },
        sheetSub: `FICO · ${ficoLabel(ficoNow.score)} · ${ficoMove}`,
        href: shows("credit-report") ? "/credit-report" : undefined,
        hrefLabel: "Open Credit Report",
        detail: (
          <>
            <div className="rounded-2xl border border-border bg-card p-4">
              <div
                className="h-2.5 w-full overflow-hidden rounded-full"
                style={{ background: "linear-gradient(90deg, #f43f5e, #f97316, #f59e0b, #6366f1, #22c55e)" }}
              >
                <div className="relative h-full" style={{ width: `${Math.max(0, Math.min(100, ficoPct))}%` }}>
                  <span className="absolute -top-0.5 right-0 h-3.5 w-1 rounded-full bg-text" />
                </div>
              </div>
              <div className="mt-1.5 flex justify-between text-[11px] text-faint">
                <span>300 Poor</span>
                <span>850 Exceptional</span>
              </div>
            </div>
            <SheetBox title="Score history">
              {[...ficoHistory]
                .reverse()
                .slice(0, 8)
                .map((f, i, list) => {
                  const prev = list[i + 1];
                  const d = prev ? f.score - prev.score : 0;
                  return (
                    <SheetRow
                      key={`${f.scoredOn}-${i}`}
                      label={String(f.score)}
                      note={`${shortDate(f.scoredOn)} · ${ficoLabel(f.score)}`}
                      value={prev && d !== 0 ? `${d > 0 ? "▲" : "▼"} ${Math.abs(d)}` : "—"}
                      valueClass={d > 0 ? "text-pos" : d < 0 ? "text-neg" : "text-faint"}
                    />
                  );
                })}
            </SheetBox>
          </>
        ),
      }
    : shows("credit-report")
      ? { id: "credit", title: "Credit score", tone: "teal", Icon: Gauge, value: "—", sub: "Shows here once one's logged in Money App", href: "/credit-report" }
      : null;

  const projectsCard: HubCardSpec | null = !shows("projects")
    ? null
    : !live("projects") || openProjects.length === 0
      ? { id: "projects", title: "Projects", tone: "pink", Icon: FolderKanban, value: live("projects") ? "All done" : "Soon", sub: "Everything in motion", href: "/projects" }
      : {
          id: "projects",
          title: "Projects",
          tone: "pink",
          Icon: FolderKanban,
          value: `${openProjects.length} open`,
          sub: openProjects
            .slice(0, 3)
            .map((p) => p.name)
            .join(" · "),
          visual: { kind: "dots", names: openProjects.slice(0, 4).map((p) => p.emoji || p.name) },
          sheetSub: "Everything you're working on, and the next step for each.",
          href: "/projects",
          hrefLabel: "Open Projects",
          detail: (
            <SheetBox>
              {openProjects.map((p) => (
                <SheetRow
                  key={p.id}
                  lead={p.emoji}
                  label={p.name}
                  note={p.nextStep || p.status}
                  value={<span className="text-[11px] font-semibold text-muted">{p.status}</span>}
                  href={`/projects/${p.id}`}
                />
              ))}
            </SheetBox>
          ),
        };

  const careerCard: HubCardSpec | null = !shows("career")
    ? null
    : !live("career") || activeJobs.length === 0
      ? { id: "career", title: "Career", tone: "ocean", Icon: Briefcase, value: live("career") ? "Explore" : "Soon", sub: "Paths, jobs, resumes", href: "/career" }
      : {
          id: "career",
          title: "Career",
          tone: "ocean",
          Icon: Briefcase,
          value: `${activeJobs.length} in play`,
          sub: activeJobs
            .slice(0, 2)
            .map((j) => j.companyName)
            .join(" · "),
          visual: { kind: "dots", names: activeJobs.slice(0, 4).map((j) => j.companyName) },
          sheetSub: "The jobs you've got going, and where each one stands.",
          href: "/career",
          hrefLabel: "Open Career",
          detail: (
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
          ),
        };

  const homeAnalysis = homePlan.analysis;
  const homeCard: HubCardSpec | null = shows("home-buying")
    ? {
        id: "home-buying",
        title: "Home buying",
        tone: "sun",
        Icon: HomeIcon,
        value: live("home-buying") && homeAnalysis ? `Up to ${hubMoney(homeAnalysis.comfortablePrice)}` : "Look around",
        sub: live("home-buying") && homeAnalysis ? homeAnalysis.headline : "What you could buy",
        href: "/home-buying",
      }
    : null;

  const legalCard: HubCardSpec | null = !shows("legal")
    ? null
    : !live("legal") || openLegal.length === 0
      ? { id: "legal", title: "Legal", tone: "stone", Icon: Gavel, value: live("legal") ? "All quiet" : "Soon", sub: "Cases and law firms", href: "/legal" }
      : {
          id: "legal",
          title: "Legal",
          tone: "stone",
          Icon: Gavel,
          value: `${openLegal.length} open`,
          sub: openLegal
            .slice(0, 2)
            .map((p) => p.name)
            .join(" · "),
          sheetSub: "Every open matter, and what's next on it.",
          href: "/legal",
          hrefLabel: "Open Legal",
          detail: (
            <SheetBox>
              {openLegal.map((p) => (
                <SheetRow key={p.id} lead={p.emoji} label={p.name} note={p.nextStep || p.status} href={`/projects/${p.id}`} />
              ))}
            </SheetBox>
          ),
        };

  const divorceCard: HubCardSpec | null = shows("divorce")
    ? {
        id: "divorce",
        title: "Divorce",
        tone: "coral",
        Icon: HeartCrack,
        value: live("divorce") ? hubMoney(divorceTotal) : "Soon",
        sub: live("divorce") && divorce.support.amount ? `${hubMoney(divorce.support.amount)}/mo · dates & details` : "Dates and details",
        href: "/divorce",
      }
    : null;

  const loginsCard: HubCardSpec = {
    id: "logins",
    title: "Logins",
    tone: "grape",
    Icon: KeyRound,
    value: "Passwords",
    sub: "Kept safe, behind your PIN",
    href: "/passwords",
  };

  const moneyCards = [billsCard, moneyCard, cashCard, creditCard].filter((c): c is HubCardSpec => c !== null);
  const lifeCards = [projectsCard, careerCard, homeCard, legalCard, divorceCard, loginsCard].filter(
    (c): c is HubCardSpec => c !== null
  );
  const lateBillsNote = lateBills.length ? `left · ${lateBills.length} late` : `left · ${billsPct}% paid`;

  return (
    <>
      <div className="space-y-6">
        <HubKeys />

        <div className="space-y-3">
          {/* ── Markets ── */}
          <Suspense fallback={<TickerSkeleton />}>
            <Ticker />
          </Suspense>

          {/* ── Hello ── */}
          <HubHero gradient="from-emerald-600 via-teal-700 to-cyan-800">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/85">{dateLabel}</p>
                <h1 className="mt-1 text-[30px] font-extrabold leading-[1.1] tracking-tight sm:text-4xl">
                  {greeting()},
                  <br className="sm:hidden" /> Jamie
                </h1>
              </div>
              <Suspense fallback={null}>
                <WeatherChip />
              </Suspense>
            </div>
            <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
              {billsCard && live("bills") ? (
                <HeroTile label="Bills" value={hubMoney(billsLeft)} pct={billsPct} note={lateBillsNote} open="bills" />
              ) : (
                <HeroTile label="Cash" value={hubMoney(cash)} note="on hand" open={cashCard?.detail ? "cash" : undefined} />
              )}
              <HeroTile
                label="To do"
                value={openTodos === 0 ? "Clear ✨" : String(openTodos)}
                note={lateTodos.length ? `${lateTodos.length} late` : openTodos ? "on your list" : "nothing due"}
                open="todo"
              />
              {ficoNow ? (
                <HeroTile label="FICO" value={String(ficoNow.score)} pct={ficoPct} note={ficoMove} open="credit" />
              ) : (
                <HeroTile label="Net" value={hubMoney(net)} note={`owe ${hubMoney(owe)}`} open="money" />
              )}
            </div>
          </HubHero>

          <HubAlert count={alerts.length} titles={alerts.slice(0, 3).map((a) => a.title)} />
        </div>

        <HubGroup label="Today">
          <Suspense fallback={<HubCard c={calendarSkeletonCard} />}>
            <CalendarHubCard link={calendarLink} today={today} />
          </Suspense>
          <HubCard c={todoCard} />
          <Suspense fallback={null}>
            <NewsHubCard />
          </Suspense>
        </HubGroup>

        <HubGroup label="Money" count={moneyCards.length}>
          {moneyCards.map((c) => (
            <HubCard key={c.id} c={c} />
          ))}
        </HubGroup>

        <HubGroup label="Life" count={lifeCards.length}>
          {lifeCards.map((c) => (
            <HubCard key={c.id} c={c} />
          ))}
        </HubGroup>
      </div>

      {/* ── The pop-ups. Out here on purpose, clear of the cards' hover lift and
          the stack's spacing. */}
      <HubSheets cards={[todoCard, ...moneyCards, ...lifeCards]} />

      <HubSheet id="calendar" title="Calendar" head={TONES.sky.head} Icon={CalendarDays} value="Next two weeks">
        <Suspense fallback={<CalendarSkeleton />}>
          <CalendarSection link={calendarLink} />
        </Suspense>
      </HubSheet>

      <HubSheet id="news" title="Top news" head={TONES.stone.head} Icon={Newspaper} value="Headlines">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card" />}>
          <NewsList />
        </Suspense>
      </HubSheet>

      {alerts.length > 0 && (
        <HubSheet
          id="alerts"
          title="Needs you"
          head="from-amber-500 via-orange-600 to-rose-600"
          Icon={Bell}
          value={alerts.length === 1 ? "1 thing" : `${alerts.length} things`}
          sub="Past their date. Tap one to sort it."
        >
          <SheetBox>
            {alerts.map((a) => (
              <SheetRow key={a.key} lead={a.lead} label={a.title} note={a.note} value={a.value} valueClass="text-neg" href={a.href} />
            ))}
          </SheetBox>
        </HubSheet>
      )}
    </>
  );
}

// ── The calendar card ────────────────────────────────────────────────────────
// Streams in on its own: Google can take a moment, and the rest of the home
// screen shouldn't wait for it.

const calendarSkeletonCard: HubCardSpec = {
  id: "calendar",
  title: "Calendar",
  tone: "sky",
  Icon: CalendarDays,
  value: <span className="animate-pulse text-faint">…</span>,
  sub: "Looking at your day",
};

function pacificDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: HOME_TZ }).format(new Date(iso));
}

function pacificTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: HOME_TZ, hour: "numeric", minute: "2-digit" });
}

async function CalendarHubCard({ link, today }: { link: string | null; today: string }) {
  const [result, gym]: [CalendarResult, GymDay | null] = await Promise.all([calendarOnce(link), gymDayOnce()]);
  const own = result.state === "ok" ? result.events : [];
  const all = [
    ...own.map((e) => ({ title: e.title, start: e.start, allDay: e.allDay })),
    ...(gym?.events ?? []).map((e) => ({ title: e.title, start: e.startsAt, allDay: false })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const todays = all.filter((e) => pacificDay(e.start) <= today && (e.allDay || pacificDay(e.start) === today));
  const now = new Date().toISOString();
  const next = all.find((e) => !e.allDay && e.start >= now) ?? null;

  let value: string;
  let sub: string;
  if (result.state === "none" && all.length === 0) {
    value = "Connect";
    sub = "See your Google Calendar right here";
  } else if (result.state === "error" && all.length === 0) {
    value = "—";
    sub = result.message;
  } else {
    value = todays.length === 0 ? "Free today" : `${todays.length} today`;
    sub = next
      ? `${pacificDay(next.start) === today ? "" : `${shortDate(pacificDay(next.start))}, `}${pacificTime(next.start)} · ${next.title}`
      : "Nothing else coming up";
  }
  return <HubCard c={{ ...calendarSkeletonCard, value, sub }} />;
}

async function CalendarSection({ link }: { link: string | null }) {
  const [result, gym] = await Promise.all([calendarOnce(link), gymDayOnce()]);
  return <CalendarCard result={result} business={gym?.events ?? null} bare />;
}

// His gym tasks join the list once the gym dashboard answers; until then the
// card shows his own list on its own.
async function TodoSection(props: Omit<React.ComponentProps<typeof TodoCard>, "business">) {
  const gym = await gymDayOnce();
  return <TodoCard {...props} business={gym} />;
}

// ── The news card ────────────────────────────────────────────────────────────

async function NewsHubCard() {
  const news = await newsOnce(8);
  if (!news) return null;
  return (
    <HubCard
      c={{
        id: "news",
        title: "Top news",
        tone: "stone",
        Icon: Newspaper,
        value: `${news.length} stories`,
        sub: news[0].title,
        wide: "phone",
      }}
    />
  );
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

async function NewsList() {
  const news = await newsOnce(8);
  if (!news) return <p className="py-6 text-center text-[14px] text-muted">The news didn&apos;t load just now.</p>;
  return (
    <SheetBox>
      {news.map((h) => (
        <a key={h.url} href={h.url} target="_blank" rel="noreferrer" className="block border-b border-border px-3.5 py-2.5 last:border-b-0 hover:bg-tint">
          <span className="line-clamp-2 text-[14px] font-medium leading-snug">{h.title}</span>
          <span className="text-[12px] text-muted">{[h.source, ago(h.publishedAt)].filter(Boolean).join(" · ")}</span>
        </a>
      ))}
    </SheetBox>
  );
}

// ── Little pieces ────────────────────────────────────────────────────────────

function StatTile({ href, label, value, tone, note }: { href?: string; label: string; value: string; tone: string; note: string }) {
  const body = (
    <>
      <div className="text-[11px] font-bold uppercase tracking-wider text-faint">{label}</div>
      <div className={`mt-0.5 truncate text-[17px] font-extrabold tabular-nums ${tone}`}>{value}</div>
      <div className="truncate text-[11px] text-muted">{note}</div>
    </>
  );
  const cls = "block min-w-0 rounded-2xl border border-border bg-card px-3 py-2.5";
  return href ? (
    <Link href={href} className={`${cls} transition-colors hover:bg-tint`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
