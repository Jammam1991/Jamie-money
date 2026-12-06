import { BackButton } from "@/components/BackButton";
import { StatementAnalyzer } from "@/components/StatementAnalyzer";
import Link from "next/link";

export default function StatementAnalyzerPage() {
  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">
            Statement Analyzer
          </h1>
          <p className="text-xs text-faint mt-0.5">
            Drop in a PDF, CSV, or Excel statement — parsed entirely in your browser.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/personal/statement-batch"
            className="px-3 py-2 text-xs font-semibold text-muted bg-surface hover:bg-surface rounded-lg transition-colors"
          >
            Batch Import
          </Link>
          <Link
            href="/personal/statement-history"
            className="px-3 py-2 text-xs font-semibold text-muted bg-surface hover:bg-surface rounded-lg transition-colors"
          >
            History →
          </Link>
        </div>
      </div>

      <StatementAnalyzer />
    </div>
  );
}