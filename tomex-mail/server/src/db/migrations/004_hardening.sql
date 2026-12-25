-- Hardening before outside mail: damaged files, mailboxes started afresh for a new holder, and shorter setup links.
-- Adds and relaxes only, so the previous release keeps working on this schema. It treats a damaged file as not yet checked.

-- damaged: the stored bytes no longer match the hash taken when they were checked. Locked, and looked at again in case a backup is restored.
alter table attachments drop constraint attachments_scan_status_check;
alter table attachments add constraint attachments_scan_status_check
  check (scan_status in ('uploading','pending','clean','infected','failed','not_scanned','damaged'));
create index attachments_damaged on attachments (next_scan_at) where scan_status = 'damaged';
-- Files checked before hashes were kept can't be proven, so they are checked again.
update attachments set scan_status = 'pending', scan_attempts = 0, next_scan_at = now() where sha256 is null and scan_status in ('clean','not_scanned');

-- The archive holding what the previous holder of this address left behind.
alter table users add column previous_mailbox_id uuid references users(id) on delete set null;
create index on users (previous_mailbox_id) where previous_mailbox_id is not null;

insert into settings values ('setup_link_hours', '24');
