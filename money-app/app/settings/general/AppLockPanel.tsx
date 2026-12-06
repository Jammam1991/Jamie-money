"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PrefRow } from "./PreferencesPanel";

// Settings → General → Security: the Face ID lock for the iPhone app.
// The lock itself lives in the app (ios/MoneyApp/AppLock.swift) and is saved
// on the phone, so this only works inside the app. It asks through the web
// view's `biometrics` message handler and hears back on `moneyapp:biometrics`.

type Status = {
  available: boolean;
  kind: "faceID" | "touchID" | "opticID" | "passcode";
  biometrics: boolean;
  enabled: boolean;
  error?: string;
};

type Bridge = { postMessage(body: unknown): void };

function bridge(): Bridge | null {
  const w = window as Window & { webkit?: { messageHandlers?: { biometrics?: Bridge } } };
  return w.webkit?.messageHandlers?.biometrics ?? null;
}

type Where = "checking" | "web" | "old-app" | "app";

// Where this page is open; settled on the client only, so the server and the
// first client render agree.
const noSubscribe = () => () => {};
const whereNow = (): Where =>
  bridge() ? "app" : /MoneyAppiOS/.test(navigator.userAgent) ? "old-app" : "web";
const whereOnServer = (): Where => "checking";

const NAMES: Record<Status["kind"], string> = {
  faceID: "Face ID",
  touchID: "Touch ID",
  opticID: "Optic ID",
  passcode: "Passcode",
};

export function AppLockPanel() {
  const where = useSyncExternalStore(noSubscribe, whereNow, whereOnServer);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const native = bridge();
    if (!native) return;
    const onStatus = (e: Event) => {
      const next = (e as CustomEvent<Status>).detail;
      setStatus(next);
      setBusy(false);
      setError(next.error ?? null);
    };
    // Face ID can be switched off for the app in iPhone Settings meanwhile.
    const onVisible = () => {
      if (document.visibilityState === "visible") native.postMessage({ action: "status" });
    };
    window.addEventListener("moneyapp:biometrics", onStatus);
    document.addEventListener("visibilitychange", onVisible);
    native.postMessage({ action: "status" });
    return () => {
      window.removeEventListener("moneyapp:biometrics", onStatus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function toggle() {
    const native = bridge();
    if (!native || !status || busy) return;
    setBusy(true);
    setError(null);
    native.postMessage({ action: "set", enabled: !status.enabled });
  }

  const name = status ? NAMES[status.kind] : "Face ID";
  let description: string;
  if (where === "web") description = "Turn this on in the Money App app on your iPhone. It asks for Face ID each time you open the app.";
  else if (where === "old-app") description = "Update the Money App iPhone app to use this.";
  else if (!status) description = "Checking this iPhone…";
  else if (!status.available && !status.enabled) description = "Set a passcode on this iPhone first (Settings → Face ID & Passcode).";
  else if (status.kind === "passcode") description = "Ask for your iPhone passcode each time you open Money App.";
  else {
    description = `Ask for ${name} each time you open Money App on this iPhone. Your passcode works if ${name} doesn't.`;
    if (!status.biometrics) description += ` ${name} is off for Money App in iPhone Settings, so it will ask for your passcode.`;
  }

  const canToggle = where === "app" && !!status && !busy && (status.available || status.enabled);

  return (
    <div className="px-5 py-1">
      <PrefRow
        label={`${name} lock`}
        description={busy ? `Waiting for ${name}…` : description}
        enabled={!!status?.enabled}
        onToggle={toggle}
        disabled={!canToggle}
      />
      {error && <p className="pb-3 -mt-1 text-xs text-rose-600">{error}</p>}
    </div>
  );
}
