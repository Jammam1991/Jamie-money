"use client";

// A <select> that submits its enclosing GET form when the value changes.
// Exists so Server Component pages can offer a year/filter dropdown without
// defining the onChange handler themselves — event handlers in a Server
// Component crash the whole page at render with a serialization error.
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.submit()} />;
}
