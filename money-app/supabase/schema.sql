-- =====================================================================
-- Money App (personal copy) — database setup.
-- Paste into Supabase → SQL Editor → Run, once, on a NEW empty project.
-- Structure only, no data.
--
-- Generated from the source project's system catalog. Contains tables,
-- constraints, indexes, functions, triggers, RLS policies, storage
-- buckets/policies and function grants. Most statements are re-runnable
-- (if not exists / or replace / drop ... if exists before create).
--
-- The SQL Editor may warn about "destructive operations" because of the
-- "drop policy/trigger if exists" lines. That is expected on a new
-- project (nothing exists yet) - confirm and run.
-- =====================================================================


-- === 1. Extensions ===================================================
create extension if not exists pg_trgm with schema public;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;


-- === 2. Sequences ====================================================
create sequence if not exists public.plaid_balance_snapshots_id_seq as bigint increment by 1 minvalue 1 maxvalue 9223372036854775807 start with 1 cache 1;


-- === 3. Tables (columns only) ========================================

create table if not exists public.alert_badge_reviews (
  user_id uuid not null,
  badge text not null,
  reviewed_on date not null,
  items jsonb default '[]'::jsonb not null,
  updated_at timestamp with time zone default now()
);

create table if not exists public.api_keys (
  id uuid default gen_random_uuid() not null,
  key_hash text not null,
  label text not null,
  created_at timestamp with time zone default now() not null,
  last_used_at timestamp with time zone,
  is_active boolean default true not null,
  user_id uuid
);

