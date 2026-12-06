import { BoardPage, type BoardSearchParams } from "./board";

export const dynamic = "force-dynamic";

export default function ProjectsPage({ searchParams }: { searchParams: BoardSearchParams }) {
  return <BoardPage view="projects" searchParams={searchParams} />;
}
