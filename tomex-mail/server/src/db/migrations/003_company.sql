-- Company-controlled mailboxes: lifecycle states, one named holder each, trusted senders and an append-only log.
-- Adds and relaxes only, so the previous release keeps working on this schema.

alter table users drop constraint users_status_check;
alter table users add constraint users_status_check check (status in ('active','suspended','deactivated','archived','closing'));
alter table users add column status_changed_at timestamptz not null default now();
-- Set while the holder still has to choose a password from a setup link. The mailbox already receives mail.
alter table users add column setup_pending text check (setup_pending in ('created','handover','reset'));
alter table users alter column password_hash drop not null;
alter table users alter column terms_accepted_at drop not null;
alter table users add column last_received_at timestamptz;
alter table users add column last_sent_at timestamptz;

-- Who is responsible for a mailbox, now and before. The row without an end date is the current holder.
create table mailbox_assignments (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null references users(id) on delete cascade,
  holder_name text not null,
  holder_contact text,
  purpose text not null,
  assigned_at timestamptz not null default now(),
  assigned_by text not null,
  ended_at timestamptz,
  ended_by text,
  end_reason text
);
create unique index mailbox_one_holder on mailbox_assignments (mailbox_id) where ended_at is null;
create index mailbox_assignments_history on mailbox_assignments (mailbox_id, assigned_at desc);
insert into mailbox_assignments (mailbox_id, holder_name, holder_contact, purpose, assigned_at, assigned_by)
  select id, first_name || ' ' || last_name, recovery_email, '', created_at, 'Before assignments were recorded' from users;

alter table tokens drop constraint tokens_kind_check;
alter table tokens add constraint tokens_kind_check check (kind in ('login_2fa','password_reset','verify_recovery','mailbox_setup'));

-- Exact sending domains or addresses that skip spam scoring, and only when their signature proves it was them.
create table trusted_senders (
  id uuid primary key default gen_random_uuid(),
  pattern text not null unique,
  note text not null default '',
  added_by text not null,
  created_at timestamptz not null default now()
);
insert into trusted_senders (pattern, note, added_by) values
  ('mail.anthropic.com', 'Claude sign-in links. The domain is named in Anthropic''s help centre.', 'Tomex default');

-- "deferred" is a refusal that asks the sender to try again. Repeats of one refusal are counted, not repeated.
alter table inbound_log drop constraint inbound_log_outcome_check;
alter table inbound_log add constraint inbound_log_outcome_check check (outcome in ('delivered','spam','rejected','deferred'));
alter table inbound_log add column mailbox_id uuid references users(id) on delete set null;
alter table inbound_log add column times int not null default 1;
alter table inbound_log add column last_at timestamptz not null default now();
create index on inbound_log (mailbox_id, created_at);

-- SHA-256 of the bytes that were checked, compared again whenever Tomex reads them back.
alter table attachments add column sha256 text;
alter table inbound_queue add column sha256 text;

update settings set value = 'false' where key = 'registration_open';
insert into settings values ('deactivated_grace_days', '30');

create index on audit_log (created_at);
create function audit_is_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.actor_id is null
     and (new.id, new.actor_name, new.action, new.target, new.detail, new.created_at) is not distinct from (old.id, old.actor_name, old.action, old.target, old.detail, old.created_at) then
    return new; -- the account that did it was erased; what it did stays
  end if;
  raise exception 'The activity log can only be added to';
end $$;
create trigger audit_append_only before update or delete on audit_log for each row execute function audit_is_append_only();
