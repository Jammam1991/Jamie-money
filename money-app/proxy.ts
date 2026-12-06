import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

// Personal-only copy: no profile tabs and no Business / Global sides, so the
// proxy's only job is keeping the Supabase session fresh. (Money App also
// used it to apply ?person= and the Personal / Global cookie before render.)
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
