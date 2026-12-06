"use client";

import { useEffect, useState } from "react";

// Returns the height of the on-screen keyboard in CSS pixels, computed from
// the visualViewport API. 0 when no keyboard is up (or on browsers without
// visualViewport — desktop, older Android). Bottom-sheet pickers use this
// to sit just above the keyboard instead of getting covered by it on iOS.
//
// IMPORTANT: we intentionally do NOT subtract vv.offsetTop here. The sheet
// uses position:fixed, which is anchored to the physical screen — not the
// layout viewport. When iOS auto-scrolls the page to reveal a focused input,
// vv.offsetTop grows, but fixed elements don't move with that scroll. So
// subtracting it would massively over-estimate the keyboard height, collapsing
// the sheet's maxHeight to nearly zero and hiding the category list entirely.
export function useKeyboardOffset(): number {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // For position:fixed elements: keyboard height = how much the visual
      // viewport has shrunk from the full window height.
      const kb = Math.max(0, window.innerHeight - vv.height);
      setOffset(kb);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  return offset;
}