create table if not exists public.assets (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  category text not null,
  value numeric(14,2),
  whose text default 'joint'::text not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.auto_exclude_rules (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  payee_key text not null,
  scope text default 'personal'::text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.bill_categories (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  color text default 'slate'::text,
  sort_order integer default 0,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  scope text default 'personal'::text not null,
  persons text[]
);

create table if not exists public.bill_payments (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  bill_id uuid not null,
  year integer not null,
  month integer not null,
  due_date date not null,
  amount numeric(14,2) not null,
  paid boolean default false not null,
  paid_at timestamp with time zone,
  paid_amount numeric(14,2),
  created_at timestamp with time zone default now() not null,
  payment_status text default 'unpaid'::text not null,
  draft_date date,
  note text,
  snoozed_until date
);

create table if not exists public.bookkeeping_chats (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  convo_key text not null,
  messages jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.brokerage_client_notes (
  id uuid default gen_random_uuid() not null,
  client_id uuid not null,
  note_date date not null,
  note_text text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.brokerage_clients (
  id uuid default gen_random_uuid() not null,
  application_id text not null,
  submitted_date date not null,
  legal_name text not null,
  owner_name text not null,
  banking_code text not null,
  banker text not null,
  decision text not null,
  stage text not null,
  notes text,
  referred_to text,
  referral_date date,
  referral_status text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  phone text,
  email text,
  address text,
  outreach_status text,
  outreach_updated_at timestamp with time zone
);

create table if not exists public.budget_sections (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  scope text not null,
  name text not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table if not exists public.budget_sort (
  user_id uuid not null,
  scope text not null,
  category text not null,
  sort_order integer not null
);

create table if not exists public.budgets (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  scope text not null,
  category text not null,
  monthly_amount numeric(12,2) default 0 not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  parent_category text,
  projected_monthly numeric(12,2),
  section_id uuid,
  projected_month text
);

create table if not exists public.business_accounts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  parent_id uuid,
  path text not null,
  classification text not null,
  type text,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  tax_category text,
  loan_start_date date,
  loan_original_balance numeric(12,2),
  loan_interest_rate numeric(8,6),
  loan_term_months integer,
  loan_interest_account_id uuid,
  pnl_hidden boolean default false not null
);

create table if not exists public.business_bank_feed (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plaid_account_id uuid,
  plaid_transaction_id text not null,
  date date not null,
  name text not null,
  merchant_name text,
  amount numeric(14,2) not null,
  pending boolean default false not null,
  plaid_category text,
  status text default 'pending'::text not null,
  business_transaction_id uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  reviewed boolean default false not null,
  flagged boolean default false
);

create table if not exists public.business_bills (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vendor_id uuid,
  vendor_name text,
  bill_number text,
  issue_date date not null,
  due_date date,
  amount numeric(14,2) default 0 not null,
  amount_paid numeric(14,2) default 0 not null,
  status text default 'open'::text not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  source_hash text
);

create table if not exists public.business_contractors (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  business_name text,
  email text,
  phone text,
  address text,
  tax_id_encrypted text,
  tax_id_last4 text,
  tax_id_type text,
  w9_on_file boolean default false not null,
  payment_method text,
  notes text,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.business_customers (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  full_name text,
  email text,
  phone text,
  billing_address text,
  shipping_address text,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.business_employees (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  email text,
  phone text,
  address text,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.business_group_overrides (
  user_id uuid not null,
  scope text not null,
  category text not null,
  group_key text not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.business_invoices (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  customer_id uuid,
  customer_name text,
  invoice_number text,
  issue_date date not null,
  due_date date,
  amount numeric(14,2) default 0 not null,
  amount_paid numeric(14,2) default 0 not null,
  status text default 'open'::text not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  source_hash text
);

create table if not exists public.business_lease (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  lease_name text default 'Business Lease'::text not null,
  lease_text text,
  summary text,
  summary_generated_at timestamp with time zone,
  start_date date,
  end_date date,
  monthly_base_rent numeric(12,2),
  monthly_cam numeric(12,2),
  address text,
  landlord text,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.business_payer_profile (
  user_id uuid not null,
  legal_name text,
  dba_name text,
  ein_encrypted text,
  ein_last4 text,
  address_line1 text,
  address_line2 text,
  city text,
  state text,
  postal_code text,
  phone text,
  state_payer_no text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.business_pl_uploads (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  period_label text not null,
  uploaded_at timestamp with time zone default now(),
  rows jsonb default '[]'::jsonb not null
);

create table if not exists public.business_reconciliations (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  account_id uuid not null,
  account_path text not null,
  statement_start_date date,
  statement_end_date date not null,
  statement_balance numeric(14,2) not null,
  beginning_balance numeric(14,2) default 0 not null,
  cleared_balance numeric(14,2) default 0 not null,
  status text default 'in_progress'::text not null,
  notes text,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  method text default 'full'::text not null
);

create table if not exists public.business_transaction_lines (
  id uuid default gen_random_uuid() not null,
  transaction_id uuid not null,
  user_id uuid not null,
  account_id uuid,
  account_path text not null,
  classification text not null,
  memo text,
  debit numeric(14,2) default 0 not null,
  credit numeric(14,2) default 0 not null,
  line_order integer default 0 not null,
  cleared boolean default false not null,
  cleared_date date,
  reconciliation_id uuid
);

create table if not exists public.business_transaction_rules (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  enabled boolean default true not null,
  priority integer default 0 not null,
  payee_match text,
  payee_value text,
  amount_min numeric(14,2),
  amount_max numeric(14,2),
  direction text,
  set_account_id uuid,
  set_account_path text,
  set_payee text,
  set_exclude boolean,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  source_plaid_account_ids uuid[],
  source_account_label text,
  split_account_id uuid,
  split_account_path text,
  split_percent numeric(6,3),
  set_contractor_id uuid,
  set_contractor_name text
);

create table if not exists public.business_transaction_tags (
  transaction_id uuid not null,
  tag_id uuid not null
);

create table if not exists public.business_transactions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  date date not null,
  type text not null,
  num text,
  name text,
  memo text,
  amount numeric(14,2) default 0 not null,
  source_hash text not null,
  imported_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null,
  is_manual boolean default false not null,
  contractor_id uuid,
  reviewed boolean default false not null,
  reviewed_at timestamp with time zone,
  flagged boolean default false,
  distribution_override text,
  exclusion boolean default false not null,
  tax_flagged boolean default false not null,
  recurring boolean default false not null,
  confidence text,
  signed_amount numeric default 0 not null,
  mistake_full boolean default false not null,
  mistake_amount numeric,
  pnl_hidden boolean default false not null
);

create table if not exists public.business_vendors (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  full_name text,
  email text,
  phone text,
  address text,
  account_number text,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.calendar_feeds (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  url text not null,
  color text default '#3b82f6'::text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.card_benefit_usage (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  benefit_id uuid not null,
  period_key text not null,
  period_end date,
  used boolean default false not null,
  used_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.card_benefits (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  card text not null,
  name text not null,
  amount numeric(14,2) default 0 not null,
  cadence text not null,
  enrollment_required boolean default false not null,
  notes text,
  active boolean default true not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  person text default 'chris'::text not null
);

create table if not exists public.cashflow_date_overrides (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  recurring_key text not null,
  original_date date not null,
  new_date date not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.cashflow_instance_overrides (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  item_key text not null,
  occ_date date not null,
  amount numeric(14,2),
  new_date date,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  skipped boolean default false not null
);

create table if not exists public.cashflow_item_assignments (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  item_key text not null,
  account_path text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.contract_chats (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  contract_ids uuid[] not null,
  kind text not null,
  question text,
  answer text,
  comparison jsonb,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.contract_folders (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null,
  area text default 'contracts'::text not null
);

create table if not exists public.contract_questions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  contract_id uuid not null,
  question text not null,
  answer text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.contracts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  side text default 'personal'::text not null,
  kind text default 'other'::text not null,
  other_party text,
  start_date date,
  end_date date,
  notes text,
  files jsonb default '[]'::jsonb not null,
  summary jsonb,
  summary_status text default 'pending'::text not null,
  summary_error text,
  summarized_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  folder_id uuid,
  area text default 'contracts'::text not null,
  reading_marks jsonb,
  person text
);

create table if not exists public.cpa_access (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  email text not null,
  label text,
  status text default 'active'::text not null,
  expires_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  last_seen_at timestamp with time zone,
  passcode_set_at timestamp with time zone,
  auth_user_id uuid,
  failed_attempts integer default 0 not null,
  locked_until timestamp with time zone,
  show_headline boolean default true not null,
  show_schedule_c boolean default true not null,
  show_monthly boolean default true not null,
  show_flagged boolean default true not null,
  show_notes boolean default true not null,
  show_documents boolean default true not null,
  show_csv boolean default true not null,
  hide_fed boolean default false not null,
  allow_uploads boolean default false not null,
  allowed_years integer[],
  show_owner_funding boolean default false not null,
  role text default 'cpa'::text not null,
  lawyer_pages text[]
);

create table if not exists public.cpa_uploads (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  cpa_access_id uuid,
  uploaded_by_email text not null,
  kind text not null,
  tax_year integer,
  file_path text not null,
  original_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  summary jsonb,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.custom_categories (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.custom_pnl_adjustments (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  type text not null,
  category text,
  custom_label text,
  original_amount numeric(14,2),
  custom_amount numeric(14,2),
  excluded boolean default false not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  period text not null
);

create table if not exists public.debt_accounts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  scope text not null,
  name text not null,
  type text not null,
  balance numeric(14,2) default 0 not null,
  interest_rate numeric(6,3) default 0 not null,
  min_monthly_payment numeric(14,2) default 0 not null,
  opened_date date,
  notes text,
  plaid_account_id text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  section text,
  credit_report_day smallint,
  rate_type text default 'fixed'::text not null,
  intro_rate numeric(6,3),
  intro_rate_expires date,
  closed_at timestamp with time zone,
  rate_tiers jsonb,
  term_months integer,
  min_payment_manual boolean default false not null,
  secured_by text,
  excluded_from_debt_added boolean default false not null
);

create table if not exists public.debt_history (
  id uuid default gen_random_uuid() not null,
  account_id uuid not null,
  user_id uuid not null,
  date date not null,
  balance numeric(14,2) not null,
  payment_made numeric(14,2) default 0 not null,
  interest_charged numeric(14,2) default 0 not null,
  note text,
  created_at timestamp with time zone default now() not null,
  missed_payment boolean default false not null
);

create table if not exists public.debt_payoffs (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  from_debt_id uuid not null,
  to_debt_id uuid,
  amount numeric not null,
  date date not null,
  note text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.debt_sections (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.debt_snapshots (
  month_start date not null,
  total_debt_cents bigint not null,
  note text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.debts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  category text not null,
  balance numeric(14,2),
  whose text default 'joint'::text not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.documents (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  storage_path text not null,
  file_type text,
  asset_id uuid,
  debt_id uuid,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.email_links (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  thread_id text not null,
  kind text not null,
  task_id uuid,
  calendar_id text,
  event_id text,
  event_date date,
  title text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.email_reminders (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  account text not null,
  thread_id text not null,
  subject text,
  sender text,
  sender_email text,
  mail_date bigint,
  remind_at timestamp with time zone not null,
  returned_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.fico_history (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text not null,
  date date not null,
  score smallint not null,
  note text,
  created_at timestamp with time zone default now() not null,
  reasons jsonb,
  negatives jsonb,
  summary jsonb,
  inquiries jsonb,
  accounts_snapshot jsonb
);

create table if not exists public.form_1099_filings (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tax_year integer not null,
  contractor_id uuid,
  recipient_name text not null,
  recipient_business_name text,
  recipient_address text,
  recipient_tin_last4 text,
  recipient_tin_type text,
  box1_nonemployee_comp numeric(14,2) default 0 not null,
  box4_federal_withheld numeric(14,2) default 0 not null,
  box5_state_withheld numeric(14,2) default 0 not null,
  box6_state_payer_no text,
  box7_state_income numeric(14,2) default 0 not null,
  account_number text,
  status text default 'draft'::text not null,
  furnished_at timestamp with time zone,
  filed_at timestamp with time zone,
  is_correction boolean default false not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.ghl_contact_migration (
  blg_contact_id text not null,
  full_name text,
  email text,
  phone text,
  payload jsonb not null,
  opportunities jsonb,
  status text default 'pending'::text not null,
  gl_contact_id text,
  error text,
  notes_copied integer default 0 not null,
  attempts integer default 0 not null,
  migrated_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.google_accounts (
  user_id uuid not null,
  email text,
  refresh_token text not null,
  app_calendar_id text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.health_bills (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text default ''::text not null,
  biller text not null,
  visit_id uuid,
  provider_id uuid,
  service_date date,
  bill_date date,
  due_date date,
  billed numeric(12,2),
  insurance_paid numeric(12,2),
  you_owe numeric(12,2),
  paid numeric(12,2) default 0 not null,
  status text default 'open'::text not null,
  paid_date date,
  bill_number text,
  transaction_id uuid,
  record_id uuid,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.health_medications (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text default ''::text not null,
  name text not null,
  dose text,
  how_often text,
  reason text,
  provider_id uuid,
  pharmacy text,
  started date,
  stopped date,
  refill_date date,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.health_providers (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text default ''::text not null,
  name text not null,
  specialty text,
  practice text,
  phone text,
  email text,
  address text,
  portal_url text,
  notes text,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.health_visits (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text default ''::text not null,
  visit_date date not null,
  visit_time time without time zone,
  status text default 'done'::text not null,
  kind text default 'checkup'::text not null,
  provider_id uuid,
  place text,
  reason text,
  notes text,
  next_steps text,
  follow_up_date date,
  record_id uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.income_categories (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.investment_holdings (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plaid_account_id text not null,
  security_id text not null,
  security_name text,
  ticker_symbol text,
  security_type text,
  quantity numeric,
  institution_price numeric,
  institution_value numeric,
  cost_basis numeric,
  iso_currency_code text default 'USD'::text not null,
  institution_price_as_of date,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.lc_document_inbox (
  user_id uuid not null,
  inbound_key text not null,
  forward_address text,
  last_email_at timestamp with time zone,
  created_at timestamp with time zone default now()
);

create table if not exists public.lc_documents (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  category text default 'other'::text not null,
  title text not null,
  doc_date date,
  expires_on date,
  notes text,
  file_path text,
  file_name text,
  mime_type text,
  size_bytes bigint,
  source text default 'upload'::text not null,
  email_from text,
  email_subject text,
  body_text text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table if not exists public.lc_lease_terms (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tenant_id uuid not null,
  start_date date not null,
  end_date date,
  monthly_rent numeric(10,2) not null,
  notes text,
  file_path text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table if not exists public.lc_tenants (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  unit text,
  email text,
  phone text,
  notes text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create table if not exists public.legal_cases (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  status text default 'active'::text not null,
  case_number text,
  court text,
  other_side text,
  next_date date,
  next_what text,
  notes text,
  project_id uuid,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.legal_help_checklist (
  user_id uuid not null,
  for_person text not null,
  item_key text not null,
  done_on date default CURRENT_DATE not null
);

create table if not exists public.legal_help_tracker (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  for_person text not null,
  program_key text not null,
  custom_name text,
  custom_phone text,
  custom_website text,
  status text default 'not_started'::text not null,
  contacted_on date,
  follow_up_on date,
  case_no text,
  contact_name text,
  notes text,
  log jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.legal_lawyers (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  firm text,
  specialty text,
  status text default 'considering'::text not null,
  phone text,
  email text,
  website text,
  address text,
  rate text,
  retainer numeric(12,2),
  notes text,
  case_ids uuid[] default '{}'::uuid[] not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.legal_logs (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  case_id uuid,
  lawyer_id uuid,
  kind text default 'call_out'::text not null,
  happened_on date default CURRENT_DATE not null,
  happened_time time without time zone,
  minutes integer,
  summary text not null,
  details text,
  amount numeric(12,2),
  created_at timestamp with time zone default now() not null
);

create table if not exists public.mail_accounts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  email text not null,
  refresh_token text not null,
  created_at timestamp with time zone default now() not null,
  provider text default 'gmail'::text not null
);

create table if not exists public.manual_recurring (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  payee_raw text not null,
  payee_key text not null,
  cadence text not null,
  amount numeric(14,2) not null,
  category text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  account text,
  profile text
);

create table if not exists public.merchant_categories (
  user_id uuid not null,
  merchant_key text not null,
  sample_payee text,
  recognized boolean default false not null,
  personal_category text,
  business_account_path text,
  what_they_sell text,
  model text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.money_settings (
  key text not null,
  value jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.nav_page_settings (
  user_id uuid not null,
  scope text not null,
  keys jsonb default '[]'::jsonb not null,
  hidden jsonb default '[]'::jsonb not null,
  labels jsonb default '{}'::jsonb not null,
  updated_at timestamp with time zone default now()
);

create table if not exists public.net_worth_snapshots (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text not null,
  snapshot_date date not null,
  net_worth numeric(14,2) not null,
  assets numeric(14,2) not null,
  debts numeric(14,2) not null,
  created_at timestamp with time zone default now()
);

create table if not exists public.notification_preferences (
  user_id uuid not null,
  kind text not null,
  enabled boolean default true not null
);

create table if not exists public.notifications (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  scope text not null,
  kind text not null,
  severity text default 'info'::text not null,
  title text not null,
  body text,
  link_url text,
  amount numeric(14,2),
  meta jsonb default '{}'::jsonb not null,
  dedup_key text not null,
  read_at timestamp with time zone,
  dismissed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.operation_snapshots (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  created_at timestamp with time zone default now() not null,
  operation_type text not null,
  label text not null,
  status text default 'in_progress'::text not null,
  affected_count integer default 0 not null,
  pre_state jsonb default '{}'::jsonb not null,
  created_tx_ids text[] default '{}'::text[] not null,
  modified_tx_ids text[] default '{}'::text[] not null
);

create table if not exists public.partnership_agreements (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text default 'Chris & Jamie — Working Agreement'::text not null,
  program_start date,
  program_end date,
  total_amount numeric(12,2),
  pdf_path text,
  pdf_filename text,
  notes text,
  sign_token text not null,
  chris_signed_name text,
  chris_signed_at timestamp with time zone,
  jamie_signed_name text,
  jamie_signed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.partnership_payments (
  id uuid default gen_random_uuid() not null,
  agreement_id uuid not null,
  user_id uuid not null,
  phase_name text not null,
  period_start date,
  period_end date,
  due_date date,
  scheduled_amount numeric(12,2) default 0 not null,
  deduction_amount numeric(12,2) default 0 not null,
  deduction_reason text,
  internal_notes text,
  paid_amount numeric(12,2) default 0 not null,
  paid_date date,
  destination_card text,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.personal_balances (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  owner text not null,
  kind text not null,
  label text not null,
  amount numeric(14,2) default 0 not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.personal_reconciliations (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  account text not null,
  statement_start_date date,
  statement_end_date date not null,
  statement_balance numeric(14,2) not null,
  beginning_balance numeric(14,2) default 0 not null,
  cleared_balance numeric(14,2) default 0 not null,
  status text default 'in_progress'::text not null,
  notes text,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  skipped_tx_ids text[] default '{}'::text[],
  method text default 'full'::text not null
);

create table if not exists public.plaid_accounts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  item_id uuid not null,
  plaid_account_id text not null,
  name text not null,
  official_name text,
  mask text,
  type text not null,
  subtype text,
  current_balance numeric(14,2),
  available_balance numeric(14,2),
  iso_currency_code text default 'USD'::text,
  is_hidden boolean default false not null,
  last_updated timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  section text default 'PERSONAL'::text not null,
  scope text default 'personal'::text,
  custom_name text,
  owner text,
  is_excluded boolean default false not null,
  default_exclude_transactions boolean default false not null,
  credit_limit numeric(14,2),
  balance_refresh_hours integer,
  superseded_by uuid
);

create table if not exists public.plaid_api_usage (
  month text not null,
  product text not null,
  calls integer default 0 not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.plaid_balance_snapshots (
  id bigint default nextval('public.plaid_balance_snapshots_id_seq'::regclass) not null,
  user_id uuid not null,
  plaid_account_id text not null,
  current_balance numeric,
  available_balance numeric,
  source text not null,
  feed_rows integer default 0 not null,
  recorded_at timestamp with time zone default now() not null
);

create table if not exists public.plaid_balance_usage (
  month text not null,
  calls integer default 0 not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.plaid_items (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  item_id text not null,
  access_token text,
  institution_id text,
  institution_name text,
  status text default 'good'::text not null,
  error_code text,
  error_message text,
  cursor text,
  last_synced_at timestamp with time zone,
  is_manual boolean default false not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  scope text default 'personal'::text,
  liabilities_synced_at timestamp with time zone,
  investments_synced_at timestamp with time zone,
  transactions_refreshed_at timestamp with time zone
);

create table if not exists public.points_balances_log (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  program text default 'Amex Membership Rewards'::text not null,
  balance numeric(14,0) not null,
  note text,
  recorded_at date default CURRENT_DATE not null,
  created_at timestamp with time zone default now() not null,
  person text default 'chris'::text not null
);

create table if not exists public.pp_stripe_payer_links (
  id uuid default gen_random_uuid() not null,
  pp_name text not null,
  payer_key text not null,
  note text,
  created_at timestamp with time zone default now() not null,
  created_by uuid
);

create table if not exists public.project_sync_tokens (
  user_id uuid not null,
  token text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.project_tasks (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  project_id uuid,
  title text not null,
  notes text,
  scope text default 'personal'::text not null,
  due_date date,
  done boolean default false not null,
  done_at timestamp with time zone,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  due_time text,
  reminder_list text,
  important boolean default false not null,
  important_at timestamp with time zone,
  nudge_date date,
  repeat_rule text,
  early_reminder_minutes integer,
  priority text,
  tags text[],
  url text,
  location text,
  last_done_at timestamp with time zone,
  reminder_title text,
  reminder_seen jsonb
);

create table if not exists public.projects (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  notes text,
  scope text default 'personal'::text not null,
  status text default 'active'::text not null,
  due_date date,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  due_time text,
  color text
);

create table if not exists public.push_devices (
  token text not null,
  user_id uuid not null,
  environment text default 'production'::text not null,
  created_at timestamp with time zone default now() not null,
  last_seen_at timestamp with time zone default now() not null
);

create table if not exists public.push_log (
  dedup_key text not null,
  user_id uuid not null,
  sent_at timestamp with time zone default now() not null
);

create table if not exists public.qbo_account_monthly (
  month_start date not null,
  account_name text not null,
  account_type text not null,
  amount_cents bigint not null,
  synced_at timestamp with time zone default now() not null
);

create table if not exists public.qbo_revenue_monthly (
  month_start date not null,
  total_income_cents bigint,
  total_expenses_cents bigint,
  net_income_cents bigint,
  raw_data jsonb,
  synced_at timestamp with time zone default now() not null
);

create table if not exists public.qbo_sync_state (
  resource text not null,
  last_synced_at timestamp with time zone default now() not null,
  last_full_backfill timestamp with time zone,
  last_count integer,
  refresh_token text,
  refresh_token_rotated_at timestamp with time zone,
  notes text
);

create table if not exists public.quarantined_transactions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plaid_item_id uuid,
  plaid_account_id_raw text not null,
  source_hash text not null,
  date date not null,
  payee text not null,
  amount numeric not null,
  status text default 'Pending'::text not null,
  category text,
  created_at timestamp with time zone default now(),
  resolved_at timestamp with time zone,
  resolution text
);

create table if not exists public.real_estate (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text not null,
  nickname text not null,
  address text,
  purchase_price numeric(14,2),
  purchase_date date,
  current_value numeric(14,2),
  zillow_zestimate numeric(14,2),
  zillow_last_synced timestamp with time zone,
  loan_balance numeric(14,2) default 0,
  monthly_payment numeric(14,2) default 0,
  interest_rate numeric(7,4) default 0,
  property_type text default 'primary'::text,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.reconciliation_runs (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  scope text default 'personal'::text not null,
  account_key text not null,
  account_label text not null,
  account_mask text,
  statement_from date default '1900-01-01'::date not null,
  statement_to date default '1900-01-01'::date not null,
  statement_file text,
  matched_count integer default 0 not null,
  mismatch_count integer default 0 not null,
  missing_count integer default 0 not null,
  only_in_app_count integer default 0 not null,
  added_count integer default 0 not null,
  details jsonb,
  reconciled_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.recurring_bills (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  payee_name text not null,
  amount numeric(14,2) default 0 not null,
  due_day_of_month integer not null,
  autopay boolean default false not null,
  affects_credit boolean default false not null,
  notes text,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  sort_order integer default 0,
  source_recurring_key text,
  pay_from_account text,
  group_name text,
  category_id uuid,
  scope character varying(20) default 'personal'::character varying not null
);

create table if not exists public.recurring_exclusions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  recurring_key text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.recurring_groups (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  recurring_key text not null,
  group_name text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  scope text default 'personal'::text not null
);

create table if not exists public.recurring_labels (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  recurring_key text not null,
  label text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.recurring_next_dates (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  recurring_key text not null,
  next_date date not null,
  updated_at timestamp with time zone default now()
);

create table if not exists public.recurring_section_order (
  user_id uuid not null,
  scope text not null,
  keys jsonb default '[]'::jsonb not null,
  updated_at timestamp with time zone default now()
);

create table if not exists public.refinance_plans (
  user_id uuid not null,
  plan jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  versions jsonb
);

create table if not exists public.refund_trackers (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  transaction_id uuid not null,
  expected_date date not null,
  expected_amount numeric(14,2),
  notes text,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  received_at timestamp with time zone
);

create table if not exists public.rental_assistance_tracker (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  program_key text not null,
  custom_name text,
  custom_phone text,
  custom_website text,
  status text default 'not_started'::text not null,
  applied_on date,
  follow_up_on date,
  confirmation_no text,
  contact_name text,
  notes text,
  log jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.rental_leases (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  property_name text not null,
  address text,
  landlord text,
  monthly_rent numeric(10,2),
  security_deposit numeric(10,2),
  start_date date,
  end_date date,
  notes text,
  file_path text,
  file_name text,
  summary text,
  summary_generated_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  occupants text default 'both'::text not null,
  nickname text
);

create table if not exists public.space_shares (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  invitee_email text not null,
  invitee_id uuid,
  access_personal boolean default false not null,
  access_business boolean default false not null,
  access_rental boolean default false not null,
  access_legal boolean default false not null,
  role text default 'viewer'::text not null,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.statement_history (
  id text not null,
  user_id uuid not null,
  mode text default 'personal'::text not null,
  data jsonb not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.stripe_charge_overrides (
  charge_id text not null,
  classification text,
  source text default 'manual'::text not null,
  plan_name text,
  note text,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid,
  deposit_month text
);

create table if not exists public.tags (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  color text default '#6366f1'::text not null,
  created_at timestamp with time zone default now() not null,
  side text default 'personal'::text not null
);

create table if not exists public.task_lists (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.tax_checklist_state (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tax_year integer not null,
  item_key text not null,
  status text default 'needed'::text not null,
  note text,
  title text,
  section text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.tax_documents (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  side text default 'personal'::text not null,
  tax_year integer,
  note_id uuid,
  file_name text not null,
  file_path text not null,
  mime_type text,
  size_bytes bigint,
  label text,
  created_at timestamp with time zone default now() not null,
  checklist_item_key text,
  note text,
  shared_with_cpa boolean default false not null
);

create table if not exists public.tax_filing_refund_allocations (
  id uuid default gen_random_uuid() not null,
  refund_id uuid not null,
  user_id uuid not null,
  amount numeric(12,2) not null,
  destination text not null,
  description text,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.tax_filing_refunds (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tax_year integer not null,
  refund_type text not null,
  amount numeric(12,2) not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.tax_filing_results (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tax_year integer not null,
  taxes_paid numeric(12,2),
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  jamie_income numeric(12,2)
);

create table if not exists public.tax_notes (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  side text default 'personal'::text not null,
  tax_year integer,
  title text not null,
  body text,
  kind text default 'question'::text not null,
  status text default 'open'::text not null,
  priority text default 'normal'::text not null,
  cpa_answer text,
  sort_order integer default 0 not null,
  resolved_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  shared_with_cpa boolean default false not null
);

create table if not exists public.tax_plans (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  side text default 'personal'::text not null,
  tax_year integer not null,
  inputs jsonb default '{}'::jsonb not null,
  overrides jsonb default '{}'::jsonb not null,
  updated_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.tax_scenarios (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tax_year integer not null,
  name text not null,
  description text,
  inputs jsonb default '{}'::jsonb not null,
  is_baseline boolean default false not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.tax_transcripts (
  id uuid not null,
  user_id uuid not null,
  tax_year integer,
  transcript_type text,
  file_name text,
  parsed_at timestamp with time zone default now(),
  data jsonb not null,
  created_at timestamp with time zone default now()
);

create table if not exists public.timeline_items (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  date date,
  completed boolean default false not null,
  sort_order integer default 0 not null,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.transaction_rules (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  enabled boolean default true not null,
  priority integer default 0 not null,
  payee_match text,
  payee_value text,
  amount_min numeric(14,2),
  amount_max numeric(14,2),
  account_value text,
  set_category text,
  set_payee text,
  set_exclusion boolean,
  set_reviewed boolean,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  direction text,
  set_tag_ids uuid[]
);

create table if not exists public.transaction_tags (
  transaction_id uuid not null,
  tag_id uuid not null
);

create table if not exists public.transactions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  date date not null,
  account text not null,
  payee text,
  usage text,
  category text,
  exclusion boolean default false not null,
  amount numeric(14,2) not null,
  status text,
  reviewed boolean,
  source_hash text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  plaid_account_id uuid,
  notes text,
  check_number text,
  flag text,
  statement_name text,
  is_split boolean default false not null,
  tags_csv text,
  client_project text,
  is_recurring boolean default false not null,
  unpaid_amount numeric(14,2),
  invoice boolean,
  is_split_parent boolean default false not null,
  reviewed_at timestamp with time zone,
  excluded_business boolean default false not null,
  flagged boolean default false,
  distribution_override text,
  created_via text,
  tax_flagged boolean default false not null,
  confidence text,
  cleared boolean default false not null,
  cleared_date date,
  reconciliation_id uuid,
  category_source text,
  business_related boolean default false not null
);

create table if not exists public.vehicle_costs (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  transaction_id uuid,
  kind text default 'other'::text not null,
  date date,
  amount numeric(14,2) not null,
  note text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicle_documents (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  service_id uuid,
  category text default 'other'::text not null,
  title text not null,
  file_path text not null,
  file_name text not null,
  mime_type text,
  size_bytes bigint,
  expires_on date,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicle_listings (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  site text not null,
  url text,
  price numeric(14,2),
  status text default 'live'::text not null,
  listed_on date,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicle_reminders (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  title text not null,
  kind text default 'service'::text not null,
  due_date date,
  due_miles integer,
  remind_days integer default 30 not null,
  done boolean default false not null,
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicle_service (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  service_date date,
  mileage integer,
  title text not null,
  shop text,
  cost numeric(14,2),
  notes text,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicle_tasks (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  vehicle_id uuid not null,
  title text not null,
  section text,
  done boolean default false not null,
  sort integer default 0 not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.vehicles (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  person text not null,
  name text not null,
  year integer,
  make text,
  model text,
  "trim" text,
  purchase_price numeric(14,2),
  purchase_date date,
  current_value numeric(14,2),
  loan_balance numeric(14,2) default 0,
  monthly_payment numeric(14,2) default 0,
  interest_rate numeric(7,4) default 0,
  odometer integer,
  notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  color text,
  photo_url text,
  vin text,
  sale_status text default 'not_selling'::text not null,
  sale_price_low numeric(14,2),
  sale_price_mid numeric(14,2),
  sale_price_high numeric(14,2),
  sale_notes text,
  sale_details jsonb default '{}'::jsonb not null,
  debt_account_id uuid,
  sort_order integer,
  purchase_details jsonb default '{}'::jsonb not null
);

create table if not exists public.vendor_invoice_uploads (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  email_from text,
  email_subject text,
  received_at timestamp with time zone default now() not null,
  vendor_name text,
  amount numeric(14,2),
  invoice_number text,
  invoice_date date,
  due_date date,
  raw_email_text text,
  matched_transaction_id uuid,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null
);

-- Sequence ownership (needs the table to exist)
alter sequence public.plaid_balance_snapshots_id_seq owned by public.plaid_balance_snapshots.id;

-- Table / column comments
comment on column public.debt_accounts.min_payment_manual is 'True when a human set min_monthly_payment. syncLiabilities will not overwrite it.';
comment on column public.debt_accounts.excluded_from_debt_added is 'Growth on this account is a restructuring of an existing obligation, not new borrowing, so Debt Added must ignore it. Set for forbearance/deferral buckets whose balance rises because payments were postponed and capitalised.';
comment on column public.plaid_accounts.superseded_by is 'When set, this Plaid account is a stale duplicate link of the account it points to. plaid-sync rewrites its incoming transactions onto the survivor so one physical card keeps one feed.';


-- === 4. Primary keys, unique and check constraints ===================
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.alert_badge_reviews'::regclass and conname = 'alert_badge_reviews_pkey') then alter table public.alert_badge_reviews add constraint alert_badge_reviews_pkey PRIMARY KEY (user_id, badge); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.api_keys'::regclass and conname = 'api_keys_pkey') then alter table public.api_keys add constraint api_keys_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.api_keys'::regclass and conname = 'api_keys_key_hash_key') then alter table public.api_keys add constraint api_keys_key_hash_key UNIQUE (key_hash); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.assets'::regclass and conname = 'assets_pkey') then alter table public.assets add constraint assets_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.auto_exclude_rules'::regclass and conname = 'auto_exclude_rules_pkey') then alter table public.auto_exclude_rules add constraint auto_exclude_rules_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.auto_exclude_rules'::regclass and conname = 'auto_exclude_rules_user_id_payee_key_scope_key') then alter table public.auto_exclude_rules add constraint auto_exclude_rules_user_id_payee_key_scope_key UNIQUE (user_id, payee_key, scope); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.auto_exclude_rules'::regclass and conname = 'auto_exclude_rules_scope_check') then alter table public.auto_exclude_rules add constraint auto_exclude_rules_scope_check CHECK ((scope = ANY (ARRAY['personal'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_categories'::regclass and conname = 'bill_categories_pkey') then alter table public.bill_categories add constraint bill_categories_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_payments'::regclass and conname = 'bill_payments_pkey') then alter table public.bill_payments add constraint bill_payments_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_payments'::regclass and conname = 'bill_payments_bill_id_year_month_key') then alter table public.bill_payments add constraint bill_payments_bill_id_year_month_key UNIQUE (bill_id, year, month); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_payments'::regclass and conname = 'bill_payments_month_check') then alter table public.bill_payments add constraint bill_payments_month_check CHECK (((month >= 1) AND (month <= 12))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bookkeeping_chats'::regclass and conname = 'bookkeeping_chats_pkey') then alter table public.bookkeeping_chats add constraint bookkeeping_chats_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bookkeeping_chats'::regclass and conname = 'bookkeeping_chats_user_id_convo_key_key') then alter table public.bookkeeping_chats add constraint bookkeeping_chats_user_id_convo_key_key UNIQUE (user_id, convo_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.brokerage_client_notes'::regclass and conname = 'brokerage_client_notes_pkey') then alter table public.brokerage_client_notes add constraint brokerage_client_notes_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.brokerage_clients'::regclass and conname = 'brokerage_clients_pkey') then alter table public.brokerage_clients add constraint brokerage_clients_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.brokerage_clients'::regclass and conname = 'brokerage_clients_decision_check') then alter table public.brokerage_clients add constraint brokerage_clients_decision_check CHECK ((decision = ANY (ARRAY['Approved'::text, 'Declined'::text, 'Inactive'::text, 'Pending'::text, 'Ineligible'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.brokerage_clients'::regclass and conname = 'brokerage_clients_referral_status_check') then alter table public.brokerage_clients add constraint brokerage_clients_referral_status_check CHECK (((referral_status IS NULL) OR (referral_status = ANY (ARRAY['Pending'::text, 'In Progress'::text, 'Approved'::text, 'Declined'::text, 'Completed'::text])))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sections'::regclass and conname = 'budget_sections_pkey') then alter table public.budget_sections add constraint budget_sections_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sections'::regclass and conname = 'budget_sections_user_id_scope_name_key') then alter table public.budget_sections add constraint budget_sections_user_id_scope_name_key UNIQUE (user_id, scope, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sort'::regclass and conname = 'budget_sort_pkey') then alter table public.budget_sort add constraint budget_sort_pkey PRIMARY KEY (user_id, scope, category); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sort'::regclass and conname = 'budget_sort_scope_check') then alter table public.budget_sort add constraint budget_sort_scope_check CHECK ((scope = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budgets'::regclass and conname = 'budgets_pkey') then alter table public.budgets add constraint budgets_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budgets'::regclass and conname = 'budgets_user_id_scope_category_key') then alter table public.budgets add constraint budgets_user_id_scope_category_key UNIQUE (user_id, scope, category); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budgets'::regclass and conname = 'budgets_scope_check') then alter table public.budgets add constraint budgets_scope_check CHECK ((scope = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_accounts'::regclass and conname = 'business_accounts_pkey') then alter table public.business_accounts add constraint business_accounts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_accounts'::regclass and conname = 'business_accounts_user_id_path_key') then alter table public.business_accounts add constraint business_accounts_user_id_path_key UNIQUE (user_id, path); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_pkey') then alter table public.business_bank_feed add constraint business_bank_feed_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_user_id_plaid_transaction_id_key') then alter table public.business_bank_feed add constraint business_bank_feed_user_id_plaid_transaction_id_key UNIQUE (user_id, plaid_transaction_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_status_check') then alter table public.business_bank_feed add constraint business_bank_feed_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'categorized'::text, 'excluded'::text, 'personal'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bills'::regclass and conname = 'business_bills_pkey') then alter table public.business_bills add constraint business_bills_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_contractors'::regclass and conname = 'business_contractors_pkey') then alter table public.business_contractors add constraint business_contractors_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_contractors'::regclass and conname = 'business_contractors_user_id_name_key') then alter table public.business_contractors add constraint business_contractors_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_customers'::regclass and conname = 'business_customers_pkey') then alter table public.business_customers add constraint business_customers_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_customers'::regclass and conname = 'business_customers_user_id_name_key') then alter table public.business_customers add constraint business_customers_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_employees'::regclass and conname = 'business_employees_pkey') then alter table public.business_employees add constraint business_employees_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_employees'::regclass and conname = 'business_employees_user_id_name_key') then alter table public.business_employees add constraint business_employees_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_group_overrides'::regclass and conname = 'business_group_overrides_pkey') then alter table public.business_group_overrides add constraint business_group_overrides_pkey PRIMARY KEY (user_id, scope, category); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_group_overrides'::regclass and conname = 'business_group_overrides_group_key_check') then alter table public.business_group_overrides add constraint business_group_overrides_group_key_check CHECK ((group_key = ANY (ARRAY['income'::text, 'fixed'::text, 'variable'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_invoices'::regclass and conname = 'business_invoices_pkey') then alter table public.business_invoices add constraint business_invoices_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_lease'::regclass and conname = 'business_lease_pkey') then alter table public.business_lease add constraint business_lease_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_payer_profile'::regclass and conname = 'business_payer_profile_pkey') then alter table public.business_payer_profile add constraint business_payer_profile_pkey PRIMARY KEY (user_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_pl_uploads'::regclass and conname = 'business_pl_uploads_pkey') then alter table public.business_pl_uploads add constraint business_pl_uploads_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_reconciliations'::regclass and conname = 'business_reconciliations_pkey') then alter table public.business_reconciliations add constraint business_reconciliations_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_lines'::regclass and conname = 'business_transaction_lines_pkey') then alter table public.business_transaction_lines add constraint business_transaction_lines_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_pkey') then alter table public.business_transaction_rules add constraint business_transaction_rules_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_direction_check') then alter table public.business_transaction_rules add constraint business_transaction_rules_direction_check CHECK ((direction = ANY (ARRAY['spending'::text, 'income'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_payee_match_check') then alter table public.business_transaction_rules add constraint business_transaction_rules_payee_match_check CHECK ((payee_match = ANY (ARRAY['contains'::text, 'starts_with'::text, 'exact'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_split_percent_check') then alter table public.business_transaction_rules add constraint business_transaction_rules_split_percent_check CHECK (((split_percent IS NULL) OR ((split_percent > (0)::numeric) AND (split_percent < (100)::numeric)))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_tags'::regclass and conname = 'business_transaction_tags_pkey') then alter table public.business_transaction_tags add constraint business_transaction_tags_pkey PRIMARY KEY (transaction_id, tag_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_pkey') then alter table public.business_transactions add constraint business_transactions_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_user_id_source_hash_key') then alter table public.business_transactions add constraint business_transactions_user_id_source_hash_key UNIQUE (user_id, source_hash); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_confidence_check') then alter table public.business_transactions add constraint business_transactions_confidence_check CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_distribution_override_check') then alter table public.business_transactions add constraint business_transactions_distribution_override_check CHECK ((distribution_override = ANY (ARRAY['chris'::text, 'jamie'::text, 'exclude'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_vendors'::regclass and conname = 'business_vendors_pkey') then alter table public.business_vendors add constraint business_vendors_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_vendors'::regclass and conname = 'business_vendors_user_id_name_key') then alter table public.business_vendors add constraint business_vendors_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.calendar_feeds'::regclass and conname = 'calendar_feeds_pkey') then alter table public.calendar_feeds add constraint calendar_feeds_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefit_usage'::regclass and conname = 'card_benefit_usage_pkey') then alter table public.card_benefit_usage add constraint card_benefit_usage_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefit_usage'::regclass and conname = 'card_benefit_usage_benefit_id_period_key_key') then alter table public.card_benefit_usage add constraint card_benefit_usage_benefit_id_period_key_key UNIQUE (benefit_id, period_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefits'::regclass and conname = 'card_benefits_pkey') then alter table public.card_benefits add constraint card_benefits_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefits'::regclass and conname = 'card_benefits_cadence_check') then alter table public.card_benefits add constraint card_benefits_cadence_check CHECK ((cadence = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'semiannual'::text, 'annual'::text, 'once'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefits'::regclass and conname = 'card_benefits_person_check') then alter table public.card_benefits add constraint card_benefits_person_check CHECK ((person = ANY (ARRAY['chris'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_date_overrides'::regclass and conname = 'cashflow_date_overrides_pkey') then alter table public.cashflow_date_overrides add constraint cashflow_date_overrides_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_date_overrides'::regclass and conname = 'cashflow_date_overrides_user_id_recurring_key_original_date_key') then alter table public.cashflow_date_overrides add constraint cashflow_date_overrides_user_id_recurring_key_original_date_key UNIQUE (user_id, recurring_key, original_date); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_instance_overrides'::regclass and conname = 'cashflow_instance_overrides_pkey') then alter table public.cashflow_instance_overrides add constraint cashflow_instance_overrides_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_instance_overrides'::regclass and conname = 'cashflow_instance_overrides_user_id_item_key_occ_date_key') then alter table public.cashflow_instance_overrides add constraint cashflow_instance_overrides_user_id_item_key_occ_date_key UNIQUE (user_id, item_key, occ_date); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_item_assignments'::regclass and conname = 'cashflow_item_assignments_pkey') then alter table public.cashflow_item_assignments add constraint cashflow_item_assignments_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_item_assignments'::regclass and conname = 'cashflow_item_assignments_user_id_item_key_key') then alter table public.cashflow_item_assignments add constraint cashflow_item_assignments_user_id_item_key_key UNIQUE (user_id, item_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_chats'::regclass and conname = 'contract_chats_pkey') then alter table public.contract_chats add constraint contract_chats_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_chats'::regclass and conname = 'contract_chats_kind_check') then alter table public.contract_chats add constraint contract_chats_kind_check CHECK ((kind = ANY (ARRAY['ask'::text, 'compare'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_folders'::regclass and conname = 'contract_folders_pkey') then alter table public.contract_folders add constraint contract_folders_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_folders'::regclass and conname = 'contract_folders_area_check') then alter table public.contract_folders add constraint contract_folders_area_check CHECK ((area = ANY (ARRAY['contracts'::text, 'estate'::text, 'health'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_questions'::regclass and conname = 'contract_questions_pkey') then alter table public.contract_questions add constraint contract_questions_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_pkey') then alter table public.contracts add constraint contracts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_area_check') then alter table public.contracts add constraint contracts_area_check CHECK ((area = ANY (ARRAY['contracts'::text, 'estate'::text, 'health'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_side_check') then alter table public.contracts add constraint contracts_side_check CHECK ((side = ANY (ARRAY['personal'::text, 'business'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_summary_status_check') then alter table public.contracts add constraint contracts_summary_status_check CHECK ((summary_status = ANY (ARRAY['pending'::text, 'working'::text, 'done'::text, 'failed'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_access'::regclass and conname = 'cpa_access_pkey') then alter table public.cpa_access add constraint cpa_access_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_access'::regclass and conname = 'cpa_access_unique_owner_email') then alter table public.cpa_access add constraint cpa_access_unique_owner_email UNIQUE (owner_id, email); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_access'::regclass and conname = 'cpa_access_role_check') then alter table public.cpa_access add constraint cpa_access_role_check CHECK ((role = ANY (ARRAY['cpa'::text, 'lawyer'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_access'::regclass and conname = 'cpa_access_status_check') then alter table public.cpa_access add constraint cpa_access_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_uploads'::regclass and conname = 'cpa_uploads_pkey') then alter table public.cpa_uploads add constraint cpa_uploads_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_uploads'::regclass and conname = 'cpa_uploads_kind_check') then alter table public.cpa_uploads add constraint cpa_uploads_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'return'::text, 'signature'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_categories'::regclass and conname = 'custom_categories_pkey') then alter table public.custom_categories add constraint custom_categories_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_categories'::regclass and conname = 'custom_categories_user_id_name_key') then alter table public.custom_categories add constraint custom_categories_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_pnl_adjustments'::regclass and conname = 'custom_pnl_adjustments_pkey') then alter table public.custom_pnl_adjustments add constraint custom_pnl_adjustments_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_pnl_adjustments'::regclass and conname = 'custom_pnl_adjustments_user_id_type_category_period_key') then alter table public.custom_pnl_adjustments add constraint custom_pnl_adjustments_user_id_type_category_period_key UNIQUE (user_id, type, category, period); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_pnl_adjustments'::regclass and conname = 'custom_pnl_adjustments_check') then alter table public.custom_pnl_adjustments add constraint custom_pnl_adjustments_check CHECK (((category IS NOT NULL) OR (custom_label IS NOT NULL))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_pnl_adjustments'::regclass and conname = 'custom_pnl_adjustments_type_check') then alter table public.custom_pnl_adjustments add constraint custom_pnl_adjustments_type_check CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_pkey') then alter table public.debt_accounts add constraint debt_accounts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_credit_report_day_check') then alter table public.debt_accounts add constraint debt_accounts_credit_report_day_check CHECK (((credit_report_day >= 1) AND (credit_report_day <= 28))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_rate_type_check') then alter table public.debt_accounts add constraint debt_accounts_rate_type_check CHECK ((rate_type = ANY (ARRAY['fixed'::text, 'variable'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_scope_check') then alter table public.debt_accounts add constraint debt_accounts_scope_check CHECK ((scope = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text, 'business'::text, 'lennon'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_secured_by_check') then alter table public.debt_accounts add constraint debt_accounts_secured_by_check CHECK (((secured_by IS NULL) OR (secured_by = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text])))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_type_check') then alter table public.debt_accounts add constraint debt_accounts_type_check CHECK ((type = ANY (ARRAY['credit_card'::text, 'auto_loan'::text, 'mortgage'::text, 'personal_loan'::text, 'student_loan'::text, 'line_of_credit'::text, 'other'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_history'::regclass and conname = 'debt_history_pkey') then alter table public.debt_history add constraint debt_history_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_payoffs'::regclass and conname = 'debt_payoffs_pkey') then alter table public.debt_payoffs add constraint debt_payoffs_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_sections'::regclass and conname = 'debt_sections_pkey') then alter table public.debt_sections add constraint debt_sections_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_snapshots'::regclass and conname = 'debt_snapshots_pkey') then alter table public.debt_snapshots add constraint debt_snapshots_pkey PRIMARY KEY (month_start); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debts'::regclass and conname = 'debts_pkey') then alter table public.debts add constraint debts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.documents'::regclass and conname = 'documents_pkey') then alter table public.documents add constraint documents_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_links'::regclass and conname = 'email_links_pkey') then alter table public.email_links add constraint email_links_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_links'::regclass and conname = 'email_links_kind_check') then alter table public.email_links add constraint email_links_kind_check CHECK ((kind = ANY (ARRAY['task'::text, 'event'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_reminders'::regclass and conname = 'email_reminders_pkey') then alter table public.email_reminders add constraint email_reminders_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_reminders'::regclass and conname = 'email_reminders_user_id_account_thread_id_key') then alter table public.email_reminders add constraint email_reminders_user_id_account_thread_id_key UNIQUE (user_id, account, thread_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.fico_history'::regclass and conname = 'fico_history_pkey') then alter table public.fico_history add constraint fico_history_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.fico_history'::regclass and conname = 'fico_history_person_check') then alter table public.fico_history add constraint fico_history_person_check CHECK ((person = ANY (ARRAY['chris'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.fico_history'::regclass and conname = 'fico_history_score_check') then alter table public.fico_history add constraint fico_history_score_check CHECK (((score >= 300) AND (score <= 850))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.form_1099_filings'::regclass and conname = 'form_1099_filings_pkey') then alter table public.form_1099_filings add constraint form_1099_filings_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.form_1099_filings'::regclass and conname = 'form_1099_filings_user_id_tax_year_contractor_id_key') then alter table public.form_1099_filings add constraint form_1099_filings_user_id_tax_year_contractor_id_key UNIQUE (user_id, tax_year, contractor_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.ghl_contact_migration'::regclass and conname = 'ghl_contact_migration_pkey') then alter table public.ghl_contact_migration add constraint ghl_contact_migration_pkey PRIMARY KEY (blg_contact_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.google_accounts'::regclass and conname = 'google_accounts_pkey') then alter table public.google_accounts add constraint google_accounts_pkey PRIMARY KEY (user_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_pkey') then alter table public.health_bills add constraint health_bills_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_status_check') then alter table public.health_bills add constraint health_bills_status_check CHECK ((status = ANY (ARRAY['open'::text, 'insurance'::text, 'plan'::text, 'disputed'::text, 'paid'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_medications'::regclass and conname = 'health_medications_pkey') then alter table public.health_medications add constraint health_medications_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_providers'::regclass and conname = 'health_providers_pkey') then alter table public.health_providers add constraint health_providers_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_pkey') then alter table public.health_visits add constraint health_visits_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_kind_check') then alter table public.health_visits add constraint health_visits_kind_check CHECK ((kind = ANY (ARRAY['checkup'::text, 'sick'::text, 'specialist'::text, 'urgent_care'::text, 'er'::text, 'hospital'::text, 'procedure'::text, 'dental'::text, 'eye'::text, 'therapy'::text, 'lab'::text, 'imaging'::text, 'video'::text, 'other'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_status_check') then alter table public.health_visits add constraint health_visits_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'done'::text, 'canceled'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.income_categories'::regclass and conname = 'income_categories_pkey') then alter table public.income_categories add constraint income_categories_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.income_categories'::regclass and conname = 'income_categories_user_id_name_key') then alter table public.income_categories add constraint income_categories_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.investment_holdings'::regclass and conname = 'investment_holdings_pkey') then alter table public.investment_holdings add constraint investment_holdings_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.investment_holdings'::regclass and conname = 'investment_holdings_user_id_plaid_account_id_security_id_key') then alter table public.investment_holdings add constraint investment_holdings_user_id_plaid_account_id_security_id_key UNIQUE (user_id, plaid_account_id, security_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_document_inbox'::regclass and conname = 'lc_document_inbox_pkey') then alter table public.lc_document_inbox add constraint lc_document_inbox_pkey PRIMARY KEY (user_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_document_inbox'::regclass and conname = 'lc_document_inbox_inbound_key_key') then alter table public.lc_document_inbox add constraint lc_document_inbox_inbound_key_key UNIQUE (inbound_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_documents'::regclass and conname = 'lc_documents_pkey') then alter table public.lc_documents add constraint lc_documents_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_lease_terms'::regclass and conname = 'lc_lease_terms_pkey') then alter table public.lc_lease_terms add constraint lc_lease_terms_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_tenants'::regclass and conname = 'lc_tenants_pkey') then alter table public.lc_tenants add constraint lc_tenants_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_cases'::regclass and conname = 'legal_cases_pkey') then alter table public.legal_cases add constraint legal_cases_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_cases'::regclass and conname = 'legal_cases_status_check') then alter table public.legal_cases add constraint legal_cases_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'active'::text, 'waiting'::text, 'on_hold'::text, 'closed'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_checklist'::regclass and conname = 'legal_help_checklist_pkey') then alter table public.legal_help_checklist add constraint legal_help_checklist_pkey PRIMARY KEY (user_id, for_person, item_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_checklist'::regclass and conname = 'legal_help_checklist_for_person_check') then alter table public.legal_help_checklist add constraint legal_help_checklist_for_person_check CHECK ((for_person = ANY (ARRAY['chris'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_tracker'::regclass and conname = 'legal_help_tracker_pkey') then alter table public.legal_help_tracker add constraint legal_help_tracker_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_tracker'::regclass and conname = 'legal_help_tracker_user_id_for_person_program_key_key') then alter table public.legal_help_tracker add constraint legal_help_tracker_user_id_for_person_program_key_key UNIQUE (user_id, for_person, program_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_tracker'::regclass and conname = 'legal_help_tracker_for_person_check') then alter table public.legal_help_tracker add constraint legal_help_tracker_for_person_check CHECK ((for_person = ANY (ARRAY['chris'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_tracker'::regclass and conname = 'legal_help_tracker_status_check') then alter table public.legal_help_tracker add constraint legal_help_tracker_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'researching'::text, 'called'::text, 'appointment'::text, 'waitlisted'::text, 'need_docs'::text, 'helping'::text, 'turned_down'::text, 'not_interested'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_lawyers'::regclass and conname = 'legal_lawyers_pkey') then alter table public.legal_lawyers add constraint legal_lawyers_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_lawyers'::regclass and conname = 'legal_lawyers_status_check') then alter table public.legal_lawyers add constraint legal_lawyers_status_check CHECK ((status = ANY (ARRAY['considering'::text, 'consulted'::text, 'hired'::text, 'done'::text, 'declined'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_logs'::regclass and conname = 'legal_logs_pkey') then alter table public.legal_logs add constraint legal_logs_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_logs'::regclass and conname = 'legal_logs_kind_check') then alter table public.legal_logs add constraint legal_logs_kind_check CHECK ((kind = ANY (ARRAY['call_out'::text, 'call_in'::text, 'voicemail'::text, 'email'::text, 'text'::text, 'meeting'::text, 'court'::text, 'document'::text, 'payment'::text, 'note'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.mail_accounts'::regclass and conname = 'mail_accounts_pkey') then alter table public.mail_accounts add constraint mail_accounts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.mail_accounts'::regclass and conname = 'mail_accounts_user_id_email_key') then alter table public.mail_accounts add constraint mail_accounts_user_id_email_key UNIQUE (user_id, email); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.mail_accounts'::regclass and conname = 'mail_accounts_provider_check') then alter table public.mail_accounts add constraint mail_accounts_provider_check CHECK ((provider = ANY (ARRAY['gmail'::text, 'outlook'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.manual_recurring'::regclass and conname = 'manual_recurring_pkey') then alter table public.manual_recurring add constraint manual_recurring_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.manual_recurring'::regclass and conname = 'manual_recurring_user_id_payee_key_key') then alter table public.manual_recurring add constraint manual_recurring_user_id_payee_key_key UNIQUE (user_id, payee_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.manual_recurring'::regclass and conname = 'manual_recurring_cadence_check') then alter table public.manual_recurring add constraint manual_recurring_cadence_check CHECK ((cadence = ANY (ARRAY['weekly'::text, 'biweekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.merchant_categories'::regclass and conname = 'merchant_categories_pkey') then alter table public.merchant_categories add constraint merchant_categories_pkey PRIMARY KEY (user_id, merchant_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.money_settings'::regclass and conname = 'money_settings_pkey') then alter table public.money_settings add constraint money_settings_pkey PRIMARY KEY (key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.nav_page_settings'::regclass and conname = 'nav_page_settings_pkey') then alter table public.nav_page_settings add constraint nav_page_settings_pkey PRIMARY KEY (user_id, scope); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.net_worth_snapshots'::regclass and conname = 'net_worth_snapshots_pkey') then alter table public.net_worth_snapshots add constraint net_worth_snapshots_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.net_worth_snapshots'::regclass and conname = 'net_worth_snapshots_user_id_person_snapshot_date_key') then alter table public.net_worth_snapshots add constraint net_worth_snapshots_user_id_person_snapshot_date_key UNIQUE (user_id, person, snapshot_date); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.net_worth_snapshots'::regclass and conname = 'net_worth_snapshots_person_check') then alter table public.net_worth_snapshots add constraint net_worth_snapshots_person_check CHECK ((person = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text, 'lennon'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notification_preferences'::regclass and conname = 'notification_preferences_pkey') then alter table public.notification_preferences add constraint notification_preferences_pkey PRIMARY KEY (user_id, kind); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_pkey') then alter table public.notifications add constraint notifications_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_user_id_dedup_key_key') then alter table public.notifications add constraint notifications_user_id_dedup_key_key UNIQUE (user_id, dedup_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_scope_check') then alter table public.notifications add constraint notifications_scope_check CHECK ((scope = ANY (ARRAY['personal'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_severity_check') then alter table public.notifications add constraint notifications_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'danger'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.operation_snapshots'::regclass and conname = 'operation_snapshots_pkey') then alter table public.operation_snapshots add constraint operation_snapshots_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.operation_snapshots'::regclass and conname = 'operation_snapshots_status_check') then alter table public.operation_snapshots add constraint operation_snapshots_status_check CHECK ((status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'restored'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_agreements'::regclass and conname = 'partnership_agreements_pkey') then alter table public.partnership_agreements add constraint partnership_agreements_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_agreements'::regclass and conname = 'partnership_agreements_sign_token_key') then alter table public.partnership_agreements add constraint partnership_agreements_sign_token_key UNIQUE (sign_token); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_payments'::regclass and conname = 'partnership_payments_pkey') then alter table public.partnership_payments add constraint partnership_payments_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_balances'::regclass and conname = 'personal_balances_pkey') then alter table public.personal_balances add constraint personal_balances_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_balances'::regclass and conname = 'personal_balances_kind_check') then alter table public.personal_balances add constraint personal_balances_kind_check CHECK ((kind = ANY (ARRAY['asset'::text, 'debt'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_balances'::regclass and conname = 'personal_balances_owner_check') then alter table public.personal_balances add constraint personal_balances_owner_check CHECK ((owner = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_reconciliations'::regclass and conname = 'personal_reconciliations_pkey') then alter table public.personal_reconciliations add constraint personal_reconciliations_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_pkey') then alter table public.plaid_accounts add constraint plaid_accounts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_plaid_account_id_key') then alter table public.plaid_accounts add constraint plaid_accounts_plaid_account_id_key UNIQUE (plaid_account_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_owner_check') then alter table public.plaid_accounts add constraint plaid_accounts_owner_check CHECK ((owner = ANY (ARRAY['chris'::text, 'jamie'::text, 'joint'::text, 'lennon'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_scope_check') then alter table public.plaid_accounts add constraint plaid_accounts_scope_check CHECK ((scope = ANY (ARRAY['personal'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_api_usage'::regclass and conname = 'plaid_api_usage_pkey') then alter table public.plaid_api_usage add constraint plaid_api_usage_pkey PRIMARY KEY (month, product); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_balance_snapshots'::regclass and conname = 'plaid_balance_snapshots_pkey') then alter table public.plaid_balance_snapshots add constraint plaid_balance_snapshots_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_balance_snapshots'::regclass and conname = 'plaid_balance_snapshots_source_check') then alter table public.plaid_balance_snapshots add constraint plaid_balance_snapshots_source_check CHECK ((source = ANY (ARRAY['feed'::text, 'live'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_balance_usage'::regclass and conname = 'plaid_balance_usage_pkey') then alter table public.plaid_balance_usage add constraint plaid_balance_usage_pkey PRIMARY KEY (month); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_items'::regclass and conname = 'plaid_items_pkey') then alter table public.plaid_items add constraint plaid_items_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_items'::regclass and conname = 'plaid_items_item_id_key') then alter table public.plaid_items add constraint plaid_items_item_id_key UNIQUE (item_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_items'::regclass and conname = 'plaid_items_scope_check') then alter table public.plaid_items add constraint plaid_items_scope_check CHECK ((scope = ANY (ARRAY['personal'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.points_balances_log'::regclass and conname = 'points_balances_log_pkey') then alter table public.points_balances_log add constraint points_balances_log_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.points_balances_log'::regclass and conname = 'points_balances_log_person_check') then alter table public.points_balances_log add constraint points_balances_log_person_check CHECK ((person = ANY (ARRAY['chris'::text, 'jamie'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.pp_stripe_payer_links'::regclass and conname = 'pp_stripe_payer_links_pkey') then alter table public.pp_stripe_payer_links add constraint pp_stripe_payer_links_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_sync_tokens'::regclass and conname = 'project_sync_tokens_pkey') then alter table public.project_sync_tokens add constraint project_sync_tokens_pkey PRIMARY KEY (user_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_sync_tokens'::regclass and conname = 'project_sync_tokens_token_key') then alter table public.project_sync_tokens add constraint project_sync_tokens_token_key UNIQUE (token); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_tasks'::regclass and conname = 'project_tasks_pkey') then alter table public.project_tasks add constraint project_tasks_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_tasks'::regclass and conname = 'project_tasks_due_time_check') then alter table public.project_tasks add constraint project_tasks_due_time_check CHECK (((due_time IS NULL) OR (due_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.projects'::regclass and conname = 'projects_pkey') then alter table public.projects add constraint projects_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.projects'::regclass and conname = 'projects_due_time_check') then alter table public.projects add constraint projects_due_time_check CHECK (((due_time IS NULL) OR (due_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.push_devices'::regclass and conname = 'push_devices_pkey') then alter table public.push_devices add constraint push_devices_pkey PRIMARY KEY (token); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.push_devices'::regclass and conname = 'push_devices_environment_check') then alter table public.push_devices add constraint push_devices_environment_check CHECK ((environment = ANY (ARRAY['production'::text, 'development'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.push_log'::regclass and conname = 'push_log_pkey') then alter table public.push_log add constraint push_log_pkey PRIMARY KEY (dedup_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.qbo_account_monthly'::regclass and conname = 'qbo_account_monthly_pkey') then alter table public.qbo_account_monthly add constraint qbo_account_monthly_pkey PRIMARY KEY (month_start, account_name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.qbo_revenue_monthly'::regclass and conname = 'qbo_revenue_monthly_pkey') then alter table public.qbo_revenue_monthly add constraint qbo_revenue_monthly_pkey PRIMARY KEY (month_start); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.qbo_sync_state'::regclass and conname = 'qbo_sync_state_pkey') then alter table public.qbo_sync_state add constraint qbo_sync_state_pkey PRIMARY KEY (resource); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.quarantined_transactions'::regclass and conname = 'quarantined_transactions_pkey') then alter table public.quarantined_transactions add constraint quarantined_transactions_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.real_estate'::regclass and conname = 'real_estate_pkey') then alter table public.real_estate add constraint real_estate_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.reconciliation_runs'::regclass and conname = 'reconciliation_runs_pkey') then alter table public.reconciliation_runs add constraint reconciliation_runs_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_bills'::regclass and conname = 'recurring_bills_pkey') then alter table public.recurring_bills add constraint recurring_bills_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_bills'::regclass and conname = 'recurring_bills_due_day_of_month_check') then alter table public.recurring_bills add constraint recurring_bills_due_day_of_month_check CHECK (((due_day_of_month >= 1) AND (due_day_of_month <= 31))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_exclusions'::regclass and conname = 'recurring_exclusions_pkey') then alter table public.recurring_exclusions add constraint recurring_exclusions_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_exclusions'::regclass and conname = 'recurring_exclusions_user_id_recurring_key_key') then alter table public.recurring_exclusions add constraint recurring_exclusions_user_id_recurring_key_key UNIQUE (user_id, recurring_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_groups'::regclass and conname = 'recurring_groups_pkey') then alter table public.recurring_groups add constraint recurring_groups_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_groups'::regclass and conname = 'recurring_groups_user_id_recurring_key_scope_key') then alter table public.recurring_groups add constraint recurring_groups_user_id_recurring_key_scope_key UNIQUE (user_id, recurring_key, scope); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_labels'::regclass and conname = 'recurring_labels_pkey') then alter table public.recurring_labels add constraint recurring_labels_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_labels'::regclass and conname = 'recurring_labels_user_id_recurring_key_key') then alter table public.recurring_labels add constraint recurring_labels_user_id_recurring_key_key UNIQUE (user_id, recurring_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_next_dates'::regclass and conname = 'recurring_next_dates_pkey') then alter table public.recurring_next_dates add constraint recurring_next_dates_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_next_dates'::regclass and conname = 'recurring_next_dates_user_id_recurring_key_key') then alter table public.recurring_next_dates add constraint recurring_next_dates_user_id_recurring_key_key UNIQUE (user_id, recurring_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_section_order'::regclass and conname = 'recurring_section_order_pkey') then alter table public.recurring_section_order add constraint recurring_section_order_pkey PRIMARY KEY (user_id, scope); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refinance_plans'::regclass and conname = 'refinance_plans_pkey') then alter table public.refinance_plans add constraint refinance_plans_pkey PRIMARY KEY (user_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refund_trackers'::regclass and conname = 'refund_trackers_pkey') then alter table public.refund_trackers add constraint refund_trackers_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refund_trackers'::regclass and conname = 'refund_trackers_user_id_transaction_id_key') then alter table public.refund_trackers add constraint refund_trackers_user_id_transaction_id_key UNIQUE (user_id, transaction_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refund_trackers'::regclass and conname = 'refund_trackers_status_check') then alter table public.refund_trackers add constraint refund_trackers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'received'::text, 'cancelled'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_assistance_tracker'::regclass and conname = 'rental_assistance_tracker_pkey') then alter table public.rental_assistance_tracker add constraint rental_assistance_tracker_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_assistance_tracker'::regclass and conname = 'rental_assistance_tracker_user_id_program_key_key') then alter table public.rental_assistance_tracker add constraint rental_assistance_tracker_user_id_program_key_key UNIQUE (user_id, program_key); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_assistance_tracker'::regclass and conname = 'rental_assistance_tracker_status_check') then alter table public.rental_assistance_tracker add constraint rental_assistance_tracker_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'researching'::text, 'applied'::text, 'waitlisted'::text, 'need_docs'::text, 'approved'::text, 'denied'::text, 'not_eligible'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_leases'::regclass and conname = 'rental_leases_pkey') then alter table public.rental_leases add constraint rental_leases_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'space_shares_pkey') then alter table public.space_shares add constraint space_shares_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'unique_owner_invitee') then alter table public.space_shares add constraint unique_owner_invitee UNIQUE (owner_id, invitee_email); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'space_shares_role_check') then alter table public.space_shares add constraint space_shares_role_check CHECK ((role = ANY (ARRAY['viewer'::text, 'editor'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'space_shares_status_check') then alter table public.space_shares add constraint space_shares_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'revoked'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.statement_history'::regclass and conname = 'statement_history_pkey') then alter table public.statement_history add constraint statement_history_pkey PRIMARY KEY (id, user_id, mode); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.stripe_charge_overrides'::regclass and conname = 'stripe_charge_overrides_pkey') then alter table public.stripe_charge_overrides add constraint stripe_charge_overrides_pkey PRIMARY KEY (charge_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.stripe_charge_overrides'::regclass and conname = 'stripe_charge_overrides_classification_check') then alter table public.stripe_charge_overrides add constraint stripe_charge_overrides_classification_check CHECK ((classification = ANY (ARRAY['Recurring'::text, 'New Recurring'::text, 'One-Time'::text, 'Guest Pass'::text, 'Products'::text, 'Hold Fee'::text, 'PIF'::text, 'PT'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.stripe_charge_overrides'::regclass and conname = 'stripe_charge_overrides_deposit_month_check') then alter table public.stripe_charge_overrides add constraint stripe_charge_overrides_deposit_month_check CHECK (((deposit_month IS NULL) OR (deposit_month ~ '^\d{4}-\d{2}$'::text))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.stripe_charge_overrides'::regclass and conname = 'stripe_charge_overrides_source_check') then alter table public.stripe_charge_overrides add constraint stripe_charge_overrides_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'pushpress'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tags'::regclass and conname = 'tags_pkey') then alter table public.tags add constraint tags_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tags'::regclass and conname = 'tags_user_id_name_side_key') then alter table public.tags add constraint tags_user_id_name_side_key UNIQUE (user_id, name, side); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tags'::regclass and conname = 'tags_side_check') then alter table public.tags add constraint tags_side_check CHECK ((side = ANY (ARRAY['personal'::text, 'business'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.task_lists'::regclass and conname = 'task_lists_pkey') then alter table public.task_lists add constraint task_lists_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.task_lists'::regclass and conname = 'task_lists_user_id_name_key') then alter table public.task_lists add constraint task_lists_user_id_name_key UNIQUE (user_id, name); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_checklist_state'::regclass and conname = 'tax_checklist_state_pkey') then alter table public.tax_checklist_state add constraint tax_checklist_state_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_checklist_state'::regclass and conname = 'tax_checklist_state_status_check') then alter table public.tax_checklist_state add constraint tax_checklist_state_status_check CHECK ((status = ANY (ARRAY['needed'::text, 'have'::text, 'na'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_documents'::regclass and conname = 'tax_documents_pkey') then alter table public.tax_documents add constraint tax_documents_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_refund_allocations'::regclass and conname = 'tax_filing_refund_allocations_pkey') then alter table public.tax_filing_refund_allocations add constraint tax_filing_refund_allocations_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_refunds'::regclass and conname = 'tax_filing_refunds_pkey') then alter table public.tax_filing_refunds add constraint tax_filing_refunds_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_results'::regclass and conname = 'tax_filing_results_pkey') then alter table public.tax_filing_results add constraint tax_filing_results_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_notes'::regclass and conname = 'tax_notes_pkey') then alter table public.tax_notes add constraint tax_notes_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_plans'::regclass and conname = 'tax_plans_pkey') then alter table public.tax_plans add constraint tax_plans_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_scenarios'::regclass and conname = 'tax_scenarios_pkey') then alter table public.tax_scenarios add constraint tax_scenarios_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_transcripts'::regclass and conname = 'tax_transcripts_pkey') then alter table public.tax_transcripts add constraint tax_transcripts_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.timeline_items'::regclass and conname = 'timeline_items_pkey') then alter table public.timeline_items add constraint timeline_items_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_rules'::regclass and conname = 'transaction_rules_pkey') then alter table public.transaction_rules add constraint transaction_rules_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_rules'::regclass and conname = 'transaction_rules_direction_check') then alter table public.transaction_rules add constraint transaction_rules_direction_check CHECK ((direction = ANY (ARRAY['spending'::text, 'income'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_rules'::regclass and conname = 'transaction_rules_payee_match_check') then alter table public.transaction_rules add constraint transaction_rules_payee_match_check CHECK ((payee_match = ANY (ARRAY['contains'::text, 'starts_with'::text, 'exact'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_tags'::regclass and conname = 'transaction_tags_pkey') then alter table public.transaction_tags add constraint transaction_tags_pkey PRIMARY KEY (transaction_id, tag_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_pkey') then alter table public.transactions add constraint transactions_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_user_id_source_hash_key') then alter table public.transactions add constraint transactions_user_id_source_hash_key UNIQUE (user_id, source_hash); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_confidence_check') then alter table public.transactions add constraint transactions_confidence_check CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_distribution_override_check') then alter table public.transactions add constraint transactions_distribution_override_check CHECK ((distribution_override = ANY (ARRAY['chris'::text, 'jamie'::text, 'exclude'::text]))); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_costs'::regclass and conname = 'vehicle_costs_pkey') then alter table public.vehicle_costs add constraint vehicle_costs_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_costs'::regclass and conname = 'vehicle_costs_vehicle_id_transaction_id_key') then alter table public.vehicle_costs add constraint vehicle_costs_vehicle_id_transaction_id_key UNIQUE (vehicle_id, transaction_id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_documents'::regclass and conname = 'vehicle_documents_pkey') then alter table public.vehicle_documents add constraint vehicle_documents_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_listings'::regclass and conname = 'vehicle_listings_pkey') then alter table public.vehicle_listings add constraint vehicle_listings_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_reminders'::regclass and conname = 'vehicle_reminders_pkey') then alter table public.vehicle_reminders add constraint vehicle_reminders_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_service'::regclass and conname = 'vehicle_service_pkey') then alter table public.vehicle_service add constraint vehicle_service_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_tasks'::regclass and conname = 'vehicle_tasks_pkey') then alter table public.vehicle_tasks add constraint vehicle_tasks_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicles'::regclass and conname = 'vehicles_pkey') then alter table public.vehicles add constraint vehicles_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vendor_invoice_uploads'::regclass and conname = 'vendor_invoice_uploads_pkey') then alter table public.vendor_invoice_uploads add constraint vendor_invoice_uploads_pkey PRIMARY KEY (id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vendor_invoice_uploads'::regclass and conname = 'vendor_invoice_uploads_status_check') then alter table public.vendor_invoice_uploads add constraint vendor_invoice_uploads_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'matched'::text, 'approved'::text, 'rejected'::text]))); end if; end $c$;


-- === 5. Foreign keys =================================================
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.alert_badge_reviews'::regclass and conname = 'alert_badge_reviews_user_id_fkey') then alter table public.alert_badge_reviews add constraint alert_badge_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.api_keys'::regclass and conname = 'api_keys_user_id_fkey') then alter table public.api_keys add constraint api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.assets'::regclass and conname = 'assets_user_id_fkey') then alter table public.assets add constraint assets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.auto_exclude_rules'::regclass and conname = 'auto_exclude_rules_user_id_fkey') then alter table public.auto_exclude_rules add constraint auto_exclude_rules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_categories'::regclass and conname = 'bill_categories_user_id_fkey') then alter table public.bill_categories add constraint bill_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_payments'::regclass and conname = 'bill_payments_bill_id_fkey') then alter table public.bill_payments add constraint bill_payments_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.recurring_bills(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bill_payments'::regclass and conname = 'bill_payments_user_id_fkey') then alter table public.bill_payments add constraint bill_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.bookkeeping_chats'::regclass and conname = 'bookkeeping_chats_user_id_fkey') then alter table public.bookkeeping_chats add constraint bookkeeping_chats_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.brokerage_client_notes'::regclass and conname = 'brokerage_client_notes_client_id_fkey') then alter table public.brokerage_client_notes add constraint brokerage_client_notes_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.brokerage_clients(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sections'::regclass and conname = 'budget_sections_user_id_fkey') then alter table public.budget_sections add constraint budget_sections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budget_sort'::regclass and conname = 'budget_sort_user_id_fkey') then alter table public.budget_sort add constraint budget_sort_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budgets'::regclass and conname = 'budgets_section_id_fkey') then alter table public.budgets add constraint budgets_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.budget_sections(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.budgets'::regclass and conname = 'budgets_user_id_fkey') then alter table public.budgets add constraint budgets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_accounts'::regclass and conname = 'business_accounts_loan_interest_account_id_fkey') then alter table public.business_accounts add constraint business_accounts_loan_interest_account_id_fkey FOREIGN KEY (loan_interest_account_id) REFERENCES public.business_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_accounts'::regclass and conname = 'business_accounts_parent_id_fkey') then alter table public.business_accounts add constraint business_accounts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.business_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_accounts'::regclass and conname = 'business_accounts_user_id_fkey') then alter table public.business_accounts add constraint business_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_business_transaction_id_fkey') then alter table public.business_bank_feed add constraint business_bank_feed_business_transaction_id_fkey FOREIGN KEY (business_transaction_id) REFERENCES public.business_transactions(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_plaid_account_id_fkey') then alter table public.business_bank_feed add constraint business_bank_feed_plaid_account_id_fkey FOREIGN KEY (plaid_account_id) REFERENCES public.plaid_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bank_feed'::regclass and conname = 'business_bank_feed_user_id_fkey') then alter table public.business_bank_feed add constraint business_bank_feed_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bills'::regclass and conname = 'business_bills_user_id_fkey') then alter table public.business_bills add constraint business_bills_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_bills'::regclass and conname = 'business_bills_vendor_id_fkey') then alter table public.business_bills add constraint business_bills_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.business_vendors(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_contractors'::regclass and conname = 'business_contractors_user_id_fkey') then alter table public.business_contractors add constraint business_contractors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_customers'::regclass and conname = 'business_customers_user_id_fkey') then alter table public.business_customers add constraint business_customers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_employees'::regclass and conname = 'business_employees_user_id_fkey') then alter table public.business_employees add constraint business_employees_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_group_overrides'::regclass and conname = 'business_group_overrides_user_id_fkey') then alter table public.business_group_overrides add constraint business_group_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_invoices'::regclass and conname = 'business_invoices_customer_id_fkey') then alter table public.business_invoices add constraint business_invoices_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.business_customers(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_invoices'::regclass and conname = 'business_invoices_user_id_fkey') then alter table public.business_invoices add constraint business_invoices_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_lease'::regclass and conname = 'business_lease_user_id_fkey') then alter table public.business_lease add constraint business_lease_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_payer_profile'::regclass and conname = 'business_payer_profile_user_id_fkey') then alter table public.business_payer_profile add constraint business_payer_profile_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_pl_uploads'::regclass and conname = 'business_pl_uploads_user_id_fkey') then alter table public.business_pl_uploads add constraint business_pl_uploads_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_reconciliations'::regclass and conname = 'business_reconciliations_account_id_fkey') then alter table public.business_reconciliations add constraint business_reconciliations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.business_accounts(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_reconciliations'::regclass and conname = 'business_reconciliations_user_id_fkey') then alter table public.business_reconciliations add constraint business_reconciliations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_lines'::regclass and conname = 'business_transaction_lines_account_id_fkey') then alter table public.business_transaction_lines add constraint business_transaction_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.business_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_lines'::regclass and conname = 'business_transaction_lines_transaction_id_fkey') then alter table public.business_transaction_lines add constraint business_transaction_lines_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.business_transactions(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_lines'::regclass and conname = 'business_transaction_lines_user_id_fkey') then alter table public.business_transaction_lines add constraint business_transaction_lines_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_lines'::regclass and conname = 'business_tx_lines_recon_fk') then alter table public.business_transaction_lines add constraint business_tx_lines_recon_fk FOREIGN KEY (reconciliation_id) REFERENCES public.business_reconciliations(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_set_account_id_fkey') then alter table public.business_transaction_rules add constraint business_transaction_rules_set_account_id_fkey FOREIGN KEY (set_account_id) REFERENCES public.business_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_set_contractor_id_fkey') then alter table public.business_transaction_rules add constraint business_transaction_rules_set_contractor_id_fkey FOREIGN KEY (set_contractor_id) REFERENCES public.business_contractors(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_split_account_id_fkey') then alter table public.business_transaction_rules add constraint business_transaction_rules_split_account_id_fkey FOREIGN KEY (split_account_id) REFERENCES public.business_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_rules'::regclass and conname = 'business_transaction_rules_user_id_fkey') then alter table public.business_transaction_rules add constraint business_transaction_rules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_tags'::regclass and conname = 'business_transaction_tags_tag_id_fkey') then alter table public.business_transaction_tags add constraint business_transaction_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.tags(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transaction_tags'::regclass and conname = 'business_transaction_tags_transaction_id_fkey') then alter table public.business_transaction_tags add constraint business_transaction_tags_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.business_transactions(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_contractor_id_fkey') then alter table public.business_transactions add constraint business_transactions_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES public.business_contractors(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_transactions'::regclass and conname = 'business_transactions_user_id_fkey') then alter table public.business_transactions add constraint business_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.business_vendors'::regclass and conname = 'business_vendors_user_id_fkey') then alter table public.business_vendors add constraint business_vendors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.calendar_feeds'::regclass and conname = 'calendar_feeds_user_id_fkey') then alter table public.calendar_feeds add constraint calendar_feeds_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefit_usage'::regclass and conname = 'card_benefit_usage_benefit_id_fkey') then alter table public.card_benefit_usage add constraint card_benefit_usage_benefit_id_fkey FOREIGN KEY (benefit_id) REFERENCES public.card_benefits(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefit_usage'::regclass and conname = 'card_benefit_usage_user_id_fkey') then alter table public.card_benefit_usage add constraint card_benefit_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.card_benefits'::regclass and conname = 'card_benefits_user_id_fkey') then alter table public.card_benefits add constraint card_benefits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_date_overrides'::regclass and conname = 'cashflow_date_overrides_user_id_fkey') then alter table public.cashflow_date_overrides add constraint cashflow_date_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_instance_overrides'::regclass and conname = 'cashflow_instance_overrides_user_id_fkey') then alter table public.cashflow_instance_overrides add constraint cashflow_instance_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cashflow_item_assignments'::regclass and conname = 'cashflow_item_assignments_user_id_fkey') then alter table public.cashflow_item_assignments add constraint cashflow_item_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_chats'::regclass and conname = 'contract_chats_user_id_fkey') then alter table public.contract_chats add constraint contract_chats_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_folders'::regclass and conname = 'contract_folders_user_id_fkey') then alter table public.contract_folders add constraint contract_folders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_questions'::regclass and conname = 'contract_questions_contract_id_fkey') then alter table public.contract_questions add constraint contract_questions_contract_id_fkey FOREIGN KEY (contract_id) REFERENCES public.contracts(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contract_questions'::regclass and conname = 'contract_questions_user_id_fkey') then alter table public.contract_questions add constraint contract_questions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_folder_id_fkey') then alter table public.contracts add constraint contracts_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES public.contract_folders(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.contracts'::regclass and conname = 'contracts_user_id_fkey') then alter table public.contracts add constraint contracts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_access'::regclass and conname = 'cpa_access_owner_id_fkey') then alter table public.cpa_access add constraint cpa_access_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_uploads'::regclass and conname = 'cpa_uploads_cpa_access_id_fkey') then alter table public.cpa_uploads add constraint cpa_uploads_cpa_access_id_fkey FOREIGN KEY (cpa_access_id) REFERENCES public.cpa_access(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.cpa_uploads'::regclass and conname = 'cpa_uploads_owner_id_fkey') then alter table public.cpa_uploads add constraint cpa_uploads_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_categories'::regclass and conname = 'custom_categories_user_id_fkey') then alter table public.custom_categories add constraint custom_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.custom_pnl_adjustments'::regclass and conname = 'custom_pnl_adjustments_user_id_fkey') then alter table public.custom_pnl_adjustments add constraint custom_pnl_adjustments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_accounts'::regclass and conname = 'debt_accounts_user_id_fkey') then alter table public.debt_accounts add constraint debt_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_history'::regclass and conname = 'debt_history_account_id_fkey') then alter table public.debt_history add constraint debt_history_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debt_accounts(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_history'::regclass and conname = 'debt_history_user_id_fkey') then alter table public.debt_history add constraint debt_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_payoffs'::regclass and conname = 'debt_payoffs_from_debt_id_fkey') then alter table public.debt_payoffs add constraint debt_payoffs_from_debt_id_fkey FOREIGN KEY (from_debt_id) REFERENCES public.debt_accounts(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_payoffs'::regclass and conname = 'debt_payoffs_to_debt_id_fkey') then alter table public.debt_payoffs add constraint debt_payoffs_to_debt_id_fkey FOREIGN KEY (to_debt_id) REFERENCES public.debt_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debt_sections'::regclass and conname = 'debt_sections_user_id_fkey') then alter table public.debt_sections add constraint debt_sections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.debts'::regclass and conname = 'debts_user_id_fkey') then alter table public.debts add constraint debts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.documents'::regclass and conname = 'documents_asset_id_fkey') then alter table public.documents add constraint documents_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.documents'::regclass and conname = 'documents_debt_id_fkey') then alter table public.documents add constraint documents_debt_id_fkey FOREIGN KEY (debt_id) REFERENCES public.debts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.documents'::regclass and conname = 'documents_user_id_fkey') then alter table public.documents add constraint documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_links'::regclass and conname = 'email_links_task_id_fkey') then alter table public.email_links add constraint email_links_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.project_tasks(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_links'::regclass and conname = 'email_links_user_id_fkey') then alter table public.email_links add constraint email_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.email_reminders'::regclass and conname = 'email_reminders_user_id_fkey') then alter table public.email_reminders add constraint email_reminders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.fico_history'::regclass and conname = 'fico_history_user_id_fkey') then alter table public.fico_history add constraint fico_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.form_1099_filings'::regclass and conname = 'form_1099_filings_contractor_id_fkey') then alter table public.form_1099_filings add constraint form_1099_filings_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES public.business_contractors(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.form_1099_filings'::regclass and conname = 'form_1099_filings_user_id_fkey') then alter table public.form_1099_filings add constraint form_1099_filings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.google_accounts'::regclass and conname = 'google_accounts_user_id_fkey') then alter table public.google_accounts add constraint google_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_provider_id_fkey') then alter table public.health_bills add constraint health_bills_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.health_providers(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_record_id_fkey') then alter table public.health_bills add constraint health_bills_record_id_fkey FOREIGN KEY (record_id) REFERENCES public.contracts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_user_id_fkey') then alter table public.health_bills add constraint health_bills_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_bills'::regclass and conname = 'health_bills_visit_id_fkey') then alter table public.health_bills add constraint health_bills_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.health_visits(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_medications'::regclass and conname = 'health_medications_provider_id_fkey') then alter table public.health_medications add constraint health_medications_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.health_providers(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_medications'::regclass and conname = 'health_medications_user_id_fkey') then alter table public.health_medications add constraint health_medications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_providers'::regclass and conname = 'health_providers_user_id_fkey') then alter table public.health_providers add constraint health_providers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_provider_id_fkey') then alter table public.health_visits add constraint health_visits_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.health_providers(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_record_id_fkey') then alter table public.health_visits add constraint health_visits_record_id_fkey FOREIGN KEY (record_id) REFERENCES public.contracts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.health_visits'::regclass and conname = 'health_visits_user_id_fkey') then alter table public.health_visits add constraint health_visits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.income_categories'::regclass and conname = 'income_categories_user_id_fkey') then alter table public.income_categories add constraint income_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.investment_holdings'::regclass and conname = 'investment_holdings_user_id_fkey') then alter table public.investment_holdings add constraint investment_holdings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_document_inbox'::regclass and conname = 'lc_document_inbox_user_id_fkey') then alter table public.lc_document_inbox add constraint lc_document_inbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_documents'::regclass and conname = 'lc_documents_user_id_fkey') then alter table public.lc_documents add constraint lc_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_lease_terms'::regclass and conname = 'lc_lease_terms_tenant_id_fkey') then alter table public.lc_lease_terms add constraint lc_lease_terms_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.lc_tenants(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_lease_terms'::regclass and conname = 'lc_lease_terms_user_id_fkey') then alter table public.lc_lease_terms add constraint lc_lease_terms_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.lc_tenants'::regclass and conname = 'lc_tenants_user_id_fkey') then alter table public.lc_tenants add constraint lc_tenants_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_cases'::regclass and conname = 'legal_cases_project_id_fkey') then alter table public.legal_cases add constraint legal_cases_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_cases'::regclass and conname = 'legal_cases_user_id_fkey') then alter table public.legal_cases add constraint legal_cases_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_checklist'::regclass and conname = 'legal_help_checklist_user_id_fkey') then alter table public.legal_help_checklist add constraint legal_help_checklist_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_help_tracker'::regclass and conname = 'legal_help_tracker_user_id_fkey') then alter table public.legal_help_tracker add constraint legal_help_tracker_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_lawyers'::regclass and conname = 'legal_lawyers_user_id_fkey') then alter table public.legal_lawyers add constraint legal_lawyers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_logs'::regclass and conname = 'legal_logs_case_id_fkey') then alter table public.legal_logs add constraint legal_logs_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.legal_cases(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_logs'::regclass and conname = 'legal_logs_lawyer_id_fkey') then alter table public.legal_logs add constraint legal_logs_lawyer_id_fkey FOREIGN KEY (lawyer_id) REFERENCES public.legal_lawyers(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.legal_logs'::regclass and conname = 'legal_logs_user_id_fkey') then alter table public.legal_logs add constraint legal_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.mail_accounts'::regclass and conname = 'mail_accounts_user_id_fkey') then alter table public.mail_accounts add constraint mail_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.manual_recurring'::regclass and conname = 'manual_recurring_user_id_fkey') then alter table public.manual_recurring add constraint manual_recurring_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.merchant_categories'::regclass and conname = 'merchant_categories_user_id_fkey') then alter table public.merchant_categories add constraint merchant_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.nav_page_settings'::regclass and conname = 'nav_page_settings_user_id_fkey') then alter table public.nav_page_settings add constraint nav_page_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.net_worth_snapshots'::regclass and conname = 'net_worth_snapshots_user_id_fkey') then alter table public.net_worth_snapshots add constraint net_worth_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notification_preferences'::regclass and conname = 'notification_preferences_user_id_fkey') then alter table public.notification_preferences add constraint notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_user_id_fkey') then alter table public.notifications add constraint notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.operation_snapshots'::regclass and conname = 'operation_snapshots_user_id_fkey') then alter table public.operation_snapshots add constraint operation_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_agreements'::regclass and conname = 'partnership_agreements_user_id_fkey') then alter table public.partnership_agreements add constraint partnership_agreements_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_payments'::regclass and conname = 'partnership_payments_agreement_id_fkey') then alter table public.partnership_payments add constraint partnership_payments_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.partnership_agreements(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.partnership_payments'::regclass and conname = 'partnership_payments_user_id_fkey') then alter table public.partnership_payments add constraint partnership_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_balances'::regclass and conname = 'personal_balances_user_id_fkey') then alter table public.personal_balances add constraint personal_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.personal_reconciliations'::regclass and conname = 'personal_reconciliations_user_id_fkey') then alter table public.personal_reconciliations add constraint personal_reconciliations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_item_id_fkey') then alter table public.plaid_accounts add constraint plaid_accounts_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.plaid_items(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_superseded_by_fkey') then alter table public.plaid_accounts add constraint plaid_accounts_superseded_by_fkey FOREIGN KEY (superseded_by) REFERENCES public.plaid_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_accounts'::regclass and conname = 'plaid_accounts_user_id_fkey') then alter table public.plaid_accounts add constraint plaid_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_balance_snapshots'::regclass and conname = 'plaid_balance_snapshots_user_id_fkey') then alter table public.plaid_balance_snapshots add constraint plaid_balance_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.plaid_items'::regclass and conname = 'plaid_items_user_id_fkey') then alter table public.plaid_items add constraint plaid_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.points_balances_log'::regclass and conname = 'points_balances_log_user_id_fkey') then alter table public.points_balances_log add constraint points_balances_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.pp_stripe_payer_links'::regclass and conname = 'pp_stripe_payer_links_created_by_fkey') then alter table public.pp_stripe_payer_links add constraint pp_stripe_payer_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_sync_tokens'::regclass and conname = 'project_sync_tokens_user_id_fkey') then alter table public.project_sync_tokens add constraint project_sync_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_tasks'::regclass and conname = 'project_tasks_project_id_fkey') then alter table public.project_tasks add constraint project_tasks_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.project_tasks'::regclass and conname = 'project_tasks_user_id_fkey') then alter table public.project_tasks add constraint project_tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.projects'::regclass and conname = 'projects_user_id_fkey') then alter table public.projects add constraint projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.push_devices'::regclass and conname = 'push_devices_user_id_fkey') then alter table public.push_devices add constraint push_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.push_log'::regclass and conname = 'push_log_user_id_fkey') then alter table public.push_log add constraint push_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.quarantined_transactions'::regclass and conname = 'quarantined_transactions_user_id_fkey') then alter table public.quarantined_transactions add constraint quarantined_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.real_estate'::regclass and conname = 'real_estate_user_id_fkey') then alter table public.real_estate add constraint real_estate_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_bills'::regclass and conname = 'recurring_bills_category_id_fkey') then alter table public.recurring_bills add constraint recurring_bills_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.bill_categories(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_bills'::regclass and conname = 'recurring_bills_user_id_fkey') then alter table public.recurring_bills add constraint recurring_bills_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_exclusions'::regclass and conname = 'recurring_exclusions_user_id_fkey') then alter table public.recurring_exclusions add constraint recurring_exclusions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_groups'::regclass and conname = 'recurring_groups_user_id_fkey') then alter table public.recurring_groups add constraint recurring_groups_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_labels'::regclass and conname = 'recurring_labels_user_id_fkey') then alter table public.recurring_labels add constraint recurring_labels_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_next_dates'::regclass and conname = 'recurring_next_dates_user_id_fkey') then alter table public.recurring_next_dates add constraint recurring_next_dates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.recurring_section_order'::regclass and conname = 'recurring_section_order_user_id_fkey') then alter table public.recurring_section_order add constraint recurring_section_order_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refinance_plans'::regclass and conname = 'refinance_plans_user_id_fkey') then alter table public.refinance_plans add constraint refinance_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refund_trackers'::regclass and conname = 'refund_trackers_transaction_id_fkey') then alter table public.refund_trackers add constraint refund_trackers_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.refund_trackers'::regclass and conname = 'refund_trackers_user_id_fkey') then alter table public.refund_trackers add constraint refund_trackers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_assistance_tracker'::regclass and conname = 'rental_assistance_tracker_user_id_fkey') then alter table public.rental_assistance_tracker add constraint rental_assistance_tracker_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.rental_leases'::regclass and conname = 'rental_leases_user_id_fkey') then alter table public.rental_leases add constraint rental_leases_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'space_shares_invitee_id_fkey') then alter table public.space_shares add constraint space_shares_invitee_id_fkey FOREIGN KEY (invitee_id) REFERENCES auth.users(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.space_shares'::regclass and conname = 'space_shares_owner_id_fkey') then alter table public.space_shares add constraint space_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.statement_history'::regclass and conname = 'statement_history_user_id_fkey') then alter table public.statement_history add constraint statement_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.stripe_charge_overrides'::regclass and conname = 'stripe_charge_overrides_updated_by_fkey') then alter table public.stripe_charge_overrides add constraint stripe_charge_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id); end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tags'::regclass and conname = 'tags_user_id_fkey') then alter table public.tags add constraint tags_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.task_lists'::regclass and conname = 'task_lists_user_id_fkey') then alter table public.task_lists add constraint task_lists_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_checklist_state'::regclass and conname = 'tax_checklist_state_user_id_fkey') then alter table public.tax_checklist_state add constraint tax_checklist_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_documents'::regclass and conname = 'tax_documents_note_id_fkey') then alter table public.tax_documents add constraint tax_documents_note_id_fkey FOREIGN KEY (note_id) REFERENCES public.tax_notes(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_documents'::regclass and conname = 'tax_documents_user_id_fkey') then alter table public.tax_documents add constraint tax_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_refund_allocations'::regclass and conname = 'tax_filing_refund_allocations_refund_id_fkey') then alter table public.tax_filing_refund_allocations add constraint tax_filing_refund_allocations_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.tax_filing_refunds(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_refund_allocations'::regclass and conname = 'tax_filing_refund_allocations_user_id_fkey') then alter table public.tax_filing_refund_allocations add constraint tax_filing_refund_allocations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_refunds'::regclass and conname = 'tax_filing_refunds_user_id_fkey') then alter table public.tax_filing_refunds add constraint tax_filing_refunds_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_filing_results'::regclass and conname = 'tax_filing_results_user_id_fkey') then alter table public.tax_filing_results add constraint tax_filing_results_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_notes'::regclass and conname = 'tax_notes_user_id_fkey') then alter table public.tax_notes add constraint tax_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_plans'::regclass and conname = 'tax_plans_user_id_fkey') then alter table public.tax_plans add constraint tax_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_scenarios'::regclass and conname = 'tax_scenarios_user_id_fkey') then alter table public.tax_scenarios add constraint tax_scenarios_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.tax_transcripts'::regclass and conname = 'tax_transcripts_user_id_fkey') then alter table public.tax_transcripts add constraint tax_transcripts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.timeline_items'::regclass and conname = 'timeline_items_user_id_fkey') then alter table public.timeline_items add constraint timeline_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_rules'::regclass and conname = 'transaction_rules_user_id_fkey') then alter table public.transaction_rules add constraint transaction_rules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_tags'::regclass and conname = 'transaction_tags_tag_id_fkey') then alter table public.transaction_tags add constraint transaction_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.tags(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transaction_tags'::regclass and conname = 'transaction_tags_transaction_id_fkey') then alter table public.transaction_tags add constraint transaction_tags_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_plaid_account_id_fkey') then alter table public.transactions add constraint transactions_plaid_account_id_fkey FOREIGN KEY (plaid_account_id) REFERENCES public.plaid_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.transactions'::regclass and conname = 'transactions_user_id_fkey') then alter table public.transactions add constraint transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_costs'::regclass and conname = 'vehicle_costs_transaction_id_fkey') then alter table public.vehicle_costs add constraint vehicle_costs_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_costs'::regclass and conname = 'vehicle_costs_user_id_fkey') then alter table public.vehicle_costs add constraint vehicle_costs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_costs'::regclass and conname = 'vehicle_costs_vehicle_id_fkey') then alter table public.vehicle_costs add constraint vehicle_costs_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_documents'::regclass and conname = 'vehicle_documents_service_id_fkey') then alter table public.vehicle_documents add constraint vehicle_documents_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.vehicle_service(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_documents'::regclass and conname = 'vehicle_documents_user_id_fkey') then alter table public.vehicle_documents add constraint vehicle_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_documents'::regclass and conname = 'vehicle_documents_vehicle_id_fkey') then alter table public.vehicle_documents add constraint vehicle_documents_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_listings'::regclass and conname = 'vehicle_listings_user_id_fkey') then alter table public.vehicle_listings add constraint vehicle_listings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_listings'::regclass and conname = 'vehicle_listings_vehicle_id_fkey') then alter table public.vehicle_listings add constraint vehicle_listings_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_reminders'::regclass and conname = 'vehicle_reminders_user_id_fkey') then alter table public.vehicle_reminders add constraint vehicle_reminders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_reminders'::regclass and conname = 'vehicle_reminders_vehicle_id_fkey') then alter table public.vehicle_reminders add constraint vehicle_reminders_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_service'::regclass and conname = 'vehicle_service_user_id_fkey') then alter table public.vehicle_service add constraint vehicle_service_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_service'::regclass and conname = 'vehicle_service_vehicle_id_fkey') then alter table public.vehicle_service add constraint vehicle_service_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_tasks'::regclass and conname = 'vehicle_tasks_user_id_fkey') then alter table public.vehicle_tasks add constraint vehicle_tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicle_tasks'::regclass and conname = 'vehicle_tasks_vehicle_id_fkey') then alter table public.vehicle_tasks add constraint vehicle_tasks_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicles'::regclass and conname = 'vehicles_debt_account_id_fkey') then alter table public.vehicles add constraint vehicles_debt_account_id_fkey FOREIGN KEY (debt_account_id) REFERENCES public.debt_accounts(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vehicles'::regclass and conname = 'vehicles_user_id_fkey') then alter table public.vehicles add constraint vehicles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vendor_invoice_uploads'::regclass and conname = 'vendor_invoice_uploads_matched_transaction_id_fkey') then alter table public.vendor_invoice_uploads add constraint vendor_invoice_uploads_matched_transaction_id_fkey FOREIGN KEY (matched_transaction_id) REFERENCES public.business_transactions(id) ON DELETE SET NULL; end if; end $c$;
do $c$ begin if not exists (select 1 from pg_constraint where conrelid = 'public.vendor_invoice_uploads'::regclass and conname = 'vendor_invoice_uploads_user_id_fkey') then alter table public.vendor_invoice_uploads add constraint vendor_invoice_uploads_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE; end if; end $c$;


