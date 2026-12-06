"use client";

import { useRef, useState } from "react";

export function SwipeRow({
  onDismiss,
  children,
}: {
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  const [tx, setTx] = useState(0);
  const [tracking, setTracking] = useState(false);
  const [gone, setGone] = useState(false);
  const startX = useRef(0);

  if (gone) return null;

  const reveal = Math.min(Math.abs(Math.min(tx, 0)), 80);

  return (
    <div className="relative overflow-hidden select-none">
      {/* Red zone revealed as content slides left */}
      <div
        className="absolute inset-y-0 right-0 bg-rose-600 flex items-center justify-center"
        style={{ width: `${reveal}px` }}
        aria-hidden="true"
      >
        {reveal > 32 && (
          <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
          </svg>
        )}
      </div>

      {/* Sliding content */}
      <div
        style={{
          transform: `translateX(${Math.min(tx, 0)}px)`,
          transition: !tracking ? "transform 0.2s ease" : "none",
          position: "relative",
          zIndex: 1,
        }}
        onTouchStart={(e) => {
          startX.current = e.touches[0].clientX;
          setTracking(true);
        }}
        onTouchMove={(e) => {
          const dx = e.touches[0].clientX - startX.current;
          setTx(Math.max(dx, -100));
        }}
        onTouchEnd={() => {
          setTracking(false);
          if (tx < -70) {
            setGone(true);
            onDismiss();
          } else {
            requestAnimationFrame(() => setTx(0));
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
