"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlaidLink, type PlaidLinkOnSuccess, type PlaidLinkOnExit } from "react-plaid-link";
import { describePlaidExit } from "@/lib/plaid-link-error";

// Landing page for Plaid OAuth institutions (e.g. Amex).
// Plaid redirects here after the user approves access on their bank's site.
// We re-initialize Plaid Link with the saved token and the current URL so
// Plaid can complete the OAuth handshake and fire onSuccess.
export default function PlaidOAuthPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState<string | null>(null);
  const [scope, setScope] = useState<"personal" | "business">("personal");
  const [error, setError] = useState<string | null>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    const savedToken = localStorage.getItem("plaid_pending_link_token");
    const savedScope = localStorage.getItem("plaid_pending_scope");
    if (!savedToken) {
      setError("Session expired. Please try linking your account again.");
      return;
    }
    setToken(savedToken);
    setRedirectUri(window.location.href);
    if (savedScope === "business") setScope("business");
  }, []);

  const onSuccess: PlaidLinkOnSuccess = async (public_token, metadata) => {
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
      localStorage.removeItem("plaid_pending_link_token");
      localStorage.removeItem("plaid_pending_scope");
      if (!r.ok) {
        setError(j.error ?? "Failed to save account");
        return;
      }
      // Kick off transaction sync for the newly connected item (fire-and-forget).
      if (j.supabase_item_id) {
        fetch("/api/plaid/sync-transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: j.supabase_item_id }),
        }).catch(() => {});
      }
      router.push("/settings/accounts");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save account");
    }
  };

  // This page had no exit handler at all, so an OAuth handshake that failed on
  // the bank's side left "Completing connection…" on screen forever with no
  // reason given. Report what Plaid actually said, and let the user back out.
  const onExit: PlaidLinkOnExit = (err, metadata) => {
    const reason = describePlaidExit(err, metadata?.institution?.name);
    setError(reason ?? "Connection cancelled before it finished.");
  };

  const { open, ready } = usePlaidLink(
    token && redirectUri
      ? { token, receivedRedirectUri: redirectUri, onSuccess, onExit }
      : { token: null as unknown as string, onSuccess, onExit },
  );

  useEffect(() => {
    if (ready && token && redirectUri && !openedRef.current) {
      openedRef.current = true;
      open();
    }
  }, [ready, token, redirectUri, open]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-inverted">
        <div className="text-center space-y-4">
          <p className="text-neg text-sm">{error}</p>
          <a href="/settings/accounts" className="text-accent text-sm underline">
            Back to accounts
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-inverted">
      <p className="text-faint text-sm">Completing connection…</p>
    </div>
  );
}