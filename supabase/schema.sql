-- FiveTap schema. Run once in Supabase → SQL Editor.
-- Every table has RLS on and no policies: the public (anon) key can read or
-- write nothing. All access goes through the server with the service-role key.

create extension if not exists pgcrypto;

create table if not exists businesses (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique,
  name              text not null,
  kind              text not null default 'restaurant',
  logo_url          text,
  brand_color       text not null default '#111111',
  google_review_url text not null,
  manager_email     text,
  status            text not null default 'trial'
                    check (status in ('trial', 'active', 'paused', 'canceled')),
  setup_fee         numeric(10, 2) not null default 297,
  monthly_fee       numeric(10, 2) not null default 129,
  trial_ends_at     date,
  notes             text,
  created_at        timestamptz not null default now()
);

-- One row per physical NFC/QR point (table, bar, counter...). The code is what
-- gets written to the chip: /t/<code>. Never reuse a code.
create table if not exists tags (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  label       text not null,
  code        text not null unique,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists events (
  id          bigint generated always as identity primary key,
  business_id uuid not null references businesses (id) on delete cascade,
  tag_id      uuid references tags (id) on delete set null,
  type        text not null check (type in ('scan', 'review_click', 'feedback_sent')),
  source      text check (source in ('nfc', 'qr')),
  device      text check (device in ('ios', 'android', 'other')),
  user_agent  text,
  created_at  timestamptz not null default now()
);

create table if not exists feedback (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses (id) on delete cascade,
  tag_id       uuid references tags (id) on delete set null,
  name         text,
  message      text not null,
  notified_via text[] not null default '{}',
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);

create table if not exists payments (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  amount      numeric(10, 2) not null check (amount > 0),
  kind        text not null check (kind in ('setup', 'monthly', 'annual', 'pieces', 'other')),
  method      text not null check (method in ('paypal', 'card', 'ach', 'yappy', 'cash')),
  reference   text,
  paid_at     date not null default current_date,
  created_at  timestamptz not null default now()
);

-- Guests who join a venue's club to get its promos on WhatsApp. One row per
-- phone per business; consent is recorded with the time it was given.
create table if not exists contacts (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references businesses (id) on delete cascade,
  tag_id         uuid references tags (id) on delete set null,
  name           text not null,
  phone          text not null,
  birthday_month smallint check (birthday_month between 1 and 12),
  birthday_day   smallint check (birthday_day between 1 and 31),
  consent_at     timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  unique (business_id, phone)
);

-- 'full' = the FiveTap page (plan). 'google' = one-time pieces: the tap goes
-- straight to Google. Switching to 'full' later needs no reprogramming.
alter table businesses add column if not exists mode text not null default 'full';
alter table businesses drop constraint if exists businesses_mode_check;
alter table businesses add constraint businesses_mode_check check (mode in ('full', 'google'));

-- Who handles complaints: the private messages are forwarded to this WhatsApp,
-- and a guest may leave their own number so the manager can reply.
alter table businesses add column if not exists manager_name text;
alter table businesses add column if not exists manager_phone text;
alter table feedback add column if not exists phone text;

-- Who pays: payment reminders and the weekly greeting go to this WhatsApp.
-- Empty means the same person who handles complaints.
alter table businesses add column if not exists billing_name text;
alter table businesses add column if not exists billing_phone text;

-- Private, unguessable link for the owner's read-only summary page (/mi/<token>).
alter table businesses add column if not exists owner_token text not null unique
  default replace(gen_random_uuid()::text, '-', '');

-- Existing projects: widen the payment kinds (safe to re-run).
alter table payments drop constraint if exists payments_kind_check;
alter table payments add constraint payments_kind_check check (kind in ('setup', 'monthly', 'annual', 'pieces', 'other'));

create index if not exists tags_business_idx     on tags (business_id);
create index if not exists events_business_idx   on events (business_id, created_at desc);
create index if not exists events_tag_idx        on events (tag_id, created_at desc);
create index if not exists feedback_business_idx on feedback (business_id, created_at desc);
create index if not exists feedback_unread_idx   on feedback (created_at desc) where read_at is null;
create index if not exists payments_business_idx on payments (business_id, paid_at desc);
create index if not exists contacts_business_idx on contacts (business_id, created_at desc);

alter table businesses enable row level security;
alter table tags       enable row level security;
alter table events     enable row level security;
alter table feedback   enable row level security;
alter table payments   enable row level security;
alter table contacts   enable row level security;

-- Aggregates are computed in the database so the panel never pages raw events.
create or replace view business_stats with (security_invoker = true) as
select
  b.id as business_id,
  count(*) filter (where e.type = 'scan' and e.created_at > now() - interval '7 days')  as scans_7d,
  count(*) filter (where e.type = 'scan')                                               as scans_30d,
  count(*) filter (where e.type = 'review_click')                                       as reviews_30d,
  count(*) filter (where e.type = 'feedback_sent')                                      as feedback_30d,
  max(e.created_at)                                                                     as last_event_at
from businesses b
left join events e on e.business_id = b.id and e.created_at > now() - interval '30 days'
group by b.id;

create or replace view tag_stats with (security_invoker = true) as
select
  t.id as tag_id,
  count(*) filter (where e.type = 'scan')         as scans_30d,
  count(*) filter (where e.type = 'review_click') as reviews_30d,
  t.business_id
from tags t
left join events e on e.tag_id = t.id and e.created_at > now() - interval '30 days'
group by t.id;

-- Public bucket for business logos (shown on the customer page).
insert into storage.buckets (id, name, public)
values ('logos', 'logos', true)
on conflict (id) do nothing;

-- ---------- Company (one row), founders, legal documents, client contracts ----------

create table if not exists company (
  id                  int primary key default 1 check (id = 1),
  trade_name          text not null default 'FiveTap',
  legal_name          text,
  entity_type         text,
  registry_number     text,
  constitution_date   date,
  legal_address       text,
  option_pool_pct     numeric(5, 2) not null default 0,
  monthly_costs       jsonb not null default '[{"name":"Vercel Pro","amount":20},{"name":"Supabase Pro","amount":25},{"name":"Dominio","amount":1}]',
  paypal_fee_pct      numeric(5, 2) not null default 5.4,
  paypal_fee_fixed    numeric(6, 2) not null default 0.30,
  cost_plaque         numeric(6, 2) not null default 3,
  cost_card           numeric(6, 2) not null default 1,
  updated_at          timestamptz not null default now()
);
insert into company (id) values (1) on conflict (id) do nothing;
-- Adult who signs on the company's behalf (the founder may be under 18).
alter table company add column if not exists representative_name text;
alter table company add column if not exists representative_id text;
alter table company add column if not exists representative_role text not null default 'Representante legal';

create table if not exists founders (
  id          uuid primary key default gen_random_uuid(),
  first_name  text not null,
  last_name   text not null,
  passport    text,
  nationality text,
  role        text not null default 'Fundador y CEO',
  equity_pct  numeric(5, 2) not null default 100,
  joined_on   date not null default current_date,
  created_at  timestamptz not null default now()
);

create table if not exists documents (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null default 'otro',
  title       text not null,
  path        text not null,
  created_at  timestamptz not null default now()
);

create sequence if not exists contract_seq;
create table if not exists contracts (
  id              uuid primary key default gen_random_uuid(),
  number          text not null unique default ('FT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('contract_seq')::text, 3, '0')),
  business_id     uuid references businesses (id) on delete set null,
  venue_name      text not null,
  venue_kind      text not null,
  address_kind    text not null,
  street          text not null,
  number_or_local text,
  sector          text not null,
  city            text not null default 'Ciudad de Panamá',
  signer_name     text not null,
  signer_role     text not null,
  signer_id       text,
  phone           text,
  email           text,
  plan            text not null check (plan in ('monthly', 'annual', 'plaque')),
  plaques         int not null default 0,
  waiter_cards    int not null default 0,
  payment_method  text not null,
  start_date      date not null,
  logo_path       text,
  created_at      timestamptz not null default now()
);

create index if not exists contracts_created_idx on contracts (created_at desc);

alter table company   enable row level security;
alter table founders  enable row level security;
alter table documents enable row level security;
alter table contracts enable row level security;

-- Private bucket for company papers and contract logos (served through the panel only).
insert into storage.buckets (id, name, public)
values ('private', 'private', false)
on conflict (id) do nothing;

-- ---------- App (PWA) and notifications ----------

-- Phones that get FiveTap notifications (Web Push: free, no app store).
-- founder = the panel; owner = whoever pays (also gets payment reminders);
-- manager = runs the venue day to day (complaints, daily summary, greetings).
create table if not exists push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  role        text not null check (role in ('founder', 'owner', 'manager')),
  business_id uuid references businesses (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_business_idx on push_subscriptions (business_id);

-- One row per notification already sent, so a repeated cron run never sends twice.
create table if not exists push_log (
  key     text primary key,
  sent_at timestamptz not null default now()
);

-- Google reviews counted by hand: the first count before FiveTap, then one a month.
create table if not exists review_snapshots (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  taken_on    date not null default current_date,
  reviews     int not null check (reviews >= 0),
  rating      numeric(2, 1) check (rating between 1 and 5),
  created_at  timestamptz not null default now()
);
create index if not exists review_snapshots_business_idx on review_snapshots (business_id, taken_on);

alter table push_subscriptions enable row level security;
alter table push_log           enable row level security;
alter table review_snapshots   enable row level security;

-- ---------- Speed: fewer round trips per page ----------


-- Everything the monthly report needs, in one call: events of last month ('prev')
-- and this month ('this') by type, source and placa; new club members; and
-- clients sent to Google since the first review count ('since').
create or replace function business_report(p_business uuid, p_prev timestamptz, p_this timestamptz, p_now timestamptz)
returns table (period text, type text, source text, tag_id uuid, n bigint)
language sql stable security invoker set search_path = public as $$
  select case when e.created_at < p_this then 'prev' else 'this' end, e.type, e.source, e.tag_id, count(*)
  from events e
  where e.business_id = p_business and e.created_at >= p_prev and e.created_at < p_now
  group by 1, 2, 3, 4
  union all
  select case when c.created_at < p_this then 'prev' else 'this' end, 'club', null, null, count(*)
  from contacts c
  where c.business_id = p_business and c.created_at >= p_prev and c.created_at < p_now
  group by 1
  union all
  select 'since', 'review_click', null, null, count(*)
  from events e
  where e.business_id = p_business and e.type = 'review_click'
    and e.created_at >= coalesce(
      (select (min(s.taken_on)::timestamp at time zone 'America/Panama') from review_snapshots s where s.business_id = p_business),
      '-infinity'::timestamptz)
$$;
revoke execute on function business_report(uuid, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function business_report(uuid, timestamptz, timestamptz, timestamptz) to service_role;

-- The owner can ask to cancel from their app (Configuración → Suscripción), with a short reason.
-- The service runs until the end of the paid period; the founder then marks it canceled.
alter table businesses add column if not exists cancel_requested_at timestamptz;
alter table businesses add column if not exists cancel_reason text;

-- Contracts: what kind of monthly fee (plan + FiveTap Business, or per plaque with or
-- without it) and how the free trial went (already done with the trial plaque, starts
-- on the contract date, or none).
alter table contracts add column if not exists with_business boolean not null default true;
alter table contracts add column if not exists trial_mode text not null default 'starts';
alter table contracts drop constraint if exists contracts_trial_mode_check;
alter table contracts add constraint contracts_trial_mode_check check (trial_mode in ('done', 'starts', 'none'));
alter table contracts add column if not exists trial_start date;

-- Self sign-ups from /prueba: the venue registers and starts the trial on PayPal by
-- itself; the founder only creates the business (prefilled) and installs.
create table if not exists signups (
  id                     uuid primary key default gen_random_uuid(),
  venue_name             text not null,
  owner_name             text not null,
  phone                  text not null,
  plan                   text not null default 'monthly',
  paypal_subscription_id text unique,
  business_id            uuid references businesses (id) on delete set null,
  created_at             timestamptz not null default now()
);
create index if not exists signups_pending_idx on signups (created_at desc) where business_id is null;
alter table signups enable row level security;

-- One-time purchases paid online from /pagar (PayPal). The founder gets an alert and a
-- task to register the payment in the right business, then marks it as handled.
create table if not exists web_payments (
  id               uuid primary key default gen_random_uuid(),
  paypal_order_id  text not null unique,
  item             text not null,
  amount           numeric(10, 2) not null,
  venue_name       text not null,
  payer_name       text,
  handled          boolean not null default false,
  created_at       timestamptz not null default now()
);
create index if not exists web_payments_pending_idx on web_payments (created_at desc) where not handled;
alter table web_payments enable row level security;

-- Late payments: 5 days of grace after the due date, then the plaques and the owner app
-- pause by themselves until the payment is registered (nothing is deleted). The founder
-- can give a few more days; the plaques keep working until grace_until (inclusive).
alter table businesses add column if not exists grace_until date;

-- Payment receipts (comprobantes de pago, not tax invoices). One per registered payment,
-- with a snapshot of everything printed on it, so it survives a cancellation or even the
-- venue being deleted. Numbered R-YYYY-0001; opened with a secret token link.
alter table businesses add column if not exists billing_email text;
alter table payments add column if not exists method_label text;
alter table payments add column if not exists idempotency_key text unique;
alter table payments drop constraint if exists payments_method_check;
alter table payments add constraint payments_method_check check (method in ('paypal', 'card', 'ach', 'yappy', 'cash', 'other'));

create sequence if not exists receipt_seq;
create table if not exists receipts (
  id            uuid primary key default gen_random_uuid(),
  number        text not null unique default ('R-' || to_char(now() at time zone 'America/Panama', 'YYYY') || '-' || lpad(nextval('receipt_seq')::text, 4, '0')),
  token         text not null unique default replace(gen_random_uuid()::text, '-', ''),
  payment_id    uuid unique references payments (id) on delete set null,
  business_id   uuid references businesses (id) on delete set null,
  venue_name    text not null,
  owner_name    text,
  owner_email   text,
  plan_label    text not null,
  plaques       int not null default 0,
  concept       text not null,
  amount        numeric(10, 2) not null check (amount > 0),
  currency      text not null default 'USD',
  method        text not null,
  reference     text,
  paid_on       date not null,
  period_start  date,
  period_end    date,
  service_start date,
  next_due      date,
  status        text not null default 'paid' check (status in ('paid', 'void')),
  void_reason   text,
  voided_at     timestamptz,
  issued_at     timestamptz not null default now()
);
create index if not exists receipts_business_idx on receipts (business_id, issued_at desc);

-- Every time a receipt goes out (email or app notification), and how it went.
create table if not exists receipt_sends (
  id          uuid primary key default gen_random_uuid(),
  receipt_id  uuid not null references receipts (id) on delete cascade,
  channel     text not null check (channel in ('email', 'push')),
  recipient   text,
  status      text not null check (status in ('sent', 'failed', 'skipped')),
  detail      text,
  created_at  timestamptz not null default now()
);
create index if not exists receipt_sends_receipt_idx on receipt_sends (receipt_id, created_at desc);

-- What the founder changed about money: payments registered or voided, receipts sent, extra days.
create table if not exists audit_log (
  id          uuid primary key default gen_random_uuid(),
  at          timestamptz not null default now(),
  action      text not null,
  business_id uuid,
  entity      text,
  entity_id   text,
  details     jsonb not null default '{}'::jsonb
);
create index if not exists audit_log_at_idx on audit_log (at desc);

-- Payment methods the founder adds besides the built-in ones (e.g. "Nequi", "Cheque").
create table if not exists payment_methods (
  id          uuid primary key default gen_random_uuid(),
  label       text not null unique,
  created_at  timestamptz not null default now()
);

alter table receipts        enable row level security;
alter table receipt_sends   enable row level security;
alter table audit_log       enable row level security;
alter table payment_methods enable row level security;

-- The three commercial plans (Start, Pro, Enterprise), editable from the panel: price,
-- plaques, waiter cards, lanyards and what each one includes. Each venue keeps its own
-- monthly_fee, so changing a plan's price only applies to new clients.
create table if not exists plans (
  key          text primary key,
  name         text not null,
  monthly      numeric(10, 2) not null check (monthly >= 0),
  plaques      int not null default 0 check (plaques >= 0),
  cards        int not null default 0 check (cards >= 0),
  lanyards     int not null default 0 check (lanyards >= 0),
  badge        text,
  features     text[] not null default '{}',
  paypal_plan  text,
  sort         int not null default 0,
  active       boolean not null default true,
  updated_at   timestamptz not null default now()
);
alter table plans enable row level security;
insert into plans (key, name, monthly, plaques, cards, lanyards, badge, sort, paypal_plan, features) values
  ('start', 'FiveTap Start', 129, 10, 2, 2, null, 1, 'P-75J01261M17162054NLZLRPI', array[
    'FiveTap Business para el dueño y el gerente',
    'Mensajes privados de tus clientes al instante',
    'Club de clientes y reporte mensual',
    'Configuración inicial',
    'Capacitación básica']),
  ('pro', 'FiveTap Pro', 199, 20, 5, 5, 'Más recomendado', 2, null, array[
    'Todo lo de Start',
    'Resultados por mesero en FiveTap Business',
    'Instalación y configuración en tu local',
    'Capacitación de tu personal',
    'Asesoría de implementación',
    'Soporte prioritario']),
  ('enterprise', 'FiveTap Enterprise', 299, 35, 10, 10, 'Premium', 3, null, array[
    'Todo lo de Pro',
    'Configuración personalizada',
    'Capacitación ampliada',
    'Asesoría estratégica',
    'Acompañamiento durante la implementación',
    'Soporte prioritario'])
on conflict (key) do nothing;

-- Which plan each venue is on, and table plaques vs. waiter cards.
alter table businesses add column if not exists plan_key text references plans (key) on update cascade;
alter table tags add column if not exists kind text not null default 'table';
alter table tags drop constraint if exists tags_kind_check;
alter table tags add constraint tags_kind_check check (kind in ('table', 'waiter'));

-- 3-month contracts: a short agreement so a venue can try FiveTap with confidence.
-- Renewal is agreed afterwards (3 months, 12 months or another period). Plan, price and
-- what was delivered are copied from the business; opened with a secret token link.
create sequence if not exists agreement_seq;
create table if not exists agreements (
  id              uuid primary key default gen_random_uuid(),
  number          text not null unique default ('C-' || to_char(now() at time zone 'America/Panama', 'YYYY') || '-' || lpad(nextval('agreement_seq')::text, 3, '0')),
  token           text not null unique default replace(gen_random_uuid()::text, '-', ''),
  business_id     uuid references businesses (id) on delete set null,
  venue_name      text not null,
  venue_address   text,
  signer_name     text not null,
  signer_role     text not null,
  plan_name       text not null,
  monthly_fee     numeric(10, 2) not null check (monthly_fee >= 0),
  plaques         int not null default 0,
  cards           int not null default 0,
  lanyards        int not null default 0,
  start_date      date not null,
  end_date        date not null,
  payment_method  text not null,
  created_at      timestamptz not null default now()
);
create index if not exists agreements_business_idx on agreements (business_id, created_at desc);
alter table agreements enable row level security;

-- Color of each plan's label on the website (Pro: blue "Más popular", Enterprise: purple).
alter table plans add column if not exists badge_color text not null default 'neutral';
alter table plans drop constraint if exists plans_badge_color_check;
alter table plans add constraint plans_badge_color_check check (badge_color in ('neutral', 'blue', 'purple', 'gold'));

-- ---------- Reputation measured, messages closed, optional PIN ----------

-- The venue's Google Place ID ("ChIJ…"): with GOOGLE_PLACES_API_KEY set, FiveTap reads its
-- review count and stars from Google every week (source 'google'); otherwise counts are typed.
alter table businesses add column if not exists google_place_id text;
alter table review_snapshots add column if not exists source text not null default 'manual';
alter table review_snapshots drop constraint if exists review_snapshots_source_check;
alter table review_snapshots add constraint review_snapshots_source_check check (source in ('manual', 'google'));
-- A private message is new (read_at null), seen, or resolved.
alter table feedback add column if not exists resolved_at timestamptz;
-- FiveTap Business is private: an owner code and a manager code (6 digits, AES-GCM
-- encrypted with a key derived from the service-role key), and a lock after 5 wrong tries.
alter table businesses add column if not exists owner_code_enc text;
alter table businesses add column if not exists manager_code_enc text;
alter table businesses add column if not exists access_fails int not null default 0;
alter table businesses add column if not exists access_locked_until timestamptz;
alter table businesses drop column if exists owner_pin_hash;

-- ---------- NFC inventory: state of every plaque and card ----------
-- created (in the panel) → written (link recorded on the chip) → delivered (at the venue)
-- → retired (taken back; the link stops working). Names and notes are only for the
-- founder: they never change what is written on the chip (/t/<code>).
alter table tags add column if not exists status text not null default 'created';
alter table tags drop constraint if exists tags_status_check;
alter table tags add constraint tags_status_check check (status in ('created', 'written', 'delivered', 'retired'));
alter table tags add column if not exists written_at timestamptz;
alter table tags add column if not exists delivered_at timestamptz;
alter table tags add column if not exists retired_at timestamptz;
alter table tags add column if not exists note text;

create or replace view tag_last_tap with (security_invoker = true) as
select e.tag_id, max(e.created_at) as last_at, count(*) filter (where e.type = 'scan') as scans_total
from events e where e.tag_id is not null group by e.tag_id;
create index if not exists events_tag_idx on events (tag_id, created_at);

-- Private feedback carries the guest's stars (1 = very bad … 5 = excellent).
alter table feedback add column if not exists rating smallint;
alter table feedback drop constraint if exists feedback_rating_check;
alter table feedback add constraint feedback_rating_check check (rating is null or rating between 1 and 5);

-- ============ Plan Test one-time orders, receipt items, WhatsApp sends ============
-- Deleting a business keeps its money history: payments keep the business name.
alter table payments add column if not exists business_name text;
update payments p set business_name = b.name from businesses b where b.id = p.business_id and p.business_name is null;
alter table payments alter column business_id drop not null;
alter table payments drop constraint if exists payments_business_id_fkey;
alter table payments add constraint payments_business_id_fkey foreign key (business_id) references businesses (id) on delete set null;

-- What a receipt lists: [{ name, qty, unit, total }] (one-time purchases).
alter table receipts add column if not exists items jsonb not null default '[]'::jsonb;

alter table receipt_sends drop constraint if exists receipt_sends_channel_check;
alter table receipt_sends add constraint receipt_sends_channel_check check (channel in ('email', 'push', 'whatsapp'));
alter table receipt_sends drop constraint if exists receipt_sends_status_check;
alter table receipt_sends add constraint receipt_sends_status_check check (status in ('sent', 'failed', 'skipped', 'opened'));

-- Plan Test: one-time sale of single pieces. Never a monthly charge, never pauses anything.
create sequence if not exists order_seq;
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('P-' || to_char(now() at time zone 'America/Panama', 'YYYY') || '-' || lpad(nextval('order_seq')::text, 4, '0')),
  business_id uuid references businesses (id) on delete set null,
  business_name text not null,
  customer_name text,
  product text not null check (product in ('plaque', 'card')),
  quantity int not null check (quantity between 1 and 500),
  unit_price numeric(10, 2) not null check (unit_price > 0),
  total numeric(10, 2) not null check (total > 0),
  purchased_on date not null,
  method text not null check (method in ('paypal', 'card', 'ach', 'yappy', 'cash', 'other')),
  method_label text,
  pay_status text not null default 'pending' check (pay_status in ('pending', 'paid', 'void')),
  payment_id uuid unique references payments (id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists orders_business_idx on orders (business_id, purchased_on desc);
alter table orders enable row level security;

-- ============ Team ranking: who carries each waiter card ============
alter table tags add column if not exists staff_name text;
alter table tags add column if not exists staff_since timestamptz;
create index if not exists events_tag_time_idx on events (tag_id, created_at desc);
create index if not exists feedback_tag_time_idx on feedback (tag_id, created_at desc);

-- ============ Small plans (Uno, Essential, Essential 10) ============
alter table plans add column if not exists flex_pieces boolean not null default false;
alter table plans add column if not exists line text not null default 'main';
alter table plans drop constraint if exists plans_line_check;
alter table plans add constraint plans_line_check check (line in ('main', 'compact'));

-- ============ NFC experience: profile (draft/published), promotions, catalog ============
alter table businesses add column if not exists experience jsonb;
alter table businesses add column if not exists experience_draft jsonb;
alter table businesses add column if not exists experience_published_at timestamptz;
create table if not exists promotions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  title text not null check (char_length(title) between 2 and 80),
  body text check (char_length(body) <= 400),
  image_url text, starts_on date, ends_on date,
  active boolean not null default true, sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists promotions_business_idx on promotions (business_id, sort, created_at);
alter table promotions enable row level security;
create table if not exists catalog_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  category text check (char_length(category) <= 40),
  name text not null check (char_length(name) between 2 and 80),
  description text check (char_length(description) <= 300),
  price numeric(10, 2) check (price is null or price >= 0),
  image_url text, active boolean not null default true, sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists catalog_items_business_idx on catalog_items (business_id, category, sort);
alter table catalog_items enable row level security;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 3000000, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- ============ Orders from the plaque (module) ============
alter table businesses add column if not exists modules jsonb not null default '{}'::jsonb;
create table if not exists guest_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  tag_id uuid references tags (id) on delete set null,
  table_label text, number int not null,
  token text not null unique default encode(gen_random_bytes(12), 'hex'),
  customer_name text not null check (char_length(customer_name) between 1 and 60),
  people int check (people is null or people between 1 and 99),
  notes text check (char_length(notes) <= 400),
  status text not null default 'new' check (status in ('new', 'preparing', 'ready', 'delivered', 'canceled')),
  total numeric(10, 2) not null default 0, modified boolean not null default false, cancel_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (business_id, number)
);
create index if not exists guest_orders_business_idx on guest_orders (business_id, created_at desc);
create index if not exists guest_orders_status_idx on guest_orders (business_id, status);
alter table guest_orders enable row level security;
create table if not exists guest_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references guest_orders (id) on delete cascade,
  item_id uuid references catalog_items (id) on delete set null,
  name text not null, unit_price numeric(10, 2) not null check (unit_price >= 0),
  qty int not null check (qty between 0 and 99), line_total numeric(10, 2) not null
);
create index if not exists guest_order_items_order_idx on guest_order_items (order_id);
alter table guest_order_items enable row level security;

-- ============ Reservations (module) ============
alter table businesses add column if not exists reservation_settings jsonb not null default '{}'::jsonb;
create table if not exists reservations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  tag_id uuid references tags (id) on delete set null,
  token text not null unique default encode(gen_random_bytes(12), 'hex'),
  customer_name text not null check (char_length(customer_name) between 1 and 80),
  phone text check (char_length(phone) <= 30),
  party_size int not null check (party_size between 1 and 200),
  reserved_on date not null,
  reserved_at text not null check (reserved_at ~ '^[0-2][0-9]:[0-5][0-9]$'),
  country text check (char_length(country) <= 40),
  notes text check (char_length(notes) <= 400),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'canceled', 'attended', 'no_show')),
  source text not null default 'nfc' check (source in ('nfc', 'manual')),
  cancel_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists reservations_business_day_idx on reservations (business_id, reserved_on, reserved_at);
alter table reservations enable row level security;

-- ---------- Support requests and training (FiveTap Business) ----------
create sequence if not exists support_seq;
create table if not exists support_tickets (
  id uuid primary key default gen_random_uuid(),
  number int not null default nextval('support_seq') unique,
  business_id uuid not null references businesses(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 120),
  category text not null default 'question' check (category in ('question','plaque','page','billing','other')),
  status text not null default 'open' check (status in ('open','answered','resolved')),
  opened_by text not null default 'owner' check (opened_by in ('owner','manager','founder')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_tickets_business_idx on support_tickets(business_id, updated_at desc);
create index if not exists support_tickets_status_idx on support_tickets(status, updated_at desc);
create table if not exists support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references support_tickets(id) on delete cascade,
  author text not null check (author in ('owner','manager','founder')),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on support_messages(ticket_id, created_at);
create table if not exists training_progress (
  business_id uuid not null references businesses(id) on delete cascade,
  guide text not null check (char_length(guide) <= 40),
  role text not null check (role in ('owner','manager')),
  completed_at timestamptz not null default now(),
  primary key (business_id, guide, role)
);
alter table support_tickets enable row level security;
alter table support_messages enable row level security;
alter table training_progress enable row level security;

-- ---------- Secondary brand color (NFC page icons and accents) ----------
alter table businesses add column if not exists brand_accent text check (brand_accent is null or brand_accent ~ '^#[0-9a-fA-F]{6}$');

-- ---------- Renewals reported by the owner, confirmed by the founder ----------
create table if not exists payment_claims (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  method text not null check (method in ('cash','yappy','ach','paypal','other')),
  reference text check (reference is null or char_length(reference) <= 120),
  due_on date,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected')),
  reason text check (reason is null or char_length(reason) <= 300),
  payment_id uuid references payments(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists payment_claims_business_idx on payment_claims(business_id, created_at desc);
create index if not exists payment_claims_status_idx on payment_claims(status, created_at desc);
create index if not exists payment_claims_payment_idx on payment_claims(payment_id);
alter table payment_claims enable row level security;

-- ---------- Tiers, per-business permissions, empresa login, contract e-signatures ----------
alter table businesses add column if not exists tier text check (tier is null or tier in ('esencial','profesional','empresarial'));
alter table businesses add column if not exists entitlements jsonb not null default '{}'::jsonb;
alter table businesses add column if not exists password_required boolean not null default false;
alter table businesses add column if not exists password_epoch int not null default 0;
create table if not exists entitlement_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  changes jsonb not null,
  reason text check (reason is null or char_length(reason) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists entitlement_log_business_idx on entitlement_log(business_id, created_at desc);
create table if not exists feature_rollout (
  key text primary key check (char_length(key) <= 40),
  tiers text[] not null default '{}',
  paid boolean not null default false,
  note text check (note is null or char_length(note) <= 200),
  updated_at timestamptz not null default now()
);
create table if not exists business_users (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  role text not null check (role in ('owner','manager')),
  username text not null check (username ~ '^[a-z0-9._-]{3,40}$'),
  password_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists business_users_username_key on business_users(username);
create index if not exists business_users_business_idx on business_users(business_id);
create table if not exists agreement_signatures (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references agreements(id) on delete cascade,
  party text not null check (party in ('client','fivetap')),
  signer_name text not null check (char_length(signer_name) between 3 and 120),
  signer_role text check (signer_role is null or char_length(signer_role) <= 80),
  signature_png text check (signature_png is null or char_length(signature_png) <= 200000),
  doc_hash text not null check (doc_hash ~ '^[0-9a-f]{64}$'),
  ip text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 400),
  signed_at timestamptz not null default now()
);
create index if not exists agreement_signatures_agreement_idx on agreement_signatures(agreement_id, signed_at desc);
alter table agreements add column if not exists sent_at timestamptz;
alter table entitlement_log enable row level security;
alter table feature_rollout enable row level security;
alter table business_users enable row level security;
alter table agreement_signatures enable row level security;

-- ---------- Founder passkeys (Face ID / Touch ID / fingerprint) ----------
create table if not exists admin_passkeys (
  id uuid primary key default gen_random_uuid(),
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_name text check (device_name is null or char_length(device_name) <= 60),
  rp_id text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table admin_passkeys enable row level security;
alter table company add column if not exists passkey_only boolean not null default false;

-- ---------- Loyalty cards (each venue's customers) ----------
create table if not exists loyalty_programs (
  business_id uuid primary key references businesses(id) on delete cascade,
  enabled boolean not null default false,
  stamps_needed int not null default 8 check (stamps_needed between 3 and 20),
  reward text not null default '',
  cooldown_hours int not null default 3 check (cooldown_hours between 0 and 48),
  updated_at timestamptz not null default now()
);
create table if not exists loyalty_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  token text not null unique,
  code text not null,
  name text not null,
  phone text not null,
  stamps int not null default 0 check (stamps >= 0),
  rewards int not null default 0 check (rewards >= 0),
  last_stamp_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, phone),
  unique (business_id, code)
);
create table if not exists loyalty_events (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references loyalty_cards(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  kind text not null check (kind in ('join','stamp','redeem')),
  by_role text,
  created_at timestamptz not null default now()
);
create index if not exists loyalty_events_biz_time on loyalty_events (business_id, created_at desc);
create index if not exists loyalty_cards_biz on loyalty_cards (business_id, created_at desc);
alter table loyalty_programs enable row level security;
alter table loyalty_cards enable row level security;
alter table loyalty_events enable row level security;

-- ---------- Restaurants: branches, employees, internal service ratings ----------
create table if not exists branches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  address text,
  google_review_url text,
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists branches_biz on branches (business_id, sort);
create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  ref text not null,
  name text not null,
  title text not null default 'Mesero',
  message text,
  avatar jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, ref)
);
create index if not exists staff_biz on staff (business_id, active);
alter table tags add column if not exists staff_id uuid references staff(id) on delete set null;
alter table tags add column if not exists branch_id uuid references branches(id) on delete set null;
create table if not exists service_ratings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  staff_id uuid references staff(id) on delete set null,
  tag_id uuid references tags(id) on delete set null,
  source text not null check (source in ('waiter', 'table')),
  rating smallint not null check (rating between 1 and 5),
  comment text,
  issue text,
  status text not null default 'new' check (status in ('new', 'seen', 'resolved')),
  device text,
  client_hash text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists service_ratings_biz on service_ratings (business_id, created_at desc);
create index if not exists service_ratings_staff on service_ratings (staff_id, created_at desc);
alter table branches enable row level security;
alter table staff enable row level security;
alter table service_ratings enable row level security;

-- ---------- Loyalty v2: reward codes, visit codes, customer reminders ----------
alter table loyalty_programs add column if not exists name text not null default '';
alter table loyalty_programs add column if not exists terms text not null default '';
alter table loyalty_cards add column if not exists reward_code text;
alter table loyalty_cards add column if not exists reward_ready_at timestamptz;
alter table loyalty_events add column if not exists method text;
alter table loyalty_events add column if not exists reward_code text;
create table if not exists loyalty_visit_codes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  code text not null,
  created_by text,
  expires_at timestamptz not null,
  used_at timestamptz,
  card_id uuid references loyalty_cards(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (business_id, code)
);
alter table loyalty_visit_codes enable row level security;
alter table push_subscriptions drop constraint if exists push_subscriptions_role_check;
alter table push_subscriptions add constraint push_subscriptions_role_check check (role in ('founder', 'owner', 'manager', 'customer'));
alter table push_subscriptions add column if not exists card_id uuid references loyalty_cards(id) on delete cascade;

-- ---------- Staff lifecycle, demo mode and the waiter's stage ----------
alter table staff add column if not exists approved boolean not null default true;
alter table staff add column if not exists deleted_at timestamptz;
alter table staff add column if not exists is_demo boolean not null default false;
alter table service_ratings add column if not exists is_demo boolean not null default false;
alter table businesses add column if not exists is_demo boolean not null default false;
alter table businesses add column if not exists stage_url text;
alter table businesses add column if not exists stage_floor text;
alter table businesses add column if not exists page_bg_url text;

-- Audit 2026-11: indexes for foreign keys used by branch and waiter lookups (non-destructive).
create index if not exists tags_branch_idx on public.tags (branch_id);
create index if not exists tags_staff_idx on public.tags (staff_id);
create index if not exists service_ratings_branch_idx on public.service_ratings (branch_id);
create index if not exists service_ratings_tag_idx on public.service_ratings (tag_id);
create index if not exists staff_branch_idx on public.staff (branch_id);
create index if not exists contacts_tag_idx on public.contacts (tag_id);
create index if not exists contracts_business_idx on public.contracts (business_id);
create index if not exists guest_orders_tag_idx on public.guest_orders (tag_id);
create index if not exists guest_order_items_item_idx on public.guest_order_items (item_id);
create index if not exists reservations_tag_idx on public.reservations (tag_id);
create index if not exists loyalty_events_card_idx on public.loyalty_events (card_id);
create index if not exists loyalty_visit_codes_card_idx on public.loyalty_visit_codes (card_id);
create index if not exists push_subscriptions_card_idx on public.push_subscriptions (card_id);
create index if not exists signups_business_idx on public.signups (business_id);
create index if not exists businesses_plan_key_idx on public.businesses (plan_key);

-- ---------- Automatic payment reminders by WhatsApp (Meta Cloud API) ----------
-- Each business can turn them off (the owner from Fivetap Business, the founder from Cobros).
alter table businesses add column if not exists auto_whatsapp boolean not null default true;
-- One row per reminder sent: the unique key stops the daily job from sending the same one twice.
create table if not exists whatsapp_log (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  business_id uuid references businesses (id) on delete cascade,
  to_phone    text,
  kind        text not null default 'payment_reminder',
  status      text not null check (status in ('sending', 'sent', 'failed')),
  detail      text,
  created_at  timestamptz not null default now()
);
create index if not exists whatsapp_log_biz_idx on whatsapp_log (business_id, created_at desc);
alter table whatsapp_log enable row level security;

-- ---------- Notices from Fivetap to a business's app (e.g. monthly payment reminders) ----------
create table if not exists owner_notices (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  kind        text not null default 'billing' check (kind in ('billing', 'general')),
  title       text not null check (char_length(title) between 1 and 80),
  body        text not null check (char_length(body) between 1 and 600),
  pushed      int not null default 0,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists owner_notices_biz_idx on owner_notices (business_id, created_at desc);
alter table owner_notices enable row level security;

-- Paused right away for an unpaid charge (the founder's "Pausar ya"), instead of waiting for
-- the 5 grace days. Registering the payment clears it and everything works again at once.
alter table businesses add column if not exists payment_hold boolean not null default false;
