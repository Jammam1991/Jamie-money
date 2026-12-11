"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Activity, ChevronLeft, FileText, KeyRound, Landmark, Settings, type LucideIcon } from "lucide-react";
import { PAGES } from "@/lib/pages";
import { TONES, pageTone, type HubTone } from "@/lib/hub";
import { useBackTarget } from "./NavTracker";

// The coloured band at the top of every page (Chris, 2026-12-05: the whole app
// in Money App's card style). It wears the colour and icon of the page it sits
// on — the same ones as that page's card on Home and its row in the menu — so
// it's worked out here from the address rather than passed in by 25 pages.
//
// When the page was reached from another one, the band leads with a way back
// to it, named (Chris, 2026-12-05: "there's no back link to quickly go
// back"). See NavTracker.

// Screens that aren't in the menu catalog but still have a title.
const EXTRA: { prefix: string; label: string; Icon: LucideIcon; tone: HubTone }[] = [
  { prefix: "/settings", label: "Settings", Icon: Settings, tone: "stone" },
  { prefix: "/passwords", label: "Passwords", Icon: KeyRound, tone: "grape" },
  { prefix: "/activity", label: "Activity", Icon: Activity, tone: "stone" },
  { prefix: "/bank-setup", label: "Link your bank", Icon: Landmark, tone: "coral" },
];

function lookup(pathname: string): { label: string; Icon: LucideIcon; tone: HubTone } {
  // The longest matching page wins, so /debt/details is still Financial
  // Picture and /projects/abc is still Projects.
  const page = PAGES.filter((p) => p.href !== "/" && (pathname === p.href || pathname.startsWith(`${p.href}/`))).sort(
    (a, b) => b.href.length - a.href.length
  )[0];
  if (page) return { label: page.label, Icon: page.Icon, tone: pageTone(page.key) };
  const extra = EXTRA.find((e) => pathname === e.prefix || pathname.startsWith(`${e.prefix}/`));
  if (extra) return extra;
  return { label: "Back", Icon: FileText, tone: "stone" };
}

export default function PageHeader({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { Icon, tone } = lookup(pathname);
  const back = useBackTarget();
  const backLabel = back ? (back.href === "/" ? "Home" : lookup(back.href).label) : null;
  return (
    <div className={`relative mb-4 overflow-hidden rounded-[1.6rem] bg-gradient-to-br px-4 py-4 text-white shadow-md sm:px-5 ${TONES[tone].head}`}>
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-16 right-16 h-24 w-24 rounded-full bg-white/10" />
      {back && (
        <a
          href={back.href}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            back.back();
          }}
          className="relative -ml-1 mb-2.5 inline-flex max-w-full items-center gap-0.5 rounded-full bg-white/20 py-1 pl-1.5 pr-3 text-[13px] font-semibold transition-colors hover:bg-white/30"
        >
          <ChevronLeft size={16} strokeWidth={2.4} className="shrink-0" />
          <span className="truncate">{backLabel}</span>
        </a>
      )}
      <div className="relative flex items-center gap-3">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20">
          <Icon size={21} strokeWidth={2} />
        </span>
        <h1 className="min-w-0 text-[22px] font-extrabold leading-tight tracking-tight">{children}</h1>
      </div>
    </div>
  );
}
