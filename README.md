# Jamie's Money

A simple, friendly money app — three pages, mobile-first:

- **Home** — overall "how you're doing" status, net worth, money in/out, recent activity
- **Divorce** — support payments, lawyer costs, what's being split, key dates, documents
- **Debt** — what's owed, paid-off progress, debt-free target

Built with Next.js. Currently shows sample data (`src/lib/data.ts`); the bank feed
(Plaid) and saved details (Supabase) get wired in next.

Runs on its own accounts (Supabase, Vercel, Plaid) — fully separate from any other app.

## Money App (personal copy)

Jamie's copy of Money App lives in its own repo,
[cmassenz-design/jamie-money-app](https://github.com/cmassenz-design/jamie-money-app),
and runs at jamie-money-app.vercel.app. It isn't part of this repo.

## Passwords & codes

The Passwords page holds logins, PINs, door and alarm codes, Wi-Fi, account
numbers and locked notes. Admin adds them on Settings; Jamie can read them.

- **Key** — `PASSWORDS_KEY` in Vercel locks everything saved. Never in the database.
- **Database** — run `supabase/passwords.sql` in Supabase (safe to run again).
  The last part adds the column that remembers whether an entry is a PIN, a
  code and so on. Until it's run, everything still saves but shows as a login.

## Linking Jamie's bank (Plaid)

`/bank-setup` walks Jamie through it on his phone, one step at a time:

1. Make a free Plaid account (on Plaid's site).
2. Turn on Plaid's free Trial plan, which allows real banks for up to 10 accounts.
3. Paste the client_id and Production secret. The app checks them with Plaid
   before saving, and keeps the secret sealed in the `settings` table (key
   derived from `ADMIN_PASSWORD`).
4. Connect the bank through Plaid's own window.

Jamie gets there from the "Link your bank" card on Financial Picture and All
the details, which shows until a bank is linked. Needs `supabase/plaid_bank_feed.sql`
run once. `PLAID_CLIENT_ID` / `PLAID_SECRET` / `PLAID_ENV` in Vercel still work
as a fallback, but keys pasted in the app take priority.

## Setting up the Career page

1. **Database** — run `supabase/career.sql` in Supabase (SQL Editor → New query → Run).
   Safe to run more than once. Until this is done the page opens fine but every
   save says so in plain words.

2. **Job search** (optional) — add these in Vercel → Settings → Environment
   Variables, then redeploy. Whatever is set gets used; with none set the page
   says searching isn't switched on and everything else still works.

   | Variable | Where to get it |
   | --- | --- |
   | `ADZUNA_APP_ID` + `ADZUNA_APP_KEY` | [developer.adzuna.com](https://developer.adzuna.com/) — instant, free, ~1,000 searches a month |
   | `ADZUNA_COUNTRY` | Two-letter country code. Defaults to `us` if unset |
   | `JOOBLE_API_KEY` | [jooble.org/api/about](https://jooble.org/api/about) — free, sent by email after a short form |

**Why not Indeed or LinkedIn directly?** Indeed closed its public job API to new
builders in 2024 and blocks server requests outright; LinkedIn's jobs API has
been partner-only since 2015 and isn't accepting new partners. The aggregators
above carry listings syndicated from many of the same boards, and pasting a job
link works on most sites either way.
