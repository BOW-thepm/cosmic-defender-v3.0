-- Personal use: one owner signs in, and their mailboxes live at an outside provider that Tomex reads by IMAP and sends through by SMTP.
-- Adds and relaxes only. The public service keeps working on this schema and uses none of it.

-- At most one row, so a second person can't set themselves up as the owner.
create table owner (
  one boolean primary key default true check (one),
  user_id uuid not null unique references users(id) on delete cascade
);

-- Each connected mailbox is a users row of its own that nobody can sign in to. That way every query, foreign key and trigger that
-- keeps one person's mail from another's also keeps these apart. This table says whose they are and how to reach the original.
create table mailboxes (
  user_id uuid primary key references users(id) on delete cascade,
  owner_id uuid not null references users(id) on delete cascade,
  address text not null unique,
  -- The app password, encrypted by the web app and tied to this row. Copied to another row it can't be read.
  secret_enc text not null,
  -- sign_in: the provider refused the app password, and Tomex has stopped trying. unreachable: it keeps trying.
  status text not null default 'ok' check (status in ('ok','sign_in','unreachable')),
  problem text not null default '',
  failures int not null default 0,
  -- True until everything already in the mailbox has been copied once.
  importing boolean not null default true,
  next_sync_at timestamptz not null default now(),
  tried_at timestamptz,
  synced_at timestamptz,
  -- Held by whoever is working on this mailbox, so that two never do at once.
  busy_until timestamptz,
  opened_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (user_id <> owner_id)
);
create index on mailboxes (owner_id);

-- Which folder at the provider is which here, and what it looked like when last read to the end.
create table mailbox_folders (
  user_id uuid not null references mailboxes(user_id) on delete cascade,
  folder text not null check (folder in ('inbox','sent','drafts','archive','spam','trash')),
  path text not null,
  uid_validity text not null,
  -- Messages from this number on arrived after the mailbox was connected. Rules apply only to those.
  new_from bigint not null,
  seen_state text not null default '',
  scanned_at timestamptz,
  primary key (user_id, folder)
);

-- Deleted here, and still to be deleted there.
create table mailbox_deletions (
  user_id uuid not null references mailboxes(user_id) on delete cascade,
  folder text not null,
  uid bigint not null,
  primary key (user_id, folder, uid)
);

-- Where the original is, and the state it was last known to be in. A difference from folder, is_read or is_starred is a change to pass on.
alter table messages add column imap_folder text;
alter table messages add column imap_uid bigint;
alter table messages add column imap_read boolean not null default false;
alter table messages add column imap_starred boolean not null default false;
-- What is here has to be stored at the provider, in place of what is there now if anything is.
alter table messages add column imap_append boolean not null default false;
-- When Tomex began handing this to the provider. Set without a result means nobody knows whether it went.
alter table messages add column send_started_at timestamptz;
alter table messages add column send_attempts int not null default 0;
alter table messages add column send_problem text not null default '';
create unique index messages_original_once on messages (user_id, imap_folder, imap_uid) where imap_uid is not null;
create index messages_references on messages using gin (reference_ids);

-- A file that is still at the provider: which part of the message it is. Its bytes are fetched when someone asks for them.
alter table attachments add column part text;
-- Why a file is blocked.
alter table attachments add column note text not null default '';
alter table attachments drop constraint attachments_scan_status_check;
alter table attachments add constraint attachments_scan_status_check
  check (scan_status in ('uploading','pending','clean','infected','failed','not_scanned','damaged','blocked'));
alter table attachments drop constraint attachments_key_unless_infected;
alter table attachments add constraint attachments_has_bytes check (case when scan_status = 'infected' then storage_key is null else storage_key is not null or part is not null end);

-- Files being sent, and photos. The personal service has no other storage.
create table stored_files (
  key text primary key,
  data bytea not null,
  created_at timestamptz not null default now()
);

-- The web app may not delete accounts. Taking a connected mailbox out of Tomex is the one exception, and only for the owner it belongs to.
create function remove_mailbox(mailbox uuid, holder uuid) returns void language sql security definer set search_path = public, pg_temp as $$
  delete from users where id = mailbox and id in (select m.user_id from mailboxes m where m.owner_id = holder)
$$;
revoke execute on function remove_mailbox(uuid, uuid) from public;
