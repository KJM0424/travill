-- Travill 테이블 (docs/design.md 6장).
-- 모든 테이블에 RLS를 켜고 정책을 만들지 않는다. 익명 키로는 읽기와 쓰기가 모두 막히고,
-- 백엔드만 service role 키로 부른다.

create table trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_date date not null,
  end_date date not null,
  -- members가 trips를 참조하므로 순환을 피해 외래 키를 두지 않는다. 백엔드가 같은 요청에서 만든다.
  leader_member_id uuid not null,
  payout jsonb,
  status text not null default 'open' check (status in ('open', 'finalized')),
  admin_token_hash text not null unique,
  share_token_hash text not null unique,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips (id) on delete cascade,
  name text not null,
  position int not null,
  unique (trip_id, name)
);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips (id) on delete cascade,
  source text not null check (source in ('ai', 'manual')),
  merchant_name text not null,
  merchant_address text,
  paid_at timestamp,
  time_known boolean not null default false,
  amount int not null check (amount >= 0),
  category text not null default 'etc',
  payer_member_id uuid not null references members (id) on delete cascade,
  excluded boolean not null default false,
  image_hash text,
  warnings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table expense_participants (
  expense_id uuid not null references expenses (id) on delete cascade,
  member_id uuid not null references members (id) on delete cascade,
  primary key (expense_id, member_id)
);

create table transfers (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips (id) on delete cascade,
  from_member_id uuid not null references members (id) on delete cascade,
  to_member_id uuid not null references members (id) on delete cascade,
  amount int not null check (amount > 0),
  sent_at timestamptz
);

create table recognition_logs (
  id uuid primary key,
  trip_id uuid references trips (id) on delete cascade,
  image_hmac text,
  recognizer text not null,
  model text,
  prompt_version text,
  outcome text not null
    check (outcome in ('ok', 'not_receipt', 'unsupported', 'failed', 'rate_limited')),
  error_code text,
  latency_ms int,
  image_bytes int,
  created_at timestamptz not null default now()
);

create index members_trip_id_idx on members (trip_id);
create index expenses_trip_id_idx on expenses (trip_id);
create index expense_participants_member_id_idx on expense_participants (member_id);
create index transfers_trip_id_idx on transfers (trip_id);
create index recognition_logs_trip_id_idx on recognition_logs (trip_id);

alter table trips enable row level security;
alter table members enable row level security;
alter table expenses enable row level security;
alter table expense_participants enable row level security;
alter table transfers enable row level security;
alter table recognition_logs enable row level security;

-- 확정: 송금 행을 갈아 끼우고 status를 바꾼다. 한 트랜잭션에서 일어난다.
-- 인자 이름은 PostgREST RPC 본문의 키다({"trip_id": ..., "rows": [...]}).
create or replace function finalize_trip(trip_id uuid, rows jsonb)
returns void
language plpgsql
set search_path = public
as $$
begin
  perform 1 from trips t
  where t.id = finalize_trip.trip_id and t.status = 'open'
  for update;
  if not found then
    raise exception 'trip not open' using errcode = 'P0002';
  end if;

  delete from transfers t where t.trip_id = finalize_trip.trip_id;

  insert into transfers (id, trip_id, from_member_id, to_member_id, amount)
  select (r ->> 'id')::uuid,
         finalize_trip.trip_id,
         (r ->> 'from_member_id')::uuid,
         (r ->> 'to_member_id')::uuid,
         (r ->> 'amount')::int
  from jsonb_array_elements(finalize_trip.rows) as r;

  update trips t set status = 'finalized' where t.id = finalize_trip.trip_id;
end;
$$;

-- 확정 취소: 송금 행(완료 표시 포함)을 지우고 status를 되돌린다.
create or replace function reopen_trip(trip_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  perform 1 from trips t
  where t.id = reopen_trip.trip_id and t.status = 'finalized'
  for update;
  if not found then
    raise exception 'trip not finalized' using errcode = 'P0002';
  end if;

  delete from transfers t where t.trip_id = reopen_trip.trip_id;
  update trips t set status = 'open' where t.id = reopen_trip.trip_id;
end;
$$;

-- 함수는 기본으로 누구나 부를 수 있다. 익명 키로 RPC를 부르지 못하게 service role에만 연다.
revoke execute on function finalize_trip(uuid, jsonb) from public, anon, authenticated;
revoke execute on function reopen_trip(uuid) from public, anon, authenticated;
grant execute on function finalize_trip(uuid, jsonb) to service_role;
grant execute on function reopen_trip(uuid) to service_role;
