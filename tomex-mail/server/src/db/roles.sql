-- Run once by the database owner, before the first "npm run migrate". Replace both passwords.
create role tomex_web login password 'REPLACE' noinherit;
create role tomex_mail login password 'REPLACE' noinherit;
revoke create on schema public from public;
