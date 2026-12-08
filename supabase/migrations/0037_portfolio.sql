-- Private space, portfolio: one account's own share portfolio (Avanza or any
-- broker). The transactions are the source of truth; holdings, average cost,
-- gains and the value over time are worked out from them in src/lib/portfolio.ts.
-- Prices are a history of quotes (one per instrument and day), written by hand
-- or by the owner's Claude through the connector (update_prices).
-- Owner-only like work_*: not even the family admin sees it.

alter table public.private_boards drop constraint private_boards_kind_check;
alter table public.private_boards add constraint private_boards_kind_check check (kind in ('list', 'note', 'gifts', 'work', 'portfolio'));

-- kind: buy / sell (shares), dividend (cash in), deposit / withdrawal (cash
-- moved in or out of the account), fee (account fees, foreign tax…).
-- amount = cash that moved, always positive, in the account currency
-- (SEK for an Avanza account): for a buy, what was paid including the fee;
-- for a sell, what was received after the fee. price stays in the share's own
-- currency (what the broker shows as "kurs").
create table public.portfolio_transactions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  traded_on date not null,
  kind text not null check (kind in ('buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'fee')),
  symbol text check (char_length(symbol) between 1 and 40), -- ticker as the owner writes it, e.g. INVE B
  name text check (char_length(name) <= 120),
  isin text check (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
  quantity numeric check (quantity is null or quantity > 0),
  price numeric check (price is null or price >= 0),
  currency text not null default 'SEK' check (currency ~ '^[A-Z]{3}$'), -- of price
  amount numeric not null check (amount >= 0),
  fee numeric not null default 0 check (fee >= 0),
  account text check (char_length(account) <= 60), -- ISK, KF, AF…
  note text check (char_length(note) <= 500),
  -- The broker's own reference, or a key built from the row, so importing the
  -- same export twice adds nothing.
  external_id text check (char_length(external_id) <= 200),
  created_at timestamptz not null default now(),
  check (kind not in ('buy', 'sell') or (symbol is not null and quantity is not null))
);
create index portfolio_transactions_owner on public.portfolio_transactions (profile_id, traded_on);
create unique index portfolio_transactions_external on public.portfolio_transactions (profile_id, external_id) where external_id is not null;

-- One quote per instrument and day. fx = how many units of the account
-- currency one unit of the quote's currency was worth that day (1 for SEK).
create table public.portfolio_prices (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  symbol text not null check (char_length(symbol) between 1 and 40),
  price_on date not null,
  price numeric not null check (price >= 0),
  currency text not null default 'SEK' check (currency ~ '^[A-Z]{3}$'),
  fx numeric not null default 1 check (fx > 0),
  created_at timestamptz not null default now(),
  unique (profile_id, symbol, price_on)
);

alter table public.portfolio_transactions enable row level security;
alter table public.portfolio_prices enable row level security;

create policy "owner all" on public.portfolio_transactions for all
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()) and family_id = (select private.my_family_id()));
create policy "owner all" on public.portfolio_prices for all
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()) and family_id = (select private.my_family_id()));
