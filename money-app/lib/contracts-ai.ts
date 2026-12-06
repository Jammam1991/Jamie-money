// Server only — reads the private contracts bucket with the service key.
import Anthropic from "@anthropic-ai/sdk";
import JSZip from "jszip";
import { createServiceClient } from "@/lib/supabase/server";
import {
  AREA_NOUN, CONTRACT_KINDS, CONTRACTS_BUCKET, DOCX_MIME, ESTATE_KINDS, HEALTH_KINDS,
  type ContractArea, type ContractComparison, type ContractFile, type ContractRow, type ContractSummary, type QuestionRow,
} from "@/lib/contracts";

const MODEL = "claude-opus-5-5";

export class ContractAIError extends Error {}

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new ContractAIError("ANTHROPIC_API_KEY is not configured.");
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

/** A Word file is a zip; its words live in word/document.xml, one <w:p> per paragraph. */
async function docxText(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new ContractAIError("That Word file looks empty or damaged.");
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Downloads the contract's files and turns each into something Claude can read, in page order. */
export async function contractBlocks(files: ContractFile[], cache = true): Promise<Anthropic.ContentBlockParam[]> {
  if (files.length === 0) throw new ContractAIError("This contract has no file attached.");
  const storage = createServiceClient().storage.from(CONTRACTS_BUCKET);
  const blocks = await Promise.all(files.map(async (f): Promise<Anthropic.ContentBlockParam> => {
    const { data, error } = await storage.download(f.path);
    if (error || !data) throw new ContractAIError(`Couldn't open "${f.name}" from storage.`);
    const buf = Buffer.from(await data.arrayBuffer());
    if (f.mime === "application/pdf") {
      return { type: "document", title: f.name, source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } };
    }
    if (f.mime === "text/plain" || f.mime === DOCX_MIME) {
      const text = f.mime === DOCX_MIME ? await docxText(buf) : buf.toString("utf8");
      if (!text.trim()) throw new ContractAIError(`"${f.name}" has no words in it.`);
      return { type: "document", title: f.name, source: { type: "text", media_type: "text/plain", data: text } };
    }
    if (f.mime === "image/jpeg" || f.mime === "image/png" || f.mime === "image/webp" || f.mime === "image/gif") {
      return { type: "image", source: { type: "base64", media_type: f.mime, data: buf.toString("base64") } };
    }
    throw new ContractAIError(`"${f.name}" isn't a file type Claude can read.`);
  }));
  // Cache the contract itself so follow-up questions within a few minutes don't pay to re-read it.
  if (cache) cacheLast(blocks);
  return blocks;
}

function cacheLast(blocks: Anthropic.ContentBlockParam[]) {
  const last = blocks[blocks.length - 1];
  if (last.type === "document" || last.type === "image") last.cache_control = { type: "ephemeral" };
}

type ContractRef = Pick<ContractRow, "title" | "other_party" | "start_date" | "end_date" | "files">;
const LETTERS = "ABCDEFGH";

/** Several contracts in one request, each introduced by a line saying which one it is.
 *  One cache mark at the very end — Claude allows only a few per request. */
async function manyContractBlocks(contracts: ContractRef[]): Promise<Anthropic.ContentBlockParam[]> {
  const parts = await Promise.all(contracts.map(async (c, i) => {
    const bits = [c.other_party && `with ${c.other_party}`, c.start_date && `starts ${c.start_date}`, c.end_date && `ends ${c.end_date}`]
      .filter(Boolean).join(", ");
    const intro: Anthropic.ContentBlockParam = {
      type: "text",
      text: `Contract ${LETTERS[i]}: "${c.title}"${bits ? ` (${bits}, as saved in the app)` : ""}. Its pages follow.`,
    };
    return [intro, ...(await contractBlocks(c.files, false))];
  }));
  const blocks = parts.flat();
  cacheLast(blocks);
  return blocks;
}

function textOf(msg: Anthropic.Message): string {
  if ((msg.stop_reason as string) === "refusal") {
    throw new ContractAIError("Claude wouldn't answer that one. Try asking it a different way.");
  }
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
  if (!text) throw new ContractAIError("Claude sent back an empty answer. Try again.");
  return text;
}

const PLAIN = `Write for someone with no legal background: plain, everyday words, short sentences. If a legal term can't be avoided, explain it in a few words right after. Use real numbers, dates and names from the contract — never make anything up. If the contract doesn't say something, say so instead of guessing.`;

