"use client";

import { useRef } from "react";

/**
 * Closes a pop-up when its dark background is clicked — but only a click that
 * also STARTED on the background.
 *
 * Without this, selecting text in a box (press inside the name field, drag,
 * let go past the edge of the white panel) closed the whole pop-up: the
 * browser fires that click on the background, the nearest thing both ends
 * share. The same happened when resizing a notes box or dragging a row and
 * letting go outside.
 *
 * Spread the result on the background element: `<div {...backdrop}>`.
 */
export function useBackdropClose(onClose: () => void) {
  const downOnBackdrop = useRef(false);
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      downOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      const close = downOnBackdrop.current && e.target === e.currentTarget;
      downOnBackdrop.current = false;
      if (close) onClose();
    },
  };
}
