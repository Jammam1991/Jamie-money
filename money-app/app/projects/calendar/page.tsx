import { BoardPage, type BoardSearchParams } from "../board";

export const dynamic = "force-dynamic";

export default function CalendarPage({ searchParams }: { searchParams: BoardSearchParams }) {
  return <BoardPage view="calendar" searchParams={searchParams} />;
}
