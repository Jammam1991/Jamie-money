"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { pageByKey, type PageKey } from "@/lib/pages";
import { TONES, pageTone } from "@/lib/hub";

// The phone's bottom bar. Which tabs are on it is decided on the server — Chris
// arranges them on the Settings screen, Past Due only turns up when something's
// late, and anything he's taken off Jamie's screen never reaches this list.
//
// Only the keys come down; the label and icon are looked up here, so a renamed
// page can't say one thing in the bar and another in the menu.
export default function BottomNav({ tabs }: { tabs: PageKey[] }) {
  const pathname = usePathname();
  const visible = tabs.map(pageByKey).filter((p) => p !== undefined);
  if (visible.length === 0) return null;
  return (
    <nav
      className="bottom-nav fixed bottom-0 inset-x-0 z-50 border-t border-border bg-card/95 shadow-[0_-4px_16px_rgba(36,31,26,0.06)]"
      // The layout uses viewportFit: "cover", so the bar reaches into the home
      // indicator area. Pad it so the labels never sit under the indicator.
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto flex max-w-md">
        {visible.map(({ key, href, label, Icon }) => {
          // A tab is lit for its own page and anything under it (/debt/details).
          const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
          // The lit tab wears its page's colour, the same as its card on Home.
          const hex = TONES[pageTone(key)].hex;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className="flex min-w-0 flex-1 flex-col items-center gap-0.5 pb-2 pt-1.5 text-center text-[11px]"
              style={{ color: active ? hex : "var(--muted)", fontWeight: active ? 700 : 500 }}
            >
              <span
                className="flex h-8 w-14 items-center justify-center rounded-full transition-colors"
                style={{ background: active ? `${hex}1f` : "transparent" }}
              >
                <Icon size={21} strokeWidth={active ? 2.4 : 1.8} />
              </span>
              <span className="max-w-full truncate px-0.5">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
