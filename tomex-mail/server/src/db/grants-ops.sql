-- The login behind "npm run ops". It handles abuse and delivery trouble without being able to read anyone's mail,
-- password, recovery details or two-step secrets, and it can't open a session. Applied when the role exists.
revoke all on all tables in schema public from tomex_ops;
grant usage on schema public to tomex_ops;
grant select (id, username, username_key, status, status_reason, status_changed_at, created_at, close_after, last_login_at, last_received_at, last_sent_at,
  sending_paused_until, sending_paused_reason, next_uid) on users to tomex_ops;
grant update (status, status_reason, status_changed_at, sending_paused_until, sending_paused_reason, next_uid) on users to tomex_ops;
grant select (user_id), delete on sessions to tomex_ops;
grant select (user_id), delete on tokens to tomex_ops;
grant select (id, user_id, folder, send_at), update (folder, send_at, scan_notice_at, trashed_at) on messages to tomex_ops;
grant select (id, user_id, message_id, recipient, route, status, attempts, next_attempt_at, detail, created_at, updated_at, bounced_at, complained_at,
  system_mail, failure, fault, service_failures, sent_at, queued_at) on deliveries to tomex_ops;
grant update (status, attempts, next_attempt_at, detail, updated_at, queued_at) on deliveries to tomex_ops;
grant select on inbound_log, service_status, plans, migrations to tomex_ops;
grant select (id, sender, recipients, size_bytes, status, attempts, next_attempt_at, detail, created_at), update (status, attempts, next_attempt_at, unfinished) on inbound_queue to tomex_ops;
grant select (scan_status, created_at) on attachments to tomex_ops;
grant select (signature, size_bytes, direction, created_at) on quarantine to tomex_ops;
grant select, update (status, resolution, resolved_at) on abuse_reports to tomex_ops;
grant select, update on settings to tomex_ops;
grant select, insert, delete on trusted_senders to tomex_ops;
grant select, insert on audit_log to tomex_ops;
grant select (state, created_at, damaged_at) on originals to tomex_ops;
grant select on alerts to tomex_ops;
grant select (created_at, expires_at, used_at), insert, delete on invitations to tomex_ops;
