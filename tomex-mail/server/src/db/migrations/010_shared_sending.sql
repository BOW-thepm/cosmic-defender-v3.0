-- The provider counts what every mailbox sends together, by the day, and counts each try. So Tomex does as well.
create table provider_sends (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  recipients int not null
);
create index on provider_sends (at);

-- deleted: the owner had the mailbox deleted for good. The address stays on the list, so nobody can ever get mail meant for its last holder.
alter table addresses drop constraint addresses_state_check;
alter table addresses add constraint addresses_state_check check (state in ('asked','made','live','deleted'));
alter table addresses drop constraint addresses_check;
-- For a live address secret_enc is a new password on its way to the provider, kept until it has been seen to work.
alter table addresses add constraint addresses_check check (state in ('live','deleted') or secret_enc is not null);