const strList = { type: "array", items: { type: "string" } } as const;
const SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title", "kind", "other_party", "start_date", "end_date", "summary", "key_points", "money",
    "important_dates", "you_must", "they_must", "how_to_get_out", "auto_renews", "watch_out",
  ],
  properties: {
    title: { type: "string", description: "Short name for the contract, e.g. \"Gym lease – 123 Main St\" or \"Verizon phone plan\"." },
    kind: { type: "string", enum: [...CONTRACT_KINDS] },
    other_party: { type: "string", description: "Who the contract is with (the other side). Empty if unclear." },
    start_date: { type: "string", description: "YYYY-MM-DD when it starts, or empty." },
    end_date: { type: "string", description: "YYYY-MM-DD when it ends, or empty if it has no end date." },
    summary: { type: "string", description: "2-4 sentences: what this contract is, who it's between, and what it does." },
    key_points: { ...strList, description: "The 4-8 most important things to know, one short sentence each." },
    money: { ...strList, description: "Every cost, payment, fee, deposit, penalty, raise or refund, with amounts and when." },
    important_dates: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["date", "what"],
        properties: { date: { type: "string", description: "YYYY-MM-DD if exact, otherwise words like \"60 days before the end\"." }, what: { type: "string" } },
      },
    },
    you_must: { ...strList, description: "What the person who uploaded this (the customer/tenant/borrower/owner side) has to do." },
    they_must: { ...strList, description: "What the other side has to do." },
    how_to_get_out: { type: "string", description: "How to cancel or end it early, the notice needed, and what it costs. Empty if the contract doesn't say." },
    auto_renews: { type: "string", description: "Whether and how it renews on its own, and how to stop that. Empty if it doesn't say." },
    watch_out: { ...strList, description: "Anything unusual, one-sided, risky, or easy to miss — late fees, personal guarantees, automatic raises, arbitration, etc." },
  },
} as const;

// Estate papers (wills, trusts, powers of attorney, an estate plan...) get the same fields,
// worded for what matters in them, plus who's named for what and who gets what.
const ESTATE_SUMMARY_SCHEMA = {
  ...SUMMARY_SCHEMA,
  required: [...SUMMARY_SCHEMA.required, "people", "who_gets_what"],
  properties: {
    ...SUMMARY_SCHEMA.properties,
    title: { type: "string", description: "Short name for the document, e.g. \"Chris's will\" or \"Living trust – draft plan\"." },
    kind: { type: "string", enum: [...ESTATE_KINDS] },
    other_party: { type: "string", description: "The lawyer, law firm or company that made it or holds it. Empty if unclear." },
    start_date: { type: "string", description: "YYYY-MM-DD it was signed or dated, or empty." },
    end_date: { type: "string", description: "YYYY-MM-DD it expires or a deadline it sets, or empty (most estate papers don't end)." },
    summary: { type: "string", description: "2-4 sentences: what this document is, whose it is, and what it does. Say if it is a draft, a proposal or unsigned." },
    key_points: { ...strList, description: "The 4-8 most important things to know, one short sentence each." },
    money: { ...strList, description: "Every cost, fee, payment, account, policy amount or asset value mentioned, with amounts." },
    you_must: { ...strList, description: "What the person still has to do: sign, get it notarized or witnessed, fund the trust, retitle accounts, update beneficiary forms, store the original, pay the lawyer..." },
    they_must: { ...strList, description: "What the lawyer, trustee, executor or company has to do." },
    how_to_get_out: { type: "string", description: "How to change, update or cancel it, and what that takes. Empty if it doesn't say." },
    auto_renews: { type: "string", description: "Always empty for estate documents." },
    watch_out: { ...strList, description: "Gaps, risks or easy-to-miss things: names still to fill in, an ex-spouse still named, accounts not covered, deadlines, anything that may not match California law or the person's wishes." },
    people: {
      type: "array",
      description: "Everyone the document names for a job, with backups: executor, trustee, successor trustee, guardian for children, agent under power of attorney, health care agent, beneficiaries.",
      items: {
        type: "object", additionalProperties: false, required: ["role", "name"],
        properties: { role: { type: "string", description: "e.g. \"Executor\", \"Backup trustee\", \"Guardian for the kids\"." }, name: { type: "string" } },
      },
    },
    who_gets_what: { ...strList, description: "Who gets what, in plain words, including what happens if someone dies first. Empty if the document doesn't say." },
  },
} as const;

