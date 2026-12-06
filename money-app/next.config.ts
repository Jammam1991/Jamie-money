import type { NextConfig } from "next";
import { copyFileSync, existsSync } from "fs";
import { execSync } from "child_process";

// Copy the pdfjs worker to public so it can be served as a static file.
// This runs at build time on every environment (local + Vercel).
const workerSrc = "node_modules/pdfjs-dist/build/pdf.worker.min.mjs";
const workerDest = "public/pdf.worker.min.mjs";
if (existsSync(workerSrc)) {
  copyFileSync(workerSrc, workerDest);
}

// Cleans up a commit subject for display in the "what's new" popover: drops
// the conventional-commit prefix (feat:, fix(scope):, ...) and trailing PR
// reference, then capitalizes — so "fix(bills): add Skip payment (#2566)"
// reads as "Add Skip payment".
function formatSubject(subject: string): string {
  const stripped = subject
    .replace(/^(feat|fix|chore|refactor|perf|docs|test|style)(\([^)]*\))?:\s*/i, "")
    .replace(/\s*\(#\d+\)\s*$/, "")
    .trim();
  return stripped ? stripped[0].toUpperCase() + stripped.slice(1) : subject;
}

// Bakes the last 30 shipped commits (short SHA + cleaned-up message) that
// touched this folder (the repo also holds Jamie's other app) into the
// build so the update banner can show what's new when it detects a newer
// deploy is live (see components/DeploymentUpdateNotice.tsx). The client
// compares this list against the SHA it was built with to show only what
// changed since then. Falls back to an empty list if git history isn't
// available at build time.
function recentChanges(): string {
  try {
    const log = execSync("git log -n 30 --no-merges --pretty=format:%h%x1f%s -- .", {
      encoding: "utf8",
    });
    const changes = log
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, subject] = line.split("\x1f");
        return { sha, message: formatSubject(subject ?? "") };
      });
    return JSON.stringify(changes);
  } catch {
    return "[]";
  }
}

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
  // The tab switcher (AppShell) calls router.prefetch() on hover, which by
  // default parks the prefetched page in the client's 5-minute "static"
  // cache bucket. Because the books get edited directly in the database
  // (imports, reconciliation scripts, cron syncs) rather than only through
  // app mutations, that cache doesn't know to invalidate — so a page you
  // hover-prefetched can keep showing pre-edit numbers well past 5 minutes.
  //
  // `dynamic: 0` is what keeps the books honest: every page in this app reads
  // cookies (profile, top mode) so it renders dynamically, which puts its data
  // in the `dynamic` bucket. Zero there means page data is ALWAYS re-fetched
  // live — no stale numbers, ever.
  //
  // `static` must NOT be zero, though. Next counts loading.tsx boundaries as
  // reusable only for the `static` period, so `static: 0` expired all ~99 of
  // this app's loading skeletons the instant they were prefetched — none of
  // them could ever render. The visible symptom was navigation appearing to
  // hang: tapping a nav link left the old page frozen on screen with zero
  // feedback until the server finished the whole query set, which on an iPhone
  // (no hover prefetch, higher latency) read as "the app is broken". 30s lets
  // the skeleton paint immediately on tap while the real data still streams in
  // fresh underneath it.
  experimental: {
    staleTimes: { dynamic: 0, static: 30 },
    // CSV / bundle imports go through server actions, whose default 1 MB limit
    // a year of exported transactions passes; the upload then failed with no
    // useful message. 4 MB stays under the host's own 4.5 MB cap. The upload
    // pages check the size first (lib/upload-limit.ts).
    serverActions: { bodySizeLimit: "4mb" },
  },
  // Bakes the deploying commit's SHA into the client bundle so the app can
  // detect when a newer deploy has gone live (see components/DeploymentUpdateNotice.tsx).
  env: {
    GIT_SHA: (process.env.VERCEL_GIT_COMMIT_SHA || "local").slice(0, 7),
    RECENT_CHANGES: recentChanges(),
  },
};

export default nextConfig;