-- === 6. Indexes (not backing a constraint) ===========================
create index if not exists api_keys_key_hash_idx ON public.api_keys USING btree (key_hash) WHERE is_active;
create index if not exists api_keys_user_id_idx ON public.api_keys USING btree (user_id);
create index if not exists bill_categories_persons_idx ON public.bill_categories USING gin (persons);
create index if not exists bill_payments_user_month_idx ON public.bill_payments USING btree (user_id, year, month);
create index if not exists bill_payments_user_unpaid_idx ON public.bill_payments USING btree (user_id, due_date) WHERE (paid = false);
create index if not exists idx_bill_payments_status ON public.bill_payments USING btree (user_id, year, month, payment_status);
create index if not exists bookkeeping_chats_user_key_idx ON public.bookkeeping_chats USING btree (user_id, convo_key);
create index if not exists idx_brokerage_client_notes_client_id ON public.brokerage_client_notes USING btree (client_id);
create index if not exists idx_brokerage_client_notes_date ON public.brokerage_client_notes USING btree (note_date DESC);
create index if not exists idx_brokerage_clients_application_id ON public.brokerage_clients USING btree (application_id);
create index if not exists idx_brokerage_clients_decision ON public.brokerage_clients USING btree (decision);
create index if not exists business_accounts_classification_idx ON public.business_accounts USING btree (user_id, classification);
create index if not exists business_accounts_tax_category_idx ON public.business_accounts USING btree (user_id, tax_category);
create index if not exists business_accounts_user_idx ON public.business_accounts USING btree (user_id);
create index if not exists business_bank_feed_user_date ON public.business_bank_feed USING btree (user_id, date DESC);
create index if not exists business_bank_feed_user_status ON public.business_bank_feed USING btree (user_id, status);
create index if not exists business_bills_status_idx ON public.business_bills USING btree (user_id, status);
create index if not exists business_bills_user_idx ON public.business_bills USING btree (user_id, issue_date DESC);
create index if not exists business_contractors_user_idx ON public.business_contractors USING btree (user_id);
create index if not exists business_group_overrides_user_scope ON public.business_group_overrides USING btree (user_id, scope);
create index if not exists business_invoices_status_idx ON public.business_invoices USING btree (user_id, status);
create index if not exists business_invoices_user_idx ON public.business_invoices USING btree (user_id, issue_date DESC);
create index if not exists business_recon_user_idx ON public.business_reconciliations USING btree (user_id, account_id, statement_end_date DESC);
create index if not exists business_tx_lines_account_idx ON public.business_transaction_lines USING btree (user_id, account_path);
create index if not exists business_tx_lines_classification_idx ON public.business_transaction_lines USING btree (user_id, classification);
create index if not exists business_tx_lines_cleared_idx ON public.business_transaction_lines USING btree (user_id, account_id, cleared);
create index if not exists business_tx_lines_tx_idx ON public.business_transaction_lines USING btree (transaction_id);
create index if not exists business_tx_lines_user_idx ON public.business_transaction_lines USING btree (user_id);
create index if not exists business_transaction_rules_contractor ON public.business_transaction_rules USING btree (user_id, set_contractor_id);
create index if not exists business_transaction_rules_user_priority ON public.business_transaction_rules USING btree (user_id, priority, created_at);
create index if not exists biz_transaction_tags_tag_idx ON public.business_transaction_tags USING btree (tag_id);
create index if not exists biz_transaction_tags_tx_idx ON public.business_transaction_tags USING btree (transaction_id);
create index if not exists business_transactions_confidence_idx ON public.business_transactions USING btree (user_id, confidence) WHERE (confidence IS NOT NULL);
create index if not exists business_transactions_contractor_idx ON public.business_transactions USING btree (user_id, contractor_id);
create index if not exists business_transactions_reviewed_at_idx ON public.business_transactions USING btree (user_id, reviewed_at);
create index if not exists business_transactions_signed_amount_idx ON public.business_transactions USING btree (signed_amount);
create index if not exists business_transactions_tax_flagged_idx ON public.business_transactions USING btree (user_id, tax_flagged) WHERE (tax_flagged = true);
create index if not exists business_transactions_type_idx ON public.business_transactions USING btree (user_id, type);
create index if not exists business_transactions_user_date_idx ON public.business_transactions USING btree (user_id, date DESC);
create index if not exists calendar_feeds_user_idx ON public.calendar_feeds USING btree (user_id);
create index if not exists card_benefit_usage_user_idx ON public.card_benefit_usage USING btree (user_id);
create index if not exists card_benefits_user_active_idx ON public.card_benefits USING btree (user_id, active);
create index if not exists card_benefits_user_person_idx ON public.card_benefits USING btree (user_id, person);
create index if not exists contract_chats_user_idx ON public.contract_chats USING btree (user_id, created_at);
create UNIQUE index if not exists contract_folders_user_area_name_idx ON public.contract_folders USING btree (user_id, area, lower(name));
create index if not exists contract_questions_contract_idx ON public.contract_questions USING btree (contract_id, created_at);
create index if not exists contracts_folder_idx ON public.contracts USING btree (folder_id);
create index if not exists contracts_user_area_idx ON public.contracts USING btree (user_id, area, created_at DESC);
create index if not exists contracts_user_idx ON public.contracts USING btree (user_id, created_at DESC);
create index if not exists cpa_access_email_idx ON public.cpa_access USING btree (email) WHERE (status = 'active'::text);
create index if not exists cpa_uploads_owner_idx ON public.cpa_uploads USING btree (owner_id, created_at DESC);
create UNIQUE index if not exists debt_accounts_user_plaid_account_uniq ON public.debt_accounts USING btree (user_id, plaid_account_id);
create index if not exists debt_accounts_user_scope_idx ON public.debt_accounts USING btree (user_id, scope);
create index if not exists debt_history_account_date_idx ON public.debt_history USING btree (account_id, date DESC);
create index if not exists debt_history_user_date_idx ON public.debt_history USING btree (user_id, date DESC);
create index if not exists debt_payoffs_user_date_idx ON public.debt_payoffs USING btree (user_id, date DESC);
create UNIQUE index if not exists debt_sections_user_name_idx ON public.debt_sections USING btree (user_id, lower(name));
create index if not exists email_links_user_thread ON public.email_links USING btree (user_id, thread_id);
create index if not exists email_reminders_due ON public.email_reminders USING btree (remind_at) WHERE (returned_at IS NULL);
create index if not exists fico_history_user_person_date_idx ON public.fico_history USING btree (user_id, person, date DESC);
create index if not exists form_1099_filings_user_year_idx ON public.form_1099_filings USING btree (user_id, tax_year);
create index if not exists ghl_contact_migration_gl_idx ON public.ghl_contact_migration USING btree (gl_contact_id);
create index if not exists ghl_contact_migration_status_idx ON public.ghl_contact_migration USING btree (status, created_at);
create index if not exists health_bills_user_due ON public.health_bills USING btree (user_id, due_date);
create index if not exists health_visits_user_date ON public.health_visits USING btree (user_id, visit_date DESC);
create index if not exists investment_holdings_account_idx ON public.investment_holdings USING btree (plaid_account_id);
create index if not exists investment_holdings_user_idx ON public.investment_holdings USING btree (user_id);
create index if not exists lc_documents_user_created_idx ON public.lc_documents USING btree (user_id, created_at DESC);
create index if not exists legal_logs_user_day ON public.legal_logs USING btree (user_id, happened_on DESC);
create index if not exists merchant_categories_user_recognized_idx ON public.merchant_categories USING btree (user_id, recognized);
create index if not exists notifications_user_created_idx ON public.notifications USING btree (user_id, created_at DESC);
create index if not exists notifications_user_unread_idx ON public.notifications USING btree (user_id, scope) WHERE ((read_at IS NULL) AND (dismissed_at IS NULL));
create index if not exists operation_snapshots_user_created_idx ON public.operation_snapshots USING btree (user_id, created_at DESC);
create index if not exists partnership_payments_agreement_idx ON public.partnership_payments USING btree (agreement_id, sort_order);
create index if not exists personal_balances_user_owner_idx ON public.personal_balances USING btree (user_id, owner);
create index if not exists personal_recon_user_idx ON public.personal_reconciliations USING btree (user_id, account, statement_end_date DESC);
create index if not exists plaid_accounts_item_idx ON public.plaid_accounts USING btree (item_id);
create index if not exists plaid_accounts_user_idx ON public.plaid_accounts USING btree (user_id);
create index if not exists plaid_balance_snapshots_acct_time ON public.plaid_balance_snapshots USING btree (plaid_account_id, recorded_at DESC);
create index if not exists plaid_items_is_manual_idx ON public.plaid_items USING btree (user_id, is_manual);
create index if not exists plaid_items_user_idx ON public.plaid_items USING btree (user_id);
create index if not exists points_balances_log_user_program_idx ON public.points_balances_log USING btree (user_id, program, recorded_at DESC);
create index if not exists project_tasks_project_idx ON public.project_tasks USING btree (project_id);
create index if not exists project_tasks_user_idx ON public.project_tasks USING btree (user_id, done, due_date);
create index if not exists push_devices_user_idx ON public.push_devices USING btree (user_id);
create index if not exists qbo_account_monthly_month_idx ON public.qbo_account_monthly USING btree (month_start);
create index if not exists qbo_account_monthly_type_idx ON public.qbo_account_monthly USING btree (account_type);
create index if not exists qbo_revenue_monthly_synced_idx ON public.qbo_revenue_monthly USING btree (synced_at);
create UNIQUE index if not exists quarantined_transactions_source_hash_key ON public.quarantined_transactions USING btree (source_hash);
create index if not exists quarantined_transactions_unresolved_idx ON public.quarantined_transactions USING btree (user_id, created_at DESC) WHERE (resolved_at IS NULL);
create UNIQUE index if not exists reconciliation_runs_uniq ON public.reconciliation_runs USING btree (user_id, account_key, statement_from, statement_to);
create index if not exists reconciliation_runs_user_acct ON public.reconciliation_runs USING btree (user_id, account_key, reconciled_at DESC);
create index if not exists recurring_bills_user_active_idx ON public.recurring_bills USING btree (user_id, active);
create index if not exists recurring_bills_user_scope_active_idx ON public.recurring_bills USING btree (user_id, scope, active);
create index if not exists refund_trackers_user_status_idx ON public.refund_trackers USING btree (user_id, status);
create index if not exists tags_user_idx ON public.tags USING btree (user_id);
create UNIQUE index if not exists tax_checklist_state_unique_idx ON public.tax_checklist_state USING btree (user_id, tax_year, item_key);
create index if not exists tax_documents_note_idx ON public.tax_documents USING btree (note_id);
create index if not exists tax_documents_shared_idx ON public.tax_documents USING btree (user_id, tax_year, shared_with_cpa);
create index if not exists tax_documents_user_side_year_idx ON public.tax_documents USING btree (user_id, side, tax_year);
create index if not exists tax_documents_user_year_checklist_idx ON public.tax_documents USING btree (user_id, tax_year, checklist_item_key);
create index if not exists tax_filing_refund_allocations_refund_idx ON public.tax_filing_refund_allocations USING btree (refund_id);
create index if not exists tax_filing_refunds_user_year_idx ON public.tax_filing_refunds USING btree (user_id, tax_year);
create UNIQUE index if not exists tax_filing_results_user_year_idx ON public.tax_filing_results USING btree (user_id, tax_year);
create index if not exists tax_notes_shared_idx ON public.tax_notes USING btree (user_id, tax_year) WHERE shared_with_cpa;
create index if not exists tax_notes_user_side_year_idx ON public.tax_notes USING btree (user_id, side, tax_year);
create UNIQUE index if not exists tax_plans_user_side_year_idx ON public.tax_plans USING btree (user_id, side, tax_year);
create UNIQUE index if not exists tax_scenarios_one_baseline_idx ON public.tax_scenarios USING btree (user_id, tax_year) WHERE is_baseline;
create index if not exists tax_scenarios_user_year_idx ON public.tax_scenarios USING btree (user_id, tax_year);
create index if not exists transaction_rules_user_priority ON public.transaction_rules USING btree (user_id, priority, created_at);
create index if not exists transaction_tags_tag_idx ON public.transaction_tags USING btree (tag_id);
create index if not exists transaction_tags_tx_idx ON public.transaction_tags USING btree (transaction_id);
create index if not exists transactions_business_related_idx ON public.transactions USING btree (user_id, business_related) WHERE business_related;
create index if not exists transactions_cleared_idx ON public.transactions USING btree (user_id, account, cleared);
create index if not exists transactions_confidence_idx ON public.transactions USING btree (user_id, confidence) WHERE (confidence IS NOT NULL);
create index if not exists transactions_plaid_account_idx ON public.transactions USING btree (user_id, plaid_account_id);
create index if not exists transactions_reviewed_at_idx ON public.transactions USING btree (user_id, reviewed_at);
create index if not exists transactions_tax_flagged_idx ON public.transactions USING btree (user_id, tax_flagged) WHERE (tax_flagged = true);
create index if not exists transactions_user_category_idx ON public.transactions USING btree (user_id, category);
create index if not exists transactions_user_date_idx ON public.transactions USING btree (user_id, date DESC);
create index if not exists transactions_user_payee_idx ON public.transactions USING btree (user_id, payee);
create index if not exists transactions_user_source_hash_idx ON public.transactions USING btree (user_id, source_hash text_pattern_ops);
create index if not exists vehicle_costs_vehicle_idx ON public.vehicle_costs USING btree (vehicle_id);
create index if not exists vehicle_documents_vehicle_idx ON public.vehicle_documents USING btree (vehicle_id);
create index if not exists vehicle_listings_vehicle_idx ON public.vehicle_listings USING btree (vehicle_id);
create index if not exists vehicle_reminders_vehicle_idx ON public.vehicle_reminders USING btree (vehicle_id);
create index if not exists vehicle_service_vehicle_idx ON public.vehicle_service USING btree (vehicle_id);
create index if not exists vehicle_tasks_vehicle_idx ON public.vehicle_tasks USING btree (vehicle_id);
create index if not exists vendor_invoice_uploads_user_status_idx ON public.vendor_invoice_uploads USING btree (user_id, status, created_at DESC);


