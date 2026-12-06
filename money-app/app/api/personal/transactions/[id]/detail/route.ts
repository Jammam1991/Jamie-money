import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildAccountLabel, toTransferTarget } from "@/lib/account-classify";
import { normalizePayee } from "@/lib/cashflow";
import type { ModalTx } from "@/app/personal/transactions/TransactionDetailModal";
import type { Tag } from "@/app/personal/transactions/actions";
import { SEND_TO_BUSINESS_CLASSES } from "@/app/personal/transactions/send-to-business-classes";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: txId } = await params;

  // Phase timings, emitted as a Server-Timing header. "Why is the popup slow?"
  // is then one glance at the request's Timing tab in devtools instead of a
  // deploy — the answer is whichever phase owns the milliseconds.
  const t0 = Date.now();
  const marks: [string, number][] = [];
  let last = t0;
  const mark = (name: string) => {
    const now = Date.now();
    marks.push([name, now - last]);
    last = now;
  };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  mark("auth");
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // ── Wave 1: the base row plus everything keyed only by txId/user_id ────────
  // The base row used to be a lone round trip before the batch below could
  // even start; nothing in this wave depends on the row's own fields, so they
  // all go out together and the wall-clock cost is the slowest one.
  const [
    { data: found },
    { data: tagRows },
    { data: allTagsRaw },
    { data: acctList },
    { data: refundTrackerRow },
    { data: manualRows },
    { data: bizCatRows },
    { data: alreadySentRow },
  ] = await Promise.all([
    supabase
      .from("transactions")
      .select(
        "id,date,account,payee,statement_name,usage,category,exclusion,amount,status,reviewed,flagged,is_split,is_split_parent,notes,plaid_account_id,created_via,distribution_override,source_hash,confidence",
      )
      .eq("id", txId)
      .eq("user_id", user.id)
      .single(),
    supabase.from("transaction_tags").select("tag_id").eq("transaction_id", txId),
    supabase
      .from("tags")
      .select("id,name,color")
      .eq("user_id", user.id)
      .eq("side", "personal")
      .order("name"),
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, type, subtype, mask, is_hidden, scope, plaid_items(institution_name)")
      .eq("user_id", user.id),
    supabase
      .from("refund_trackers")
      .select("*")
      .eq("transaction_id", txId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("manual_recurring").select("payee_key").eq("user_id", user.id),
    supabase
      .from("business_accounts")
      .select("id, path, classification")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .in("classification", SEND_TO_BUSINESS_CLASSES as unknown as string[])
      .order("path"),
    supabase
      .from("business_transactions")
      .select("id")
      .eq("user_id", user.id)
      .eq("source_hash", `personal-to-biz:${txId}`)
      .maybeSingle(),
  ]);

  mark("wave1");
  if (!found) {
    return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
  }

  let tx: ModalTx = { ...found, amount: Number(found.amount) } as ModalTx;

  // There used to be a second wave here: a `plaid_accounts` lookup for this
  // row's account, and the payee-history scan behind the "Suggested" category.
  //
  // The account lookup was a duplicate — wave 1 already pulled every one of
  // this user's plaid_accounts, so the row is in hand and buildAccountLabel
  // only reads custom_name/name/institution_name, all of which wave 1 selects.
  //
  // The payee scan is the expensive one, and it is now its own endpoint
  // (./suggest) that the popup fetches alongside this one. `transactions` has
  // no index on payee, so `where user_id = … and payee = …` walks every row
  // this user owns — for a payee that appears once (a bank's overdraft-fee
  // wording, a Zelle confirmation code) there is no early exit. Nothing else
  // in the popup needs it, so it no longer holds the whole modal hostage.

  // Build allTags
  const allTags: Tag[] = (allTagsRaw ?? []) as Tag[];

  // Build txTags
  const byId = new Map(allTags.map((t) => [t.id, t]));
  const txTags: Tag[] = (tagRows ?? [])
    .map((r: { tag_id: string }) => byId.get(r.tag_id))
    .filter((t): t is Tag => !!t);

  // Build accountNames from plaid_accounts (much faster than 5000-row transactions query)
  // Supabase returns plaid_items as an array when using a join, so we normalise it here.
  const accountNames: string[] = (acctList ?? []).map((a) => {
    const items = a.plaid_items;
    const normalised = {
      ...a,
      plaid_items: Array.isArray(items) ? (items[0] ?? null) : items,
    };
    return buildAccountLabel(normalised);
  });

  // Structured transfer targets (real Plaid type + last-4 mask) so the picker
  // can hide cards/loans and rank the "transfer to CHK 6138" account first.
  const transferTargets = (acctList ?? []).map((a) => {
    const items = a.plaid_items;
    const normalised = { ...a, plaid_items: Array.isArray(items) ? (items[0] ?? null) : items };
    return toTransferTarget(normalised);
  });

  // Options for the account switcher in the modal: non-hidden personal accounts.
  // `name` is the raw Plaid name stored in transactions.account; `label` is the display string.
  const plaidAccountOptions = (acctList ?? [])
    .filter((a) => !a.is_hidden && (a.scope as string | null) !== "business")
    .map((a) => {
      const items = a.plaid_items;
      const normalised = { ...a, plaid_items: Array.isArray(items) ? (items[0] ?? null) : items };
      return { id: a.id as string, name: (a.name as string) ?? "", label: buildAccountLabel(normalised) };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  // Apply account_label to tx, from the account list wave 1 already loaded.
  const acctRow = tx.plaid_account_id
    ? (acctList ?? []).find((a) => a.id === tx.plaid_account_id)
    : null;
  if (acctRow) {
    const items = acctRow.plaid_items;
    tx = {
      ...tx,
      account_label: buildAccountLabel({
        ...acctRow,
        plaid_items: Array.isArray(items) ? (items[0] ?? null) : items,
      }),
    };
  }

  // Apply recurring state
  const pinnedKeys = new Set((manualRows ?? []).map((r) => r.payee_key as string));
  const key = normalizePayee(tx.payee);
  if (key && pinnedKeys.has(key)) {
    tx = { ...tx, is_recurring: true, recurring_cadence: "monthly" };
  } else {
    tx = { ...tx, is_recurring: false, recurring_cadence: null };
  }

  // Apply refund tracker
  if (refundTrackerRow) {
    tx = { ...tx, refund_tracker: refundTrackerRow };
  }

  // Moved-from-business split: this personal row is only *part* of a larger
  // business-card charge (source_hash = "bizfeedmirror-split:<feedId>:<idx>").
  // Look up the parent charge so the modal can say "portion of a $X charge"
  // instead of pretending it's a standalone transaction.
  const srcHash = found.source_hash as string | null;
  if (srcHash?.startsWith("bizfeedmirror-split:")) {
    const feedId = srcHash.split(":")[1];
    if (feedId) {
      const { data: parentFeed } = await supabase
        .from("business_bank_feed")
        .select("amount, merchant_name, name, business_transaction_id")
        .eq("id", feedId)
        .maybeSingle();
      if (parentFeed) {
        tx = {
          ...tx,
          moved_split_parent_amount: Math.abs(Number(parentFeed.amount)),
          moved_split_parent_payee:
            (parentFeed.merchant_name as string | null) ??
            (parentFeed.name as string | null) ??
            null,
        };

        // Pull the business journal lines so the banner can show exactly how
        // the charge was divided (what stayed as a business expense vs. what
        // was moved to personal), not just the parent total.
        const bizTxId = parentFeed.business_transaction_id as string | null;
        if (bizTxId) {
          const { data: bizLines } = await supabase
            .from("business_transaction_lines")
            .select("account_path, classification, debit, memo")
            .eq("transaction_id", bizTxId)
            .eq("user_id", user.id)
            .order("line_order");
          const portions = (bizLines ?? [])
            .filter((l) => Number(l.debit) > 0 && l.classification !== "liability" && l.classification !== "asset")
            .map((l) => ({
              account_path: l.account_path as string,
              classification: l.classification as string,
              amount: Number(l.debit),
              memo: (l.memo as string | null) ?? null,
            }));
          if (portions.length > 0) {
            tx = {
              ...tx,
              moved_split_biz_tx_id: bizTxId,
              moved_split_portions: portions,
            };
          }
        }
      }
    }
  }

  // Fetch split portions for the breakdown display.
  // Prefer source_hash prefix (precise) then fall back to payee+date+account match.
  let splitParts: { id: string; amount: number; category: string | null }[] = [];
  if (found.is_split || found.is_split_parent) {
    let fetched: typeof splitParts = [];

    const sourceHash = found.source_hash as string | null;
    if (found.is_split && sourceHash?.startsWith("split:")) {
      const parentId = sourceHash.split(":")[1];
      if (parentId) {
        const { data } = await supabase
          .from("transactions")
          .select("id,amount,category")
          .eq("user_id", user.id)
          .like("source_hash", `split:${parentId}:%`)
          .order("amount");
        fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
      }
    } else if (found.is_split_parent) {
      const { data } = await supabase
        .from("transactions")
        .select("id,amount,category")
        .eq("user_id", user.id)
        .like("source_hash", `split:${txId}:%`)
        .order("amount");
      fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
    }

    if (fetched.length === 0) {
      let q = supabase
        .from("transactions")
        .select("id,amount,category")
        .eq("user_id", user.id)
        .eq("is_split", true)
        .eq("date", found.date)
        .eq("account", found.account);
      if (found.payee) {
        q = q.eq("payee", found.payee);
      } else {
        q = q.is("payee", null);
      }
      const { data } = await q.order("amount");
      fetched = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
    }

    splitParts = fetched;
  }

  const businessCategories = (bizCatRows ?? []) as { id: string; path: string; classification: string }[];
  const alreadySentToBusiness = !!alreadySentRow;

  mark("extras");
  return NextResponse.json(
    {
      tx,
      allTags,
      txTags,
      accountNames,
      transferTargets,
      plaidAccountOptions,
      splitParts,
      businessCategories,
      alreadySentToBusiness,
    },
    {
      headers: {
        "Server-Timing": [
          ...marks.map(([name, ms]) => `${name};dur=${ms}`),
          `total;dur=${Date.now() - t0}`,
        ].join(", "),
      },
    },
  );
}
