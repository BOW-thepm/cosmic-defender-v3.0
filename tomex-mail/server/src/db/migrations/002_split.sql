-- Lets the web app and the mail host run on separate machines, sharing only this database and object storage.

-- An attachment is usable only once scanned. An infected row keeps its name but has no key: its bytes are in quarantine.
alter table attachments drop constraint attachments_scan_status_check;
alter table attachments add constraint attachments_scan_status_check
  check (scan_status in ('uploading','pending','clean','infected','failed','not_scanned'));
alter table attachments alter column storage_key drop not null;
alter table attachments add constraint attachments_key_unless_infected check ((storage_key is null) = (scan_status = 'infected'));
alter table attachments add column scan_attempts int not null default 0;
alter table attachments add column next_scan_at timestamptz not null default now();
alter table attachments add column created_at timestamptz not null default now();
create index attachments_scan on attachments (next_scan_at) where scan_status in ('pending','failed','not_scanned');

-- When we last told the sender that a virus check is holding this message up.
alter table messages add column scan_notice_at timestamptz;

create table quarantine (
  id uuid primary key default gen_random_uuid(),
  storage_key text not null unique,
  signature text not null,
  size_bytes bigint not null,
  direction text not null check (direction in ('incoming','outgoing')),
  user_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on quarantine (created_at);

-- Mail accepted from other providers. The raw message is in storage before we answer "250 OK", so nothing accepted can be lost.
create table inbound_queue (
  id uuid primary key default gen_random_uuid(),
  storage_key text not null,
  sender text not null,
  recipients text[] not null,
  auth_results jsonb not null,
  size_bytes bigint not null,
  status text not null default 'queued' check (status in ('queued','failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index on inbound_queue (next_attempt_at) where status = 'queued';

-- What each mail process has configured and when it last reported. Never holds secrets.
create table service_status (
  instance text primary key,
  role text not null check (role in ('worker','smtp')),
  info jsonb not null,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

alter table blob_garbage add column created_at timestamptz not null default now();

create or replace function queue_blob_garbage() returns trigger language plpgsql as $$
begin
  if old.storage_key is not null then
    insert into blob_garbage (storage_key) values (old.storage_key) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger attachments_rekeyed after update of storage_key on attachments
  for each row when (old.storage_key is distinct from new.storage_key) execute function queue_blob_garbage();
create trigger inbound_queue_garbage after delete on inbound_queue
  for each row execute function queue_blob_garbage();
create trigger quarantine_garbage after delete on quarantine
  for each row execute function queue_blob_garbage();
