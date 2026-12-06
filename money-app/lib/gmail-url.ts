// No server imports: the Email page's browser-side sheets use this too.

/** The conversation in Gmail on the web (and the Gmail app, which opens these links).
 *  The account goes in `?authuser=`, not the `/u/<email>/` path: Gmail answered
 *  `/u/name%40gmail.com/` with "Temporary Error (404)" (2026-11-26). `authuser`
 *  picks the right signed-in account and Gmail keeps the `#all/<thread>` part. */
export function gmailWebUrl(threadId: string, account: string | null): string {
  return account
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${threadId}`
    : `https://mail.google.com/mail/u/0/#all/${threadId}`;
}
