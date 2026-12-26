-- Least privilege for the production logins. Applied by "npm run migrate" after every migration, when both roles exist.
revoke all on all tables in schema public from tomex_web, tomex_mail;
grant usage on schema public to tomex_web, tomex_mail;

-- Web app: everything about accounts and mailboxes, but only reads what the mail host reports.
grant select, insert, update, delete on users, sessions, tokens, backup_codes, security_events, messages, attachments, labels, message_labels,
  rules, sender_verdicts, category_choices, deliveries, recovery_requests, rate_limits, blob_garbage to tomex_web;
revoke delete on users from tomex_web;
grant select, update (used_at, busy_until) on invitations to tomex_web; -- uses them, and can't make one
grant select on settings, plans, trusted_senders, retired_usernames, service_status, migrations to tomex_web;
grant insert on abuse_reports, audit_log to tomex_web;
grant select, update (damaged_at) on originals to tomex_web;
grant insert, select (id) on outgoing_copies to tomex_web; -- a trigger makes one when a message is deleted before it has left
grant select (key, level, resolved_at) on alerts to tomex_web;

-- Mail host: mailboxes and transport. It can't read passwords, two-step secrets, recovery keys, sessions or backup codes.
grant select, insert, update, delete on messages, attachments, message_labels, deliveries, inbound_log, inbound_queue, quarantine, service_status,
  rate_limits, blob_garbage, originals, outgoing_copies, alerts to tomex_mail;
grant select on plans, labels, rules, sender_verdicts, category_choices, trusted_senders, settings, migrations to tomex_mail;
grant select (id, username, username_key, first_name, last_name, status, plan_id, storage_used, photo_key, recovery_email,
  recovery_email_verified_at, created_at, close_after, status_changed_at, sending_paused_until, next_uid) on users to tomex_mail;
grant update (storage_used, last_received_at, last_sent_at, sending_paused_until, sending_paused_reason, next_uid) on users to tomex_mail;
grant delete on users to tomex_mail; -- erases closed accounts after 30 days
grant select, insert on retired_usernames to tomex_mail;
grant select (user_id, kind, expires_at), insert, delete on tokens to tomex_mail; -- issues recovery links as it sends them
grant select (expires_at), delete on sessions to tomex_mail;
grant select, delete on recovery_requests to tomex_mail;
grant execute on function tidy_security_events() to tomex_mail; -- removes old network addresses and events, and nothing else
grant select (status, created_at) on abuse_reports to tomex_mail;

-- Personal use: the web app does everything, so the mail host's login gets nothing here, the encrypted mailbox passwords least of all.
grant select, insert, update, delete on owner, addresses, mailboxes, mailbox_folders, mailbox_deletions, stored_files, provider_sends to tomex_web;
grant execute on function remove_mailbox(uuid, uuid) to tomex_web;
