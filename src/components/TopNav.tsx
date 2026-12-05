"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { pageByKey, type PageKey } from "@/lib/pages";
import { TONES, pageTone } from "@/lib/hub";

// The same tabs as the bottom bar, laid out for a mouse and a wide screen.
//
// It's a separate component rather than the bottom bar restyled, because the
// two want opposite things: the phone bar is fixed to the bottom, full-width,
// and pads itself around the home indicator; this one sits in the page flow at
// the top with the tabs grouped left. Shared markup would be a knot of
// conditionals for no gain — what's actually shared is which tabs there are,
// and that's worked out once on the server and handed to both.
export default function TopNav({ tabs }: { tabs: PageKey[] }) {
  const pathname = usePathname();
  const visible = tabs.map(pageByKey).filter((p) => p !== undefined);
  if (visible.length === 0) return null;

  return (
    <nav className="top-nav border-b border-border bg-card">
      <div className="mx-auto flex max-w-3xl items-center gap-1 px-6">
        {visible.map(({ key, href, label, Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
          // The lit tab wears its page's colour, the same as its card on Home.
          const hex = TONES[pageTone(key)].hex;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className="my-1.5 flex items-center gap-2 rounded-full px-3.5 py-2 text-sm transition-colors hover:bg-tint"
              style={{
                color: active ? hex : "var(--muted)",
                background: active ? `${hex}1a` : undefined,
                fontWeight: active ? 700 : 500,
              }}
            >
              <Icon size={17} strokeWidth={active ? 2.3 : 1.8} />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
