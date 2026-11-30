-- 계정, 내 여행, 초대, 알림 (docs/design-accounts.md 5장). 더하기만 한다.
-- 001, 002를 다시 실행하지 않아도 되게 if not exists로 쓴다. 여러 번 실행해도 된다.

create table if not exists profiles (
  user_id uuid primary key,
  email text not null unique,
  display_name text not null,
  created_at timestamptz not null default now()
);

alter table trips add column if not exists owner_user_id uuid;
alter table members add column if not exists user_id uuid;

-- 한 여행에서 한 계정은 일행 한 명에만 묶인다. 묶이지 않은 일행(널)은 여럿이어도 된다.
create unique index if not exists members_trip_user_key
  on members (trip_id, user_id) where user_id is not null;
create index if not exists members_user_id_idx on members (user_id) where user_id is not null;
create index if not exists trips_owner_user_id_idx on trips (owner_user_id) where owner_user_id is not null;

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  trip_id uuid references trips (id) on delete cascade,
  kind text not null check (kind in ('invited', 'finalized', 'reopened', 'sent', 'reminder')),
  message text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists notifications_user_created_idx on notifications (user_id, created_at desc);

alter table profiles enable row level security;
alter table notifications enable row level security;
