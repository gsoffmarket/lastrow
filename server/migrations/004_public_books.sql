-- The topic on Hedera where the journal is published, one per network.
create table topics (
  network text primary key check (network in ('mainnet', 'testnet')),
  topic_id text not null
);

alter table journal add column published_at timestamptz;
alter table journal add column digest text;
alter table journal add check ((published_at is null) = (digest is null));
create index on journal (id) where published_at is null;
