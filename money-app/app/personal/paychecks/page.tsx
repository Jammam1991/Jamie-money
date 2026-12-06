import { BackButton } from "@/components/BackButton";
import { PaychecksTabs } from "./PaychecksTabs";

export default function PaychecksPage() {
  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div>
        <BackButton />
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">Pay & Income</h1>
        <p className="text-xs text-faint mt-0.5">
          Your whole income picture in one place — regular paychecks (ADP) and disability leave (Lincoln + CA),
          each broken into gross, taxes, and deductions and checked to the penny. The Summary combines both.
        </p>
      </div>
      <PaychecksTabs />
    </div>
  );
}
