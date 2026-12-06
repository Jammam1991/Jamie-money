"use client";

import { useRouter } from "next/navigation";

export function BackButton({ className = "text-xs text-pos hover:text-pos mb-1 inline-block" }: { className?: string }) {
  const router = useRouter();
  return (
    <button onClick={() => router.back()} className={className}>
      ← Back
    </button>
  );
}