"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Activity, FileText, KeyRound, Settings, type LucideIcon } from "lucide-react";
import { PAGES } from "@/lib/pages";
import { TONES, pageTone, type HubTone } from "@/lib/hub";

// The coloured band at the top of every page (Chris, 2026-12-05: the whole app
// in Money App's card style). It wears the colour and icon of the page it sits
// on — the same ones as that page's card on Home and its row in the menu — so
// it's worked out here from the address rather than passed in by 25 pages.

// Screens that aren't in the menu catalog but still have a title.
const EXTRA: { prefix: string; Icon: LucideIcon; tone: HubTone }[] = [
  { prefix: "/settings", Icon: Settings, tone: "stone" },
  { prefix: "/passwords", Icon: KeyRound, tone: "grape" },
  { prefix: "/activity", Icon: Activity, tone: "stone" },
];

function lookup(pathname: string): { Icon: LucideIcon; tone: HubTone } {
  // The longest matching page wins, so /debt/details is still Financial
  // Picture and /projects/abc is still Projects.
  const page = PAGES.filter((p) => p.href !== "/" && (pathname === p.href || pathname.startsWith(`${p.href}/`))).sort(
    (a, b) => b.href.length - a.href.length
  )[0];
  if (page) return { Icon: page.Icon, tone: pageTone(page.key) };
  const extra = EXTRA.find((e) => pathname === e.prefix || pathname.startsWith(`${e.prefix}/`));
  if (extra) return extra;
  return { Icon: FileText, tone: "stone" };
}

export default function PageHeader({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { Icon, tone } = lookup(pathname);
  return (
    <div className={`relative mb-4 overflow-hidden rounded-[1.6rem] bg-gradient-to-br px-4 py-4 text-white shadow-md sm:px-5 ${TONES[tone].head}`}>
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-16 right-16 h-24 w-24 rounded-full bg-white/10" />
      <div className="relative flex items-center gap-3">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20">
          <Icon size={21} strokeWidth={2} />
        </span>
        <h1 className="min-w-0 text-[22px] font-extrabold leading-tight tracking-tight">{children}</h1>
      </div>
    </div>
  );
}
