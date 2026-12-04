create table users (
  id uuid primary key default uuidv7(),
  email text not null unique check (email = lower(email) and length(email) <= 254),
  created_at timestamptz not null default now()
);

-- The worker creates the token when it sends the email, so only its hash is ever stored.
create table sign_in_links (
  id uuid primary key default uuidv7(),
  email text not null check (email = lower(email) and length(email) <= 254),
  requested_at timestamptz not null default now(),
  token_hash bytea unique,
  sent_at timestamptz,
  used_at timestamptz
);
create index on sign_in_links (requested_at) where sent_at is null;

create table sessions (
  token_hash bytea primary key,
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table jobs (
  id uuid primary key default uuidv7(),
  user_id uuid not null references users on delete cascade,
  network text not null check (network in ('mainnet', 'testnet')),
  account_id text not null check (account_id ~ '^0\.0\.\d+$'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  file_name text not null check (length(file_name) between 1 and 200),
  file bytea not null,
  file_sha256 text not null,
  mapping jsonb,
  status text not null default 'draft'
    check (status in ('draft', 'queued', 'running', 'ready', 'failed')),
  error text,
  result jsonb,
  -- attempt fences a worker that lost its lease: its later writes no longer match.
  attempt int not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at),
  check (status = 'draft' or mapping is not null),
  check ((status = 'ready') = (result is not null))
);
create index on jobs (user_id, id desc);
create index on jobs (id) where status in ('queued', 'running');

-- Raw supplier responses. Every finding can be derived again from these and the original file.
create table evidence (
  job_id uuid not null references jobs on delete cascade,
  path text not null,
  body text not null,
  sha256 text not null,
  fetched_at timestamptz not null default now(),
  primary key (job_id, path)
);

create table job_events (
  job_id uuid not null references jobs on delete cascade,
  id bigint generated always as identity,
  at timestamptz not null default now(),
  message text not null,
  primary key (job_id, id)
);

create table findings (
  job_id uuid not null references jobs on delete cascade,
  position int not null,
  id text not null,
  finding jsonb not null,
  primary key (job_id, position),
  unique (job_id, id)
);

-- Append-only: the latest decision on a finding wins and earlier ones stay as history.
create table decisions (
  id bigint generated always as identity primary key,
  job_id uuid not null,
  finding_id text not null,
  decision text not null check (decision in ('accept', 'keep_original')),
  decided_at timestamptz not null default now(),
  foreign key (job_id, finding_id) references findings (job_id, id) on delete cascade
);
create index on decisions (job_id, finding_id, id desc);

create table report_files (
  job_id uuid not null references jobs on delete cascade,
  version int not null,
  name text not null,
  content text not null,
  sha256 text not null,
  created_at timestamptz not null default now(),
  primary key (job_id, version, name)
);
