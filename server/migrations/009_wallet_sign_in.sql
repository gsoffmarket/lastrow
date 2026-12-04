-- People sign in with a wallet. Old email accounts can no longer sign in. Empty ones are removed, and
-- the rest keep their jobs until those expire.
drop table sign_in_links;
alter table users rename column email to address;
delete from users u where not exists (select 1 from jobs where user_id = u.id);
alter table users drop constraint users_email_check;
alter table users add constraint users_address_check
  check (address ~ '^0x[0-9a-f]{40}$') not valid;
alter table operator_log rename column email to address;

-- A message to sign. It is deleted when it is used, so each one works once.
create table sign_in_challenges (
  id uuid primary key default gen_random_uuid(),
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  message text not null,
  created_at timestamptz not null default now()
);