// Medical records and bills (Health › Records) reuse the same fields, worded for a patient:
// the doctor is the "other party", the visit or test date is the start, a follow-up is the end.
const HEALTH_SUMMARY_SCHEMA = {
  ...SUMMARY_SCHEMA,
  properties: {
    ...SUMMARY_SCHEMA.properties,
    title: { type: "string", description: "Short name for the record, e.g. \"Blood test – Nov 2026\", \"Brain MRI report\" or \"Cedars-Sinai bill – ER visit\"." },
    kind: { type: "string", enum: [...HEALTH_KINDS] },
    other_party: { type: "string", description: "The doctor, clinic, hospital, lab or insurance company it comes from. Empty if unclear." },
    start_date: { type: "string", description: "YYYY-MM-DD of the visit, test, or bill, or empty." },
    end_date: { type: "string", description: "YYYY-MM-DD of the next follow-up, test or payment due date it gives, or empty." },
    summary: { type: "string", description: "2-4 sentences in everyday words: what this record is, whose it is, and what it shows. Explain any medical words you have to use." },
    key_points: { ...strList, description: "The 4-8 most important findings or facts, one short sentence each. For test results, say which are normal and which are high or low, with the number and the normal range." },
    money: { ...strList, description: "Every cost: what was charged, what insurance paid or took off, what the patient owes, payment options and due dates. Empty if the record has no money in it." },
    important_dates: {
      type: "array",
      description: "Follow-ups, next tests, refills, payment due dates and other dates that matter.",
      items: SUMMARY_SCHEMA.properties.important_dates.items,
    },
    you_must: { ...strList, description: "What the patient should do next: follow-up visits or tests to book, medicines to start, change or stop, things to watch for, bills to pay or question." },
    they_must: { ...strList, description: "What the doctor, office, lab, hospital or insurance company said they will do." },
    how_to_get_out: { type: "string", description: "Always empty for medical records." },
    auto_renews: { type: "string", description: "Always empty for medical records." },
    watch_out: { ...strList, description: "Anything out of range, worrying or easy to miss: abnormal results, warning signs to get help for, billing mistakes or charges insurance should have covered, deadlines. Say to ask the doctor; never diagnose." },
  },
} as const;

/** The plain-words rule, worded for medical papers on the Health page. */
const plainFor = (area: ContractArea) => area === "health"
  ? PLAIN.replace("no legal background", "no medical background").replace("a legal term", "a medical term").replaceAll("the contract", "the record")
  : PLAIN;

/** "not legal advice" / "not medical advice" — the closing caution for answers on each page. */
const adviceWord = (area: ContractArea) => (area === "health" ? "medical advice" : "legal advice");

export async function summarizeContract(files: ContractFile[], today: string, area: ContractArea = "contracts"): Promise<ContractSummary> {
  const blocks = await contractBlocks(files);
  const estate = area === "estate";
  const health = area === "health";
  const msg = await client().messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: {
      effort: "high",
      format: { type: "json_schema", schema: estate ? ESTATE_SUMMARY_SCHEMA : health ? HEALTH_SUMMARY_SCHEMA : SUMMARY_SCHEMA },
    },
    system: estate
      ? `You read estate planning papers (wills, trusts, powers of attorney, health care directives, beneficiary forms, estate plan proposals) for someone in California and pull out what they need to know. ${plainFor(area)} Today is ${today}.`
      : health
        ? `You read medical records and medical bills (visit summaries, lab and test results, scan reports, prescriptions, hospital papers, bills and insurance statements) for the patient or their family and pull out what they need to know. ${plainFor(area)} Explain what the record says; don't diagnose. When something looks off, say so and say to ask the doctor. Today is ${today}.`
        : `You read contracts for a small-business owner and pull out what they need to know. ${plainFor(area)} Today is ${today}.`,
    messages: [{
      role: "user",
      content: [
        ...blocks,
        { type: "text", text: `Here is ${estate ? "an estate document" : health ? "a medical record" : "a contract"} (it may be several pages or photos, in order). Read all of it and fill in every field.` },
      ],
    }],
  });
  try {
    return JSON.parse(textOf(msg)) as ContractSummary;
  } catch (e) {
    if (e instanceof ContractAIError) throw e;
    throw new ContractAIError("Claude's summary came back garbled. Try again.");
  }
}

/** Answers one question about the contract, with the earlier questions on it as context. */
export async function askContract(
  files: ContractFile[], title: string, history: Pick<QuestionRow, "question" | "answer">[], question: string, today: string,
  area: ContractArea = "contracts",
): Promise<string> {
  const noun = AREA_NOUN[area];
  const blocks = await contractBlocks(files);
  const turns: Anthropic.MessageParam[] = [];
  const all = [...history.map((h) => ({ q: h.question, a: h.answer as string | null })), { q: question, a: null }];
  all.forEach((t, i) => {
    turns.push({ role: "user", content: i === 0 ? [...blocks, { type: "text", text: t.q }] : t.q });
    if (t.a !== null) turns.push({ role: "assistant", content: t.a });
  });
  const msg = await client().messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium" },
    system: `You answer questions about one ${noun}, "${title}", which is attached at the start of the conversation. ${plainFor(area)}
Lead with the direct answer in the first sentence. Then give the details that back it up, and say where in the ${noun} it comes from (section, paragraph or page) so it can be checked. Keep it short. You may use **bold** and "- " bullet lines; no tables or headings.
If the question needs something the ${noun} doesn't cover (${area === "health" ? "what's normal, what it could mean, what to do next" : "state law, what's normal, what to do next"}), say what the ${noun} says first, then give general guidance and say plainly that it's general guidance, not ${adviceWord(area)}. Today is ${today}.`,
    messages: turns,
  });
  return textOf(msg);
}

