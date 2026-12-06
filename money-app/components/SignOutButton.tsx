"use client";

import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function SignOutButton({
  /** Where to land afterwards. The CPA portal has its own sign-in door. */
  redirectTo = "/login",
  className = "text-xs transition-colors hover:text-white",
  style = { color: "var(--sidebar-muted)" },
}: {
  redirectTo?: string;
  className?: string;
  style?: React.CSSProperties;
} = {}) {
  const router = useRouter();

  const handleSignOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push(redirectTo);
    router.refresh();
  };

  return (
    <button onClick={handleSignOut} className={className} style={style}>
      Sign out
    </button>
  );
}
