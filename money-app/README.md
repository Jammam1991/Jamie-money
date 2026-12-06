# Money App — personal copy

A copy of Chris's Money App with only the **Personal** side: same design, same
pages, same bank sync. There's no Business, Global or Rental side and no profile
switcher. It's for one person.

It's a separate app from the one at the root of this repo. It has its own
Vercel project and its own Supabase database, and shares no data with Chris's
Money App.

## What's in it

Overview, Transactions, Categories, Statement Analyzer, Reconcile, Accounts
(+ Cash), Budget, Cash Flow, Bill Pay, Recurring, Benefits, Debt, Credit Report,
Pay & Income, Tax Center, Reports, Contracts, Estate, Health, and the Tools menu
(Upload, Vehicles, Real Estate). It also has Tasks, Calendar, Projects,
Ask Claude, notifications and Settings.

## Setting it up (one time)

### 1. Database (Supabase)

1. At [supabase.com](https://supabase.com), create a **new** project.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql` and click
   **Run**. This creates the tables, security rules and storage buckets. It
   holds no data.
3. **Authentication → Sign In / Providers → GitHub**: turn it on. (Sign-in is
   with GitHub, as in Money App.) You'll need a GitHub OAuth app:
   GitHub → Settings → Developer settings → OAuth Apps → New. Set its
   callback URL to the one Supabase shows on that screen
   (`https://<project>.supabase.co/auth/v1/callback`).
4. **Authentication → URL Configuration**:
   - Site URL: the app's Vercel address (from step 2), e.g. `https://jamie-money-app.vercel.app`
   - Redirect URLs: add `https://<that address>/auth/callback`
5. Once Jamie has signed in for the first time, go to **Authentication →
   Sign In / Providers** and turn off **Allow new users to sign up**, so nobody
   else can make an account.

### 2. Hosting (Vercel)

1. **Add New → Project**, import this repo (`Jamie-money`).
2. Set **Root Directory** to `money-app`. Framework: Next.js.
3. Add the environment variables below, then deploy.
4. In the project's **Settings → Git**, turn on **Skip deployments when there
   are no changes to the root directory**, so changes to Jamie's other app
   don't rebuild this one.

| Variable | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Same page → `anon` public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page → `service_role` key (secret) |
| `NEXT_PUBLIC_APP_URL` | The app's own address, e.g. `https://jamie-money-app.vercel.app` (no trailing slash) |
| `CRON_SECRET` | Any long random string. Vercel's daily jobs send it so nobody else can trigger them |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | From Jamie's own [Plaid](https://dashboard.plaid.com) account (Developers → Keys) |
| `PLAID_ENV` | `production` for real banks (`sandbox` to try it with fake ones) |
| `ANTHROPIC_API_KEY` | From [console.anthropic.com](https://console.anthropic.com). Powers Ask Claude, receipt and statement reading, and auto-categorizing |

Optional:

| Variable | What it turns on |
| --- | --- |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Lets the app send emails (bill reminders, "a bank stopped syncing"). Use a Gmail app password, not the real one |
| `BILL_REMINDER_TO`, `CONNECTION_ALERT_TO` | Where those emails go |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Calendar on the Calendar page |

### 3. Plaid

In the Plaid dashboard, under **Developers → API → Allowed redirect URIs**, add
`https://<the app's address>/plaid-oauth`. Some banks (Chase, Capital One…)
need this.

### 4. Use it

Open the app, sign in with GitHub, go to **Settings → Accounts → + Link
Account** and connect the banks. Transactions start coming in right away.
After that, a sync runs every morning.

On iPhone: open it in Safari → Share → **Add to Home Screen**.

## Daily jobs

Set in `vercel.json`. All run once a day, which works on Vercel's free plan:
bank sync, the "a bank stopped syncing" check, bill reminders, money alerts,
and the morning summary.

## Deploying changes

Push to `main`. Vercel builds and deploys `money-app/` automatically. Other
branches only build when they have a pull request.
