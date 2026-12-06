-- Sign-in goes back to Ethereum wallets such as MetaMask: security tools flagged the site in
-- HashPack, and MetaMask can pay on Hedera too. This undoes 010. Accounts made with a Hedera
-- wallet can no longer sign in. Empty ones are removed, and the rest keep their jobs until those
-- expire.
alter table users rename column account to address;
delete from sessions s using users u where s.user_id = u.id and u.address !~ '^0x[0-9a-f]{40}$';
delete from users u where not exists (select 1 from jobs where user_id = u.id);
alter table users drop constraint users_account_check;
alter table users add constraint users_address_check
  check (address ~ '^0x[0-9a-f]{40}$') not valid;
alter table operator_log rename column account to address;

drop table sign_in_challenges;
-- A message to sign. It is deleted when it is used, so each one works once.
create table sign_in_challenges (
  id uuid primary key default gen_random_uuid(),
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  message text not null,
  created_at timestamptz not null default now()
);
