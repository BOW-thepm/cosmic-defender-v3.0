-- Production readiness: originals, sending records that outlive a message, flood limits, alerts and spam reasons.
-- Adds and relaxes only. No existing row is removed and no existing column changes meaning.

-- The exact bytes another server handed over, one copy for all the mailboxes that got the message.
-- waiting: in the mail host's private storage until every file in it has been checked. ready: the web app can read it.
-- withheld: something in it is infected, so it stays private like any quarantined file. erased: withheld for 30 days.
create table originals (
  id uuid primary key default gen_random_uuid(),
  storage_key text unique,
  sha256 text not null,
  size_bytes bigint not null,
  envelope_from text not null default '',
  -- Header lines Tomex would add on top: Return-Path, Received and what the sender checks found.
  trace text not null default '',
  received_at timestamptz not null,
  state text not null default 'waiting' check (state in ('waiting','ready','withheld','erased')),
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  -- Set while the stored bytes don't match the hash, and cleared once they do again.
  damaged_at timestamptz,
  created_at timestamptz not null default now(),
  check ((storage_key is null) = (state = 'erased'))
);
create index originals_waiting on originals (next_at) where state = 'waiting';
create trigger originals_garbage after delete on originals
  for each row execute function queue_blob_garbage();
create trigger originals_rekeyed after update of storage_key on originals
  for each row when (old.storage_key is distinct from new.storage_key) execute function queue_blob_garbage();

alter table messages add column original_id uuid references originals(id) on delete set null;
create index messages_original on messages (original_id) where original_id is not null;
-- The address this copy was sent to, which can differ from the To line.
alter table messages add column delivered_to text;
-- Where the sender asked for replies to go. Empty: to the sender.
alter table messages add column reply_to jsonb not null default '[]';
-- Which spam rules matched and what each one added.
alter table messages add column spam_signals jsonb;

-- Message numbers as IMAP needs them: within a folder they only ever go up, and one is never used twice.
-- A message gets a new one each time it changes folder. The numbers are unique in the whole mailbox.
alter table users add column next_uid bigint not null default 1;
alter table messages add column uid bigint;
update messages m set uid = n.uid from (select id, row_number() over (partition by user_id order by date, id) as uid from messages) n where n.id = m.id;
update users u set next_uid = 1 + (select count(*) from messages m where m.user_id = u.id);
create function assign_uid() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.folder is distinct from old.folder then
    update users set next_uid = next_uid + 1 where id = new.user_id returning next_uid - 1 into new.uid;
  end if;
  return new;
end $$;
create trigger messages_uid before insert or update of folder on messages
  for each row execute function assign_uid();
create unique index messages_uid_once on messages (user_id, uid);

-- A delivery is also the record that something was sent, so it stays when the message is deleted.
alter table deliveries drop constraint deliveries_message_id_fkey;
alter table deliveries add constraint deliveries_message_id_fkey foreign key (message_id) references messages(id) on delete set null;
-- Why it failed. recipient and spam count against the account. The rest are nobody's fault, or ours.
alter table deliveries add column failure text check (failure in ('recipient','spam','content','busy','service'));
-- What the other server answered, for operators, when the fault is on our side.
alter table deliveries add column fault text not null default '';
alter table deliveries add column service_failures int not null default 0;
alter table deliveries add column queued_at timestamptz not null default now();
alter table deliveries add column sent_at timestamptz;
update deliveries set queued_at = created_at;
update deliveries set failure = 'recipient' where bounced_at is not null;
update deliveries set sent_at = updated_at where route = 'external' and status = 'accepted';
create index deliveries_sent on deliveries (sent_at) where sent_at is not null;

-- What is still owed to other providers when someone deletes a message that hasn't finished leaving.
-- A trigger makes it, so no way of deleting a message can cancel its delivery.
create table outgoing_copies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  message jsonb not null,
  files jsonb not null default '[]',
  created_at timestamptz not null default now()
);
alter table deliveries add column copy_id uuid references outgoing_copies(id) on delete set null;
create index deliveries_copy on deliveries (copy_id) where copy_id is not null;
create function keep_outgoing() returns trigger language plpgsql as $$
declare kept uuid;
begin
  if exists (select 1 from deliveries where message_id = old.id and status in ('queued','deferred')) and exists (select 1 from users where id = old.user_id) then
    insert into outgoing_copies (user_id, message, files) values (old.user_id,
      jsonb_build_object('from_name', old.from_name, 'from_address', old.from_address, 'recipients_to', old.recipients_to, 'recipients_cc', old.recipients_cc,
        'subject', old.subject, 'body_html', old.body_html, 'body_text', old.body_text, 'message_id', old.message_id, 'date', old.date,
        'in_reply_to', old.in_reply_to, 'reference_ids', to_jsonb(old.reference_ids), 'size_bytes', old.size_bytes),
      coalesce((select jsonb_agg(jsonb_build_object('filename', a.filename, 'content_type', a.content_type, 'storage_key', a.storage_key,
        'sha256', a.sha256, 'content_id', a.content_id, 'scan_status', a.scan_status)) from attachments a where a.message_id = old.id), '[]'))
      returning id into kept;
    update deliveries set copy_id = kept where message_id = old.id and status in ('queued','deferred');
  end if;
  return old;
end $$;
create trigger messages_keep_outgoing before delete on messages
  for each row execute function keep_outgoing();
create function copy_garbage() returns trigger language plpgsql as $$
begin
  insert into blob_garbage (storage_key) select distinct f->>'storage_key' from jsonb_array_elements(old.files) f where f->>'storage_key' is not null on conflict do nothing;
  return null;
end $$;
create trigger outgoing_copies_garbage after delete on outgoing_copies
  for each row execute function copy_garbage();

-- How often in a row work on a message started and never ended, which means it took the process down with it.
alter table inbound_queue add column unfinished int not null default 0;
alter table inbound_queue add column trace text not null default '';
-- The sending server's address and name, for an outside spam filter.
alter table inbound_queue add column client jsonb not null default '{}';

-- What needs an operator's attention now, and what did lately.
create table alerts (
  key text primary key,
  level text not null check (level in ('warning','urgent')),
  title text not null,
  detail text not null default '',
  advice text not null default '',
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  told_at timestamptz,
  resolved_at timestamptz
);

-- Network addresses are blanked after 90 days and the events themselves go after a year.
alter table security_events add column ip_kept boolean not null default true;
create index security_events_age on security_events (created_at);
-- The mail host does this without being able to read or change the history itself.
create function tidy_security_events() returns void language sql security definer set search_path = public, pg_temp as $$
  update security_events set ip = '', ip_kept = false where ip_kept and created_at < now() - interval '90 days';
  delete from security_events where created_at < now() - interval '1 year';
$$;
revoke execute on function tidy_security_events() from public;

insert into settings values
  -- outside: messages to other providers an hour, from everyone together. The rest limit what arrives in an hour:
  -- connections and messages from one network, then messages from one network and from everywhere, and megabytes, to one mailbox.
  ('flow_limits', '{"outside": 1000, "connections": 300, "messages": 1000, "mailbox_network": 100, "mailbox": 500, "mailbox_mb": 500}');
