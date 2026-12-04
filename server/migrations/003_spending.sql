-- Money leaving the agent's account. The API and worker can only ask; the signer decides and signs.
create table spends (
  id uuid primary key default uuidv7(),
  kind text not null check (kind in ('inference', 'refund')),
  job_id uuid references jobs on delete set null,
  payment_id uuid unique references payments,
  network text not null check (network in ('mainnet', 'testnet')),
  payee text not null,
  tinybars bigint not null check (tinybars > 0),
  -- The seller's x402 offer, and the signed answer until it is settled.
  offer jsonb,
  signature text,
  status text not null default 'approved'
    check (status in ('approved', 'signed', 'settled', 'refused', 'expired')),
  reason text,
  transaction_id text,
  created_at timestamptz not null default now(),
  signed_at timestamptz,
  unique (network, transaction_id),
  check ((kind = 'refund') = (payment_id is not null)),
  check ((kind = 'inference') = (offer is not null)),
  check (status not in ('signed', 'settled') or transaction_id is not null)
);
create index on spends (created_at) where status in ('approved', 'signed');
create index on spends (job_id);

alter table journal alter column payment_id drop not null;
alter table journal add column spend_id uuid references spends;
alter table journal add unique (spend_id, kind);
alter table journal add check ((payment_id is null) <> (spend_id is null));
alter table journal drop constraint journal_kind_check;
alter table journal add constraint journal_kind_check
  check (kind in ('payment', 'delivery', 'inference', 'refund'));

alter table jobs add column investigated_at timestamptz;
create index on jobs (id) where status = 'ready' and investigated_at is null;
-- Reports already finished are not investigated again.
update jobs set investigated_at = now() where status = 'ready';

alter table findings add column suggestion text;
alter table findings add column is_unexplained boolean not null default false;
