import CareerClient from "@/components/career/CareerClient";
import ComingSoon from "@/components/ComingSoon";
import {
  getCareerPaths,
  getCareerPlan,
  getJobApplications,
  getNetworkSources,
  getResumes,
} from "@/lib/careerStore";
import { pageGate } from "@/lib/visibility";
import { anyFeedConfigured } from "@/lib/jobFeeds";

export const dynamic = "force-dynamic";

export default async function CareerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { comingSoon } = await pageGate("career");
  if (comingSoon) return <ComingSoon title="Career" />;

  const [paths, resumes, applications, sources, plan, { tab }] = await Promise.all([
    getCareerPaths(),
    getResumes(),
    getJobApplications(),
    getNetworkSources(),
    getCareerPlan(),
    searchParams,
  ]);

  return (
    <CareerClient
      initialPaths={paths}
      initialResumes={resumes}
      initialApplications={applications}
      initialSources={sources}
      initialPlan={plan}
      searchOn={anyFeedConfigured()}
      initialTab={typeof tab === "string" ? tab : undefined}
    />
  );
}