const COMPARE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["overview", "rows", "only_first", "only_second", "bottom_line", "questions_to_ask"],
  properties: {
    overview: { type: "string", description: "2-4 sentences: what each contract is and the biggest differences between them." },
    rows: {
      type: "array",
      description: "8-15 side-by-side rows covering what matters most for this kind of contract: cost and how it's paid, what's covered, limits and exclusions, dates and length, renewal, cancelling, waiting periods, penalties, who is covered, etc. Skip topics neither contract mentions.",
      items: {
        type: "object", additionalProperties: false, required: ["topic", "first", "second", "edge"],
        properties: {
          topic: { type: "string", description: "Short label, e.g. \"Monthly cost\"." },
          first: { type: "string", description: "What Contract A says, short, with real numbers. \"Doesn't say\" if silent." },
          second: { type: "string", description: "What Contract B says, short, with real numbers. \"Doesn't say\" if silent." },
          edge: { type: "string", enum: ["first", "second", "same", "depends"], description: "Which one is better for the person who uploaded them on this point." },
        },
      },
    },
    only_first: { ...strList, description: "Things only Contract A has (coverage, rights, fees, rules) that B doesn't." },
    only_second: { ...strList, description: "Things only Contract B has that A doesn't." },
    bottom_line: { type: "string", description: "2-4 sentences: which one looks better for them and why, and what would change that. Facts from the contracts, not legal advice." },
    questions_to_ask: { ...strList, description: "Things to ask the company before deciding, because the contracts leave them unclear." },
  },
} as const;

/** Reads two contracts and lines them up point by point. */
export async function compareContracts(first: ContractRef, second: ContractRef, today: string, area: ContractArea = "contracts"): Promise<ContractComparison> {
  const blocks = await manyContractBlocks([first, second]);
  const who = area === "estate"
    ? "You compare two estate planning documents for someone in California (often an old version and a new draft, or two lawyers' proposals)."
    : area === "health"
      ? "You compare two medical records for the patient or their family (often the same test done at two different times, or two bills for the same care). Put the numbers side by side and say what changed; don't diagnose, and say to ask the doctor about anything that looks off."
      : "You compare two contracts for a small-business owner deciding between them (often an old plan that is ending and a new one on offer).";
  const msg = await client().messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "high", format: { type: "json_schema", schema: COMPARE_SCHEMA } },
    system: `${who} ${plainFor(area)} "first" always means Contract A and "second" means Contract B. Today is ${today}.`,
    messages: [{
      role: "user",
      content: [
        ...blocks,
        { type: "text", text: "Read both contracts in full and compare them. Fill in every field." },
      ],
    }],
  });
  try {
    return JSON.parse(textOf(msg)) as ContractComparison;
  } catch (e) {
    if (e instanceof ContractAIError) throw e;
    throw new ContractAIError("Claude's comparison came back garbled. Try again.");
  }
}

/** Answers one question about any set of contracts, with the earlier questions on the same set as context. */
export async function askContracts(
  contracts: ContractRef[], history: { question: string; answer: string }[], question: string, today: string,
  area: ContractArea = "contracts",
): Promise<string> {
  const noun = AREA_NOUN[area];
  const blocks = await manyContractBlocks(contracts);
  const turns: Anthropic.MessageParam[] = [];
  const all = [...history.map((h) => ({ q: h.question, a: h.answer as string | null })), { q: question, a: null }];
  all.forEach((t, i) => {
    turns.push({ role: "user", content: i === 0 ? [...blocks, { type: "text", text: t.q }] : t.q });
    if (t.a !== null) turns.push({ role: "assistant", content: t.a });
  });
  const one = contracts.length === 1;
  const msg = await client().messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium" },
    system: `You answer questions about ${one ? `one ${noun}` : `${contracts.length} ${noun}s`}, attached at the start of the conversation${one ? "" : ", each introduced by a line naming it (Contract A, B, …)"}. ${plainFor(area)}
Lead with the direct answer in the first sentence. Then give the details that back it up${one ? "" : ", naming the document by its name (not just its letter) each time"}, and say where it comes from (section, paragraph or page) so it can be checked. Keep it short. You may use **bold** and "- " bullet lines; no tables or headings.
If the question needs something the ${one ? noun : `${noun}s`} don't cover (${area === "health" ? "what's normal, what it could mean, what to do next" : "state law, what's normal, what to do next"}), say what they say first, then give general guidance and say plainly that it's general guidance, not ${adviceWord(area)}. Today is ${today}.`,
    messages: turns,
  });
  return textOf(msg);
}
