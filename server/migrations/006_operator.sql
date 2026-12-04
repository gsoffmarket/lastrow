create table heartbeats (
  process text primary key check (process in ('worker', 'signer')),
  at timestamptz not null default now()
);

-- A row means that activity is paused.
create table pauses (
  scope text primary key check (scope in ('intake', 'purchases')),
  at timestamptz not null default now()
);

alter table sessions add column operator_until timestamptz;

-- Each authenticator code covers one 30-second step and works once.
create table operator_codes (
  step bigint primary key,
  used_at timestamptz not null default now()
);

create table operator_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  email text not null,
  action text not null
);