-- === 7. Functions ====================================================

CREATE OR REPLACE FUNCTION public.bump_plaid_usage(p_product text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
     declare m text := to_char((now() at time zone 'utc'), 'YYYY-MM');
     begin
       insert into public.plaid_api_usage as u (month, product, calls)
       values (m, p_product, 1)
       on conflict (month, product) do update
         set calls = u.calls + 1, updated_at = now();
     end;
     $function$;

CREATE OR REPLACE FUNCTION public.claim_balance_call(p_cap integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m text := to_char((now() at time zone 'utc'), 'YYYY-MM');
  v integer;
begin
  insert into public.plaid_balance_usage as u (month, calls)
  values (m, 1)
  on conflict (month) do update
    set calls = u.calls + 1, updated_at = now()
    where u.calls < p_cap
  returning u.calls into v;
  return v is not null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_plaid_product_call(p_product text, p_cap integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m text := to_char((now() at time zone 'utc'), 'YYYY-MM');
  v integer;
begin
  insert into public.plaid_api_usage as u (month, product, calls)
  values (m, p_product, 1)
  on conflict (month, product) do update
    set calls = u.calls + 1, updated_at = now()
    where u.calls < p_cap
  returning u.calls into v;
  return v is not null;  -- null = ON CONFLICT WHERE failed => cap reached
end;
$function$;

CREATE OR REPLACE FUNCTION public.claude_read_query(query_sql text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  result jsonb;
  trimmed text;
begin
  trimmed := lower(ltrim(query_sql));

  if not (trimmed like 'select %' or trimmed like 'with %') then
    raise exception 'only SELECT or WITH queries are allowed';
  end if;

  if trimmed ~ '\m(insert|update|delete|drop|alter|truncate|grant|revoke|create|comment|copy|vacuum|analyze|reindex|refresh)\M' then
    raise exception 'mutating keyword detected; only SELECT is allowed';
  end if;

  set local transaction_read_only = on;
  set local statement_timeout = '8s';

  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (%s) t', query_sql)
    into result;

  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.claude_read_query_scoped(query_sql text, caller_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  result jsonb;
  trimmed text;
begin
  if caller_id is null then
    raise exception 'caller_id is required';
  end if;

  trimmed := lower(ltrim(query_sql));

  if not (trimmed like 'select %' or trimmed like 'with %') then
    raise exception 'only SELECT or WITH queries are allowed';
  end if;

  if trimmed ~ '\m(insert|update|delete|drop|alter|truncate|grant|revoke|create|comment|copy|vacuum|analyze|reindex|refresh)\M' then
    raise exception 'mutating keyword detected; only SELECT is allowed';
  end if;

  set local transaction_read_only = on;
  set local statement_timeout = '8s';

  -- Make auth.uid() resolve to the caller and drop out of service_role (which
  -- bypasses RLS), so RLS applies to everything the interpolated query touches.
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', caller_id::text, 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (%s) t', query_sql)
    into result;

  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cpa_claim_pin_attempt(p_id uuid, p_max integer, p_lockout_minutes integer)
 RETURNS TABLE(was_locked boolean, locked_until timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
     declare v_locked_before timestamptz; v_locked_after timestamptz;
     begin
       -- FOR UPDATE is load-bearing: without it this read sits outside the row
       -- lock the UPDATE takes, and a burst all sees "not locked" at once.
       select a.locked_until into v_locked_before
         from cpa_access a where a.id = p_id for update;
       update cpa_access a
          set failed_attempts = case
                when a.locked_until is not null and a.locked_until > now() then a.failed_attempts
                when a.failed_attempts + 1 >= p_max then 0
                else a.failed_attempts + 1 end,
              locked_until = case
                when a.locked_until is not null and a.locked_until > now() then a.locked_until
                when a.failed_attempts + 1 >= p_max
                  then now() + make_interval(mins => p_lockout_minutes)
                else null end
        where a.id = p_id
        returning a.locked_until into v_locked_after;
       return query select
         (v_locked_before is not null and v_locked_before > now()), v_locked_after;
     end; $function$;

CREATE OR REPLACE FUNCTION public.recompute_business_signed_amount(p_tx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_type text;
  v_amount numeric;
  v_user uuid;
  v_bank_net numeric;
  v_signed numeric;
begin
  select type, amount, user_id into v_type, v_amount, v_user
    from public.business_transactions where id = p_tx;
  if not found then return; end if;

  select coalesce(sum(l.debit - l.credit), 0) into v_bank_net
    from public.business_transaction_lines l
    where l.transaction_id = p_tx
      and exists (
        select 1 from public.business_accounts a
        where a.path = l.account_path
          and a.type = 'bank'
          and (v_user is null or a.user_id = v_user)
      );

  if v_bank_net <> 0 then
    v_signed := v_bank_net;
  elsif v_type in ('Expense', 'Check', 'Bill Payment', 'Credit Card Expense',
                   'Owner Paid', 'Payroll Check', 'Credit Card Payment',
                   'Distribution') then
    v_signed := -abs(coalesce(v_amount, 0));
  elsif v_type in ('Deposit', 'Credit Card Credit') then
    v_signed := abs(coalesce(v_amount, 0));
  else
    v_signed := 0;
  end if;

  update public.business_transactions
    set signed_amount = v_signed
    where id = p_tx and signed_amount is distinct from v_signed;
end; $function$;

CREATE OR REPLACE FUNCTION public.touch_debt_snapshots_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.touch_qbo_synced_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.synced_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_lines_signed_amount()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.recompute_business_signed_amount(coalesce(new.transaction_id, old.transaction_id));
  return null;
end; $function$;

CREATE OR REPLACE FUNCTION public.trg_tx_signed_amount()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.recompute_business_signed_amount(new.id);
  return null;
end; $function$;

CREATE OR REPLACE FUNCTION public.update_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.distinct_personal_categories(p_user_id uuid)
 RETURNS TABLE(category text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select distinct t.category
  from public.transactions t
  where t.user_id = p_user_id
    and t.category is not null
    and t.category <> 'NA'
  order by 1
$function$;


-- === 8. Triggers =====================================================
drop trigger if exists assets_updated_at on public.assets;
CREATE TRIGGER assets_updated_at BEFORE UPDATE ON public.assets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists budgets_updated_at on public.budgets;
CREATE TRIGGER budgets_updated_at BEFORE UPDATE ON public.budgets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists business_bills_updated_at on public.business_bills;
CREATE TRIGGER business_bills_updated_at BEFORE UPDATE ON public.business_bills FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists business_contractors_updated_at on public.business_contractors;
CREATE TRIGGER business_contractors_updated_at BEFORE UPDATE ON public.business_contractors FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists business_invoices_updated_at on public.business_invoices;
CREATE TRIGGER business_invoices_updated_at BEFORE UPDATE ON public.business_invoices FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists business_payer_profile_updated_at on public.business_payer_profile;
CREATE TRIGGER business_payer_profile_updated_at BEFORE UPDATE ON public.business_payer_profile FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists business_recon_updated_at on public.business_reconciliations;
CREATE TRIGGER business_recon_updated_at BEFORE UPDATE ON public.business_reconciliations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists lines_signed_amount on public.business_transaction_lines;
CREATE TRIGGER lines_signed_amount AFTER INSERT OR DELETE OR UPDATE ON public.business_transaction_lines FOR EACH ROW EXECUTE FUNCTION public.trg_lines_signed_amount();
drop trigger if exists tx_signed_amount on public.business_transactions;
CREATE TRIGGER tx_signed_amount AFTER INSERT OR UPDATE OF type, amount ON public.business_transactions FOR EACH ROW EXECUTE FUNCTION public.trg_tx_signed_amount();
drop trigger if exists custom_pnl_adjustments_updated_at on public.custom_pnl_adjustments;
CREATE TRIGGER custom_pnl_adjustments_updated_at BEFORE UPDATE ON public.custom_pnl_adjustments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists debt_accounts_updated_at on public.debt_accounts;
CREATE TRIGGER debt_accounts_updated_at BEFORE UPDATE ON public.debt_accounts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists debt_snapshots_touch on public.debt_snapshots;
CREATE TRIGGER debt_snapshots_touch BEFORE UPDATE ON public.debt_snapshots FOR EACH ROW EXECUTE FUNCTION public.touch_debt_snapshots_updated_at();
drop trigger if exists debts_updated_at on public.debts;
CREATE TRIGGER debts_updated_at BEFORE UPDATE ON public.debts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists form_1099_filings_updated_at on public.form_1099_filings;
CREATE TRIGGER form_1099_filings_updated_at BEFORE UPDATE ON public.form_1099_filings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists money_settings_touch on public.money_settings;
CREATE TRIGGER money_settings_touch BEFORE UPDATE ON public.money_settings FOR EACH ROW EXECUTE FUNCTION public.touch_debt_snapshots_updated_at();
drop trigger if exists personal_balances_updated_at on public.personal_balances;
CREATE TRIGGER personal_balances_updated_at BEFORE UPDATE ON public.personal_balances FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists plaid_items_updated_at on public.plaid_items;
CREATE TRIGGER plaid_items_updated_at BEFORE UPDATE ON public.plaid_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists qbo_account_monthly_touch on public.qbo_account_monthly;
CREATE TRIGGER qbo_account_monthly_touch BEFORE UPDATE ON public.qbo_account_monthly FOR EACH ROW EXECUTE FUNCTION public.touch_qbo_synced_at();
drop trigger if exists qbo_revenue_monthly_touch on public.qbo_revenue_monthly;
CREATE TRIGGER qbo_revenue_monthly_touch BEFORE UPDATE ON public.qbo_revenue_monthly FOR EACH ROW EXECUTE FUNCTION public.touch_qbo_synced_at();
drop trigger if exists refinance_plans_updated_at on public.refinance_plans;
CREATE TRIGGER refinance_plans_updated_at BEFORE UPDATE ON public.refinance_plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists timeline_items_updated_at on public.timeline_items;
CREATE TRIGGER timeline_items_updated_at BEFORE UPDATE ON public.timeline_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
drop trigger if exists transactions_updated_at on public.transactions;
CREATE TRIGGER transactions_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


-- === 9. Row level security ===========================================
alter table public.alert_badge_reviews enable row level security;
alter table public.api_keys enable row level security;
alter table public.assets enable row level security;
alter table public.auto_exclude_rules enable row level security;
alter table public.bill_categories enable row level security;
alter table public.bill_payments enable row level security;
alter table public.bookkeeping_chats enable row level security;
alter table public.brokerage_client_notes enable row level security;
alter table public.brokerage_clients enable row level security;
alter table public.budget_sections enable row level security;
alter table public.budget_sort enable row level security;
alter table public.budgets enable row level security;
alter table public.business_accounts enable row level security;
alter table public.business_bank_feed enable row level security;
alter table public.business_bills enable row level security;
alter table public.business_contractors enable row level security;
alter table public.business_customers enable row level security;
alter table public.business_employees enable row level security;
alter table public.business_group_overrides enable row level security;
alter table public.business_invoices enable row level security;
alter table public.business_lease enable row level security;
alter table public.business_payer_profile enable row level security;
alter table public.business_pl_uploads enable row level security;
alter table public.business_reconciliations enable row level security;
alter table public.business_transaction_lines enable row level security;
alter table public.business_transaction_rules enable row level security;
alter table public.business_transaction_tags enable row level security;
alter table public.business_transactions enable row level security;
alter table public.business_vendors enable row level security;
alter table public.calendar_feeds enable row level security;
alter table public.card_benefit_usage enable row level security;
alter table public.card_benefits enable row level security;
alter table public.cashflow_date_overrides enable row level security;
alter table public.cashflow_instance_overrides enable row level security;
alter table public.cashflow_item_assignments enable row level security;
alter table public.contract_chats enable row level security;
alter table public.contract_folders enable row level security;
alter table public.contract_questions enable row level security;
alter table public.contracts enable row level security;
alter table public.cpa_access enable row level security;
alter table public.cpa_uploads enable row level security;
alter table public.custom_categories enable row level security;
alter table public.custom_pnl_adjustments enable row level security;
alter table public.debt_accounts enable row level security;
alter table public.debt_history enable row level security;
alter table public.debt_payoffs enable row level security;
alter table public.debt_sections enable row level security;
alter table public.debt_snapshots enable row level security;
alter table public.debts enable row level security;
alter table public.documents enable row level security;
alter table public.email_links enable row level security;
alter table public.email_reminders enable row level security;
alter table public.fico_history enable row level security;
alter table public.form_1099_filings enable row level security;
alter table public.ghl_contact_migration enable row level security;
alter table public.google_accounts enable row level security;
alter table public.health_bills enable row level security;
alter table public.health_medications enable row level security;
alter table public.health_providers enable row level security;
alter table public.health_visits enable row level security;
alter table public.income_categories enable row level security;
alter table public.investment_holdings enable row level security;
alter table public.lc_document_inbox enable row level security;
alter table public.lc_documents enable row level security;
alter table public.lc_lease_terms enable row level security;
alter table public.lc_tenants enable row level security;
alter table public.legal_cases enable row level security;
alter table public.legal_help_checklist enable row level security;
alter table public.legal_help_tracker enable row level security;
alter table public.legal_lawyers enable row level security;
alter table public.legal_logs enable row level security;
alter table public.mail_accounts enable row level security;
alter table public.manual_recurring enable row level security;
alter table public.merchant_categories enable row level security;
alter table public.money_settings enable row level security;
alter table public.nav_page_settings enable row level security;
alter table public.net_worth_snapshots enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;
alter table public.operation_snapshots enable row level security;
alter table public.partnership_agreements enable row level security;
alter table public.partnership_payments enable row level security;
alter table public.personal_balances enable row level security;
alter table public.personal_reconciliations enable row level security;
alter table public.plaid_accounts enable row level security;
alter table public.plaid_api_usage enable row level security;
alter table public.plaid_balance_snapshots enable row level security;
alter table public.plaid_balance_usage enable row level security;
alter table public.plaid_items enable row level security;
alter table public.points_balances_log enable row level security;
alter table public.pp_stripe_payer_links enable row level security;
alter table public.project_sync_tokens enable row level security;
alter table public.project_tasks enable row level security;
alter table public.projects enable row level security;
alter table public.push_devices enable row level security;
alter table public.push_log enable row level security;
alter table public.qbo_account_monthly enable row level security;
alter table public.qbo_revenue_monthly enable row level security;
alter table public.qbo_sync_state enable row level security;
alter table public.quarantined_transactions enable row level security;
alter table public.real_estate enable row level security;
alter table public.reconciliation_runs enable row level security;
alter table public.recurring_bills enable row level security;
alter table public.recurring_exclusions enable row level security;
alter table public.recurring_groups enable row level security;
alter table public.recurring_labels enable row level security;
alter table public.recurring_next_dates enable row level security;
alter table public.recurring_section_order enable row level security;
alter table public.refinance_plans enable row level security;
alter table public.refund_trackers enable row level security;
alter table public.rental_assistance_tracker enable row level security;
alter table public.rental_leases enable row level security;
alter table public.space_shares enable row level security;
alter table public.statement_history enable row level security;
alter table public.stripe_charge_overrides enable row level security;
alter table public.tags enable row level security;
alter table public.task_lists enable row level security;
alter table public.tax_checklist_state enable row level security;
alter table public.tax_documents enable row level security;
alter table public.tax_filing_refund_allocations enable row level security;
alter table public.tax_filing_refunds enable row level security;
alter table public.tax_filing_results enable row level security;
alter table public.tax_notes enable row level security;
alter table public.tax_plans enable row level security;
alter table public.tax_scenarios enable row level security;
alter table public.tax_transcripts enable row level security;
alter table public.timeline_items enable row level security;
alter table public.transaction_rules enable row level security;
alter table public.transaction_tags enable row level security;
alter table public.transactions enable row level security;
alter table public.vehicle_costs enable row level security;
alter table public.vehicle_documents enable row level security;
alter table public.vehicle_listings enable row level security;
alter table public.vehicle_reminders enable row level security;
alter table public.vehicle_service enable row level security;
alter table public.vehicle_tasks enable row level security;
alter table public.vehicles enable row level security;
alter table public.vendor_invoice_uploads enable row level security;


-- === 10. Policies (public schema) ====================================
drop policy if exists "Users manage own alert badge reviews" on public.alert_badge_reviews;
create policy "Users manage own alert badge reviews" on public.alert_badge_reviews as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own assets" on public.assets;
create policy "Users can manage their own assets" on public.assets as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users can manage own auto_exclude_rules" on public.auto_exclude_rules;
create policy "users can manage own auto_exclude_rules" on public.auto_exclude_rules as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "Users manage own bill categories" on public.bill_categories;
create policy "Users manage own bill categories" on public.bill_categories as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.bill_payments;
create policy owner_all on public.bill_payments as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists bookkeeping_chats_own on public.bookkeeping_chats;
create policy bookkeeping_chats_own on public.bookkeeping_chats as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Authenticated users can manage brokerage client notes" on public.brokerage_client_notes;
create policy "Authenticated users can manage brokerage client notes" on public.brokerage_client_notes as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "Authenticated users can manage brokerage clients" on public.brokerage_clients;
create policy "Authenticated users can manage brokerage clients" on public.brokerage_clients as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "users manage own budget_sections" on public.budget_sections;
create policy "users manage own budget_sections" on public.budget_sections as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "users manage own budget_sort" on public.budget_sort;
create policy "users manage own budget_sort" on public.budget_sort as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "users manage own budgets" on public.budgets;
create policy "users manage own budgets" on public.budgets as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "Users manage their business accounts" on public.business_accounts;
create policy "Users manage their business accounts" on public.business_accounts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own bank feed" on public.business_bank_feed;
create policy "Users manage own bank feed" on public.business_bank_feed as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business bills" on public.business_bills;
create policy "Users manage their business bills" on public.business_bills as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their contractors" on public.business_contractors;
create policy "Users manage their contractors" on public.business_contractors as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business customers" on public.business_customers;
create policy "Users manage their business customers" on public.business_customers as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business employees" on public.business_employees;
create policy "Users manage their business employees" on public.business_employees as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own group overrides" on public.business_group_overrides;
create policy "Users manage own group overrides" on public.business_group_overrides as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business invoices" on public.business_invoices;
create policy "Users manage their business invoices" on public.business_invoices as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own business_lease" on public.business_lease;
create policy "Users can manage their own business_lease" on public.business_lease as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their payer profile" on public.business_payer_profile;
create policy "Users manage their payer profile" on public.business_payer_profile as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their pl uploads" on public.business_pl_uploads;
create policy "users own their pl uploads" on public.business_pl_uploads as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "Users manage their reconciliations" on public.business_reconciliations;
create policy "Users manage their reconciliations" on public.business_reconciliations as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business transaction lines" on public.business_transaction_lines;
create policy "Users manage their business transaction lines" on public.business_transaction_lines as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own business rules" on public.business_transaction_rules;
create policy "Users manage own business rules" on public.business_transaction_rules as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own business_transaction_tags" on public.business_transaction_tags;
create policy "Users manage own business_transaction_tags" on public.business_transaction_tags as permissive for all to public
  using ((EXISTS ( SELECT 1
   FROM public.tags
  WHERE ((tags.id = business_transaction_tags.tag_id) AND (tags.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.tags
  WHERE ((tags.id = business_transaction_tags.tag_id) AND (tags.user_id = auth.uid())))));
drop policy if exists "Users manage their business transactions" on public.business_transactions;
create policy "Users manage their business transactions" on public.business_transactions as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their business vendors" on public.business_vendors;
create policy "Users manage their business vendors" on public.business_vendors as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own calendar feeds" on public.calendar_feeds;
create policy "Users manage their own calendar feeds" on public.calendar_feeds as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.card_benefit_usage;
create policy owner_all on public.card_benefit_usage as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.card_benefits;
create policy owner_all on public.card_benefits as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own cashflow date overrides" on public.cashflow_date_overrides;
create policy "Users manage own cashflow date overrides" on public.cashflow_date_overrides as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own cashflow instance overrides" on public.cashflow_instance_overrides;
create policy "Users manage own cashflow instance overrides" on public.cashflow_instance_overrides as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own cashflow item assignments" on public.cashflow_item_assignments;
create policy "Users manage own cashflow item assignments" on public.cashflow_item_assignments as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.contract_chats;
create policy owner_all on public.contract_chats as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.contract_folders;
create policy owner_all on public.contract_folders as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.contract_questions;
create policy owner_all on public.contract_questions as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.contracts;
create policy owner_all on public.contracts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Owner manages their CPA access" on public.cpa_access;
create policy "Owner manages their CPA access" on public.cpa_access as permissive for all to public
  using ((auth.uid() = owner_id))
  with check ((auth.uid() = owner_id));
drop policy if exists "Owner reads their CPA uploads" on public.cpa_uploads;
create policy "Owner reads their CPA uploads" on public.cpa_uploads as permissive for all to public
  using ((auth.uid() = owner_id))
  with check ((auth.uid() = owner_id));
drop policy if exists "Users manage their own custom categories" on public.custom_categories;
create policy "Users manage their own custom categories" on public.custom_categories as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own custom_pnl_adjustments" on public.custom_pnl_adjustments;
create policy "users manage own custom_pnl_adjustments" on public.custom_pnl_adjustments as permissive for all to public
  using ((auth.uid() = user_id));
drop policy if exists "Users manage their own debt accounts" on public.debt_accounts;
create policy "Users manage their own debt accounts" on public.debt_accounts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own debt history" on public.debt_history;
create policy "Users manage their own debt history" on public.debt_history as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists debt_payoffs_own_rows on public.debt_payoffs;
create policy debt_payoffs_own_rows on public.debt_payoffs as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own debt sections" on public.debt_sections;
create policy "Users manage their own debt sections" on public.debt_sections as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists debt_snapshots_authenticated_read on public.debt_snapshots;
create policy debt_snapshots_authenticated_read on public.debt_snapshots as permissive for select to authenticated
  using (true);
drop policy if exists debt_snapshots_authenticated_write on public.debt_snapshots;
create policy debt_snapshots_authenticated_write on public.debt_snapshots as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "Users can manage their own debts" on public.debts;
create policy "Users can manage their own debts" on public.debts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own documents" on public.documents;
create policy "Users can manage their own documents" on public.documents as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own email links" on public.email_links;
create policy "own email links" on public.email_links as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own email reminders" on public.email_reminders;
create policy "own email reminders" on public.email_reminders as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own FICO history" on public.fico_history;
create policy "Users manage their own FICO history" on public.fico_history as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their 1099 filings" on public.form_1099_filings;
create policy "Users manage their 1099 filings" on public.form_1099_filings as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists auth_users_ghl_contact_migration on public.ghl_contact_migration;
create policy auth_users_ghl_contact_migration on public.ghl_contact_migration as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists owner_all on public.health_bills;
create policy owner_all on public.health_bills as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.health_medications;
create policy owner_all on public.health_medications as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.health_providers;
create policy owner_all on public.health_providers as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.health_visits;
create policy owner_all on public.health_visits as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own income categories" on public.income_categories;
create policy "Users manage their own income categories" on public.income_categories as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their investment holdings" on public.investment_holdings;
create policy "Users manage their investment holdings" on public.investment_holdings as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own lc_document_inbox" on public.lc_document_inbox;
create policy "users manage own lc_document_inbox" on public.lc_document_inbox as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own lc_documents" on public.lc_documents;
create policy "users manage own lc_documents" on public.lc_documents as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own lc_lease_terms" on public.lc_lease_terms;
create policy "users manage own lc_lease_terms" on public.lc_lease_terms as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own lc_tenants" on public.lc_tenants;
create policy "users manage own lc_tenants" on public.lc_tenants as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.legal_cases;
create policy owner_all on public.legal_cases as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.legal_help_checklist;
create policy owner_all on public.legal_help_checklist as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.legal_help_tracker;
create policy owner_all on public.legal_help_tracker as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.legal_lawyers;
create policy owner_all on public.legal_lawyers as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.legal_logs;
create policy owner_all on public.legal_logs as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own manual recurring" on public.manual_recurring;
create policy "Users manage own manual recurring" on public.manual_recurring as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own merchant categories" on public.merchant_categories;
create policy "Users manage own merchant categories" on public.merchant_categories as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists money_settings_authenticated_read on public.money_settings;
create policy money_settings_authenticated_read on public.money_settings as permissive for select to authenticated
  using (true);
drop policy if exists money_settings_authenticated_write on public.money_settings;
create policy money_settings_authenticated_write on public.money_settings as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "Users manage own nav page settings" on public.nav_page_settings;
create policy "Users manage own nav page settings" on public.nav_page_settings as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own snapshots" on public.net_worth_snapshots;
create policy "Users manage own snapshots" on public.net_worth_snapshots as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own notification preferences" on public.notification_preferences;
create policy "Users manage their own notification preferences" on public.notification_preferences as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own notifications" on public.notifications;
create policy "Users manage their own notifications" on public.notifications as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own snapshots" on public.operation_snapshots;
create policy "Users manage their own snapshots" on public.operation_snapshots as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own partnership_agreements" on public.partnership_agreements;
create policy "Users can manage their own partnership_agreements" on public.partnership_agreements as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own partnership_payments" on public.partnership_payments;
create policy "Users can manage their own partnership_payments" on public.partnership_payments as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own personal balances" on public.personal_balances;
create policy "Users can manage their own personal balances" on public.personal_balances as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their personal reconciliations" on public.personal_reconciliations;
create policy "Users manage their personal reconciliations" on public.personal_reconciliations as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their plaid accounts" on public.plaid_accounts;
create policy "Users manage their plaid accounts" on public.plaid_accounts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists plaid_api_usage_authenticated on public.plaid_api_usage;
create policy plaid_api_usage_authenticated on public.plaid_api_usage as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "Users manage own balance snapshots" on public.plaid_balance_snapshots;
create policy "Users manage own balance snapshots" on public.plaid_balance_snapshots as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists plaid_balance_usage_authenticated on public.plaid_balance_usage;
create policy plaid_balance_usage_authenticated on public.plaid_balance_usage as permissive for all to authenticated
  using (true)
  with check (true);
drop policy if exists "Users manage their plaid items" on public.plaid_items;
create policy "Users manage their plaid items" on public.plaid_items as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.points_balances_log;
create policy owner_all on public.points_balances_log as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "authed read pp_stripe_payer_links" on public.pp_stripe_payer_links;
create policy "authed read pp_stripe_payer_links" on public.pp_stripe_payer_links as permissive for select to public
  using ((auth.uid() IS NOT NULL));
drop policy if exists "authed write pp_stripe_payer_links" on public.pp_stripe_payer_links;
create policy "authed write pp_stripe_payer_links" on public.pp_stripe_payer_links as permissive for all to public
  using ((auth.uid() IS NOT NULL))
  with check ((auth.uid() IS NOT NULL));
drop policy if exists "Users manage their own sync token" on public.project_sync_tokens;
create policy "Users manage their own sync token" on public.project_sync_tokens as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own project tasks" on public.project_tasks;
create policy "Users manage their own project tasks" on public.project_tasks as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own projects" on public.projects;
create policy "Users manage their own projects" on public.projects as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users see their own phones" on public.push_devices;
create policy "Users see their own phones" on public.push_devices as permissive for select to public
  using ((auth.uid() = user_id));
drop policy if exists qbo_account_monthly_authenticated_read on public.qbo_account_monthly;
create policy qbo_account_monthly_authenticated_read on public.qbo_account_monthly as permissive for select to authenticated
  using (true);
drop policy if exists qbo_revenue_monthly_authenticated_read on public.qbo_revenue_monthly;
create policy qbo_revenue_monthly_authenticated_read on public.qbo_revenue_monthly as permissive for select to authenticated
  using (true);
drop policy if exists "Users see own quarantined transactions" on public.quarantined_transactions;
create policy "Users see own quarantined transactions" on public.quarantined_transactions as permissive for all to public
  using ((user_id = auth.uid()));
drop policy if exists "Users can manage their own real_estate" on public.real_estate;
create policy "Users can manage their own real_estate" on public.real_estate as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "recon own delete" on public.reconciliation_runs;
create policy "recon own delete" on public.reconciliation_runs as permissive for delete to public
  using ((auth.uid() = user_id));
drop policy if exists "recon own insert" on public.reconciliation_runs;
create policy "recon own insert" on public.reconciliation_runs as permissive for insert to public
  with check ((auth.uid() = user_id));
drop policy if exists "recon own select" on public.reconciliation_runs;
create policy "recon own select" on public.reconciliation_runs as permissive for select to public
  using ((auth.uid() = user_id));
drop policy if exists "recon own update" on public.reconciliation_runs;
create policy "recon own update" on public.reconciliation_runs as permissive for update to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.recurring_bills;
create policy owner_all on public.recurring_bills as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own recurring exclusions" on public.recurring_exclusions;
create policy "Users manage own recurring exclusions" on public.recurring_exclusions as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own recurring groups" on public.recurring_groups;
create policy "Users manage own recurring groups" on public.recurring_groups as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own recurring labels" on public.recurring_labels;
create policy "Users manage own recurring labels" on public.recurring_labels as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own next dates" on public.recurring_next_dates;
create policy "Users manage their own next dates" on public.recurring_next_dates as permissive for all to authenticated
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.recurring_section_order;
create policy owner_all on public.recurring_section_order as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own refinance plan" on public.refinance_plans;
create policy "Users manage their own refinance plan" on public.refinance_plans as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own refund trackers" on public.refund_trackers;
create policy "Users manage their own refund trackers" on public.refund_trackers as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.rental_assistance_tracker;
create policy owner_all on public.rental_assistance_tracker as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users manage own rental_leases" on public.rental_leases;
create policy "users manage own rental_leases" on public.rental_leases as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Invitees can view their shares" on public.space_shares;
create policy "Invitees can view their shares" on public.space_shares as permissive for select to public
  using ((invitee_email = (( SELECT users.email
   FROM auth.users
  WHERE (users.id = auth.uid())))::text));
drop policy if exists "Owners manage their shares" on public.space_shares;
create policy "Owners manage their shares" on public.space_shares as permissive for all to public
  using ((auth.uid() = owner_id))
  with check ((auth.uid() = owner_id));
drop policy if exists "Users own their statements" on public.statement_history;
create policy "Users own their statements" on public.statement_history as permissive for all to authenticated
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "authed read stripe overrides" on public.stripe_charge_overrides;
create policy "authed read stripe overrides" on public.stripe_charge_overrides as permissive for select to public
  using ((auth.uid() IS NOT NULL));
drop policy if exists "authed write stripe overrides" on public.stripe_charge_overrides;
create policy "authed write stripe overrides" on public.stripe_charge_overrides as permissive for all to public
  using ((auth.uid() IS NOT NULL))
  with check ((auth.uid() IS NOT NULL));
drop policy if exists "Users manage own tags" on public.tags;
create policy "Users manage own tags" on public.tags as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage their own task lists" on public.task_lists;
create policy "Users manage their own task lists" on public.task_lists as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax checklist" on public.tax_checklist_state;
create policy "users own their tax checklist" on public.tax_checklist_state as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax documents" on public.tax_documents;
create policy "users own their tax documents" on public.tax_documents as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax filing refund allocations" on public.tax_filing_refund_allocations;
create policy "users own their tax filing refund allocations" on public.tax_filing_refund_allocations as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax filing refunds" on public.tax_filing_refunds;
create policy "users own their tax filing refunds" on public.tax_filing_refunds as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax filing results" on public.tax_filing_results;
create policy "users own their tax filing results" on public.tax_filing_results as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax notes" on public.tax_notes;
create policy "users own their tax notes" on public.tax_notes as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax plans" on public.tax_plans;
create policy "users own their tax plans" on public.tax_plans as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "users own their tax scenarios" on public.tax_scenarios;
create policy "users own their tax scenarios" on public.tax_scenarios as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users own their tax transcripts" on public.tax_transcripts;
create policy "Users own their tax transcripts" on public.tax_transcripts as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own timeline items" on public.timeline_items;
create policy "Users can manage their own timeline items" on public.timeline_items as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own rules" on public.transaction_rules;
create policy "Users manage own rules" on public.transaction_rules as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users manage own transaction_tags" on public.transaction_tags;
create policy "Users manage own transaction_tags" on public.transaction_tags as permissive for all to public
  using ((EXISTS ( SELECT 1
   FROM public.tags
  WHERE ((tags.id = transaction_tags.tag_id) AND (tags.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.tags
  WHERE ((tags.id = transaction_tags.tag_id) AND (tags.user_id = auth.uid())))));
drop policy if exists "Users can manage their own transactions" on public.transactions;
create policy "Users can manage their own transactions" on public.transactions as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_costs;
create policy "own rows" on public.vehicle_costs as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_documents;
create policy "own rows" on public.vehicle_documents as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_listings;
create policy "own rows" on public.vehicle_listings as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_reminders;
create policy "own rows" on public.vehicle_reminders as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_service;
create policy "own rows" on public.vehicle_service as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "own rows" on public.vehicle_tasks;
create policy "own rows" on public.vehicle_tasks as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists "Users can manage their own vehicles" on public.vehicles;
create policy "Users can manage their own vehicles" on public.vehicles as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
drop policy if exists owner_all on public.vendor_invoice_uploads;
create policy owner_all on public.vendor_invoice_uploads as permissive for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));


-- === 11. Storage buckets and storage policies ========================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('contracts', 'contracts', false, null, null) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('db-backups', 'db-backups', false, null, '{application/gzip}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('lc-documents', 'lc-documents', false, null, null) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('partnership-agreements', 'partnership-agreements', false, null, null) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('pl-uploads', 'pl-uploads', false, null, null) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('rental-leases', 'rental-leases', false, null, null) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('tax-documents', 'tax-documents', false, null, null) on conflict (id) do nothing;

drop policy if exists "Users can delete own tax documents" on storage.objects;
create policy "Users can delete own tax documents" on storage.objects as permissive for delete to public
  using (((bucket_id = 'tax-documents'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
drop policy if exists "Users can read own tax documents" on storage.objects;
create policy "Users can read own tax documents" on storage.objects as permissive for select to public
  using (((bucket_id = 'tax-documents'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
drop policy if exists "Users can upload own tax documents" on storage.objects;
create policy "Users can upload own tax documents" on storage.objects as permissive for insert to public
  with check (((bucket_id = 'tax-documents'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));


-- === 12. Function grants (only functions whose access differs from the default) ===
revoke all on function public.bump_plaid_usage(p_product text) from public, anon, authenticated, service_role;
grant execute on function public.bump_plaid_usage(p_product text) to authenticated, service_role;
revoke all on function public.claim_balance_call(p_cap integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_balance_call(p_cap integer) to authenticated, service_role;
revoke all on function public.claim_plaid_product_call(p_product text, p_cap integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_plaid_product_call(p_product text, p_cap integer) to authenticated, service_role;
revoke all on function public.claude_read_query(query_sql text) from public, anon, authenticated, service_role;
grant execute on function public.claude_read_query(query_sql text) to service_role;
revoke all on function public.claude_read_query_scoped(query_sql text, caller_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.claude_read_query_scoped(query_sql text, caller_id uuid) to service_role;
revoke all on function public.cpa_claim_pin_attempt(p_id uuid, p_max integer, p_lockout_minutes integer) from public, anon, authenticated, service_role;
grant execute on function public.cpa_claim_pin_attempt(p_id uuid, p_max integer, p_lockout_minutes integer) to service_role;


-- === 13. Personal-copy tweaks =========================================
-- The app treats owner 'chris' as "the account holder"; new bank links
-- must land as that owner.
alter table public.plaid_accounts alter column owner set default 'chris';
