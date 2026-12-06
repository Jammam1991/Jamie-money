"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  usePlaidLink,
  type PlaidLinkOnSuccess,
  type PlaidLinkOnSuccessMetadata,
  type PlaidLinkOnExit,
  type PlaidLinkOnEvent,
} from "react-plaid-link";
import { describePlaidExit, type PlaidExitError } from "@/lib/plaid-link-error";

type Props = {
  // When set, Link runs in update mode for this Item (reconnect flow).
  itemId?: string;
  // Whether this link is for personal or business accounts.
  scope?: "personal" | "business";
  // Visual variant.
  variant?: "primary" | "secondary" | "menu" | "quiet";
  // Override the label.
  children?: React.ReactNode;
  // Called after a successful exchange so the parent can refresh.
  onLinked?: () => void;
};

// A button that fetches a link_token, opens Plaid Link, and on success exchanges
// the public_token. Designed for "+ Account" and "Reconnect" actions.
export function PlaidLinkButton({ itemId, scope = "personal", variant = "primary", children, onLinked }: Props) {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestedRef = useRef(false);
  // Last failure Link reported through `onEvent`. Link fires ERROR the moment
  // the institution refuses, but `onExit` only fires when the user finally
  // closes the modal — and for some failures Link exits with a null error even
  // though it had just painted its "Something went wrong" screen. Holding the
  // ERROR payload here means the reason survives however the session ends,
  // including after the user taps "Try again" a few times first.
  const lastEventErrorRef = useRef<PlaidExitError | null>(null);
  const institutionRef = useRef<string | null>(null);

  const fetchToken = useCallback(async () => {
    setLoading(true);
    setError(null);
    lastEventErrorRef.current = null;
    institutionRef.current = null;
    try {
      const r = await fetch("/api/plaid/link-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(itemId ? { itemId } : {}),
      });
      const j = await r.json();
      if (!r.ok || !j.link_token) {
        setError(j.error ?? "Failed to start Plaid");
        return;
      }
      setLinkToken(j.link_token);
      // Persist so the /plaid-oauth page can resume after an OAuth redirect.
      localStorage.setItem("plaid_pending_link_token", j.link_token);
      localStorage.setItem("plaid_pending_scope", scope);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start Plaid");
    } finally {
      setLoading(false);
    }
  }, [itemId, scope]);

  const onSuccess = useCallback<PlaidLinkOnSuccess>(
    async (public_token: string, metadata: PlaidLinkOnSuccessMetadata) => {
      try {
        const r = await fetch("/api/plaid/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            public_token,
            scope,
            institution: metadata.institution
              ? {
                  institution_id: metadata.institution.institution_id,
                  name: metadata.institution.name,
                }
              : undefined,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          setError(j.error ?? "Failed to save account");
          return;
        }
        setLinkToken(null);
        requestedRef.current = false;
        localStorage.removeItem("plaid_pending_link_token");
        localStorage.removeItem("plaid_pending_scope");
        // Kick off transaction sync for the newly connected item (fire-and-forget).
        if (j.supabase_item_id) {
          fetch("/api/plaid/sync-transactions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId: j.supabase_item_id }),
          }).catch(() => {});
        }
        onLinked?.();
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to save account");
      }
    },
    [scope, onLinked, router],
  );

  // Record every failure Link reports while the modal is still open, plus the
  // institution it is talking to, so `onExit` can name the bank in the message.
  const onEvent = useCallback<PlaidLinkOnEvent>((eventName, metadata) => {
    if (metadata.institution_name) institutionRef.current = metadata.institution_name;
    if (metadata.error_code) {
      lastEventErrorRef.current = {
        error_type: metadata.error_type,
        error_code: metadata.error_code,
        error_message: metadata.error_message,
      };
    }
    // A retry that gets further should not keep showing the earlier failure.
    if (eventName === "HANDOFF" || eventName === "SELECT_INSTITUTION") {
      lastEventErrorRef.current = null;
    }
  }, []);

  const onExit = useCallback<PlaidLinkOnExit>((err, metadata) => {
    setLinkToken(null);
    requestedRef.current = false;
    localStorage.removeItem("plaid_pending_link_token");
    localStorage.removeItem("plaid_pending_scope");
    // Plaid Link shows one generic "Something went wrong" screen for every
    // institution-side failure. The specific reason only ever arrives here, so
    // surface it instead of leaving the user to guess whether the bank is down,
    // the password changed, or our token expired.
    const reason = describePlaidExit(
      err ?? lastEventErrorRef.current,
      metadata?.institution?.name ?? institutionRef.current,
    );
    // `reason` is null when the user simply closed Link without hitting a
    // failure — that is not an error and must not paint anything red.
    if (reason) setError(reason);
  }, []);

  const config = { token: linkToken, onSuccess, onExit, onEvent };
  const { open, ready } = usePlaidLink(config);

  // Open Link automatically once the token has been issued.
  useEffect(() => {
    if (linkToken && ready && requestedRef.current) {
      open();
    }
  }, [linkToken, ready, open]);

  const onClick = async () => {
    requestedRef.current = true;
    await fetchToken();
  };

  const label = children ?? (itemId ? "Reconnect" : "Account");
  const baseCls =
    variant === "primary"
      ? "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
      : variant === "quiet"
      ? "text-xs font-semibold text-muted hover:text-foreground px-2.5 py-1 rounded-md hover:bg-surface disabled:opacity-50"
      : variant === "menu"
      ? "w-full flex items-center gap-2 px-3 py-2 text-sm text-faint hover:bg-inverted/60 rounded-lg transition-colors disabled:opacity-60 text-left"
      : "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60";

  return (
    <div className={variant === "menu" ? "contents" : "inline-flex flex-col items-end gap-1"}>
      <button type="button" onClick={onClick} disabled={loading} className={baseCls}>
        {(variant === "primary" || variant === "menu") && !itemId && (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        )}
        {loading ? "Loading…" : label}
      </button>
      {/* Plaid's reasons are full sentences — cap the width so they wrap into a
          readable block instead of a one-word-per-line column. */}
      {error && (
        <span className="text-[11px] leading-snug text-neg max-w-[18rem] text-left whitespace-normal">
          {error}
        </span>
      )}
    </div>
  );
}