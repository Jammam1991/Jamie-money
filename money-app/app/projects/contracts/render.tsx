import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  CHAT_COLUMNS, CONTRACT_COLUMNS, FOLDER_COLUMNS, QUESTION_COLUMNS, cleanReadingMarks,
  type ChatRow, type ContractArea, type ContractRow, type FolderRow, type QuestionRow,
} from "@/lib/contracts";
import { rankPeople } from "@/lib/health";
import { ContractsClient } from "./ContractsClient";

// Server only, rendered once per request — lets the page spot a "reading" job that stalled.
const requestTime = () => Date.now();

/** Contracts, Estate and Health records are the same screen over the same tables, each showing only its own area. */
/** `at` ("stop", "followup" or "highlight", from the Today card's links) opens the document scrolled to that line. */
export async function renderContractsPage(area: ContractArea, initialId: string | null, at?: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [contracts, questions, chats, folders, marks] = await Promise.all([
    fetchAllRows<ContractRow>((from, to) =>
      supabase.from("contracts").select(CONTRACT_COLUMNS).eq("user_id", user.id).eq("area", area)
        .order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    fetchAllRows<QuestionRow>((from, to) =>
      supabase.from("contract_questions").select(QUESTION_COLUMNS).eq("user_id", user.id)
        .order("created_at").order("id").range(from, to),
    ),
    fetchAllRows<ChatRow>((from, to) =>
      supabase.from("contract_chats").select(CHAT_COLUMNS).eq("user_id", user.id)
        .order("created_at").order("id").range(from, to),
    ),
    fetchAllRows<FolderRow>((from, to) =>
      supabase.from("contract_folders").select(FOLDER_COLUMNS).eq("user_id", user.id).eq("area", area)
        .order("name").order("id").range(from, to),
    ),
    // Asked for on its own so the page still loads before supabase/contract-reading-marks.sql runs.
    fetchAllRows<{ id: string; reading_marks: unknown }>((from, to) =>
      supabase.from("contracts").select("id,reading_marks").eq("user_id", user.id).eq("area", area)
        .order("id").range(from, to),
    ),
  ]);

  // Health records ask who each one is for; offer the names already used anywhere in Health.
  const people = area === "health" ? await healthPeople(supabase, user.id, contracts.data.map((c) => c.person)) : [];

  // Questions and chats aren't tagged with a page — keep the ones about this page's documents.
  const mine = new Set(contracts.data.map((c) => c.id));
  const setupError = [contracts.error?.message, questions.error?.message].find(Boolean) ?? null;
  return (
    <ContractsClient
      area={area}
      people={people}
      contracts={contracts.data.map((c) => ({ ...c, files: c.files ?? [] }))}
      questions={questions.data.filter((q) => mine.has(q.contract_id))}
      // Before supabase/contract-chats.sql runs, the rest of the page still works.
      chats={chats.error ? null : chats.data.filter((ch) => ch.contract_ids.every((id) => mine.has(id)))}
      folders={folders.error ? [] : folders.data}
      readingMarks={marks.error ? null : Object.fromEntries(marks.data.map((r) => [r.id, cleanReadingMarks(r.reading_marks)]))}
      setupError={setupError ? (/contract/.test(setupError) ? "not-set-up" : setupError) : null}
      today={todayLocalISO()}
      nowMs={requestTime()}
      initialId={initialId}
      initialJump={at === "stop" || at === "followup" || at === "highlight" ? at : null}
    />
  );
}

/** Every "who" name used on the Health page's visits, bills, doctors, medicines and records, most used first. */
async function healthPeople(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, recordPeople: (string | null)[]) {
  const lists = await Promise.all(
    ["health_visits", "health_bills", "health_medications", "health_providers"].map((table) =>
      supabase.from(table).select("person").eq("user_id", userId).limit(1000)),
  );
  return rankPeople([...recordPeople, ...lists.flatMap((r) => (r.data ?? []).map((x: { person: string | null }) => x.person))]);
}
