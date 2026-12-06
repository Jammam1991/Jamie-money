"use client";

import { useState } from "react";
import { type Tag } from "./actions";

export function ExpandablePayee({ payee, tags }: { payee: string; tags: Tag[] }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="min-w-0 cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        setExpanded((v) => !v);
      }}
    >
      <p
        className={`font-medium text-foreground hover:text-pos transition-colors leading-tight ${
          expanded ? "whitespace-normal break-all" : "truncate"
        }`}
      >
        {payee || "—"}
      </p>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-0.5">
          {tags.map((tag) => (
            <span
              key={tag.id}
              className="inline-flex text-[9px] font-medium px-1 py-px rounded-full text-white leading-tight"
              style={{ backgroundColor: tag.color }}
            >
              {tag.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}