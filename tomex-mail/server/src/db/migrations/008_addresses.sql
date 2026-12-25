-- Tomex accounts whose addresses are real mailboxes, made at the provider while someone signs up.

-- Any number of accounts, each with mailboxes of its own. Every query on mailboxes already asks whose they are.
alter table owner drop column one;
alter table owner add primary key (user_id);

-- Every address Tomex has made or is making at the provider. It outlives the mailbox's place in Tomex, so a removed address can
-- come back to the account it belongs to and can never go to another.
create table addresses (
  address text primary key,
  -- asked: the provider may or may not have made it. made: it has, and nobody has been told yet. live: it belongs to owner_id.
  state text not null default 'asked' check (state in ('asked','made','live')),
  -- The mailbox's own password while it is being made, encrypted. It proves that a half-made mailbox is ours. Nobody is ever shown it.
  secret_enc text,
  owner_id uuid references users(id) on delete set null,
  busy_until timestamptz,
  created_at timestamptz not null default now(),
  check (state = 'live' or secret_enc is not null)
);
create index on addresses (owner_id);
insert into addresses (address, state, owner_id) select address, 'live', owner_id from mailboxes;

-- Sign-up no longer asks anyone to accept terms, so it doesn't write down that they did.
alter table users alter column terms_accepted_at drop not null;
