-- Least privilege for the two production logins. Applied by "npm run migrate" after every migration, when both roles exist.
revoke all on all tables in schema public from tomex_web, tomex_mail;
grant usage on schema public to tomex_web, tomex_mail;

-- Web app: everything about accounts and mailboxes, but only reads what the mail host reports.
grant select, insert, update, delete on users, sessions, tokens, backup_codes, security_events, messages, attachments, labels, message_labels,
  rules, sender_verdicts, deliveries, abuse_reports, audit_log, settings, plans, rate_limits, blob_garbage, mailbox_assignments, trusted_senders to tomex_web;
revoke delete on users, audit_log, plans, settings, mailbox_assignments from tomex_web;
revoke update on audit_log from tomex_web;
grant select on retired_usernames, inbound_log, inbound_queue, quarantine, service_status, migrations to tomex_web;

-- Mail host: mailboxes and transport. It can't read passwords, two-step secrets, recovery keys, sessions or backup codes.
grant select, insert, update, delete on messages, attachments, message_labels, deliveries, inbound_log, inbound_queue, quarantine, service_status,
  rate_limits, blob_garbage to tomex_mail;
grant select on plans, labels, rules, sender_verdicts, trusted_senders, settings, migrations to tomex_mail;
grant select (id, username, username_key, first_name, last_name, role, status, plan_id, storage_used, photo_key, recovery_email,
  recovery_email_verified_at, created_at, close_after, status_changed_at, setup_pending, previous_mailbox_id) on users to tomex_mail;
grant update (storage_used, last_received_at, last_sent_at) on users to tomex_mail;
grant delete on users to tomex_mail; -- erases closed accounts after 30 days
grant select, insert on retired_usernames to tomex_mail;
grant select (user_id, kind, expires_at), insert, delete on tokens to tomex_mail; -- issues recovery links as it sends them
grant select (expires_at), delete on sessions to tomex_mail;
