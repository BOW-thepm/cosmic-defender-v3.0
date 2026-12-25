-- Tomex is an independent public email provider: nobody's mailbox is created, assigned or administered by someone else.
-- Removes the company layer from 003 and 004. Tomex had never been deployed, so no live data depends on it.

-- Mailboxes. Nothing is deleted: anything a company had switched off becomes suspended, with its mail kept.
update users set status = 'suspended', status_reason = coalesce(status_reason, 'Was ' || status || ' before Tomex became a public service'), status_changed_at = now()
  where status in ('deactivated','archived') or password_hash is null;
alter table users drop constraint users_status_check;
alter table users add constraint users_status_check check (status in ('active','suspended','closing'));
update users set terms_accepted_at = created_at where terms_accepted_at is null;
alter table users alter column terms_accepted_at set not null;
alter table users drop column role;
alter table users drop column setup_pending;
alter table users drop column previous_mailbox_id;
alter table users drop column premium_interest_at;
alter table users drop column recovery_phone;
drop table mailbox_assignments;

-- One free set of limits. Prices and plans were never sold.
update users set plan_id = 'free';
delete from plans where id <> 'free';
update plans set name = 'Tomex', storage_bytes = 5368709120, daily_send_limit = 500, max_labels = 100, max_rules = 50, schedule_send = true, custom_accent = true, priority_support = false;

-- Outside mail stops for a while when too much of it bounces or is reported.
alter table users add column sending_paused_until timestamptz;
alter table users add column sending_paused_reason text;

-- Categories. A message stays in its folder whatever its category is.
alter table messages add column category text not null default 'primary' check (category in ('primary','social'));
create index messages_social on messages (user_id, date desc, id desc) where category = 'social';
-- What a person chose for a sender by moving one of their messages.
create table category_choices (
  user_id uuid not null references users(id) on delete cascade,
  address text not null,
  category text not null check (category in ('primary','social')),
  primary key (user_id, address)
);

-- Turning off two-step sign-in for someone who lost their phone and codes. It waits, warns, and can be called off.
create table recovery_requests (
  user_id uuid primary key references users(id) on delete cascade,
  asked_at timestamptz not null default now(),
  ready_at timestamptz not null,
  expires_at timestamptz not null
);
delete from tokens where kind = 'mailbox_setup';
alter table tokens drop constraint tokens_kind_check;
alter table tokens add constraint tokens_kind_check check (kind in ('login_2fa','password_reset','verify_recovery','two_step_start','two_step_cancel'));

-- What came back after another provider had accepted a message.
alter table deliveries add column bounced_at timestamptz;
alter table deliveries add column complained_at timestamptz;
create index deliveries_outside on deliveries (user_id, created_at) where route = 'external';

alter table abuse_reports drop column resolved_by;
alter table abuse_reports add column resolution text;

-- The log of what operators did, from the server's own shell.
drop trigger audit_append_only on audit_log;
drop function audit_is_append_only();
alter table audit_log drop column actor_id;
create function audit_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'The activity log can only be added to';
end $$;
create trigger audit_append_only before update or delete on audit_log for each row execute function audit_is_append_only();

update settings set value = 'true' where key = 'registration_open';
delete from settings where key in ('deactivated_grace_days','setup_link_hours','new_account_daily_limit');
insert into settings values
  -- Outside recipients a day: in the first day, the first week, and after that. Doubled once a recovery email is confirmed.
  ('outside_daily_limits', '[50, 150, 300]'),
  -- The username that receives postmaster@, abuse@, hostmaster@ and dmarc@. An ordinary account with no special powers.
  ('operations_mailbox', 'null');
