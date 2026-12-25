-- New accounts are by invitation. Each link makes one account, and only a hash of it is kept.
create table invitations (
  token_hash text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- Held while an account is being made, so that one link can't make several mailboxes at once.
  busy_until timestamptz
);
