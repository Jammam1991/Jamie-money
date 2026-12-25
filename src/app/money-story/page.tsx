import ComingSoon from "@/components/ComingSoon";
import MoneyStoryClient from "@/components/MoneyStoryClient";
import { pageGate } from "@/lib/visibility";
import { coveredForJamie, getMoneyStory } from "@/lib/moneyStory";
import { getDebtTransactions, getJamieSpending } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function MoneyStoryPage() {
  const { comingSoon } = await pageGate("money-story");
  if (comingSoon) return <ComingSoon title="Our Money Story" />;

  const [loans, gifts] = await Promise.all([
    getDebtTransactions(),
    getJamieSpending(),
  ]);
  const story = getMoneyStory(coveredForJamie(loans, gifts));

  return (
    <div>
      <MoneyStoryClient story={story} />
    </div>
  );
}
