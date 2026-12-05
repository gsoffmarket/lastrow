-- People sign in with a Hedera account and pay from the same wallet, so the account ID is who they
-- are. Accounts made with an Ethereum wallet can no longer sign in. Empty ones are removed, and the
-- rest keep their jobs until those expire.
alter table users rename column address to account;
delete from sessions s using users u where s.user_id = u.id and u.account !~ '^0\.0\.[0-9]{1,19}$';
delete from users u where not exists (select 1 from jobs where user_id = u.id);
alter table users drop constraint users_address_check;
alter table users add constraint users_account_check
  check (account ~ '^0\.0\.[0-9]{1,19}$') not valid;
alter table operator_log rename column address to account;

drop table sign_in_challenges;
-- A message to sign. It is deleted when it is used, so each one works once.
create table sign_in_challenges (
  id uuid primary key default gen_random_uuid(),
  account text not null check (account ~ '^0\.0\.[0-9]{1,19}$'),
  message text not null,
  created_at timestamptz not null default now()
);
