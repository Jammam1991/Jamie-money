// Public privacy policy (2026-12-01). Google's consent-screen Branding page
// wants a privacy policy link before the app can leave "Testing", and in
// Testing every Google sign-in expires after 7 days. Reachable signed out
// (lib/supabase/middleware.ts lets /privacy through).
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy – Money App" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-[15px] leading-relaxed text-foreground">
      <h1 className="mb-1 text-2xl font-bold">Privacy policy</h1>
      <p className="mb-6 text-sm text-muted">Money App · updated December 1, 2026</p>

      <p className="mb-4">
        Money App is a private, single-owner app. Only its owner can sign in. It is not offered to the public.
      </p>

      <h2 className="mb-2 mt-6 text-lg font-semibold">Google data</h2>
      <p className="mb-4">
        When the owner connects a Google account, the app reads and changes that account&apos;s Gmail, Calendar and
        Contacts only to show them inside the app and to carry out what the owner taps there (archive, reply, add an
        event and so on). The Google sign-in is stored on the app&apos;s server and never shown in the browser.
      </p>
      <p className="mb-4">
        Google data is not sold, shared with anyone, used for advertising, or used to train AI models. Money App&apos;s
        use of information received from Google APIs adheres to the{" "}
        <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2 className="mb-2 mt-6 text-lg font-semibold">Removing access</h2>
      <p className="mb-4">
        Disconnecting an account in the app deletes its saved sign-in. Access can also be removed at any time at{" "}
        <a className="underline" href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
      </p>
    </main>
  );
}
