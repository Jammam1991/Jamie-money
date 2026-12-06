// Taps that land before the page's JavaScript has started up.
//
// The top bar is drawn by the server, so its buttons are on screen — and look
// tappable — a second or two before React wires them up. Right after signing
// in nothing is cached yet, so that gap is at its longest, and a tap on the +
// in it simply did nothing: Chris had to tap two or three times. The little
// script below runs as the HTML arrives, notes which [data-early-tap] button
// was tapped, and the button's component replays it once it is live.

declare global {
  interface Window {
    __earlyTap?: string | null;
    __earlyTapDone?: boolean;
  }
}

/** Inline in the root layout. Stops recording once any component has read it. */
export const EARLY_TAP_SCRIPT = `(function(){document.addEventListener("click",function(e){if(window.__earlyTapDone)return;var t=e.target&&e.target.closest&&e.target.closest("[data-early-tap]");if(t)window.__earlyTap=t.getAttribute("data-early-tap");},true);})();`;

/** True (once) if `key` was tapped before the page came alive. */
export function takeEarlyTap(key: string): boolean {
  window.__earlyTapDone = true;
  if (window.__earlyTap !== key) return false;
  window.__earlyTap = null;
  return true;
}
