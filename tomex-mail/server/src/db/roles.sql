-- Run once by the database owner, before the first "npm run migrate". Replace every password.
create role tomex_web login password 'REPLACE' noinherit;
create role tomex_mail login password 'REPLACE' noinherit;
revoke create on schema public from public;
-- For "npm run ops". Keep this password on the operator's machine, never in the web app's or mail host's settings.
create role tomex_ops login password 'REPLACE' noinherit;
