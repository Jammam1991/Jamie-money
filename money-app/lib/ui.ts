// Shared UI recipes so every card looks identical.
//
// A card is read by its SURFACE, not an outline: `bg-card` sits ΔL* 12.2 above
// the page, which is what makes it look lifted rather than drawn. No border and
// no shadow — an outline on top of that separation is what made the old cards
// read as boxes. Matches `.card-v3` in globals.css exactly, so it makes no
// visual difference which of the two a page reached for.

export const cardClass =
  "bg-card rounded-2xl overflow-hidden";

export const cardClassPad = `${cardClass} p-5`;
