import { BoardPage, type BoardSearchParams } from "../board";

export const dynamic = "force-dynamic";

export default function TasksPage({ searchParams }: { searchParams: BoardSearchParams }) {
  return <BoardPage view="tasks" searchParams={searchParams} />;
}
