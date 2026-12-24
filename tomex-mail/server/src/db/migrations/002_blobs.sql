-- Attachment bytes, for hosts without a lasting disk.
create table blobs (
  key uuid primary key default gen_random_uuid(),
  data bytea not null
);
