-- Tomex Mail schema. Runs unchanged on PostgreSQL 14+ and on embedded PGlite.

create table plans (
  id text primary key,
  name text not null,
  storage_bytes bigint not null,
  daily_send_limit int not null,
  max_labels int not null,
  max_rules int not null,
  schedule_send boolean not null default false,
  custom_accent boolean not null default false,
  priority_support boolean not null default false
);

insert into plans values
  ('free',    'Free',    5368709120,   200,  10,  5,   false, false, false),
  ('premium', 'Premium', 107374182400, 1000, 200, 100, true,  true,  true);

create table users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  -- username with separators removed: stops "sup.port" or "a-braham" impersonating someone
  username_key text not null unique,
  first_name text not null,
  last_name text not null,
  password_hash text not null,
  role text not null default 'member' check (role in ('member','support','operator','owner')),
  status text not null default 'active' check (status in ('active','suspended','closing')),
  status_reason text,
  plan_id text not null default 'free' references plans(id),
  storage_used bigint not null default 0,
  photo_key text,
  photo_type text,
  recovery_email text,
  recovery_email_verified_at timestamptz,
  recovery_phone text,
  recovery_key_hash text,
  totp_secret_enc text,
  totp_enabled_at timestamptz,
  totp_last_step bigint not null default 0,
  signature_html text not null default '',
  prefs jsonb not null default '{}',
  premium_interest_at timestamptz,
  terms_accepted_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  close_after timestamptz
);

-- Addresses of closed accounts are never reissued, so nobody inherits another person's mail.
create table retired_usernames (
  username_key text primary key,
  retired_at timestamptz not null default now()
);

create table backup_codes (
  user_id uuid not null references users(id) on delete cascade,
  code_hash text not null,
  primary key (user_id, code_hash)
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text not null default '',
  ip text not null default '',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table tokens (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('login_2fa','password_reset','verify_recovery')),
  data jsonb not null default '{}',
  expires_at timestamptz not null
);

create table security_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  detail text not null default '',
  ip text not null default '',
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
create index on security_events (user_id, id desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  thread_id uuid not null,
  folder text not null check (folder in ('inbox','sent','drafts','outbox','archive','spam','trash')),
  previous_folder text,
  from_name text not null default '',
  from_address text not null default '',
  recipients_to jsonb not null default '[]',
  recipients_cc jsonb not null default '[]',
  recipients_bcc jsonb not null default '[]',
  recipients_text text not null default '',
  subject text not null default '',
  preview text not null default '',
  body_html text not null default '',
  body_text text not null default '',
  -- Reply or forward history. Kept apart from the draft body so the editor can't damage it; merged on dispatch.
  quoted_html text not null default '',
  is_read boolean not null default false,
  is_starred boolean not null default false,
  is_important boolean not null default false,
  message_id text not null,
  in_reply_to text,
  reference_ids text[] not null default '{}',
  size_bytes bigint not null default 0,
  spam_score real not null default 0,
  auth_results jsonb,
  date timestamptz not null default now(),
  send_at timestamptz,
  trashed_at timestamptz,
  search tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, subject), 'A') ||
    setweight(to_tsvector('simple'::regconfig, from_name || ' ' || from_address || ' ' || translate(from_address, '@.', '  ')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, translate(recipients_text, '@.', '  ')), 'C') ||
    setweight(to_tsvector('simple'::regconfig, left(body_text, 200000)), 'D')
  ) stored,
  unique (id, user_id)
);
create index messages_list on messages (user_id, folder, date desc, id desc);
create index messages_thread on messages (user_id, thread_id, date);
create index messages_rfc_id on messages (user_id, message_id);
create index messages_search on messages using gin (search);
create index messages_due on messages (send_at) where folder = 'outbox';
create index messages_trash on messages (trashed_at) where folder in ('trash','spam');

-- user_id is part of every child foreign key, so a row can never point at another person's message.
create table attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  message_id uuid not null,
  filename text not null,
  content_type text not null,
  size_bytes bigint not null,
  storage_key text not null,
  content_id text,
  scan_status text not null default 'not_scanned' check (scan_status in ('clean','not_scanned')),
  foreign key (message_id, user_id) references messages (id, user_id) on delete cascade
);
create index on attachments (message_id);
create index on attachments (storage_key);

create table labels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  color text not null,
  unique (id, user_id)
);
create unique index on labels (user_id, lower(name));

create table message_labels (
  message_id uuid not null,
  label_id uuid not null,
  user_id uuid not null,
  primary key (message_id, label_id),
  foreign key (message_id, user_id) references messages (id, user_id) on delete cascade,
  foreign key (label_id, user_id) references labels (id, user_id) on delete cascade
);
create index on message_labels (label_id);

create table rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  field text not null check (field in ('from','to','subject','body')),
  contains text not null,
  action text not null check (action in ('label','archive','star','important','read','trash')),
  label_id uuid,
  created_at timestamptz not null default now(),
  foreign key (label_id, user_id) references labels (id, user_id) on delete cascade,
  check (action <> 'label' or label_id is not null)
);
create index on rules (user_id);

-- What a person taught us with "Spam" and "Not spam".
create table sender_verdicts (
  user_id uuid not null references users(id) on delete cascade,
  address text not null,
  verdict text not null check (verdict in ('allow','spam')),
  primary key (user_id, address)
);

-- One row per recipient. "accepted" means the next server took it; it does not mean delivered.
create table deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  message_id uuid references messages(id) on delete cascade,
  system_mail jsonb,
  recipient text not null,
  route text not null check (route in ('internal','external')),
  status text not null check (status in ('queued','held','deferred','delivered','accepted','bounced')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  detail text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on deliveries (next_attempt_at) where status in ('queued','deferred');
create index on deliveries (message_id);
create index on deliveries (created_at);

create table inbound_log (
  id bigint generated always as identity primary key,
  sender text not null,
  recipient text not null,
  outcome text not null check (outcome in ('delivered','spam','rejected')),
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index on inbound_log (created_at);

create table abuse_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references users(id) on delete set null,
  sender text not null,
  subject text not null,
  reason text not null check (reason in ('spam','phishing','harassment','malware','other')),
  note text not null default '',
  excerpt text,
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  resolved_by uuid references users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index on abuse_reports (status, created_at desc);

create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references users(id) on delete set null,
  actor_name text not null,
  action text not null,
  target text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);

create table settings (
  key text primary key,
  value jsonb not null
);
insert into settings values
  ('registration_open', 'true'),
  ('new_account_daily_limit', '50'),
  ('spam_threshold', '5');

create table rate_limits (
  key text primary key,
  count int not null,
  resets_at timestamptz not null
);

-- Storage accounting and blob cleanup live in triggers so no code path can forget them.
create table blob_garbage (storage_key text primary key);

create function track_storage() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    update users set storage_used = storage_used + new.size_bytes where id = new.user_id;
  elsif tg_op = 'DELETE' then
    update users set storage_used = greatest(0, storage_used - old.size_bytes) where id = old.user_id;
  elsif new.size_bytes <> old.size_bytes then
    update users set storage_used = greatest(0, storage_used + new.size_bytes - old.size_bytes) where id = new.user_id;
  end if;
  return null;
end $$;
create trigger messages_storage after insert or update of size_bytes or delete on messages
  for each row execute function track_storage();

create function queue_blob_garbage() returns trigger language plpgsql as $$
begin
  insert into blob_garbage values (old.storage_key) on conflict do nothing;
  return null;
end $$;
create trigger attachments_garbage after delete on attachments
  for each row execute function queue_blob_garbage();
