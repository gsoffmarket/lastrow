alter table jobs drop constraint jobs_status_check;
alter table jobs add constraint jobs_status_check check
  (status in ('draft', 'awaiting_payment', 'queued', 'running', 'ready', 'failed'));

create table api_keys (
  id uuid primary key default uuidv7(),
  user_id uuid not null references users on delete cascade,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index on api_keys (user_id);

-- A payment outlives its job: deleting customer data must not delete the financial record.
create table payments (
  id uuid primary key default uuidv7(),
  job_id uuid unique references jobs on delete set null,
  network text not null check (network in ('mainnet', 'testnet')),
  pay_to text not null,
  tinybars bigint not null check (tinybars > 0),
  memo text not null unique,
  status text not null default 'awaiting'
    check (status in ('awaiting', 'submitting', 'settled', 'mismatch')),
  -- Set before anything is submitted, so one signed transaction can never pay for two jobs.
  transaction_id text,
  submitted_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (network, transaction_id),
  check (status = 'awaiting' or transaction_id is not null),
  check ((status = 'settled') = (settled_at is not null))
);
create index on payments (created_at) where status in ('awaiting', 'submitting');

-- One row moves one amount between two accounts, so the books balance by construction.
create table journal (
  id bigint generated always as identity primary key,
  payment_id uuid not null references payments,
  kind text not null check (kind in ('payment', 'delivery')),
  debit text not null,
  credit text not null,
  network text not null,
  tinybars bigint not null check (tinybars > 0),
  at timestamptz not null default now(),
  unique (payment_id, kind),
  check (debit <> credit)
);
