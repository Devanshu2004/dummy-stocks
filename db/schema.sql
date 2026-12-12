create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  prefix text not null,
  hash text not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists models (
  id serial primary key,
  name text not null unique,
  description text not null default '',
  created_at timestamptz not null default now()
);

-- A run is one prediction: a model's guess for the next few bars of one symbol.
-- The points are never changed after they arrive. Only the score columns are filled in later.
create table if not exists prediction_runs (
  id uuid primary key default gen_random_uuid(),
  model_id int not null references models(id),
  market text not null check (market in ('demo', 'live')),
  symbol text not null,
  timeframe text not null check (timeframe in ('1m', '5m', '1h', '1d')),
  kind text not null check (kind in ('live', 'backtest')),
  received_at timestamptz not null,
  anchor_price double precision not null,
  first_t bigint not null,
  last_t bigint not null,
  points jsonb not null,
  input_run_ids jsonb not null default '[]',
  actuals jsonb,
  n int not null default 0,
  abs_err double precision not null default 0,
  sq_err double precision not null default 0,
  base_abs_err double precision not null default 0,
  dir_n int not null default 0,
  dir_hits int not null default 0,
  band_n int not null default 0,
  band_hits int not null default 0,
  complete boolean not null default false
);
create index if not exists runs_by_symbol on prediction_runs (market, symbol, timeframe, received_at desc);
create index if not exists runs_by_model on prediction_runs (model_id, received_at desc);
create index if not exists runs_open on prediction_runs (first_t) where not complete;
